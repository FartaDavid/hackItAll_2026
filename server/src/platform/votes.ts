import { createHmac } from 'node:crypto'
import type { Database } from './database.js'

// One wallet is one voter in a poll. The key depends on the wallet and the poll, so it cannot be linked across polls.
export const voterKey = (secret: Buffer, pollId: string, userId: string) =>
  createHmac('sha256', secret).update(JSON.stringify(['origin-voter-v1', pollId, userId])).digest()

// The label of the option this wallet already voted for in the poll, or null.
export function previousChoice(db: Database, secret: Buffer, pollId: string, userId: string): string | null {
  const row = db.prepare(`
    SELECT o.label FROM protected_votes v JOIN poll_options o ON o.poll_id = v.poll_id AND o.id = v.option_id
    WHERE v.poll_id = ? AND v.voter_key = ?
  `).get(pollId, voterKey(secret, pollId, userId)) as { label: string } | undefined
  return row?.label ?? null
}

// True when a vote through this browser session was already accepted in the poll.
export const sessionHasVoted = (db: Database, sessionId: string, pollId: string) =>
  Boolean(db.prepare("SELECT 1 FROM verification_requests WHERE democracy_session_id = ? AND poll_id = ? AND status = 'accepted'")
    .get(sessionId, pollId))
