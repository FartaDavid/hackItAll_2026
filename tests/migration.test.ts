import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRound, migrate, openDatabase } from '../server/src/platform/database.js'
import type { Database } from '../server/src/platform/database.js'

let directory: string
let path: string
let db: Database

// A database as the Authority-era build left it: migration 001 applied, with people, passes and votes in it.
function seedAuthorityEra(db: Database) {
  db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY) STRICT')
  db.exec(readFileSync(new URL('../server/migrations/001_initial.sql', import.meta.url), 'utf8'))
  db.prepare("INSERT INTO schema_migrations (name) VALUES ('001_initial.sql')").run()
  const time = 1796486400
  const round = createRound(db, randomBytes(32), time)
  const poll = db.prepare("SELECT id FROM polls WHERE mode = 'protected'").get() as { id: string }
  const option = db.prepare('SELECT id FROM poll_options WHERE poll_id = ? LIMIT 1').get(poll.id) as { id: string }

  db.prepare("INSERT INTO admins VALUES ('admin_1', 'demo-admin', 'verifier', 'admin', ?, NULL)").run(time)
  for (const id of ['user_1', 'user_2']) {
    db.prepare('INSERT INTO users VALUES (?, ?, ?, ?)').run(id, `holder_${id}`, randomBytes(32), time)
    db.prepare("INSERT INTO webauthn_credentials VALUES (?, ?, ?, 0, '[\"internal\"]', ?)").run(`cred_${id}`, id, randomBytes(77), time)
  }
  db.prepare("INSERT INTO demo_participant_roster VALUES ('seat_1', 'JURY-01', 'Jury seat 01', ?)").run(time)
  db.prepare("INSERT INTO enrollment_requests VALUES ('en_1', 'user_1', 'cred_user_1', ?, 'approved', ?, ?, ?, 'admin_1', NULL)")
    .run(randomBytes(32), time, time + 600, time + 5)
  db.prepare("INSERT INTO human_passes VALUES ('pass_1', 'user_1', 'cred_user_1', 'seat_1', 'en_1', 'a.b.c', 'k', ?, ?, NULL, NULL, NULL)")
    .run(time, time + 1000)

  db.prepare("INSERT INTO sessions VALUES ('s_dem', ?, ?, 'democracy', NULL, NULL, ?, ?, ?, NULL)").run(randomBytes(32), randomBytes(32), time, time, time + 9999)
  db.prepare("INSERT INTO sessions VALUES ('s_auth', ?, ?, 'authority', NULL, 'admin_1', ?, ?, ?, NULL)").run(randomBytes(32), randomBytes(32), time, time, time + 9999)
  const request = db.prepare(`
    INSERT INTO verification_requests (id, democracy_session_id, poll_id, option_id, poll_mode, audience, callback_uri, state, status, terminal_code, created_at, expires_at, resolved_at)
    VALUES (?, 's_dem', ?, ?, 'protected', 'origin-democracy', 'http://x', ?, ?, NULL, ?, ?, ?)
  `)
  request.run('vr_done', poll.id, option.id, 'state_done', 'accepted', time, time + 180, time + 10)
  request.run('vr_live', poll.id, option.id, 'state_live', 'authorized', time, time + 180, null)
  request.run('vr_wait', poll.id, option.id, 'state_wait', 'pending', time, time + 180, null)
  // A vote the Authority era rejected because the Human Pass had been revoked.
  db.prepare(`
    INSERT INTO verification_requests (id, democracy_session_id, poll_id, option_id, poll_mode, audience, callback_uri, state, status, terminal_code, created_at, expires_at, resolved_at)
    VALUES ('vr_revoked', 's_dem', ?, ?, 'protected', 'origin-democracy', 'http://x', 'state_revoked', 'rejected', 'PASS_REVOKED', ?, ?, ?)
  `).run(poll.id, option.id, time, time + 180, time + 5)
  db.prepare("INSERT INTO vote_counters (poll_id, outcome, count) VALUES (?, 'PASS_REVOKED', 2), (?, 'PASS_EXPIRED', 1), (?, 'AUTHORIZATION_REQUIRED', 4)")
    .run(poll.id, poll.id, poll.id)
  const code = db.prepare('INSERT INTO authorization_codes VALUES (?, ?, ?, ?, ?, ?)')
  code.run('vr_done', randomBytes(32), 'pass_1', time, time + 60, time + 10)
  code.run('vr_live', randomBytes(32), 'pass_1', time, time + 60, null)
  db.prepare("INSERT INTO protected_votes VALUES ('v_1', ?, ?, 'protected', ?, ?)").run(poll.id, option.id, randomBytes(32), time)
  const audit = db.prepare("INSERT INTO audit_events VALUES (?, 'admin_1', ?, 'x', NULL, 'ok', ?)")
  audit.run('a1', 'admin.login', time)
  audit.run('a2', 'enrollment.approved', time)
  audit.run('a3', 'demo.reset', time)
  return { round, poll: poll.id }
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'origin-migration-'))
  path = join(directory, 'origin.sqlite')
  db = openDatabase(path)
})
afterEach(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

describe('002_remove_authority', () => {
  it('keeps wallets, votes and used codes, and drops enrollments, passes and roster', () => {
    seedAuthorityEra(db)
    migrate(db)

    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(row => row.name)
    for (const gone of ['human_passes', 'enrollment_requests', 'demo_participant_roster']) expect(tables).not.toContain(gone)

    expect(db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 2 })
    expect(db.prepare('SELECT id, device_type, backed_up FROM webauthn_credentials ORDER BY id').all())
      .toEqual([{ id: 'cred_user_1', device_type: null, backed_up: null }, { id: 'cred_user_2', device_type: null, backed_up: null }])
    expect(db.prepare('SELECT COUNT(*) AS n FROM protected_votes').get()).toEqual({ n: 1 })

    // Codes now name the wallet. The consumed one is kept so that a replay is still recognized.
    expect(db.prepare('SELECT request_id, user_id, credential_id, consumed_at IS NOT NULL AS used FROM authorization_codes ORDER BY request_id').all())
      .toEqual([
        { request_id: 'vr_done', user_id: 'user_1', credential_id: 'cred_user_1', used: 1 },
        { request_id: 'vr_live', user_id: 'user_1', credential_id: 'cred_user_1', used: 0 },
      ])
    // A request that was already authorized is closed. A request that was still waiting is left alone.
    expect(db.prepare('SELECT id, status FROM verification_requests ORDER BY id').all()).toEqual([
      { id: 'vr_done', status: 'accepted' }, { id: 'vr_live', status: 'expired' }, { id: 'vr_revoked', status: 'rejected' },
      { id: 'vr_wait', status: 'pending' },
    ])
    expect(db.prepare('SELECT app FROM sessions ORDER BY app').all()).toEqual([{ app: 'democracy' }])
    expect(db.prepare('SELECT id FROM audit_events ORDER BY id').all()).toEqual([{ id: 'a1' }, { id: 'a3' }])
    expect(db.pragma('foreign_key_check')).toEqual([])
    expect(db.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }])
  })

  it('counts existing votes into per-option tallies so the dashboard stays correct', () => {
    seedAuthorityEra(db)
    migrate(db)
    expect(db.prepare('SELECT SUM(votes) AS n FROM option_tallies').get()).toEqual({ n: 1 })
    expect(db.prepare(`
      SELECT COUNT(*) AS n FROM option_tallies t WHERE t.votes != (SELECT COUNT(*) FROM protected_votes v WHERE v.poll_id = t.poll_id AND v.option_id = t.option_id)
    `).get()).toEqual({ n: 0 })
    const plan = (db.prepare('EXPLAIN QUERY PLAN SELECT id FROM webauthn_credentials ORDER BY created_at DESC LIMIT 12').all() as { detail: string }[])
      .map(row => row.detail).join(' ')
    expect(plan).toContain('credentials_created')
    expect(plan).not.toContain('TEMP B-TREE')
  })

  it('lets a wallet hold several passkeys after migration 004, keeping the existing ones and their links', () => {
    seedAuthorityEra(db)
    migrate(db)
    expect(db.prepare('SELECT id, user_id FROM webauthn_credentials ORDER BY id').all())
      .toEqual([{ id: 'cred_user_1', user_id: 'user_1' }, { id: 'cred_user_2', user_id: 'user_2' }])
    db.prepare("INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, created_at) VALUES ('second', 'user_1', x'00', 0, '[]', 1)").run()
    expect(db.prepare('SELECT COUNT(*) AS n FROM webauthn_credentials WHERE user_id = ?').get('user_1')).toEqual({ n: 2 })
    // Consumed codes still point at the passkey that authorized them, and foreign keys are enforced again.
    expect(db.prepare('SELECT credential_id FROM authorization_codes WHERE request_id = ?').get('vr_done')).toEqual({ credential_id: 'cred_user_1' })
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
    expect(() => db.prepare("INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, created_at) VALUES ('ghost', 'nobody', x'00', 0, '[]', 1)").run()).toThrow(/FOREIGN KEY/)
    expect(() => db.prepare("INSERT INTO webauthn_challenges (id, session_id, purpose, challenge, created_at, expires_at) VALUES ('c', 's_dem', 'link', 'x', 1, 2)").run()).toThrow(/CHECK/)
    expect(db.pragma('foreign_key_check')).toEqual([])
  })

  it('turns Authority-era rejection codes into ones the API still knows, keeping the counts (005)', () => {
    const { poll } = seedAuthorityEra(db)
    migrate(db)
    expect(db.prepare("SELECT terminal_code FROM verification_requests WHERE id = 'vr_revoked'").get()).toEqual({ terminal_code: 'AUTHORIZATION_REQUIRED' })
    expect(db.prepare('SELECT outcome, count FROM vote_counters WHERE poll_id = ? ORDER BY outcome').all(poll))
      .toEqual([{ outcome: 'AUTHORIZATION_REQUIRED', count: 7 }])
    expect(db.prepare("SELECT COUNT(*) AS n FROM verification_requests WHERE terminal_code LIKE 'PASS_%'").get()).toEqual({ n: 0 })
  })

  it('adds device records and the provider column without touching existing passkeys (005)', () => {
    seedAuthorityEra(db)
    migrate(db)
    expect(db.prepare('SELECT id, aaguid FROM webauthn_credentials ORDER BY id').all())
      .toEqual([{ id: 'cred_user_1', aaguid: null }, { id: 'cred_user_2', aaguid: null }])
    db.prepare("INSERT INTO credential_devices VALUES ('cred_user_1', 'iPhone · Safari', 1, 2)").run()
    expect(() => db.prepare("INSERT INTO credential_devices VALUES ('nope', 'Mac', 1, 2)").run()).toThrow(/FOREIGN KEY/)
    expect(() => db.prepare("INSERT INTO credential_devices VALUES ('cred_user_2', 'Mac', 5, 2)").run()).toThrow(/CHECK/)
    expect(db.pragma('foreign_key_check')).toEqual([])
  })

  it('backs the database up before changing it, and only once', () => {
    seedAuthorityEra(db)
    const backup = `${path}.before-002_remove_authority.bak`
    migrate(db)
    expect(existsSync(backup)).toBe(true)

    // The copy is a complete database from before the change.
    const copy = openDatabase(backup)
    try {
      expect(copy.prepare('SELECT COUNT(*) AS n FROM human_passes').get()).toEqual({ n: 1 })
      expect(copy.prepare("SELECT COUNT(*) AS n FROM schema_migrations WHERE name = '002_remove_authority.sql'").get()).toEqual({ n: 0 })
    } finally {
      copy.close()
    }
    migrate(db)
  })

  it('does not make a backup for a new database', () => {
    migrate(db)
    expect(existsSync(`${path}.before-001_initial.bak`)).toBe(false)
    expect(existsSync(`${path}.before-002_remove_authority.bak`)).toBe(false)
  })

  it('rejects the removed audit events and accepts new wallet authorization codes', () => {
    migrate(db)
    expect(() => db.prepare("INSERT INTO audit_events VALUES ('x', NULL, 'pass.revoked', 't', NULL, 'ok', 1)").run()).toThrow(/CHECK/)
    expect(() => db.prepare("INSERT INTO authorization_codes VALUES ('nope', ?, 'u', 'c', 1, 2, NULL)").run(randomBytes(32))).toThrow(/FOREIGN KEY/)
  })
})
