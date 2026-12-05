import { ApiError } from './errors.js'
import type { Database } from './database.js'

export type RequestRow = {
  id: string
  democracy_session_id: string
  poll_id: string
  option_id: string
  state: string
  status: 'pending' | 'authorized' | 'declined' | 'accepted' | 'rejected' | 'expired'
  terminal_code: string | null
  created_at: number
  expires_at: number
  resolved_at: number | null
}

export const findRequest = (db: Database, requestId: string) =>
  db.prepare('SELECT * FROM verification_requests WHERE id = ?').get(requestId) as RequestRow | undefined

export function sessionIsLive(db: Database, sessionId: string, time: number) {
  return Boolean(db.prepare('SELECT 1 FROM sessions WHERE id = ? AND revoked_at IS NULL AND expires_at > ?').get(sessionId, time))
}

export function pollIsOpen(db: Database, pollId: string) {
  return Boolean(db.prepare(`
    SELECT 1 FROM polls p JOIN demo_rounds r ON r.id = p.round_id WHERE p.id = ? AND r.closed_at IS NULL
  `).get(pollId))
}

// Throws unless the request can still be reviewed or answered in Wallet.
// An elapsed pending request is marked expired so later reads agree.
export function requirePendingRequest(db: Database, requestId: string, time: number): RequestRow {
  const row = findRequest(db, requestId)
  if (!row) throw new ApiError('NOT_FOUND', 'Verification request not found.')
  if (row.status === 'pending' && row.expires_at <= time) {
    db.prepare("UPDATE verification_requests SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'pending'")
      .run(time, row.id)
    throw new ApiError('REQUEST_EXPIRED', 'This verification request has expired.')
  }
  if (row.status === 'expired') throw new ApiError('REQUEST_EXPIRED', 'This verification request has expired.')
  if (row.status !== 'pending' || !sessionIsLive(db, row.democracy_session_id, time)) {
    throw new ApiError('REQUEST_CLOSED', 'This verification request is no longer open.')
  }
  return row
}
