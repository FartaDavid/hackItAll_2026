import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup } from '../server/src/platform/cleanup.js'
import { migrate, openDatabase, seedLocal } from '../server/src/platform/database.js'
import type { Database } from '../server/src/platform/database.js'

const now = 1_800_000_000
const day = 86_400
let db: Database
let poll: string
let option: string

const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n

function session(id: string, app: 'wallet' | 'democracy', expiresAt: number, userId: string | null = null) {
  db.prepare("INSERT INTO sessions (id, token_hash, csrf_token, app, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, randomBytes(32), randomBytes(32), app, userId, expiresAt - 28800, expiresAt - 28800, expiresAt)
}
function request(id: string, sessionId: string, expiresAt: number, status = 'pending') {
  db.prepare(`
    INSERT INTO verification_requests (id, democracy_session_id, poll_id, option_id, poll_mode, audience, callback_uri, state, status, created_at, expires_at, resolved_at)
    VALUES (?, ?, ?, ?, 'protected', 'a', 'http://x', ?, ?, ?, ?, ?)
  `).run(id, sessionId, poll, option, id, status, expiresAt - 180, expiresAt, status === 'pending' ? null : expiresAt)
}

beforeEach(() => {
  db = openDatabase(':memory:')
  migrate(db)
  seedLocal(db, randomBytes(32), now)
  poll = (db.prepare("SELECT id FROM polls WHERE mode = 'protected'").get() as { id: string }).id
  option = (db.prepare('SELECT id FROM poll_options WHERE poll_id = ? LIMIT 1').get(poll) as { id: string }).id
})
afterEach(() => db.close())

describe('cleanup', () => {
  it('removes expired visitor sessions, challenges, requests and codes, and keeps what is recent', async () => {
    session('old_dem', 'democracy', now - 2 * day)
    session('new_dem', 'democracy', now + 3600)
    session('old_anon', 'wallet', now - 3 * day)
    request('old_req', 'old_dem', now - 2 * day, 'accepted')
    request('new_req', 'new_dem', now + 60)
    db.prepare("INSERT INTO webauthn_challenges (id, session_id, purpose, challenge, created_at, expires_at) VALUES ('old_ch', 'old_anon', 'login', 'c1', ?, ?)")
      .run(now - 3 * day, now - 3 * day + 120)
    db.prepare("INSERT INTO webauthn_challenges (id, session_id, purpose, challenge, created_at, expires_at) VALUES ('new_ch', 'new_dem', 'login', 'c2', ?, ?)")
      .run(now - 10, now + 110)

    const removed = await cleanup(db, () => now)
    expect(removed).toMatchObject({ challenges: 1, requests: 1, sessions: 2 })
    expect(db.prepare('SELECT id FROM sessions ORDER BY id').all()).toEqual([{ id: 'new_dem' }])
    expect(db.prepare('SELECT id FROM verification_requests').all()).toEqual([{ id: 'new_req' }])
    expect(db.prepare('SELECT id FROM webauthn_challenges').all()).toEqual([{ id: 'new_ch' }])
  })

  it('waits for a day after expiry, so receipts and replay checks still work', async () => {
    session('recent', 'democracy', now - 3600)
    request('recent_req', 'recent', now - 3600, 'accepted')
    await cleanup(db, () => now)
    expect(count('sessions')).toBe(1)
    expect(count('verification_requests')).toBe(1)
  })

  it('never touches wallets, passkeys or votes, and keeps a session that a visitor ballot points at', async () => {
    db.prepare('INSERT INTO users (id, holder_sub, webauthn_user_handle, created_at) VALUES (?, ?, ?, ?)').run('u1', 'h1', randomBytes(32), now - 30 * day)
    db.prepare("INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, created_at) VALUES ('c1', 'u1', ?, 0, '[]', ?)")
      .run(randomBytes(77), now - 30 * day)
    db.prepare("INSERT INTO protected_votes (id, poll_id, option_id, poll_mode, voter_key, created_at) VALUES ('v1', ?, ?, 'protected', ?, ?)")
      .run(poll, option, randomBytes(32), now - 30 * day)
    session('old_wallet', 'wallet', now - 30 * day, 'u1')
    const unprotected = db.prepare("SELECT id FROM polls WHERE mode = 'unprotected'").get() as { id: string }
    const unprotectedOption = db.prepare('SELECT id FROM poll_options WHERE poll_id = ? LIMIT 1').get(unprotected.id) as { id: string }
    session('ballot_session', 'democracy', now - 30 * day)
    db.prepare("INSERT INTO unprotected_votes (id, poll_id, option_id, poll_mode, source, session_id, submission_id, created_at) VALUES ('uv', ?, ?, 'unprotected', 'visitor', 'ballot_session', 's1', ?)")
      .run(unprotected.id, unprotectedOption.id, now - 30 * day)

    await cleanup(db, () => now)
    expect([count('users'), count('webauthn_credentials'), count('protected_votes'), count('unprotected_votes')]).toEqual([1, 1, 1, 1])
    expect(db.prepare('SELECT id FROM sessions').all()).toEqual([{ id: 'ballot_session' }])
    expect(db.pragma('foreign_key_check')).toEqual([])
  })

  it('works through a large backlog in small batches', async () => {
    const insert = db.prepare("INSERT INTO sessions (id, token_hash, csrf_token, app, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, 'wallet', ?, ?, ?)")
    db.transaction(() => { for (let i = 0; i < 12_000; i++) insert.run(`s${i}`, randomBytes(32), randomBytes(32), now - 5 * day, now - 5 * day, now - 4 * day) })()
    expect((await cleanup(db, () => now)).sessions).toBe(12_000)
    expect(count('sessions')).toBe(0)
  })

  it('removes device links a day after they expire, and keeps the passkeys and devices they added', async () => {
    db.prepare('INSERT INTO users (id, holder_sub, webauthn_user_handle, created_at) VALUES (?, ?, ?, ?)').run('u1', 'h1', randomBytes(32), now - 30 * day)
    db.prepare("INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, created_at) VALUES ('c1', 'u1', ?, 0, '[]', ?)")
      .run(randomBytes(77), now - 30 * day)
    db.prepare("INSERT INTO credential_devices (credential_id, label, first_seen_at, last_seen_at) VALUES ('c1', 'iPhone · Safari', ?, ?)").run(now - 30 * day, now - 30 * day)
    const link = db.prepare('INSERT INTO device_links (id, user_id, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    link.run('old', 'u1', randomBytes(32), now - 3 * day, now - 3 * day + 300)
    link.run('new', 'u1', randomBytes(32), now - 60, now + 240)
    expect((await cleanup(db, () => now)).links).toBe(1)
    expect(db.prepare('SELECT id FROM device_links').all()).toEqual([{ id: 'new' }])
    expect([count('webauthn_credentials'), count('credential_devices')]).toEqual([1, 1])
  })

  it('lets other work run between batches', async () => {
    const insert = db.prepare("INSERT INTO sessions (id, token_hash, csrf_token, app, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, 'wallet', ?, ?, ?)")
    db.transaction(() => { for (let i = 0; i < 6_000; i++) insert.run(`s${i}`, randomBytes(32), randomBytes(32), now - 5 * day, now - 5 * day, now - 4 * day) })()
    let ranInBetween = false
    const running = cleanup(db, () => now)
    setImmediate(() => { ranInBetween = count('sessions') > 0 })
    await running
    expect(ranInBetween).toBe(true)
    expect(count('sessions')).toBe(0)
  })

  it('removes audit events after a week', async () => {
    db.prepare("INSERT INTO audit_events (id, event, target_kind, outcome, created_at) VALUES ('old', 'demo.reset', 'round', 'ok', ?)").run(now - 8 * day)
    db.prepare("INSERT INTO audit_events (id, event, target_kind, outcome, created_at) VALUES ('new', 'demo.reset', 'round', 'ok', ?)").run(now - 2 * day)
    expect((await cleanup(db, () => now)).audit).toBe(1)
    expect(db.prepare('SELECT id FROM audit_events').all()).toEqual([{ id: 'new' }])
  })
})
