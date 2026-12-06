import { randomBytes, randomUUID } from 'node:crypto'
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
  seedLocal(db, key, time)
  db.prepare('INSERT INTO admins (id, username, password_verifier, role, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(randomUUID(), 'demo-operator', await hashAdminPassword(adminPassword), 'operator', time)
  api = supertest(createApp({ db, config, now: () => time }))
})
afterEach(() => db.close())

export const browsers = {
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
}

// One browser tab per app: its own cookie and CSRF token, and the browser it runs in.
async function openTab(app: AppName, userAgent = browsers.mac) {
  const first = await api.get(`${apiPrefix(app)}/session`).set({ 'X-Origin-App': app, 'User-Agent': userAgent }).expect(200)
  const tab = { cookie: (first.headers['set-cookie'] as unknown as string[])[0].split(';')[0], csrf: first.body.csrfToken as string }
  const post = (path: string, body: unknown = {}) => api.post(`${apiPrefix(app)}${path}`).set({
    'X-Origin-App': app, Origin: localOrigin(app), Cookie: tab.cookie, 'X-CSRF-Token': tab.csrf, 'User-Agent': userAgent,
  }).send(body as object)
  const get = (path: string) => api.get(`${apiPrefix(app)}${path}`).set({ 'X-Origin-App': app, Cookie: tab.cookie, 'User-Agent': userAgent })
  const adopt = (response: supertest.Response) => {
    tab.cookie = (response.headers['set-cookie'] as unknown as string[])[0].split(';')[0]
    tab.csrf = response.body.csrfToken
  }
  return { post, get, adopt }
}
type Tab = Awaited<ReturnType<typeof openTab>>

const newDevice = () => new SoftwareAuthenticator(config.webauthn.rpId, config.webauthn.origin)

async function createWallet(method: 'device' | 'phone' = 'device', device = newDevice(), registration = {}, userAgent = browsers.mac) {
  const wallet = await openTab('wallet', userAgent)
  const options = (await wallet.post('/webauthn/register/options', { method }).expect(200)).body
  const verified = await wallet.post('/webauthn/register/verify', {
    challengeId: options.challengeId, response: device.register(options.optionsJSON, registration),
  }).expect(201)
  wallet.adopt(verified)
  return { wallet, device, options: options.optionsJSON }
}

async function castVote(wallet: Tab, device: SoftwareAuthenticator, democracy: Tab, optionKey = 'yes') {
  const poll = (await democracy.get('/polls').expect(200)).body.polls[1]
  const option = poll.options.find((item: { key: string }) => item.key === optionKey)
  const created = (await democracy.post('/verifications', { pollId: poll.id, optionId: option.id }).expect(201)).body
  const shown = (await wallet.get(`/verifications/${created.requestId}`).expect(200)).body
  const options = (await wallet.post(`/verifications/${created.requestId}/options`).expect(200)).body
  const authorized = await wallet.post(`/verifications/${created.requestId}/authorize`, {
    challengeId: options.challengeId, response: device.authenticate(options.optionsJSON),
  }).expect(200)
  const params = new URLSearchParams(new URL(authorized.body.redirectUrl).hash.slice(1))
  return { created, shown, params, complete: () => democracy.post('/votes/complete', { code: params.get('code'), state: params.get('state') }) }
}

describe('creating a wallet', () => {
  it('asks the device for a fingerprint, face or screen-lock passkey', async () => {
    const { options } = await createWallet('device')
    expect(options.authenticatorSelection).toMatchObject({
      authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required',
    })
    expect(options.hints).toEqual(['client-device'])
    expect(options.attestation).toBe('none')
  })

  it('lets a device without a sensor use a nearby phone instead', async () => {
    const { options } = await createWallet('phone')
    expect(options.authenticatorSelection).toMatchObject({
      authenticatorAttachment: 'cross-platform', residentKey: 'required', userVerification: 'required',
    })
    expect(options.hints).toEqual(['hybrid'])
  })

  it('opens the wallet right away, with no approval step', async () => {
    const { wallet } = await createWallet()
    expect((await wallet.get('/profile').expect(200)).body).toEqual({
      createdAt: time, devices: 1, link: null,
      passkeys: [{ createdAt: time, provider: null, synced: false, usedOn: [{ label: 'Mac · Safari', lastSeenAt: time }] }],
    })
    expect(db.prepare('SELECT COUNT(*) AS count FROM users').get()).toEqual({ count: 1 })
  })

  it('records whether the platform syncs the passkey', async () => {
    const { wallet } = await createWallet('device', newDevice(), { synced: true, aaguid: 'fbfc3007-154e-4ecc-8c0b-6e020557d7bd' })
    expect((await wallet.get('/profile').expect(200)).body.passkeys[0]).toMatchObject({ provider: 'Apple Passwords', synced: true })
  })

  it('refuses a passkey that was created without user verification', async () => {
    const wallet = await openTab('wallet')
    const device = newDevice()
    const options = (await wallet.post('/webauthn/register/options', { method: 'device' })).body
    const refused = await wallet.post('/webauthn/register/verify', {
      challengeId: options.challengeId, response: device.register(options.optionsJSON, { userVerified: false }),
    })
    expect(refused.status).toBe(401)
    expect(refused.body.error.code).toBe('WEBAUTHN_FAILED')
    expect(db.prepare('SELECT COUNT(*) AS count FROM users').get()).toEqual({ count: 0 })
  })

  it('does not accept the same passkey twice', async () => {
    const { device } = await createWallet()
    const again = await openTab('wallet')
    const options = (await again.post('/webauthn/register/options', { method: 'device' })).body
    const refused = await again.post('/webauthn/register/verify', {
      challengeId: options.challengeId, response: device.register(options.optionsJSON, { ignoreExclusions: true }),
    })
    expect(refused.body.error.code).toBe('CREDENTIAL_EXISTS')
  })

  it('signs a returning wallet in, and refuses a sign-in without user verification', async () => {
    const { device } = await createWallet()
    const returning = await openTab('wallet')
    const options = (await returning.post('/webauthn/login/options').expect(200)).body
    const refused = await returning.post('/webauthn/login/verify', {
      challengeId: options.challengeId, response: device.authenticate(options.optionsJSON, { userVerified: false }),
    })
    expect(refused.body.error.code).toBe('WEBAUTHN_FAILED')

    const next = (await returning.post('/webauthn/login/options').expect(200)).body
    const login = await returning.post('/webauthn/login/verify', {
      challengeId: next.challengeId, response: device.authenticate(next.optionsJSON),
    }).expect(200)
    expect(login.body.principal).toBe('wallet')
  })

  it('keeps the wallet profile private to a signed-in wallet', async () => {
    const anonymous = await openTab('wallet')
    await anonymous.get('/profile').expect(403)
  })
})

describe('one wallet per person', () => {
  it('asks the authenticator to refuse a second passkey when it already holds a wallet', async () => {
    const { device } = await createWallet()
    const again = await openTab('wallet')
    const options = (await again.post('/webauthn/register/options', { method: 'device' }).expect(200)).body
    expect(options.optionsJSON.excludeCredentials.map((entry: { id: string }) => entry.id)).toContain(device.id)
    expect(() => device.register(options.optionsJSON)).toThrow(expect.objectContaining({ name: 'InvalidStateError' }))
    // No second wallet was made.
    expect(db.prepare('SELECT COUNT(*) AS count FROM users').get()).toEqual({ count: 1 })
  })

  it('lets a person with no wallet create one, even when other wallets exist', async () => {
    await createWallet()
    const { wallet } = await createWallet()
    expect((await wallet.get('/profile').expect(200)).body.createdAt).toBe(time)
    expect(db.prepare('SELECT COUNT(*) AS count FROM users').get()).toEqual({ count: 2 })
  })

  it('keeps the list short enough for browsers, lists the passkeys this browser remembers first, and ignores unknown ones', async () => {
    const { device } = await createWallet()
    const insertUser = db.prepare('INSERT INTO users (id, holder_sub, webauthn_user_handle, created_at) VALUES (?, ?, ?, ?)')
    const insertCredential = db.prepare(`
      INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, created_at) VALUES (?, ?, ?, 0, '[]', ?)
    `)
    for (let index = 0; index < 40; index++) {
      insertUser.run(`u${index}`, `holder_${index}`, randomBytes(32), time + 1 + index)
      insertCredential.run(`cred${String(index).padStart(2, '0')}`, `u${index}`, randomBytes(32), time + 1 + index)
    }
    const visitor = await openTab('wallet')
    const ids = async (known: string[]) =>
      ((await visitor.post('/webauthn/register/options', { method: 'device', known }).expect(200)).body.optionsJSON.excludeCredentials as { id: string }[]).map(entry => entry.id)

    const plain = await ids([])
    expect(plain).toHaveLength(12)
    expect(plain).not.toContain(device.id)
    // The oldest wallet is past the limit, but this browser remembers it, so it is still excluded, and first.
    const remembered = await ids([device.id, 'A'.repeat(43)])
    expect(remembered).toHaveLength(12)
    expect(remembered[0]).toBe(device.id)
    // Remembered IDs are echoed as sent, so the answer does not tell anyone which credential IDs exist.
    expect(remembered[1]).toBe('A'.repeat(43))
  })

  it('refuses more than four remembered passkeys', async () => {
    const visitor = await openTab('wallet')
    await visitor.post('/webauthn/register/options', { method: 'device', known: ['AAAA', 'BBBB', 'CCCC', 'DDDD', 'EEEE'] }).expect(400)
  })
})

describe('voting with a wallet', () => {
  it('counts one vote per wallet and rejects a second ballot from the same wallet', async () => {
    const { wallet, device } = await createWallet()
    const democracy = await openTab('democracy')

    const first = await castVote(wallet, device, democracy, 'yes')
    expect(first.shown).toMatchObject({ site: 'ORIGIN Democracy', optionLabel: 'Yes' })
    expect(first.params.get('state')).toBe(first.created.state)
    await first.complete().expect(201, { status: 'accepted', reason: null })
    await first.complete().expect(409)
    expect((await democracy.get(`/verifications/${first.created.requestId}/result`).expect(200)).body)
      .toEqual({ status: 'accepted', reason: null })

    const polls = (await democracy.get('/polls').expect(200)).body
    expect(polls.polls[1].options.map((option: { votes: number }) => option.votes)).toEqual([1, 0, 0])
    expect(polls.polls[1]).toMatchObject({ accepted: 1, rejected: 0, sources: { wallet: 1 } })

  })

  it('still rejects the second ballot when two codes were issued before either was redeemed', async () => {
    const { wallet, device } = await createWallet()
    const first = await openTab('democracy')
    const second = await openTab('democracy')
    // Both requests are authorized while the wallet has not voted yet, so both get a code.
    const early = await castVote(wallet, device, first, 'yes')
    const late = await castVote(wallet, device, second, 'no')

    await early.complete().expect(201)
    const duplicate = await late.complete()
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.error.code).toBe('DUPLICATE_VOTE')
    expect((await second.get(`/verifications/${late.created.requestId}/result`)).body)
      .toEqual({ status: 'rejected', reason: 'DUPLICATE_VOTE' })
    const poll = (await first.get('/polls')).body.polls[1]
    expect(poll.options.map((option: { votes: number }) => option.votes)).toEqual([1, 0, 0])
    expect(poll).toMatchObject({ accepted: 1, rejected: 1 })
  })

  it('tells a wallet it already voted, before asking for a fingerprint', async () => {
    const { wallet, device } = await createWallet()
    const democracy = await openTab('democracy')
    await (await castVote(wallet, device, democracy, 'no')).complete().expect(201)

    const poll = (await democracy.get('/polls')).body.polls[1]
    const again = (await democracy.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id }).catch(() => undefined))
    expect(again?.status).toBe(409)

    // A browser with a fresh session cannot start from Democracy's side either, so the wallet is the next guard.
    const other = await openTab('democracy')
    const request = (await other.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id }).expect(201)).body
    expect((await wallet.get(`/verifications/${request.requestId}`).expect(200)).body.previousChoice).toBe('No')
    const refused = await wallet.post(`/verifications/${request.requestId}/options`)
    expect(refused.status).toBe(409)
    expect(refused.body.error.code).toBe('DUPLICATE_VOTE')
    // No challenge was issued for the refused attempt.
    expect(db.prepare("SELECT COUNT(*) AS count FROM webauthn_challenges WHERE purpose = 'authorize' AND request_id = ?").get(request.requestId))
      .toEqual({ count: 0 })
  })

  it('shows no previous choice to a wallet that has not voted', async () => {
    const voter = await createWallet()
    const fresh = await createWallet()
    const democracy = await openTab('democracy')
    await (await castVote(voter.wallet, voter.device, democracy, 'yes')).complete().expect(201)
    const other = await openTab('democracy')
    const poll = (await other.get('/polls')).body.polls[1]
    const request = (await other.post('/verifications', { pollId: poll.id, optionId: poll.options[1].id }).expect(201)).body
    expect((await fresh.wallet.get(`/verifications/${request.requestId}`).expect(200)).body.previousChoice).toBeNull()
  })

  it('does not issue a code if the wallet voted while another request was waiting', async () => {
    const { wallet, device } = await createWallet()
    const democracy = await openTab('democracy')
    const second = await openTab('democracy')
    const poll = (await democracy.get('/polls')).body.polls[1]
    const waiting = (await second.post('/verifications', { pollId: poll.id, optionId: poll.options[1].id }).expect(201)).body
    const options = (await wallet.post(`/verifications/${waiting.requestId}/options`).expect(200)).body

    await (await castVote(wallet, device, democracy, 'yes')).complete().expect(201)

    const refused = await wallet.post(`/verifications/${waiting.requestId}/authorize`, {
      challengeId: options.challengeId, response: device.authenticate(options.optionsJSON),
    })
    expect(refused.body.error.code).toBe('DUPLICATE_VOTE')
    expect(db.prepare('SELECT COUNT(*) AS count FROM authorization_codes WHERE request_id = ?').get(waiting.requestId)).toEqual({ count: 0 })
  })

  it('tells Democracy which browser session already voted, and clears it on reset', async () => {
    const { wallet, device } = await createWallet()
    const democracy = await openTab('democracy')
    const stranger = await openTab('democracy')
    const voted = async (tab: Tab) => (await tab.get('/polls').expect(200)).body.polls.map((poll: { voted: boolean }) => poll.voted)
    expect(await voted(democracy)).toEqual([false, false])

    await (await castVote(wallet, device, democracy)).complete().expect(201)
    expect(await voted(democracy)).toEqual([false, true])
    expect(await voted(stranger)).toEqual([false, false])
    expect((await api.get('/api/v1/democracy/polls').set('X-Origin-App', 'democracy')).body.polls[1].voted).toBe(false)

    const poll = (await democracy.get('/polls')).body.polls[1]
    const blocked = await democracy.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id })
    expect(blocked.status).toBe(409)
    expect(blocked.body.error.code).toBe('DUPLICATE_VOTE')

    democracy.adopt(await democracy.post('/admin/login', { username: 'demo-operator', password: adminPassword }).expect(200))
    const roundId = (await democracy.get('/polls')).body.id
    await democracy.post('/demo/reset', { roundId, confirm: true }).expect(201)
    expect(await voted(democracy)).toEqual([false, false])
  })

  it('gives every device its own vote', async () => {
    const phone = await createWallet('phone')
    const laptop = await createWallet('device')
    const democracy = await openTab('democracy')
    const otherBrowser = await openTab('democracy')
    await (await castVote(phone.wallet, phone.device, democracy, 'yes')).complete().expect(201)
    await (await castVote(laptop.wallet, laptop.device, otherBrowser, 'no')).complete().expect(201)
    const poll = (await democracy.get('/polls')).body.polls[1]
    expect(poll.options.map((option: { votes: number }) => option.votes)).toEqual([1, 1, 0])
  })

  it('needs a fresh user-verified assertion for each vote', async () => {
    const { wallet, device } = await createWallet()
    const democracy = await openTab('democracy')
    const poll = (await democracy.get('/polls')).body.polls[1]
    const created = (await democracy.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id })).body
    const options = (await wallet.post(`/verifications/${created.requestId}/options`)).body
    const refused = await wallet.post(`/verifications/${created.requestId}/authorize`, {
      challengeId: options.challengeId, response: device.authenticate(options.optionsJSON, { userVerified: false }),
    })
    expect(refused.body.error.code).toBe('WEBAUTHN_FAILED')
    expect(db.prepare('SELECT COUNT(*) AS count FROM authorization_codes').get()).toEqual({ count: 0 })
  })

  it('rejects a replayed ceremony and a ceremony signed by another device', async () => {
    const { wallet, device } = await createWallet()
    const democracy = await openTab('democracy')
    const poll = (await democracy.get('/polls')).body.polls[1]
    const created = (await democracy.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id })).body
    const options = (await wallet.post(`/verifications/${created.requestId}/options`)).body
    const proof = { challengeId: options.challengeId, response: device.authenticate(options.optionsJSON) }

    const stranger = newDevice()
    stranger.userHandle = device.userHandle
    const forged = await wallet.post(`/verifications/${created.requestId}/authorize`, {
      challengeId: options.challengeId, response: { ...stranger.authenticate(options.optionsJSON), id: device.id, rawId: device.id },
    })
    expect(forged.body.error.code).toBe('WEBAUTHN_FAILED')
    // The failed attempt consumed the challenge, so even the genuine proof cannot be replayed on it.
    expect((await wallet.post(`/verifications/${created.requestId}/authorize`, proof)).body.error.code).toBe('CHALLENGE_USED')
  })

  it('does not let another wallet use a challenge it was not issued', async () => {
    const owner = await createWallet()
    const other = await createWallet()
    const democracy = await openTab('democracy')
    const poll = (await democracy.get('/polls')).body.polls[1]
    const created = (await democracy.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id })).body
    const options = (await owner.wallet.post(`/verifications/${created.requestId}/options`)).body
    const refused = await other.wallet.post(`/verifications/${created.requestId}/authorize`, {
      challengeId: options.challengeId, response: other.device.authenticate(options.optionsJSON),
    })
    expect(refused.body.error.code).toBe('WEBAUTHN_FAILED')
  })

  it('keeps a declined request from producing a code', async () => {
    const { wallet, device } = await createWallet()
    const democracy = await openTab('democracy')
    const poll = (await democracy.get('/polls')).body.polls[1]
    const created = (await democracy.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id })).body
    const declined = await wallet.post(`/verifications/${created.requestId}/decline`).expect(200)
    expect(declined.body.redirectUrl).toContain('outcome=declined')
    expect((await wallet.post(`/verifications/${created.requestId}/options`)).body.error.code).toBe('REQUEST_CLOSED')
    expect(device.id).toBeTruthy()
  })

  it('expires a request that was not answered in time', async () => {
    const { wallet } = await createWallet()
    const democracy = await openTab('democracy')
    const poll = (await democracy.get('/polls')).body.polls[1]
    const created = (await democracy.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id })).body
    time += 181
    expect((await wallet.get(`/verifications/${created.requestId}`)).body.error.code).toBe('REQUEST_EXPIRED')
    expect((await democracy.get(`/verifications/${created.requestId}/result`)).body).toEqual({ status: 'expired', reason: null })
  })

  it('rejects a code that is redeemed too late or by another browser session', async () => {
    const { wallet, device } = await createWallet()
    const democracy = await openTab('democracy')
    const vote = await castVote(wallet, device, democracy)
    const stranger = await openTab('democracy')
    const foreign = await stranger.post('/votes/complete', { code: vote.params.get('code'), state: vote.params.get('state') })
    expect(foreign.body.error.code).toBe('CODE_INVALID')
    const wrongState = await democracy.post('/votes/complete', { code: vote.params.get('code'), state: 'A'.repeat(43) })
    expect(wrongState.body.error.code).toBe('STATE_MISMATCH')
    time += 61
    expect((await vote.complete()).body.error.code).toBe('CODE_EXPIRED')
  })

  it('refuses a vote when no authorization code is presented', async () => {
    const democracy = await openTab('democracy')
    expect((await democracy.post('/votes/complete', {})).body.error.code).toBe('AUTHORIZATION_REQUIRED')
  })

  it('has no authority, pass or enrollment endpoints', async () => {
    const wallet = await openTab('wallet')
    for (const path of ['/enrollments', '/status', '/passes']) {
      await wallet.get(path).expect(404)
    }
    await api.get('/api/v1/authority/session').set('X-Origin-App', 'authority').expect(404)
  })
})

// Adds `joining` to the wallet that `owner` is signed in to, the way two devices do it: the first device confirms with a
// fingerprint and gets a link, the second opens the link and makes its own passkey.
async function startLink(owner: { wallet: Tab; device: SoftwareAuthenticator }) {
  const confirm = (await owner.wallet.post('/devices/link/options').expect(200)).body
  const created = await owner.wallet.post('/devices/link', {
    challengeId: confirm.challengeId, response: owner.device.authenticate(confirm.optionsJSON),
  }).expect(201)
  const url = new URL(created.body.url)
  return { code: new URLSearchParams(url.hash.slice(1)).get('code')!, expiresAt: created.body.expiresAt as number, url }
}

async function joinWallet(code: string, joining = newDevice(), method: 'device' | 'phone' = 'device', registration = {}, userAgent = browsers.iphone) {
  const tab = await openTab('wallet', userAgent)
  const options = (await tab.post('/devices/join/options', { code, method }).expect(200)).body
  const verified = await tab.post('/devices/join/verify', {
    code, challengeId: options.challengeId, response: joining.register(options.optionsJSON, registration),
  }).expect(201)
  tab.adopt(verified)
  return { wallet: tab, device: joining, options: options.optionsJSON }
}

// A device whose passkey provider already synced this wallet's passkey (an iPhone on the same Apple account as the
// Mac) signs in with that passkey to join.
async function joinWithSyncedPasskey(code: string, synced: SoftwareAuthenticator, userAgent = browsers.iphone) {
  const tab = await openTab('wallet', userAgent)
  const join = (await tab.post('/devices/join/options', { code, method: 'device' }).expect(200)).body
  // The browser refuses a second passkey, because this device already holds one of the wallet's passkeys.
  expect(() => synced.register(join.optionsJSON)).toThrow(expect.objectContaining({ name: 'InvalidStateError' }))
  const login = (await tab.post('/devices/join/existing/options', { code }).expect(200)).body
  expect(login.optionsJSON.allowCredentials.map((entry: { id: string }) => entry.id)).toContain(synced.id)
  const joined = await tab.post('/devices/join/existing', {
    code, challengeId: login.challengeId, response: synced.authenticate(login.optionsJSON),
  })
  if (joined.status === 201) tab.adopt(joined)
  return { tab, joined }
}

describe('a passkey synced to several devices (Apple Passwords, Google Password Manager)', () => {
  it('lists the Mac and the iPhone as two devices of one wallet, sharing one passkey', async () => {
    const passkey = newDevice()
    const mac = await createWallet('device', passkey, { synced: true, aaguid: 'fbfc3007-154e-4ecc-8c0b-6e020557d7bd' }, browsers.mac)
    const { code } = await startLink(mac)
    const { tab: iphone, joined } = await joinWithSyncedPasskey(code, passkey)
    expect(joined.status).toBe(201)

    // The Mac made the link, so it learns which device used it. The iPhone made none.
    expect((await mac.wallet.get('/profile')).body.link).toMatchObject({ status: 'joined', joinedDevice: 'iPhone · Safari' })
    expect((await iphone.get('/profile')).body.link).toBeNull()
    for (const tab of [mac.wallet, iphone]) {
      const profile = (await tab.get('/profile').expect(200)).body
      expect(profile.devices).toBe(2)
      expect(profile.passkeys).toHaveLength(1)
      expect(profile.passkeys[0]).toMatchObject({ provider: 'Apple Passwords', synced: true })
      expect(profile.passkeys[0].usedOn.map((device: { label: string }) => device.label).sort()).toEqual(['Mac · Safari', 'iPhone · Safari'])
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM webauthn_credentials').get()).toEqual({ n: 1 })
    expect(db.prepare('SELECT joined_label, consumed_at IS NOT NULL AS used FROM device_links').get()).toEqual({ joined_label: 'iPhone · Safari', used: 1 })
  })

  it('shows a device that only signed in, even without a link', async () => {
    const passkey = newDevice()
    const mac = await createWallet('device', passkey, { synced: true }, browsers.mac)
    const android = await openTab('wallet', browsers.android)
    const login = (await android.post('/webauthn/login/options').expect(200)).body
    android.adopt(await android.post('/webauthn/login/verify', { challengeId: login.challengeId, response: passkey.authenticate(login.optionsJSON) }).expect(200))
    expect((await mac.wallet.get('/profile').expect(200)).body.devices).toBe(2)
  })

  it('records a device when it confirms a vote', async () => {
    const passkey = newDevice()
    const mac = await createWallet('device', passkey, {}, browsers.mac)
    const iphone = await openTab('wallet', browsers.iphone)
    const login = (await iphone.post('/webauthn/login/options').expect(200)).body
    iphone.adopt(await iphone.post('/webauthn/login/verify', { challengeId: login.challengeId, response: passkey.authenticate(login.optionsJSON) }).expect(200))
    const democracy = await openTab('democracy', browsers.iphone)
    time += 60
    await (await castVote(iphone, passkey, democracy)).complete().expect(201)
    const usedOn = (await mac.wallet.get('/profile').expect(200)).body.passkeys[0].usedOn
    expect(usedOn[0]).toEqual({ label: 'iPhone · Safari', lastSeenAt: time })
  })

  it('refuses to join with a passkey from a different wallet, and keeps the link for the right device', async () => {
    const mine = await createWallet('device', newDevice(), {}, browsers.mac)
    const someoneElse = await createWallet('device', newDevice(), {}, browsers.android)
    const { code } = await startLink(mine)
    const tab = await openTab('wallet', browsers.iphone)
    const login = (await tab.post('/devices/join/existing/options', { code }).expect(200)).body
    // The options name only this wallet's passkeys, so a browser would not even offer the other one.
    expect(login.optionsJSON.allowCredentials.map((entry: { id: string }) => entry.id)).toEqual([mine.device.id])
    const refused = await tab.post('/devices/join/existing', {
      code, challengeId: login.challengeId, response: someoneElse.device.authenticate(login.optionsJSON),
    })
    expect(refused.status).toBe(409)
    expect(refused.body.error.code).toBe('WALLET_MISMATCH')
    expect(db.prepare('SELECT consumed_at FROM device_links').get()).toEqual({ consumed_at: null })
    await joinWallet(code)
  })

  it('needs a user-verified sign-in, and a used or unknown link, to fail cleanly', async () => {
    const passkey = newDevice()
    const mac = await createWallet('device', passkey)
    const { code } = await startLink(mac)
    const tab = await openTab('wallet', browsers.iphone)
    const login = (await tab.post('/devices/join/existing/options', { code }).expect(200)).body
    const weak = await tab.post('/devices/join/existing', {
      code, challengeId: login.challengeId, response: passkey.authenticate(login.optionsJSON, { userVerified: false }),
    })
    expect(weak.body.error.code).toBe('WEBAUTHN_FAILED')

    await joinWithSyncedPasskey(code, passkey)
    const again = await openTab('wallet', browsers.android)
    expect((await again.post('/devices/join/existing/options', { code })).body.error.code).toBe('LINK_INVALID')
    // A plain sign-in challenge cannot be used to join, so the join is always tied to a link.
    const second = (await again.post('/webauthn/login/options').expect(200)).body
    const wrongPurpose = await again.post('/devices/join/existing', { code, challengeId: second.challengeId, response: passkey.authenticate(second.optionsJSON) })
    expect(wrongPurpose.body.error.code).toBe('WEBAUTHN_FAILED')
  })

  it('tells the new device whose wallet it is joining before anything is created', async () => {
    const mac = await createWallet('device', newDevice(), {}, browsers.mac)
    const { code, expiresAt } = await startLink(mac)
    const phone = await openTab('wallet', browsers.iphone)
    expect((await phone.post('/devices/link/preview', { code }).expect(200)).body).toEqual({ createdAt: time, devices: ['Mac · Safari'], expiresAt })
    expect((await phone.post('/devices/link/preview', { code: 'A'.repeat(22) })).body.error.code).toBe('LINK_INVALID')
    // Reading the preview does not spend the link.
    await joinWallet(code)
  })

  it('reports what happened to this session\'s link: open, joined by a named device, or closed', async () => {
    const passkey = newDevice()
    const mac = await createWallet('device', passkey)
    expect((await mac.wallet.get('/profile')).body.link).toBeNull()
    const first = await startLink(mac)
    expect((await mac.wallet.get('/profile')).body.link).toEqual({ expiresAt: first.expiresAt, status: 'open', joinedDevice: null })
    await joinWithSyncedPasskey(first.code, passkey)
    expect((await mac.wallet.get('/profile')).body.link).toEqual({ expiresAt: first.expiresAt, status: 'joined', joinedDevice: 'iPhone · Safari' })

    const second = await startLink(mac)
    await mac.wallet.post('/devices/link/cancel').expect(204)
    expect((await mac.wallet.get('/profile')).body.link).toEqual({ expiresAt: second.expiresAt, status: 'closed', joinedDevice: null })
    const third = await startLink(mac)
    time += 301
    expect((await mac.wallet.get('/profile')).body.link).toMatchObject({ expiresAt: third.expiresAt, status: 'expired' })
  })

  it('keeps one device\'s link out of another device\'s view, and cancel closes only its own', async () => {
    const passkey = newDevice()
    const mac = await createWallet('device', passkey, {}, browsers.mac)
    const other = await openTab('wallet', browsers.android)
    const login = (await other.post('/webauthn/login/options').expect(200)).body
    other.adopt(await other.post('/webauthn/login/verify', { challengeId: login.challengeId, response: passkey.authenticate(login.optionsJSON) }).expect(200))

    const macLink = await startLink(mac)
    expect((await other.get('/profile')).body.link).toBeNull()
    await other.post('/devices/link/cancel').expect(204)
    expect((await mac.wallet.get('/profile')).body.link.status).toBe('open')
    // A newer link from another device replaces it, and the Mac sees "closed", never "joined".
    const otherDevice = { wallet: other, device: passkey }
    await startLink(otherDevice)
    expect((await mac.wallet.get('/profile')).body.link).toEqual({ expiresAt: macLink.expiresAt, status: 'closed', joinedDevice: null })
  })

  it('names a passkey used from another authenticator (a phone over the QR code) as such, not after the browser', async () => {
    const passkey = newDevice()
    const wallet = await openTab('wallet', browsers.mac)
    const options = (await wallet.post('/webauthn/register/options', { method: 'phone' }).expect(200)).body
    wallet.adopt(await wallet.post('/webauthn/register/verify', {
      challengeId: options.challengeId, response: { ...passkey.register(options.optionsJSON), authenticatorAttachment: 'cross-platform' },
    }).expect(201))
    expect((await wallet.get('/profile')).body.passkeys[0].usedOn.map((device: { label: string }) => device.label)).toEqual(['Phone or security key'])
  })

  it('closes a link when it is cancelled', async () => {
    const mac = await createWallet()
    const { code } = await startLink(mac)
    await mac.wallet.post('/devices/link/cancel').expect(204)
    expect((await (await openTab('wallet', browsers.iphone)).post('/devices/join/options', { code, method: 'device' })).body.error.code).toBe('LINK_INVALID')
  })

  it('closes a link when the person signs out on the device that made it', async () => {
    const mac = await createWallet()
    const { code } = await startLink(mac)
    await mac.wallet.post('/session/logout').expect(204)
    expect((await (await openTab('wallet', browsers.iphone)).post('/devices/join/options', { code, method: 'device' })).body.error.code).toBe('LINK_INVALID')
  })

  it('names common devices from their browser', async () => {
    const { deviceLabel } = await import('@origin/shared')
    expect(deviceLabel(browsers.mac)).toBe('Mac · Safari')
    expect(deviceLabel(browsers.iphone)).toBe('iPhone · Safari')
    expect(deviceLabel(browsers.android)).toBe('Android phone · Chrome')
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0')).toBe('Windows PC · Edge')
    expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1')).toBe('iPhone · Chrome')
    expect(deviceLabel(undefined)).toBe('Device')
  })
})

describe('one wallet on several devices', () => {
  it('lets a second device join the wallet, which then has two passkeys and the same account', async () => {
    const mac = await createWallet()
    const { code, url } = await startLink(mac)
    expect(url.origin).toBe(config.origins.wallet)
    expect(url.pathname).toBe('/link')
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/)

    const phone = await joinWallet(code)
    expect(phone.options.user.id).toBe(mac.options.user.id)
    expect(phone.options.user.name).toBe(mac.options.user.name)
    const profile = (await phone.wallet.get('/profile').expect(200)).body
    expect(profile.passkeys).toHaveLength(2)
    expect(profile.devices).toBe(2)
    expect((await mac.wallet.get('/profile').expect(200)).body.devices).toBe(2)
    expect(db.prepare('SELECT COUNT(*) AS count FROM users').get()).toEqual({ count: 1 })
    expect(db.prepare('SELECT COUNT(DISTINCT user_id) AS count FROM webauthn_credentials').get()).toEqual({ count: 1 })
  })

  it('gives both devices one vote between them, whichever device votes first', async () => {
    const mac = await createWallet()
    const phone = await joinWallet((await startLink(mac)).code)
    const democracy = await openTab('democracy')
    const otherBrowser = await openTab('democracy')

    await (await castVote(phone.wallet, phone.device, democracy, 'no')).complete().expect(201)

    const poll = (await otherBrowser.get('/polls')).body.polls[1]
    const request = (await otherBrowser.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id }).expect(201)).body
    expect((await mac.wallet.get(`/verifications/${request.requestId}`).expect(200)).body.previousChoice).toBe('No')
    expect((await mac.wallet.post(`/verifications/${request.requestId}/options`)).body.error.code).toBe('DUPLICATE_VOTE')
    expect(db.prepare('SELECT COUNT(*) AS count FROM protected_votes').get()).toEqual({ count: 1 })
  })

  it('lets either device confirm a vote, and lets the first device vote when the phone has not', async () => {
    const mac = await createWallet()
    const phone = await joinWallet((await startLink(mac)).code)
    const democracy = await openTab('democracy')
    const created = (await democracy.post('/verifications', {
      pollId: (await democracy.get('/polls')).body.polls[1].id, optionId: (await democracy.get('/polls')).body.polls[1].options[2].id,
    }).expect(201)).body
    const options = (await phone.wallet.post(`/verifications/${created.requestId}/options`).expect(200)).body
    expect(options.optionsJSON.allowCredentials.map((entry: { id: string }) => entry.id).sort()).toEqual([mac.device.id, phone.device.id].sort())

    // The Mac's passkey signs a challenge that was issued while the phone was signed in: same wallet, so it is accepted.
    const authorized = await phone.wallet.post(`/verifications/${created.requestId}/authorize`, {
      challengeId: options.challengeId, response: mac.device.authenticate(options.optionsJSON),
    }).expect(200)
    const params = new URLSearchParams(new URL(authorized.body.redirectUrl).hash.slice(1))
    await democracy.post('/votes/complete', { code: params.get('code'), state: params.get('state') }).expect(201)
    expect(db.prepare('SELECT credential_id FROM authorization_codes WHERE request_id = ?').get(created.requestId)).toEqual({ credential_id: mac.device.id })
  })

  it('signs in with either device', async () => {
    const mac = await createWallet()
    const phone = await joinWallet((await startLink(mac)).code)
    for (const device of [mac.device, phone.device]) {
      const tab = await openTab('wallet')
      const options = (await tab.post('/webauthn/login/options').expect(200)).body
      tab.adopt(await tab.post('/webauthn/login/verify', { challengeId: options.challengeId, response: device.authenticate(options.optionsJSON) }).expect(200))
      expect((await tab.get('/profile').expect(200)).body.passkeys).toHaveLength(2)
    }
  })

  it('signs the new device straight in as the wallet', async () => {
    const mac = await createWallet()
    const phone = await joinWallet((await startLink(mac)).code, newDevice(), 'phone')
    expect((await phone.wallet.get('/profile').expect(200)).body.createdAt).toBe(time)
    expect(phone.options.authenticatorSelection).toMatchObject({ authenticatorAttachment: 'cross-platform', userVerification: 'required' })
  })

  describe('the link', () => {
    it('is only handed out after a fresh fingerprint check on a signed-in device', async () => {
      const anonymous = await openTab('wallet')
      await anonymous.post('/devices/link/options').expect(403)

      const mac = await createWallet()
      const confirm = (await mac.wallet.post('/devices/link/options').expect(200)).body
      const refused = await mac.wallet.post('/devices/link', {
        challengeId: confirm.challengeId, response: mac.device.authenticate(confirm.optionsJSON, { userVerified: false }),
      })
      expect(refused.body.error.code).toBe('WEBAUTHN_FAILED')
      expect(db.prepare('SELECT COUNT(*) AS count FROM device_links').get()).toEqual({ count: 0 })
    })

    it('cannot be confirmed by another wallet, or with a login challenge', async () => {
      const mac = await createWallet()
      const stranger = await createWallet()
      const confirm = (await mac.wallet.post('/devices/link/options').expect(200)).body
      const hijack = await mac.wallet.post('/devices/link', {
        challengeId: confirm.challengeId, response: stranger.device.authenticate(confirm.optionsJSON),
      })
      expect(hijack.body.error.code).toBe('WEBAUTHN_FAILED')

      // A challenge issued to confirm a vote cannot be reused to mint a link.
      const democracy = await openTab('democracy')
      const poll = (await democracy.get('/polls')).body.polls[1]
      const request = (await democracy.post('/verifications', { pollId: poll.id, optionId: poll.options[0].id }).expect(201)).body
      const consent = (await mac.wallet.post(`/verifications/${request.requestId}/options`).expect(200)).body
      const wrongPurpose = await mac.wallet.post('/devices/link', {
        challengeId: consent.challengeId, response: mac.device.authenticate(consent.optionsJSON),
      })
      expect(wrongPurpose.body.error.code).toBe('WEBAUTHN_FAILED')
      expect(db.prepare('SELECT COUNT(*) AS count FROM device_links').get()).toEqual({ count: 0 })
    })

    it('works once, and a used link looks the same as an unknown one', async () => {
      const mac = await createWallet()
      const { code } = await startLink(mac)
      await joinWallet(code)
      const again = await openTab('wallet')
      const used = await again.post('/devices/join/options', { code, method: 'device' })
      const unknown = await again.post('/devices/join/options', { code: 'A'.repeat(21) + 'A', method: 'device' })
      expect(used.status).toBe(404)
      expect(used.body.error.code).toBe('LINK_INVALID')
      expect(unknown.status).toBe(404)
      expect(unknown.body.error.message).toBe(used.body.error.message)
      await again.post('/devices/join/options', { code: 'short', method: 'device' }).expect(400)
    })

    it('expires after five minutes', async () => {
      const mac = await createWallet()
      const { code, expiresAt } = await startLink(mac)
      expect(expiresAt).toBe(time + 300)
      time += 301
      const late = await (await openTab('wallet')).post('/devices/join/options', { code, method: 'device' })
      expect(late.status).toBe(410)
      expect(late.body.error.code).toBe('LINK_EXPIRED')
    })

    it('is replaced by a newer link', async () => {
      const mac = await createWallet()
      const first = await startLink(mac)
      const second = await startLink(mac)
      expect((await (await openTab('wallet')).post('/devices/join/options', { code: first.code, method: 'device' })).body.error.code).toBe('LINK_INVALID')
      await joinWallet(second.code)
    })

    it('is stored only as a digest', async () => {
      const mac = await createWallet()
      const { code } = await startLink(mac)
      const rows = db.prepare('SELECT code_hash FROM device_links').all() as { code_hash: Buffer }[]
      expect(rows).toHaveLength(1)
      expect(rows[0].code_hash.toString('base64url')).not.toBe(code)
      expect(rows[0].code_hash).toHaveLength(32)
    })

    it('does not work from a browser that is already signed in to a wallet', async () => {
      const mac = await createWallet()
      const { code } = await startLink(mac)
      const other = await createWallet()
      await other.wallet.post('/devices/join/options', { code, method: 'device' }).expect(403)
    })
  })

  describe('adding a device safely', () => {
    it('refuses a device that is already in the wallet', async () => {
      const mac = await createWallet()
      const { code } = await startLink(mac)
      const tab = await openTab('wallet')
      const options = (await tab.post('/devices/join/options', { code, method: 'device' }).expect(200)).body
      expect(options.optionsJSON.excludeCredentials.map((entry: { id: string }) => entry.id)).toContain(mac.device.id)
      expect(() => mac.device.register(options.optionsJSON)).toThrow(expect.objectContaining({ name: 'InvalidStateError' }))

      // A script that skips the browser is still stopped by the server, and the link survives for a real new device.
      const sneaky = await tab.post('/devices/join/verify', {
        code, challengeId: options.challengeId, response: mac.device.register(options.optionsJSON, { ignoreExclusions: true }),
      })
      expect(sneaky.body.error.code).toBe('CREDENTIAL_EXISTS')
      await joinWallet(code)
      expect(db.prepare('SELECT COUNT(*) AS count FROM webauthn_credentials').get()).toEqual({ count: 2 })
    })

    it('does not spend the link when the new passkey fails verification, so the person can try again', async () => {
      const mac = await createWallet()
      const { code } = await startLink(mac)
      const tab = await openTab('wallet')
      const options = (await tab.post('/devices/join/options', { code, method: 'device' }).expect(200)).body
      const weak = await tab.post('/devices/join/verify', {
        code, challengeId: options.challengeId, response: newDevice().register(options.optionsJSON, { userVerified: false }),
      })
      expect(weak.body.error.code).toBe('WEBAUTHN_FAILED')
      expect(db.prepare('SELECT COUNT(*) AS count FROM webauthn_credentials').get()).toEqual({ count: 1 })
      await joinWallet(code)
    })

    it('needs the challenge that was issued for that link', async () => {
      const first = await createWallet()
      const second = await createWallet()
      const link = await startLink(first)
      const otherLink = await startLink(second)
      const tab = await openTab('wallet')
      const options = (await tab.post('/devices/join/options', { code: link.code, method: 'device' }).expect(200)).body
      const swapped = await tab.post('/devices/join/verify', {
        code: otherLink.code, challengeId: options.challengeId, response: newDevice().register(options.optionsJSON),
      })
      expect(swapped.body.error.code).toBe('WEBAUTHN_FAILED')
      expect(db.prepare('SELECT COUNT(*) AS count FROM webauthn_credentials').get()).toEqual({ count: 2 })
    })

    it('refuses a registration challenge on the join route', async () => {
      const mac = await createWallet()
      const { code } = await startLink(mac)
      const tab = await openTab('wallet')
      const registration = (await tab.post('/webauthn/register/options', { method: 'device' }).expect(200)).body
      const refused = await tab.post('/devices/join/verify', {
        code, challengeId: registration.challengeId, response: newDevice().register(registration.optionsJSON),
      })
      expect(refused.body.error.code).toBe('WEBAUTHN_FAILED')
    })

    it('stops at eight devices', async () => {
      const mac = await createWallet()
      const userId = (db.prepare('SELECT user_id FROM webauthn_credentials').get() as { user_id: string }).user_id
      const insert = db.prepare("INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, created_at) VALUES (?, ?, x'00', 0, '[]', ?)")
      for (let index = 0; index < 7; index++) insert.run(`extra${index}`, userId, time + index)
      const confirm = (await mac.wallet.post('/devices/link/options').expect(200)).body
      const full = await mac.wallet.post('/devices/link', { challengeId: confirm.challengeId, response: mac.device.authenticate(confirm.optionsJSON) })
      expect(full.status).toBe(409)
      expect(full.body.error.code).toBe('DEVICE_LIMIT')
      expect(db.prepare('SELECT COUNT(*) AS count FROM device_links').get()).toEqual({ count: 0 })
    })
  })
})

describe('operator controls', () => {
  it('signs an operator in and lets them reset the round so a wallet can vote again', async () => {
    const { wallet, device } = await createWallet()
    const democracy = await openTab('democracy')
    await (await castVote(wallet, device, democracy)).complete().expect(201)

    await democracy.post('/admin/login', { username: 'demo-operator', password: 'wrong-password-123' }).expect(401)
    democracy.adopt(await democracy.post('/admin/login', { username: 'demo-operator', password: adminPassword }).expect(200))
    const roundId = (await democracy.get('/polls')).body.id
    const reset = (await democracy.post('/demo/reset', { roundId, confirm: true }).expect(201)).body
    expect(reset.roundId).not.toBe(roundId)

    await (await castVote(wallet, device, democracy)).complete().expect(201)
  })

  it('keeps wallets and visitors out of the operator controls', async () => {
    const { wallet } = await createWallet()
    const democracy = await openTab('democracy')
    const roundId = (await democracy.get('/polls')).body.id
    await democracy.post('/demo/reset', { roundId, confirm: true }).expect(403)
    await wallet.post('/admin/login', { username: 'demo-operator', password: adminPassword }).expect(404)
  })
})
