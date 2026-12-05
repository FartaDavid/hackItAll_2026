import { createHash, randomBytes } from 'node:crypto'
import type { Database } from './database.js'

// Opaque routing IDs are 16 CSPRNG bytes as base64url (22 characters).
export const newId = () => randomBytes(16).toString('base64url')
export const newSecret32 = () => randomBytes(32).toString('base64url')
export const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest()

export type AuditEvent =
  | 'admin.login' | 'admin.logout' | 'enrollment.approved' | 'enrollment.rejected'
  | 'enrollment.superseded' | 'pass.revoked' | 'simulation.started' | 'demo.reset'

export function writeAudit(db: Database, event: AuditEvent, entry: {
  actorAdminId: string | null; targetKind: string; targetId: string | null; outcome: string; time: number
}) {
  db.prepare(`
    INSERT INTO audit_events (id, actor_admin_id, event, target_kind, target_id, outcome, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(newId(), entry.actorAdminId, event, entry.targetKind, entry.targetId, entry.outcome, entry.time)
}

// Business outcomes are decided inside a write transaction, but the failure is thrown after the commit
// so that state changes made on the way to the failure are kept.
export class Deferred extends Error {}
