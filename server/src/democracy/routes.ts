import { timingSafeEqual } from 'node:crypto'
import { errorCodeSchema } from '@origin/shared'
import type { ErrorCode, RouteOutput } from '@origin/shared'
import type { Router } from 'express'
import { createRound } from '../platform/database.js'
import type { Database } from '../platform/database.js'
import { ApiError } from '../platform/errors.js'
import type { RouterTools } from '../platform/http.js'
import { verifyAdminPassword } from '../platform/passwords.js'
import { findRequest } from '../platform/requests.js'
import type { RequestRow } from '../platform/requests.js'
import { newId, newSecret32, sha256, writeAudit } from '../platform/util.js'
import { sessionHasVoted, voterKey as deriveVoterKey } from '../platform/votes.js'

const requestLifetime = 180
const loginFailureLimit = 5
const loginWindow = 5 * 60
const maxTrackedLogins = 10_000
const audience = 'origin-democracy'

type OptionKey = 'yes' | 'no' | 'abstain'
type PollRow = { id: string; mode: 'unprotected' | 'protected'; question: string; closed_at: number | null }
type CodeRow = { request_id: string; user_id: string; expires_at: number; consumed_at: number | null }
type OptionRow = { id: string; option_key: OptionKey; label: string }

const countOutcome = (db: Database, pollId: string, outcome: string) => db.prepare(`
  INSERT INTO vote_counters (poll_id, outcome, count) VALUES (?, ?, 1)
  ON CONFLICT(poll_id, outcome) DO UPDATE SET count = count + 1
`).run(pollId, outcome)

function requirePoll(db: Database, pollId: string, mode: PollRow['mode']) {
  const poll = db.prepare(`
    SELECT p.id, p.mode, p.question, r.closed_at FROM polls p JOIN demo_rounds r ON r.id = p.round_id WHERE p.id = ?
  `).get(pollId) as PollRow | undefined
  if (!poll || poll.mode !== mode) throw new ApiError('NOT_FOUND', 'Poll not found.')
  if (poll.closed_at !== null) throw new ApiError('POLL_CLOSED', 'This voting round has closed.')
  return poll
}

function requireOption(db: Database, pollId: string, optionId: string) {
  const option = db.prepare('SELECT id, option_key, label FROM poll_options WHERE poll_id = ? AND id = ?')
    .get(pollId, optionId) as OptionRow | undefined
  if (!option) throw new ApiError('OPTION_INVALID', 'That option is not on this poll.')
  return option
}

function roundView(db: Database, demoEnabled: boolean, sessionId?: string): RouteOutput<'polls'> {
  return db.transaction(() => {
    const round = db.prepare('SELECT id FROM demo_rounds WHERE closed_at IS NULL').get() as { id: string } | undefined
    if (!round) throw new ApiError('NOT_FOUND', 'No voting round is active.')
    const polls = db.prepare("SELECT id, mode, question FROM polls WHERE round_id = ? ORDER BY mode = 'protected', mode").all(round.id) as
      { id: string; mode: 'unprotected' | 'protected'; question: string }[]
    const view = polls.map(poll => {
      // Maintained with every vote, so this reads at most three rows however many votes there are.
      const tally = new Map((db.prepare('SELECT option_id, votes FROM option_tallies WHERE poll_id = ?')
        .all(poll.id) as { option_id: string; votes: number }[]).map(row => [row.option_id, row.votes]))
      const options = (db.prepare('SELECT id, option_key, label FROM poll_options WHERE poll_id = ? ORDER BY position')
        .all(poll.id) as OptionRow[]).map(option => ({ id: option.id, key: option.option_key, label: option.label, votes: tally.get(option.id) ?? 0 }))
      const counters = db.prepare('SELECT outcome, count FROM vote_counters WHERE poll_id = ?').all(poll.id) as { outcome: string; count: number }[]
      const accepted = counters.find(row => row.outcome === 'ACCEPTED')?.count ?? 0
      const rejected = counters.filter(row => row.outcome !== 'ACCEPTED').reduce((sum, row) => sum + row.count, 0)
      const sources = { visitor: 0, synthetic: 0, wallet: 0 }
      if (poll.mode === 'protected') sources.wallet = options.reduce((sum, option) => sum + option.votes, 0)
      else {
        for (const row of db.prepare('SELECT source, COUNT(*) AS votes FROM unprotected_votes WHERE poll_id = ? GROUP BY source')
          .all(poll.id) as { source: 'visitor' | 'synthetic'; votes: number }[]) sources[row.source] = row.votes
      }
      const voted = poll.mode === 'protected' && sessionId !== undefined && sessionHasVoted(db, sessionId, poll.id)
      return { id: poll.id, mode: poll.mode, question: poll.question, voted, options, attempted: accepted + rejected, accepted, rejected, sources }
    })
    return { id: round.id, demoEnabled, polls: view } as RouteOutput<'polls'>
  })()
}

export function mountDemocracyRoutes(router: Router, tools: RouterTools) {
  const failedLogins = new Map<string, { count: number; reset: number }>()

  // Operator sign-in for the demo controls. Voters never sign in here.
  tools.register(router, 'democracy', 'adminLogin', async (input, ctx) => {
    const { username, password } = input.body
    const time = ctx.now()
    const throttleKey = `${ctx.req.ip ?? 'loopback'}|${username}`
    // Forget windows that have passed, so the map does not grow with every guessed username.
    if (failedLogins.size > 1000) {
      for (const [key, entry] of failedLogins) if (entry.reset <= time) failedLogins.delete(key)
    }
    const bucket = failedLogins.get(throttleKey)
    if (bucket && bucket.reset > time && bucket.count >= loginFailureLimit) {
      ctx.res.setHeader('Retry-After', String(bucket.reset - time))
      throw new ApiError('RATE_LIMITED', 'Too many failed sign-in attempts. Try again shortly.')
    }
    const admin = ctx.db.prepare('SELECT id, password_verifier FROM admins WHERE username = ? AND disabled_at IS NULL')
      .get(username) as { id: string; password_verifier: string } | undefined
    const check = await verifyAdminPassword(password, admin?.password_verifier)
    if (check === 'busy') {
      ctx.res.setHeader('Retry-After', '1')
      throw new ApiError('RATE_LIMITED', 'Sign-in is busy. Try again in a moment.')
    }
    if (check !== 'valid' || !admin) {
      const current = failedLogins.get(throttleKey)
      if (!current && failedLogins.size >= maxTrackedLogins) failedLogins.delete(failedLogins.keys().next().value!)
      failedLogins.set(throttleKey, current && current.reset > time
        ? { count: current.count + 1, reset: current.reset }
        : { count: 1, reset: time + loginWindow })
      if (admin) writeAudit(ctx.db, 'admin.login', { actorAdminId: admin.id, targetKind: 'session', targetId: null, outcome: 'failed', time })
      throw new ApiError('BAD_LOGIN', 'Invalid username or password.')
    }
    failedLogins.delete(throttleKey)
    const rotated = ctx.db.transaction(() => {
      const next = ctx.sessions.rotate('democracy', ctx.session!, { adminId: admin.id })
      writeAudit(ctx.db, 'admin.login', { actorAdminId: admin.id, targetKind: 'session', targetId: null, outcome: 'ok', time })
      return next
    }).immediate()
    ctx.sessions.setCookie('democracy', ctx.res, rotated.token)
    return { body: rotated.view }
  })

  tools.register(router, 'democracy', 'polls', (_input, ctx) => ({ body: roundView(ctx.db, ctx.config.demoEnabled, ctx.session?.id) }))

  tools.register(router, 'democracy', 'createVerification', (input, ctx) => {
    const { pollId, optionId } = input.body
    const requestId = newId()
    const state = newSecret32()
    ctx.db.transaction(() => {
      requirePoll(ctx.db, pollId, 'protected')
      requireOption(ctx.db, pollId, optionId)
      if (sessionHasVoted(ctx.db, ctx.session!.id, pollId)) {
        throw new ApiError('DUPLICATE_VOTE', 'This browser already voted in the current poll.')
      }
      const time = ctx.now()
      ctx.db.prepare(`
        INSERT INTO verification_requests
          (id, democracy_session_id, poll_id, option_id, poll_mode, audience, callback_uri, state, status, created_at, expires_at)
        VALUES (?, ?, ?, ?, 'protected', ?, ?, ?, 'pending', ?, ?)
      `).run(requestId, ctx.session!.id, pollId, optionId, audience, ctx.config.democracyCallback, state, time, time + requestLifetime)
    }).immediate()
    return { status: 201, body: { requestId, state, redirectUrl: `${ctx.config.origins.wallet}/verify#request=${requestId}` } }
  })

  tools.register(router, 'democracy', 'completeVote', (input, ctx) => {
    const { body } = input
    if (!('code' in body)) throw new ApiError('AUTHORIZATION_REQUIRED', 'Verify with ORIGIN Wallet before voting.')
    const grant = ctx.db.prepare(`
      SELECT c.request_id, r.democracy_session_id, r.state FROM authorization_codes c
      JOIN verification_requests r ON r.id = c.request_id WHERE c.code_hash = ?
    `).get(sha256(Buffer.from(body.code, 'base64url'))) as { request_id: string; democracy_session_id: string; state: string } | undefined
    if (!grant || grant.democracy_session_id !== ctx.session!.id) throw new ApiError('CODE_INVALID', 'This verification code is not valid here.')
    if (!timingSafeEqual(Buffer.from(grant.state, 'base64url'), Buffer.from(body.state, 'base64url'))) {
      throw new ApiError('STATE_MISMATCH', 'The verification state did not match this request.')
    }

    let failure: ErrorCode | undefined
    ctx.db.transaction(() => {
      const time = ctx.now()
      const code = ctx.db.prepare('SELECT * FROM authorization_codes WHERE request_id = ?').get(grant.request_id) as CodeRow
      const request = findRequest(ctx.db, grant.request_id) as RequestRow
      if (code.consumed_at !== null) { failure = 'CODE_USED'; return }
      if (code.expires_at <= time) {
        ctx.db.prepare("UPDATE verification_requests SET status = 'expired', resolved_at = ? WHERE id = ? AND status = 'authorized'")
          .run(time, request.id)
        failure = 'CODE_EXPIRED'
        return
      }
      if (request.status !== 'authorized') { failure = request.status === 'expired' ? 'REQUEST_EXPIRED' : 'REQUEST_CLOSED'; return }

      // From here the grant is valid. Business rejections consume it and record a terminal result.
      // One wallet is one voter: the key is derived from the wallet and the poll, so it cannot be linked across polls.
      const voterKey = deriveVoterKey(ctx.config.voterKey, request.poll_id, code.user_id)
      const open = ctx.db.prepare('SELECT 1 FROM polls p JOIN demo_rounds r ON r.id = p.round_id WHERE p.id = ? AND r.closed_at IS NULL')
        .get(request.poll_id)
      let rejection: ErrorCode | undefined
      if (!open) rejection = 'POLL_CLOSED'
      else if (ctx.db.prepare('SELECT 1 FROM protected_votes WHERE poll_id = ? AND voter_key = ?').get(request.poll_id, voterKey)) {
        rejection = 'DUPLICATE_VOTE'
      }
      ctx.db.prepare('UPDATE authorization_codes SET consumed_at = ? WHERE request_id = ? AND consumed_at IS NULL').run(time, request.id)
      if (rejection) {
        ctx.db.prepare("UPDATE verification_requests SET status = 'rejected', terminal_code = ?, resolved_at = ? WHERE id = ?")
          .run(rejection, time, request.id)
        countOutcome(ctx.db, request.poll_id, rejection)
        failure = rejection
        return
      }
      ctx.db.prepare(`
        INSERT INTO protected_votes (id, poll_id, option_id, poll_mode, voter_key, created_at) VALUES (?, ?, ?, 'protected', ?, ?)
      `).run(newId(), request.poll_id, request.option_id, voterKey, time)
      ctx.db.prepare(`
        INSERT INTO option_tallies (poll_id, option_id, votes) VALUES (?, ?, 1)
        ON CONFLICT(poll_id, option_id) DO UPDATE SET votes = votes + 1
      `).run(request.poll_id, request.option_id)
      ctx.db.prepare("UPDATE verification_requests SET status = 'accepted', resolved_at = ? WHERE id = ?").run(time, request.id)
      countOutcome(ctx.db, request.poll_id, 'ACCEPTED')
    }).immediate()
    if (failure) throw new ApiError(failure, 'The vote could not be recorded.')
    return { status: 201, body: { status: 'accepted' as const, reason: null } }
  })

  tools.register(router, 'democracy', 'verificationResult', (input, ctx) => {
    const time = ctx.now()
    const request = findRequest(ctx.db, input.params.requestId)
    if (!request || request.democracy_session_id !== ctx.session!.id) throw new ApiError('NOT_FOUND', 'Verification request not found.')
    let status = request.status
    if (status === 'pending' && request.expires_at <= time) status = 'expired'
    if (status === 'authorized') {
      const code = ctx.db.prepare('SELECT expires_at, consumed_at FROM authorization_codes WHERE request_id = ?')
        .get(request.id) as { expires_at: number; consumed_at: number | null } | undefined
      if (code && code.consumed_at === null && code.expires_at <= time) status = 'expired'
    }
    if (status !== request.status) {
      ctx.db.prepare("UPDATE verification_requests SET status = 'expired', resolved_at = ? WHERE id = ? AND status IN ('pending', 'authorized')")
        .run(time, request.id)
    }
    if (status === 'rejected') {
      const known = errorCodeSchema.safeParse(request.terminal_code)
      return { body: { status, reason: known.success ? known.data : 'AUTHORIZATION_REQUIRED' as ErrorCode } }
    }
    return { body: { status, reason: null } }
  })

  tools.register(router, 'democracy', 'reset', (input, ctx) => {
    if (!ctx.config.demoEnabled) throw new ApiError('DEMO_DISABLED', 'Demo reset is disabled.')
    const adminId = ctx.session!.adminId!
    const roundId = ctx.db.transaction(() => {
      const time = ctx.now()
      const round = ctx.db.prepare('SELECT id FROM demo_rounds WHERE closed_at IS NULL').get() as { id: string } | undefined
      if (!round || round.id !== input.body.roundId) throw new ApiError('POLL_CLOSED', 'This round has already been closed.')
      ctx.db.prepare('UPDATE demo_rounds SET closed_at = ? WHERE id = ?').run(time, round.id)
      const open = "SELECT r.id FROM verification_requests r JOIN polls p ON p.id = r.poll_id WHERE p.round_id = ? AND r.status IN ('pending', 'authorized')"
      ctx.db.prepare(`UPDATE authorization_codes SET consumed_at = ? WHERE consumed_at IS NULL AND request_id IN (${open})`).run(time, round.id)
      ctx.db.prepare(`
        UPDATE verification_requests SET status = 'rejected', terminal_code = 'POLL_CLOSED', resolved_at = ? WHERE id IN (${open})
      `).run(time, round.id)
      const next = createRound(ctx.db, ctx.config.voterKey, time)
      writeAudit(ctx.db, 'demo.reset', { actorAdminId: adminId, targetKind: 'round', targetId: round.id, outcome: 'ok', time })
      return next
    }).immediate()
    return { status: 201, body: { roundId } }
  })
}
