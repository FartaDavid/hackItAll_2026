import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import supertest from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { apiPrefix, localOrigin } from '@origin/shared'
import type { AppName } from '@origin/shared'
import { createApp } from '../server/src/platform/app.js'
import { readConfig } from '../server/src/platform/config.js'
import { migrate, openDatabase, seedLocal } from '../server/src/platform/database.js'
import type { Database } from '../server/src/platform/database.js'
import { hashAdminPassword } from '../server/src/platform/passwords.js'
import { SoftwareAuthenticator } from './helpers/authenticator.js'

const adminPassword = 'example-password-for-test'
let db: Database
let api: ReturnType<typeof supertest>
let time: number
let config: ReturnType<typeof readConfig>

beforeEach(async () => {
  time = 1796486400
  db = openDatabase(':memory:')
  migrate(db)
  const key = randomBytes(32)
  config = readConfig({ NODE_ENV: 'test', VOTER_HMAC_KEY: key.toString('base64url'), DEMO_ENABLED: 'true' })
  const issuer = generateKeyPairSync('ed25519')
  seedLocal(db, key, time)
  db.prepare('INSERT INTO admins (id, username, password_verifier, role, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(randomUUID(), 'demo-admin', await hashAdminPassword(adminPassword), 'admin', time)
  api = supertest(createApp({ db, config, now: () => time, issuer: {
    privateKey: issuer.privateKey, verificationKeys: new Map([['origin-demo-1', issuer.publicKey]]), kid: 'origin-demo-1',
  } }))
})
afterEach(() => db.close())

// One browser tab per app: its own cookie and CSRF token.
async function openTab(app: AppName) {
  const first = await api.get(`${apiPrefix(app)}/session`).set('X-Origin-App', app).expect(200)
  const tab = { cookie: (first.headers['set-cookie'] as unknown as string[])[0].split(';')[0], csrf: first.body.csrfToken as string }
  const post = (path: string, body: unknown = {}) => api.post(`${apiPrefix(app)}${path}`).set({
    'X-Origin-App': app, Origin: localOrigin(app), Cookie: tab.cookie, 'X-CSRF-Token': tab.csrf,
  }).send(body as object)
  const get = (path: string) => api.get(`${apiPrefix(app)}${path}`).set({ 'X-Origin-App': app, Cookie: tab.cookie })
  const adopt = (response: supertest.Response) => {
    tab.cookie = (response.headers['set-cookie'] as unknown as string[])[0].split(';')[0]
    tab.csrf = response.body.csrfToken
  }
  return { post, get, adopt }
}

async function registerPasskey() {
  const wallet = await openTab('wallet')
  const authenticator = new SoftwareAuthenticator(config.webauthn.rpId, config.webauthn.origin)
  const options = (await wallet.post('/webauthn/register/options').expect(200)).body
  const verified = await wallet.post('/webauthn/register/verify', {
    challengeId: options.challengeId, response: authenticator.register(options.optionsJSON),
  }).expect(201)
  wallet.adopt(verified)
  const enrollment = (await wallet.post('/enrollments').expect(201)).body
  return { wallet, authenticator, enrollment }
}

async function signInAuthority() {
  const authority = await openTab('authority')
  authority.adopt(await authority.post('/admin/login', { username: 'demo-admin', password: adminPassword }).expect(200))
  return authority
}

async function approve(authority: Awaited<ReturnType<typeof openTab>>, enrollment: { enrollment: { id: string }; token: string }) {
  await authority.post('/enrollments/resolve', { token: enrollment.token }).expect(200)
  return authority.post(`/enrollments/${enrollment.enrollment.id}/decision`, {
    token: enrollment.token, decision: 'approve', presenceConfirmed: true,
  })
}

async function vote(wallet: Awaited<ReturnType<typeof openTab>>, authenticator: SoftwareAuthenticator, democracy: Awaited<ReturnType<typeof openTab>>, optionKey = 'yes') {
  const round = (await democracy.get('/polls').expect(200)).body
  const poll = round.polls[1]
  const option = poll.options.find((item: { key: string }) => item.key === optionKey)
  const created = (await democracy.post('/verifications', { pollId: poll.id, optionId: option.id }).expect(201)).body
  const shown = (await wallet.get(`/verifications/${created.requestId}`).expect(200)).body
  const options = (await wallet.post(`/verifications/${created.requestId}/options`).expect(200)).body
  const authorized = await wallet.post(`/verifications/${created.requestId}/authorize`, {
    challengeId: options.challengeId, response: authenticator.authenticate(options.optionsJSON),
  }).expect(200)
  const fragment = new URL(authorized.body.redirectUrl).hash.slice(1)
  const params = new URLSearchParams(fragment)
  return { created, shown, params, democracy }
}

describe('enrollment without roster seats', () => {
  it('approves a Wallet code in Authority and shows the pass as verified in Wallet', async () => {
    const { wallet, enrollment } = await registerPasskey()
    expect(enrollment.token).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect((await wallet.get('/status').expect(200)).body).toMatchObject({ status: 'pending', pass: null })

    const authority = await signInAuthority()
    const decision = await approve(authority, enrollment).then(response => response.body)
    expect(decision.enrollment.status).toBe('approved')
    expect(decision.passId).toBeTruthy()

    const status = (await wallet.get('/status').expect(200)).body
    expect(status).toMatchObject({ status: 'approved', pass: { id: decision.passId, status: 'valid' } })
    expect(status.pass.authority).toBe('ORIGIN Authority')
    expect(status.pass).not.toHaveProperty('jwt')
    expect((await authority.get('/passes').expect(200)).body.items).toHaveLength(1)
    expect((await authority.get('/stats').expect(200)).body).toMatchObject({ pending: 0, approved: 1, validPasses: 1 })
  })

  it('rejects an unknown code, a reused code, and an expired code', async () => {
    const authority = await signInAuthority()
    await authority.post('/enrollments/resolve', { token: 'A'.repeat(22) }).expect(404)
    const { enrollment } = await registerPasskey()
    await approve(authority, enrollment).then(response => expect(response.status).toBe(200))
    await authority.post('/enrollments/resolve', { token: enrollment.token }).expect(409)

    const second = await registerPasskey()
    time += 601
    await authority.post('/enrollments/resolve', { token: second.enrollment.token }).expect(410)
  })

  it('requires an administrator session', async () => {
    const { enrollment } = await registerPasskey()
    const anonymous = await openTab('authority')
    await anonymous.post('/enrollments/resolve', { token: enrollment.token }).expect(403)
    await anonymous.post('/admin/login', { username: 'demo-admin', password: 'wrong-password-123' }).expect(401)
  })
})

describe('protected vote with an approved pass', () => {
  it('counts one verified vote and rejects a second ballot from the same participant', async () => {
    const { wallet, authenticator, enrollment } = await registerPasskey()
    await approve(await signInAuthority(), enrollment)
    const democracy = await openTab('democracy')

    const first = await vote(wallet, authenticator, democracy, 'yes')
    expect(first.shown).toMatchObject({ site: 'ORIGIN Democracy', optionLabel: 'Yes' })
    expect(first.params.get('state')).toBe(first.created.state)
    const body = { code: first.params.get('code'), state: first.params.get('state') }
    await democracy.post('/votes/complete', body).expect(201, { status: 'accepted', reason: null })
    await democracy.post('/votes/complete', body).expect(409)
    expect((await democracy.get(`/verifications/${first.created.requestId}/result`).expect(200)).body)
      .toEqual({ status: 'accepted', reason: null })

    const polls = (await democracy.get('/polls').expect(200)).body
    expect(polls.polls[1].options.map((option: { votes: number }) => option.votes)).toEqual([1, 0, 0])
    expect(polls.polls[1]).toMatchObject({ accepted: 1, rejected: 0, sources: { verified: 1 } })

    const second = await vote(wallet, authenticator, democracy, 'no')
    const duplicate = await democracy.post('/votes/complete', { code: second.params.get('code'), state: second.params.get('state') })
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.error.code).toBe('DUPLICATE_VOTE')
    expect((await democracy.get(`/verifications/${second.created.requestId}/result`)).body)
      .toEqual({ status: 'rejected', reason: 'DUPLICATE_VOTE' })
  })

  it('refuses consent without a pass and after revocation', async () => {
    const { wallet, authenticator, enrollment } = await registerPasskey()
    const democracy = await openTab('democracy')
    const poll = (await democracy.get('/polls')).body.polls[1]
    const created = (await democracy.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id }).expect(201)).body
    expect((await wallet.post(`/verifications/${created.requestId}/options`)).body.error.code).toBe('PASS_REQUIRED')

    const authority = await signInAuthority()
    const { passId } = (await approve(authority, enrollment)).body
    const options = (await wallet.post(`/verifications/${created.requestId}/options`).expect(200)).body
    const proof = authenticator.authenticate(options.optionsJSON)
    await authority.post(`/passes/${passId}/revoke`, { reason: 'holder_request' }).expect(200)
    const refused = await wallet.post(`/verifications/${created.requestId}/authorize`, { challengeId: options.challengeId, response: proof })
    expect(refused.body.error.code).toBe('PASS_REVOKED')
    expect((await wallet.get('/status')).body).toMatchObject({ status: 'revoked' })
  })

  it('rejects a replayed or foreign consent ceremony', async () => {
    const { wallet, authenticator, enrollment } = await registerPasskey()
    await approve(await signInAuthority(), enrollment)
    const democracy = await openTab('democracy')
    const poll = (await democracy.get('/polls')).body.polls[1]
    const created = (await democracy.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id })).body
    const options = (await wallet.post(`/verifications/${created.requestId}/options`)).body
    const proof = { challengeId: options.challengeId, response: authenticator.authenticate(options.optionsJSON) }

    const stranger = new SoftwareAuthenticator(config.webauthn.rpId, config.webauthn.origin)
    stranger.userHandle = authenticator.userHandle
    const forged = await wallet.post(`/verifications/${created.requestId}/authorize`, {
      challengeId: options.challengeId, response: { ...stranger.authenticate(options.optionsJSON), id: authenticator.id, rawId: authenticator.id },
    })
    expect(forged.body.error.code).toBe('WEBAUTHN_FAILED')
    // The failed attempt consumed the challenge, so even the genuine proof cannot be replayed on it.
    expect((await wallet.post(`/verifications/${created.requestId}/authorize`, proof)).body.error.code).toBe('CHALLENGE_USED')
  })

  it('lets a returning participant sign in with the passkey', async () => {
    const { authenticator } = await registerPasskey()
    const returning = await openTab('wallet')
    const options = (await returning.post('/webauthn/login/options').expect(200)).body
    const login = await returning.post('/webauthn/login/verify', {
      challengeId: options.challengeId, response: authenticator.authenticate(options.optionsJSON),
    }).expect(200)
    expect(login.body.principal).toBe('wallet')
  })

  it('resets the round so the same participant can vote again', async () => {
    const { wallet, authenticator, enrollment } = await registerPasskey()
    await approve(await signInAuthority(), enrollment)
    const democracy = await openTab('democracy')
    const first = await vote(wallet, authenticator, democracy)
    await democracy.post('/votes/complete', { code: first.params.get('code'), state: first.params.get('state') }).expect(201)

    democracy.adopt(await democracy.post('/admin/login', { username: 'demo-admin', password: adminPassword }).expect(200))
    const roundId = (await democracy.get('/polls')).body.id
    const reset = (await democracy.post('/demo/reset', { roundId, confirm: true }).expect(201)).body
    expect(reset.roundId).not.toBe(roundId)

    const again = await vote(wallet, authenticator, democracy)
    await democracy.post('/votes/complete', { code: again.params.get('code'), state: again.params.get('state') }).expect(201)
  })
})
