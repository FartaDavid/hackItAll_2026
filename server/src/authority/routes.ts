import { randomBytes, timingSafeEqual } from 'node:crypto'
import { localApps } from '@origin/shared'
import type { AppName, RouteOutput } from '@origin/shared'
import type { Router } from 'express'
import { ApiError } from '../platform/errors.js'
import type { RouterTools } from '../platform/http.js'
import { verifyAdminPassword } from '../platform/passwords.js'
import { newId, sha256, writeAudit } from '../platform/util.js'
import { findPassById, findPassByUser, signPass, webauthnBinding } from './passes.js'
import type { PassRow } from './passes.js'

const enrollmentLifetime = 10 * 60
const loginFailureLimit = 5
const loginWindow = 5 * 60

type EnrollmentRow = {
  id: string
  user_id: string
  credential_id: string
  token_hash: Buffer
  status: 'pending' | 'approved' | 'rejected' | 'expired'
  created_at: number
  expires_at: number
  decision_reason: 'not_present' | 'not_on_roster' | 'other' | null
}
type EnrollmentView = RouteOutput<'resolveEnrollment'>

// An unexpired-looking pending row that has passed its deadline is expired for every reader.
const effectiveStatus = (row: EnrollmentRow, time: number) =>
  row.status === 'pending' && row.expires_at <= time ? 'expired' : row.status
const enrollmentView = (row: EnrollmentRow, time: number): EnrollmentView => ({
  id: row.id, status: effectiveStatus(row, time), createdAt: row.created_at, expiresAt: row.expires_at,
  decisionReason: row.decision_reason,
})
const tokenDigest = (token: string) => sha256(Buffer.from(token, 'base64url'))
const isConstraint = (error: unknown) => (error as { code?: string })?.code?.startsWith('SQLITE_CONSTRAINT') ?? false

function expireStale(db: import('../platform/database.js').Database, time: number, userId?: string) {
  if (userId) {
    db.prepare("UPDATE enrollment_requests SET status = 'expired' WHERE user_id = ? AND status = 'pending' AND expires_at <= ?")
      .run(userId, time)
  } else {
    db.prepare("UPDATE enrollment_requests SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?").run(time)
  }
}

export function mountAuthorityRoutes(app: AppName, router: Router, tools: RouterTools) {
  const failedLogins = new Map<string, { count: number; reset: number }>()

  if (app === 'authority' || app === 'democracy') {
    tools.register(router, app, 'adminLogin', async (input, ctx) => {
      const { username, password } = input.body
      const time = ctx.now()
      const throttleKey = `${ctx.req.ip ?? 'loopback'}|${app}|${username}`
      const bucket = failedLogins.get(throttleKey)
      if (bucket && bucket.reset > time && bucket.count >= loginFailureLimit) {
        ctx.res.setHeader('Retry-After', String(bucket.reset - time))
        throw new ApiError('RATE_LIMITED', 'Too many failed sign-in attempts. Try again shortly.')
      }
      const admin = ctx.db.prepare('SELECT id, password_verifier, role FROM admins WHERE username = ? AND disabled_at IS NULL')
        .get(username) as { id: string; password_verifier: string; role: 'admin' | 'operator' } | undefined
      const check = await verifyAdminPassword(password, admin?.password_verifier)
      if (check === 'busy') {
        ctx.res.setHeader('Retry-After', '1')
        throw new ApiError('RATE_LIMITED', 'Sign-in is busy. Try again in a moment.')
      }
      if (check !== 'valid' || !admin || (app === 'authority' && admin.role !== 'admin')) {
        const current = failedLogins.get(throttleKey)
        failedLogins.set(throttleKey, current && current.reset > time
          ? { count: current.count + 1, reset: current.reset }
          : { count: 1, reset: time + loginWindow })
        if (admin) {
          writeAudit(ctx.db, 'admin.login', { actorAdminId: admin.id, targetKind: 'session', targetId: null, outcome: 'failed', time })
        }
        throw new ApiError('BAD_LOGIN', 'Invalid username or password.')
      }
      failedLogins.delete(throttleKey)
      const session = ctx.session!
      const rotated = ctx.db.transaction(() => {
        const next = ctx.sessions.rotate(app, session, { adminId: admin.id })
        writeAudit(ctx.db, 'admin.login', { actorAdminId: admin.id, targetKind: 'session', targetId: null, outcome: 'ok', time })
        return next
      }).immediate()
      ctx.sessions.setCookie(app, ctx.res, rotated.token)
      return { body: rotated.view }
    })
  }

  if (app === 'wallet') {
    tools.register(router, app, 'createEnrollment', (input, ctx) => {
      const userId = ctx.session!.userId!
      const { replaceEnrollmentId } = input.body
      const token = randomBytes(16)
      const enrollmentId = newId()
      const created = ctx.db.transaction(() => {
        const time = ctx.now()
        expireStale(ctx.db, time, userId)
        if (findPassByUser(ctx.db, userId)) {
          throw new ApiError('DUPLICATE_ENROLLMENT', 'This Wallet already has an issued Human Pass.')
        }
        const pending = ctx.db.prepare("SELECT id FROM enrollment_requests WHERE user_id = ? AND status = 'pending'")
          .get(userId) as { id: string } | undefined
        if (pending) {
          if (replaceEnrollmentId !== pending.id) {
            throw new ApiError('ENROLLMENT_PENDING', 'An enrollment request is already pending.')
          }
          ctx.db.prepare("UPDATE enrollment_requests SET status = 'expired' WHERE id = ?").run(pending.id)
          writeAudit(ctx.db, 'enrollment.superseded', { actorAdminId: null, targetKind: 'enrollment', targetId: pending.id, outcome: 'ok', time })
        } else if (replaceEnrollmentId && !ctx.db.prepare('SELECT 1 FROM enrollment_requests WHERE id = ? AND user_id = ?')
          .get(replaceEnrollmentId, userId)) {
          throw new ApiError('ENROLLMENT_CLOSED', 'That enrollment request can no longer be replaced.')
        }
        const credential = ctx.db.prepare('SELECT id FROM webauthn_credentials WHERE user_id = ?').get(userId) as { id: string }
        ctx.db.prepare(`
          INSERT INTO enrollment_requests (id, user_id, credential_id, token_hash, status, created_at, expires_at)
          VALUES (?, ?, ?, ?, 'pending', ?, ?)
        `).run(enrollmentId, userId, credential.id, tokenDigest(token.toString('base64url')), time, time + enrollmentLifetime)
        return ctx.db.prepare('SELECT * FROM enrollment_requests WHERE id = ?').get(enrollmentId) as EnrollmentRow
      }).immediate()
      return { status: 201, body: { enrollment: enrollmentView(created, ctx.now()), token: token.toString('base64url') } }
    })

    tools.register(router, app, 'walletStatus', (_input, ctx) => {
      const userId = ctx.session!.userId!
      const time = ctx.now()
      const pass = findPassByUser(ctx.db, userId)
      const enrollment = (pass
        ? ctx.db.prepare('SELECT * FROM enrollment_requests WHERE id = ?').get(pass.enrollment_id)
        : ctx.db.prepare('SELECT * FROM enrollment_requests WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
          .get(userId)) as EnrollmentRow | undefined
      if (pass) {
        const status = passStatus(pass, time)
        return { body: {
          status: status === 'valid' ? 'approved' : status,
          enrollment: enrollment ? enrollmentView(enrollment, time) : null,
          pass: { id: pass.id, status, issuedAt: pass.issued_at, expiresAt: pass.expires_at, authority: localApps.authority.title },
        } }
      }
      const view = enrollment ? enrollmentView(enrollment, time) : null
      return { body: { status: view?.status ?? 'registered', enrollment: view, pass: null } }
    })
  }

  if (app !== 'authority') return

  tools.register(router, app, 'enrollments', (input, ctx) => {
    const time = ctx.now()
    const { status } = input.query
    const where = status === 'pending' ? "status = 'pending' AND expires_at > @time"
      : status === 'expired' ? "(status = 'expired' OR (status = 'pending' AND expires_at <= @time))"
        : 'status = @status'
    const rows = ctx.db.prepare(`SELECT * FROM enrollment_requests WHERE ${where} ORDER BY created_at DESC, rowid DESC LIMIT 50`)
      .all({ time, status }) as EnrollmentRow[]
    return { body: { items: rows.map(row => enrollmentView(row, time)) } }
  })

  tools.register(router, app, 'resolveEnrollment', (input, ctx) => {
    const time = ctx.now()
    const row = ctx.db.prepare('SELECT * FROM enrollment_requests WHERE token_hash = ?')
      .get(tokenDigest(input.body.token)) as EnrollmentRow | undefined
    if (!row) throw new ApiError('ENROLLMENT_TOKEN_INVALID', 'Enrollment code not found.')
    assertDecidable(row, time)
    return { body: enrollmentView(row, time) }
  })

  tools.register(router, app, 'decideEnrollment', async (input, ctx) => {
    const { enrollmentId } = input.params
    const decision = input.body
    const adminId = ctx.session!.adminId!
    const preliminary = ctx.db.prepare('SELECT * FROM enrollment_requests WHERE id = ?').get(enrollmentId) as EnrollmentRow | undefined
    if (!preliminary) throw new ApiError('NOT_FOUND', 'Enrollment request not found.')
    const digest = tokenDigest(decision.token)
    if (!timingSafeEqual(digest, preliminary.token_hash)) {
      throw new ApiError('ENROLLMENT_TOKEN_INVALID', 'That code does not belong to this enrollment request.')
    }
    assertDecidable(preliminary, ctx.now())

    // Sign before taking the write lock. The transaction below re-checks the request state.
    let signed: { id: string; jwt: string; expiresAt: number; issuedAt: number } | undefined
    if (decision.decision === 'approve') {
      const holder = ctx.db.prepare(`
        SELECT u.holder_sub, c.public_key FROM users u JOIN webauthn_credentials c ON c.user_id = u.id WHERE u.id = ?
      `).get(preliminary.user_id) as { holder_sub: string; public_key: Buffer }
      const id = newId()
      const issuedAt = ctx.now()
      signed = { id, issuedAt, ...await signPass(ctx, {
        id, holderSub: holder.holder_sub, issuedAt,
        binding: webauthnBinding(ctx.config.webauthn.rpId, preliminary.credential_id, holder.public_key),
      }) }
    }

    let failure: ApiError | undefined
    const outcome = ctx.db.transaction(() => {
      const time = ctx.now()
      const row = ctx.db.prepare('SELECT * FROM enrollment_requests WHERE id = ?').get(enrollmentId) as EnrollmentRow
      if (row.status === 'pending' && row.expires_at <= time) {
        ctx.db.prepare("UPDATE enrollment_requests SET status = 'expired' WHERE id = ? AND status = 'pending'").run(row.id)
        failure = new ApiError('ENROLLMENT_EXPIRED', 'This enrollment code has expired.')
        return
      }
      if (row.status !== 'pending') {
        failure = new ApiError(row.status === 'expired' ? 'ENROLLMENT_EXPIRED' : 'ENROLLMENT_CLOSED', 'This enrollment request is closed.')
        return
      }
      if (decision.decision === 'reject') {
        ctx.db.prepare(`
          UPDATE enrollment_requests SET status = 'rejected', decided_at = ?, decided_by = ?, decision_reason = ?
          WHERE id = ? AND status = 'pending'
        `).run(time, adminId, decision.reason, row.id)
        writeAudit(ctx.db, 'enrollment.rejected', { actorAdminId: adminId, targetKind: 'enrollment', targetId: row.id, outcome: decision.reason, time })
        return { passId: null }
      }
      // A requested seat must exist and be unused. Without one, the server records a new seat for this participant.
      let rosterId: string
      if (decision.seatCode) {
        const seat = ctx.db.prepare('SELECT id FROM demo_participant_roster WHERE seat_code = ?')
          .get(decision.seatCode) as { id: string } | undefined
        if (!seat) throw new ApiError('NOT_FOUND', 'Roster seat not found.')
        rosterId = seat.id
      } else {
        rosterId = newId()
        ctx.db.prepare('INSERT INTO demo_participant_roster (id, seat_code, display_label, created_at) VALUES (?, ?, ?, ?)')
          .run(rosterId, `P-${randomBytes(5).toString('hex').toUpperCase()}`, 'Verified participant', time)
      }
      ctx.db.prepare(`
        UPDATE enrollment_requests SET status = 'approved', decided_at = ?, decided_by = ?
        WHERE id = ? AND status = 'pending'
      `).run(time, adminId, row.id)
      try {
        ctx.db.prepare(`
          INSERT INTO human_passes (id, user_id, credential_id, roster_id, enrollment_id, jwt, signing_kid, issued_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(signed!.id, row.user_id, row.credential_id, rosterId, row.id, signed!.jwt, ctx.issuer.kid, signed!.issuedAt, signed!.expiresAt)
      } catch (error) {
        if (isConstraint(error)) throw new ApiError('DUPLICATE_ENROLLMENT', 'That seat or participant already has an issued Human Pass.')
        throw error
      }
      writeAudit(ctx.db, 'enrollment.approved', { actorAdminId: adminId, targetKind: 'enrollment', targetId: row.id, outcome: 'ok', time })
      return { passId: signed!.id }
    }).immediate()
    if (failure) throw failure
    const stored = ctx.db.prepare('SELECT * FROM enrollment_requests WHERE id = ?').get(enrollmentId) as EnrollmentRow
    return { body: { enrollment: enrollmentView(stored, ctx.now()), passId: outcome!.passId } }
  })

  tools.register(router, app, 'roster', (_input, ctx) => {
    const rows = ctx.db.prepare(`
      SELECT r.seat_code, r.display_label, EXISTS(SELECT 1 FROM human_passes p WHERE p.roster_id = r.id) AS issued
      FROM demo_participant_roster r ORDER BY r.seat_code
    `).all() as { seat_code: string; display_label: string; issued: number }[]
    return { body: { items: rows.map(row => ({ seatCode: row.seat_code, label: row.display_label, issued: row.issued === 1 })) } }
  })

  tools.register(router, app, 'passes', (_input, ctx) => {
    const time = ctx.now()
    const rows = ctx.db.prepare(`
      SELECT p.id, p.issued_at, p.expires_at, p.revoked_at, r.seat_code FROM human_passes p
      JOIN demo_participant_roster r ON r.id = p.roster_id ORDER BY p.issued_at DESC, p.rowid DESC
    `).all() as { id: string; issued_at: number; expires_at: number; revoked_at: number | null; seat_code: string }[]
    return { body: { items: rows.map(row => ({
      id: row.id, seatCode: row.seat_code, expiresAt: row.expires_at,
      status: row.revoked_at !== null ? 'revoked' as const : row.expires_at <= time ? 'expired' as const : 'valid' as const,
    })) } }
  })

  tools.register(router, app, 'revokePass', (input, ctx) => {
    const { passId } = input.params
    const adminId = ctx.session!.adminId!
    ctx.db.transaction(() => {
      const pass = findPassById(ctx.db, passId)
      if (!pass) throw new ApiError('NOT_FOUND', 'Human Pass not found.')
      if (pass.revoked_at !== null) return
      const time = ctx.now()
      ctx.db.prepare('UPDATE human_passes SET revoked_at = ?, revoked_by = ?, revocation_reason = ? WHERE id = ? AND revoked_at IS NULL')
        .run(time, adminId, input.body.reason, passId)
      writeAudit(ctx.db, 'pass.revoked', { actorAdminId: adminId, targetKind: 'pass', targetId: passId, outcome: input.body.reason, time })
    }).immediate()
    return { body: { id: passId, status: 'revoked' as const } }
  })

  tools.register(router, app, 'stats', (_input, ctx) => {
    const time = ctx.now()
    const enrollments = ctx.db.prepare(`
      SELECT
        COALESCE(SUM(status = 'pending' AND expires_at > @time), 0) AS pending,
        COALESCE(SUM(status = 'approved'), 0) AS approved,
        COALESCE(SUM(status = 'rejected'), 0) AS rejected,
        COALESCE(SUM(status = 'expired' OR (status = 'pending' AND expires_at <= @time)), 0) AS expired
      FROM enrollment_requests
    `).get({ time }) as { pending: number; approved: number; rejected: number; expired: number }
    const passes = ctx.db.prepare(`
      SELECT COALESCE(SUM(revoked_at IS NULL AND expires_at > ?), 0) AS validPasses,
        COALESCE(SUM(revoked_at IS NOT NULL), 0) AS revokedPasses FROM human_passes
    `).get(time) as { validPasses: number; revokedPasses: number }
    return { body: { ...enrollments, ...passes } }
  })

  tools.register(router, app, 'audit', (input, ctx) => {
    const rows = ctx.db.prepare(`
      SELECT id, event, actor_admin_id, target_id, outcome, created_at FROM audit_events
      ORDER BY created_at DESC, id DESC LIMIT ?
    `).all(Number(input.query.limit)) as {
      id: string; event: string; actor_admin_id: string | null; target_id: string | null; outcome: string; created_at: number
    }[]
    return { body: { items: rows.map(row => ({
      id: row.id, event: row.event, actorAdminId: row.actor_admin_id, targetId: row.target_id,
      outcome: row.outcome, createdAt: row.created_at,
    })) } }
  })
}

function passStatus(pass: PassRow, time: number) {
  return pass.revoked_at !== null ? 'revoked' as const : pass.expires_at <= time ? 'expired' as const : 'valid' as const
}

function assertDecidable(row: EnrollmentRow, time: number) {
  if (row.status === 'approved' || row.status === 'rejected') {
    throw new ApiError('ENROLLMENT_CLOSED', 'This enrollment request has already been decided.')
  }
  if (effectiveStatus(row, time) === 'expired') throw new ApiError('ENROLLMENT_EXPIRED', 'This enrollment code has expired.')
}
