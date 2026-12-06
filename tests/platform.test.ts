import { randomBytes } from 'node:crypto'
import supertest from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { apiPrefix, appNames, localOrigin } from '@origin/shared'
import type { AppName } from '@origin/shared'
import type { Response } from 'express'
import { createApp } from '../server/src/platform/app.js'
import { readConfig } from '../server/src/platform/config.js'
import { assertVoterKey, migrate, openDatabase, seedLocal } from '../server/src/platform/database.js'
import type { Database } from '../server/src/platform/database.js'
import { hashAdminPassword, verifyAdminPassword } from '../server/src/platform/passwords.js'
import { createSessions, requireAccess } from '../server/src/platform/sessions.js'

let db: Database
let api: ReturnType<typeof supertest>
let time: number
const key = randomBytes(32)

beforeEach(() => {
  time = 1796486400
  db = openDatabase(':memory:')
  migrate(db)
  const config = readConfig({ NODE_ENV: 'test', VOTER_HMAC_KEY: key.toString('base64url') })
  api = supertest(createApp({ db, config, now: () => time }))
})
afterEach(() => db.close())

async function open(app: AppName) {
  const response = await api.get(`${apiPrefix(app)}/session`).set('X-Origin-App', app).expect(200)
  const cookie = (response.headers['set-cookie'] as unknown as string[])[0]
  return { cookie: cookie.split(';')[0], csrf: response.body.csrfToken, rawCookie: cookie }
}
function logout(app: AppName, cookie: string, csrf: string, origin = localOrigin(app)) {
  return api.post(`${apiPrefix(app)}/session/logout`).set({
    'X-Origin-App': app, Origin: origin, Cookie: cookie, 'X-CSRF-Token': csrf,
  }).send({})
}

describe('database and credentials', () => {
  it('seeds repeatably and verifies keys against the existing round', () => {
    seedLocal(db, key, time)
    const tables = ['demo_rounds', 'polls', 'poll_options'] as const
    const snapshot = () => tables.map(table => db.prepare(`SELECT * FROM ${table}`).all())
    const before = snapshot()
    migrate(db)
    seedLocal(db, key, time + 30)
    expect(snapshot()).toEqual(before)
    expect(before.map(rows => rows.length)).toEqual([1, 2, 6])
    expect(() => assertVoterKey(db, randomBytes(32))).toThrow('does not match')
    expect(db.pragma('foreign_key_check')).toEqual([])
  })

  it('enforces mode, foreign key, and one-active-round constraints', () => {
    seedLocal(db, key, time)
    expect(() => db.prepare('INSERT INTO demo_rounds VALUES (?, ?, NULL, ?)').run('extra', time, key))
      .toThrow(/UNIQUE/)
    const poll = db.prepare("SELECT id FROM polls WHERE mode = 'unprotected'").get() as { id: string }
    const option = db.prepare('SELECT id FROM poll_options WHERE poll_id = ? LIMIT 1').get(poll.id) as { id: string }
    expect(() => db.prepare("INSERT INTO protected_votes VALUES (?, ?, ?, 'protected', ?, ?)")
      .run('vote_1', poll.id, option.id, key, time)).toThrow(/FOREIGN KEY/)
  })

  it('verifies provisioned admin credentials with a salted verifier', async () => {
    const password = 'example-password-for-test'
    const verifier = await hashAdminPassword(password)
    expect(verifier).not.toContain(password)
    await expect(verifyAdminPassword(password, verifier)).resolves.toBe('valid')
    await expect(verifyAdminPassword('different-test-password', verifier)).resolves.toBe('invalid')
    await expect(verifyAdminPassword(password)).resolves.toBe('invalid')
  })
})

describe('live platform', () => {
  it.each(appNames)('creates, resumes, and revokes an app-scoped %s session', async app => {
    const session = await open(app)
    expect(session.rawCookie).toContain(`origin-${app}=`)
    expect(session.rawCookie).toMatch(/HttpOnly; SameSite=Lax/)
    expect(session.rawCookie).not.toContain('Domain=')
    const resumed = await api.get(`${apiPrefix(app)}/session`).set({ 'X-Origin-App': app, Cookie: session.cookie }).expect(200)
    expect(resumed.body).toEqual({ principal: 'anonymous', csrfToken: session.csrf })
    expect(resumed.headers['set-cookie']).toBeUndefined()
    await logout(app, session.cookie, session.csrf).expect(204)
    await logout(app, session.cookie, session.csrf).expect(401)
  })

  it('rejects origin and CSRF mismatches without revoking the current session', async () => {
    const wallet = await open('wallet')
    await logout('wallet', wallet.cookie, wallet.csrf, localOrigin('democracy')).expect(403)
      .expect(res => expect(res.body.error.code).toBe('ORIGIN_DENIED'))
    await logout('wallet', wallet.cookie, 'A'.repeat(43)).expect(403)
      .expect(res => expect(res.body.error.code).toBe('CSRF_FAILED'))
    await logout('wallet', wallet.cookie, wallet.csrf).expect(204)
  })

  it('rejects even a renamed cookie across applications and invalid proxy scopes', async () => {
    const wallet = await open('wallet')
    await logout('democracy', wallet.cookie.replace('origin-wallet=', 'origin-democracy='), wallet.csrf).expect(401)
    await api.get('/api/v1/wallet/session').set('X-Origin-App', 'democracy').expect(403)
    await api.get('/api/v1/authority/session').set('X-Origin-App', 'authority').expect(404)
  })

  it('expires idle and absolute sessions', async () => {
    const wallet = await open('wallet')
    time += 30 * 60
    await logout('wallet', wallet.cookie, wallet.csrf).expect(401)
    const fresh = await open('wallet')
    db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE revoked_at IS NULL').run(time, time + 2)
    time += 2
    await logout('wallet', fresh.cookie, fresh.csrf).expect(401)
  })

  it('returns JSON for oversized bodies, invalid input, and unknown routes', async () => {
    const wallet = await open('wallet')
    const headers = { 'X-Origin-App': 'wallet', Origin: localOrigin('wallet'), Cookie: wallet.cookie, 'X-CSRF-Token': wallet.csrf }
    await api.post('/api/v1/wallet/session/logout').set(headers).send({ extra: true }).expect(400)
    await api.post('/api/v1/wallet/session/logout').set(headers).send({ extra: 'A'.repeat(64 * 1024) }).expect(400)
    await api.get('/api/v1/wallet/not-a-route').set(headers).expect(404).expect(res => {
      expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', requestId: expect.any(String) })
    })
  })

  it('rotates anonymous sessions and rechecks administrator scope', async () => {
    const anonymous = await open('democracy')
    db.prepare(`
      INSERT INTO admins (id, username, password_verifier, role, created_at)
      VALUES ('admin_1', 'demo-admin', 'fixture-verifier', 'admin', ?)
    `).run(time)
    const config = readConfig({ NODE_ENV: 'test', VOTER_HMAC_KEY: key.toString('base64url') })
    const sessions = createSessions(db, config, () => time)
    const row = db.prepare("SELECT id, csrf_token FROM sessions WHERE app = 'democracy'").get() as
      { id: string; csrf_token: Buffer }
    const rotated = sessions.rotate('democracy', {
      id: row.id, csrfToken: row.csrf_token, principal: 'anonymous', userId: null, adminId: null,
    }, { adminId: 'admin_1' })
    let token: string | undefined
    const response = { cookie: (name: string, value: string) => { token = `${name}=${value}` } } as Response
    sessions.setCookie('democracy', response, rotated.token)
    expect(rotated.view.principal).toBe('admin')
    expect(rotated.view.csrfToken).not.toBe(anonymous.csrf)
    await logout('democracy', anonymous.cookie, anonymous.csrf).expect(401)
    await api.get('/api/v1/democracy/session').set({ 'X-Origin-App': 'democracy', Cookie: token! })
      .expect(200).expect(res => expect(res.body.principal).toBe('admin'))
    db.prepare("UPDATE admins SET disabled_at = ? WHERE id = 'admin_1'").run(time)
    await logout('democracy', token!, rotated.view.csrfToken).expect(401)
  })

  it('enforces principal requirements for feature routers', () => {
    const session = { id: 'sess_1', userId: null, adminId: null, csrfToken: Buffer.alloc(32) }
    expect(() => requireAccess('operator+', { ...session, principal: 'anonymous' })).toThrow(/cannot perform/)
    expect(() => requireAccess('operator+', { ...session, principal: 'wallet' })).toThrow(/cannot perform/)
    expect(() => requireAccess('wallet', { ...session, principal: 'operator' })).toThrow(/cannot perform/)
    expect(() => requireAccess('operator+', { ...session, principal: 'operator' })).not.toThrow()
    expect(() => requireAccess('operator+', { ...session, principal: 'admin' })).not.toThrow()
    expect(() => requireAccess('operator+')).toThrow(/Start a session/)
  })
})
