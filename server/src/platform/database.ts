import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import Sqlite from 'better-sqlite3'

export type Database = Sqlite.Database
export type Clock = () => number
export const unixNow: Clock = () => Math.floor(Date.now() / 1000)

export function openDatabase(path: string): Database {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const db = new Sqlite(path, { timeout: 1000 })
  try {
    db.pragma('foreign_keys = ON')
    if (path !== ':memory:') db.pragma('journal_mode = WAL')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function migrate(db: Database) {
  const directory = new URL('../../migrations/', import.meta.url)
  const files = readdirSync(directory).filter(name => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort()
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY) STRICT')
  const applied = db.prepare('SELECT 1 FROM schema_migrations WHERE name = ?')
  const mark = db.prepare('INSERT INTO schema_migrations (name) VALUES (?)')
  db.transaction(() => {
    for (const name of files) {
      if (applied.get(name)) continue
      db.exec(readFileSync(new URL(name, directory), 'utf8'))
      mark.run(name)
    }
  }).immediate()
}

const voterKeyCheck = (key: Buffer) => createHmac('sha256', key).update('origin-demo-key-check-v1').digest()
export const demoQuestion = 'Should autonomous artificial intelligence systems have the same voting rights as biological humans?'

export function assertVoterKey(db: Database, key: Buffer) {
  const round = db.prepare('SELECT voter_key_check FROM demo_rounds WHERE closed_at IS NULL').get() as
    { voter_key_check: Buffer } | undefined
  if (round && !timingSafeEqual(round.voter_key_check, voterKeyCheck(key))) {
    throw new Error('Configured voter key does not match the active demo round')
  }
}

export function createRound(db: Database, key: Buffer, time: number) {
  const id = randomUUID()
  db.prepare('INSERT INTO demo_rounds (id, created_at, voter_key_check) VALUES (?, ?, ?)')
    .run(id, time, voterKeyCheck(key))
  const poll = db.prepare('INSERT INTO polls (id, round_id, mode, question, created_at) VALUES (?, ?, ?, ?, ?)')
  const option = db.prepare('INSERT INTO poll_options (poll_id, id, option_key, label, position) VALUES (?, ?, ?, ?, ?)')
  for (const mode of ['unprotected', 'protected']) {
    const pollId = randomUUID()
    poll.run(pollId, id, mode, demoQuestion, time)
    for (const [position, label] of ['Yes', 'No', 'Abstain'].entries()) {
      option.run(pollId, randomUUID(), label.toLowerCase(), label, position)
    }
  }
  return id
}

export function seedLocal(db: Database, key: Buffer, now = unixNow()) {
  db.transaction(() => {
    assertVoterKey(db, key)
    const seat = db.prepare(`
      INSERT INTO demo_participant_roster (id, seat_code, display_label, created_at)
      VALUES (?, ?, ?, ?) ON CONFLICT(seat_code) DO NOTHING
    `)
    for (let index = 1; index <= 12; index++) {
      const number = String(index).padStart(2, '0')
      seat.run(randomUUID(), `JURY-${number}`, `Jury seat ${number}`, now)
    }
    const rounds = db.prepare('SELECT 1 FROM demo_rounds LIMIT 1').get()
    if (!rounds) createRound(db, key, now)
  }).immediate()
}
