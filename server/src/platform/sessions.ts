import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { secret32 } from '@origin/shared'
import type { Access, AppName, Principal, SessionView } from '@origin/shared'
import type { CookieOptions, Request, Response } from 'express'
import type { Config } from './config.js'
import type { Clock, Database } from './database.js'
import { ApiError } from './errors.js'

const lifetime = 8 * 60 * 60
type Identity = { userId: string } | { adminId: string } | null
export type Session = {
  id: string
  principal: Principal
  userId: string | null
  adminId: string | null
  csrfToken: Buffer
}
type SessionRow = {
  id: string
  user_id: string | null
  admin_id: string | null
  csrf_token: Buffer
  last_seen_at: number
  expires_at: number
  revoked_at: number | null
  admin_role: 'admin' | 'operator' | null
  disabled_at: number | null
}
const digestToken = (token: string) => createHash('sha256').update(Buffer.from(token, 'base64url')).digest()
const sessionView = (session: Session): SessionView =>
  ({ principal: session.principal, csrfToken: session.csrfToken.toString('base64url') })

function cookie(config: Config, app: AppName) {
  const secure = config.origins[app].startsWith('https://')
  const name = `${secure ? '__Host-' : ''}origin-${app}`
  const options = { httpOnly: true, secure, sameSite: 'lax', path: '/' } satisfies CookieOptions
  return { name, options }
}

function readToken(req: Request, name: string) {
  const raw = req.headers.cookie?.split(';').map(part => part.trim()).filter(part => part.startsWith(`${name}=`))
  if (raw?.length !== 1) return
  const token = raw[0].slice(name.length + 1)
  if (secret32.safeParse(token).success) return token
}

export function requireAccess(access: Access, session?: Session) {
  if (access === 'public') return
  if (!session) throw new ApiError('SESSION_REQUIRED', 'Start a session and try again.')
  const { principal } = session
  if (access !== 'session' && access !== principal && !(access === 'operator+' && (principal === 'admin' || principal === 'operator'))) {
    throw new ApiError('FORBIDDEN', 'This session cannot perform that action.')
  }
}

export function checkCsrf(req: Request, session?: Session) {
  requireAccess('session', session)
  const value = req.get('X-CSRF-Token')
  if (!session || !value || !secret32.safeParse(value).success ||
    !timingSafeEqual(session.csrfToken, Buffer.from(value, 'base64url'))) {
    throw new ApiError('CSRF_FAILED', 'The session token has changed. Refresh and try again.')
  }
}

export function createSessions(db: Database, config: Config, now: Clock) {
  const find = db.prepare(`
    SELECT s.*, a.role AS admin_role, a.disabled_at FROM sessions s
    LEFT JOIN admins a ON a.id = s.admin_id
    WHERE s.app = ? AND s.token_hash = ?
  `)
  const touch = db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ? AND last_seen_at <= ?')
  const insert = db.prepare(`
    INSERT INTO sessions (id, token_hash, csrf_token, app, user_id, admin_id, created_at, last_seen_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const revoke = db.prepare(`
    UPDATE sessions SET revoked_at = ? WHERE id = ? AND app = ? AND revoked_at IS NULL
      AND expires_at > ? AND last_seen_at > ?
  `)

  function read(app: AppName, req: Request): Session | undefined {
    const token = readToken(req, cookie(config, app).name)
    if (!token) return
    const row = find.get(app, digestToken(token)) as SessionRow | undefined
    const time = now()
    if (!row || row.revoked_at !== null || row.expires_at <= time || row.disabled_at !== null) return
    if (row.admin_id && !row.admin_role) return
    const idle = row.admin_id ? 15 * 60 : 30 * 60
    if (time - row.last_seen_at >= idle) return
    if (time - row.last_seen_at >= 60) touch.run(time, row.id, time - 60)
    return {
      id: row.id, principal: row.admin_role ?? (row.user_id ? 'wallet' : 'anonymous'),
      userId: row.user_id, adminId: row.admin_id, csrfToken: row.csrf_token,
    }
  }

  function issue(app: AppName, identity: Identity) {
    const id = randomUUID()
    const token = randomBytes(32).toString('base64url')
    const csrfToken = randomBytes(32)
    const userId = identity && 'userId' in identity ? identity.userId : null
    const adminId = identity && 'adminId' in identity ? identity.adminId : null
    let principal: Principal = userId ? 'wallet' : 'anonymous'
    if (adminId) {
      const row = db.prepare('SELECT role FROM admins WHERE id = ? AND disabled_at IS NULL').get(adminId) as
        { role: 'admin' | 'operator' } | undefined
      if (!row || app === 'wallet') {
        throw new ApiError('FORBIDDEN', 'This account cannot sign in here.')
      }
      principal = row.role
    }
    const time = now()
    insert.run(id, digestToken(token), csrfToken, app, userId, adminId, time, time, time + lifetime)
    return { token, view: sessionView({ id, principal, userId, adminId, csrfToken }) }
  }

  function end(app: AppName, session: Session, time: number) {
    const idle = session.adminId ? 15 * 60 : 30 * 60
    if (!revoke.run(time, session.id, app, time, time - idle).changes) {
      throw new ApiError('SESSION_REQUIRED', 'Start a new session and try again.')
    }
    if (app === 'wallet') {
      db.prepare('UPDATE webauthn_challenges SET claimed_at = ? WHERE session_id = ? AND claimed_at IS NULL')
        .run(time, session.id)
      // A device link made on this session stops working when the person signs out here.
      db.prepare('UPDATE device_links SET consumed_at = ? WHERE created_session_id = ? AND consumed_at IS NULL')
        .run(time, session.id)
    }
    if (app === 'democracy') {
      db.prepare(`
        UPDATE authorization_codes SET consumed_at = ? WHERE consumed_at IS NULL AND request_id IN (
          SELECT id FROM verification_requests WHERE democracy_session_id = ? AND status = 'authorized'
        )
      `).run(time, session.id)
      db.prepare(`
        UPDATE verification_requests SET status = 'expired', resolved_at = ?
        WHERE democracy_session_id = ? AND status IN ('pending', 'authorized')
      `).run(time, session.id)
    }
  }

  function setCookie(app: AppName, res: Response, token: string) {
    const { name, options } = cookie(config, app)
    res.cookie(name, token, { ...options, maxAge: lifetime * 1000 })
  }

  return {
    read,
    bootstrap(app: AppName, res: Response, session?: Session) {
      if (session) return sessionView(session)
      const created = issue(app, null)
      setCookie(app, res, created.token)
      return created.view
    },
    // Call inside the same transaction as account creation or the auth audit,
    // then deliver the cookie only after that transaction commits.
    rotate(app: AppName, session: Session, identity: NonNullable<Identity>) {
      return db.transaction(() => {
        end(app, session, now())
        return issue(app, identity)
      }).immediate()
    },
    setCookie,
    logout(app: AppName, res: Response, session: Session) {
      db.transaction(() => {
        const time = now()
        end(app, session, time)
        if (session.adminId) {
          db.prepare(`
            INSERT INTO audit_events (id, actor_admin_id, event, target_kind, outcome, created_at)
            VALUES (?, ?, 'admin.logout', 'session', 'ok', ?)
          `).run(randomUUID(), session.adminId, time)
        }
      }).immediate()
      const { name, options } = cookie(config, app)
      res.clearCookie(name, options)
    },
  }
}
