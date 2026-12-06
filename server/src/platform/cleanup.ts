import { setImmediate as nextTurn } from 'node:timers/promises'
import type { Clock, Database } from './database.js'

const day = 24 * 60 * 60
const batch = 2000
const maxBatchesPerRun = 100

// Short-lived rows (sessions, passkey challenges, vote requests, their codes, and device links) would otherwise pile
// up for ever, one set per visitor. Everything here is dead after its expiry. Rows stay for a day for receipts and
// replay detection. Wallets, passkeys, the devices they were used on, and votes are never touched.
// Each batch is one short statement, and the server handles other requests between batches.
export async function cleanup(db: Database, now: Clock) {
  const cutoff = now() - day
  const removed: Record<string, number> = {}

  const sweep = async (name: string, sql: string, ...params: unknown[]) => {
    const statement = db.prepare(sql)
    let total = 0
    for (let round = 0; round < maxBatchesPerRun; round++) {
      const { changes } = statement.run(...params, batch)
      total += changes
      if (changes < batch) break
      await nextTurn()
    }
    removed[name] = total
  }

  // Children before parents, because every one of these points at the next.
  await sweep('challenges', `DELETE FROM webauthn_challenges WHERE rowid IN (
    SELECT rowid FROM webauthn_challenges WHERE expires_at < ? LIMIT ?)`, cutoff)
  await sweep('links', `DELETE FROM device_links WHERE rowid IN (
    SELECT l.rowid FROM device_links l WHERE l.expires_at < ?
      AND NOT EXISTS (SELECT 1 FROM webauthn_challenges w WHERE w.link_id = l.id) LIMIT ?)`, cutoff)
  await sweep('codes', `DELETE FROM authorization_codes WHERE rowid IN (
    SELECT rowid FROM authorization_codes WHERE expires_at < ? LIMIT ?)`, cutoff)
  await sweep('requests', `DELETE FROM verification_requests WHERE rowid IN (
    SELECT r.rowid FROM verification_requests r WHERE r.expires_at < ?
      AND NOT EXISTS (SELECT 1 FROM authorization_codes c WHERE c.request_id = r.id)
      AND NOT EXISTS (SELECT 1 FROM webauthn_challenges w WHERE w.request_id = r.id) LIMIT ?)`, cutoff)
  // A session that cast a visitor ballot stays, because that ballot points at it.
  await sweep('sessions', `DELETE FROM sessions WHERE rowid IN (
    SELECT s.rowid FROM sessions s WHERE s.expires_at < ?
      AND NOT EXISTS (SELECT 1 FROM verification_requests r WHERE r.democracy_session_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM webauthn_challenges w WHERE w.session_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM unprotected_votes u WHERE u.session_id = s.id) LIMIT ?)`, cutoff)
  await sweep('audit', `DELETE FROM audit_events WHERE rowid IN (
    SELECT rowid FROM audit_events WHERE created_at < ? LIMIT ?)`, now() - 7 * day)

  db.pragma('optimize')
  return removed
}

// Run soon after start and then every five minutes, one run at a time. The timer never keeps the process alive.
export function scheduleCleanup(db: Database, now: Clock, log: (message: string) => void = console.log) {
  let running = false
  const run = async () => {
    if (running || !db.open) return
    running = true
    try {
      const removed = await cleanup(db, now)
      const total = Object.values(removed).reduce((sum, count) => sum + count, 0)
      if (total) log(`Cleanup removed ${total} expired rows (${Object.entries(removed).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ')}).`)
    } catch (error) {
      log(`Cleanup skipped: ${error instanceof Error ? error.message : 'unknown error'}`)
    } finally {
      running = false
    }
  }
  const first = setTimeout(() => void run(), 1000)
  first.unref()
  const interval = setInterval(() => void run(), 5 * 60 * 1000)
  interval.unref()
  return { stop: () => { clearTimeout(first); clearInterval(interval) } }
}
