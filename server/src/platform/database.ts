import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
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

export function migrate(db: Database, directory = new URL('../../migrations/', import.meta.url)) {
  const files = readdirSync(directory).filter(name => /^\d{3}_[a-z0-9_]+\.sql$/.test(name)).sort()
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY) STRICT')
  const applied = db.prepare('SELECT 1 FROM schema_migrations WHERE name = ?')
  const mark = db.prepare('INSERT INTO schema_migrations (name) VALUES (?)')
  backupBeforeMigrating(db, files.filter(name => !applied.get(name)))
  for (const name of files) {
    if (applied.get(name)) continue
    const sql = readFileSync(new URL(name, directory), 'utf8')
    // SQLite changes a table that other tables point at by building a new one, copying, dropping and renaming, which
    // only works with foreign keys off. A file that starts with this marker gets that, then a full foreign key check
    // before it commits. Each migration is atomic on its own.
    const rebuilds = /^--\s*foreign-keys:\s*off\b/m.test(sql.slice(0, 300))
    if (rebuilds) db.pragma('foreign_keys = OFF')
    try {
      db.transaction(() => {
        db.exec(sql)
        mark.run(name)
        if (rebuilds && (db.pragma('foreign_key_check') as unknown[]).length) throw new Error(`Migration ${name} left broken foreign keys`)
      }).immediate()
    } finally {
      if (rebuilds) db.pragma('foreign_keys = ON')
    }
  }
}

// Upgrading an existing database can drop data, so keep a full copy next to it first.
// A fresh database (nothing applied yet) and an in-memory database need no copy.
function backupBeforeMigrating(db: Database, pending: string[]) {
  if (!pending.length || db.memory || !db.name) return
  if (!(db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get() as { count: number }).count) return
  const target = `${db.name}.before-${pending[0].replace(/\.sql$/, '')}.bak`
  if (existsSync(target)) return
  db.prepare('VACUUM INTO ?').run(target)
  chmodSync(target, 0o600)
  console.log(`Backed up the database to ${target} before applying ${pending.join(', ')}.`)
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
    const rounds = db.prepare('SELECT 1 FROM demo_rounds LIMIT 1').get()
    if (!rounds) createRound(db, key, now)
  }).immediate()
}
