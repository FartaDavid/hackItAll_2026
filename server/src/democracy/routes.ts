import { createHmac, timingSafeEqual } from 'node:crypto'
import type { ErrorCode, RouteOutput } from '@origin/shared'
import type { Router } from 'express'
import { findPassById } from '../authority/passes.js'
import { createRound } from '../platform/database.js'
import type { Database } from '../platform/database.js'
import { ApiError } from '../platform/errors.js'
import type { RouterTools } from '../platform/http.js'
import { findRequest } from '../platform/requests.js'
import type { RequestRow } from '../platform/requests.js'
import { newId, newSecret32, sha256, writeAudit } from '../platform/util.js'

const requestLifetime = 180
const audience = 'origin-democracy'

type OptionKey = 'yes' | 'no' | 'abstain'
type PollRow = { id: string; mode: 'unprotected' | 'protected'; question: string; closed_at: number | null }
type CodeRow = { request_id: string; pass_id: string; expires_at: number; consumed_at: number | null }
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

function roundView(db: Database, demoEnabled: boolean): RouteOutput<'polls'> {
  return db.transaction(() => {
    const round = db.prepare('SELECT id FROM demo_rounds WHERE closed_at IS NULL').get() as { id: string } | undefined
    if (!round) throw new ApiError('NOT_FOUND', 'No voting round is active.')
    const polls = db.prepare("SELECT id, mode, question FROM polls WHERE round_id = ? ORDER BY mode = 'protected', mode").all(round.id) as
      { id: string; mode: 'unprotected' | 'protected'; question: string }[]
    const view = polls.map(poll => {
      const table = poll.mode === 'protected' ? 'protected_votes' : 'unprotected_votes'
      const tally = new Map((db.prepare(`SELECT option_id, COUNT(*) AS votes FROM ${table} WHERE poll_id = ? GROUP BY option_id`)
        .all(poll.id) as { option_id: string; votes: number }[]).map(row => [row.option_id, row.votes]))
      const options = (db.prepare('SELECT id, option_key, label FROM poll_options WHERE poll_id = ? ORDER BY position')
        .all(poll.id) as OptionRow[]).map(option => ({ id: option.id, key: option.option_key, label: option.label, votes: tally.get(option.id) ?? 0 }))
      const counters = db.prepare('SELECT outcome, count FROM vote_counters WHERE poll_id = ?').all(poll.id) as { outcome: string; count: number }[]
      const accepted = counters.find(row => row.outcome === 'ACCEPTED')?.count ?? 0
      const rejected = counters.filter(row => row.outcome !== 'ACCEPTED').reduce((sum, row) => sum + row.count, 0)
      const sources = { visitor: 0, synthetic: 0, verified: 0 }
      if (poll.mode === 'protected') sources.verified = options.reduce((sum, option) => sum + option.votes, 0)
      else {
        for (const row of db.prepare('SELECT source, COUNT(*) AS votes FROM unprotected_votes WHERE poll_id = ? GROUP BY source')
          .all(poll.id) as { source: 'visitor' | 'synthetic'; votes: number }[]) sources[row.source] = row.votes
      }
      return { id: poll.id, mode: poll.mode, question: poll.question, options, attempted: accepted + rejected, accepted, rejected, sources }
    })
    return { id: round.id, demoEnabled, polls: view } as RouteOutput<'polls'>
  })()
}

export function mountDemocracyRoutes(router: Router, tools: RouterTools) {
  tools.register(router, 'democracy', 'polls', (_input, ctx) => ({ body: roundView(ctx.db, ctx.config.demoEnabled) }))

  tools.register(router, 'democracy', 'visitVote', (input, ctx) => {
    if (!ctx.config.demoEnabled) throw new ApiError('DEMO_DISABLED', 'Demo voting is disabled.')
    const { pollId, optionId, submissionId } = input.body
    return ctx.db.transaction(() => {
      requirePoll(ctx.db, pollId, 'unprotected')
      requireOption(ctx.db, pollId, optionId)
      const existing = ctx.db.prepare("SELECT option_id FROM unprotected_votes WHERE poll_id = ? AND session_id = ? AND submission_id = ? AND source = 'visitor'")
        .get(pollId, ctx.session!.id, submissionId) as { option_id: string } | undefined
      if (existing) {
        if (existing.option_id !== optionId) throw new ApiError('INVALID_INPUT', 'That submission ID was already used for a different choice.')
        return { status: 200, body: { status: 'accepted' as const } }
      }
      ctx.db.prepare(`
        INSERT INTO unprotected_votes (id, poll_id, option_id, poll_mode, source, session_id, submission_id, created_at)
        VALUES (?, ?, ?, 'unprotected', 'visitor', ?, ?, ?)
      `).run(newId(), pollId, optionId, ctx.session!.id, submissionId, ctx.now())
      countOutcome(ctx.db, pollId, 'ACCEPTED')
      return { status: 201, body: { status: 'accepted' as const } }
    }).immediate()
  })

  tools.register(router, 'democracy', 'createVerification', (input, ctx) => {
    const { pollId, optionId } = input.body
    const requestId = newId()
    const state = newSecret32()
    ctx.db.transaction(() => {
      requirePoll(ctx.db, pollId, 'protected')
      requireOption(ctx.db, pollId, optionId)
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
      const pass = findPassById(ctx.db, code.pass_id)
      const voterKey = pass && createHmac('sha256', ctx.config.voterKey)
        .update(JSON.stringify(['origin-voter-v1', request.poll_id, pass.roster_id])).digest()
      const open = ctx.db.prepare('SELECT 1 FROM polls p JOIN demo_rounds r ON r.id = p.round_id WHERE p.id = ? AND r.closed_at IS NULL')
        .get(request.poll_id)
      let rejection: ErrorCode | undefined
      if (!open) rejection = 'POLL_CLOSED'
      else if (!pass) rejection = 'PASS_INVALID'
      else if (pass.revoked_at !== null) rejection = 'PASS_REVOKED'
      else if (pass.expires_at <= time) rejection = 'PASS_EXPIRED'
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
    if (status === 'rejected') return { body: { status, reason: request.terminal_code as ErrorCode } }
    return { body: { status, reason: null } }
  })

  tools.register(router, 'democracy', 'runs', (_input, ctx) => {
    const rows = ctx.db.prepare(`
      SELECT a.* FROM attack_runs a JOIN demo_rounds r ON r.id = a.round_id
      WHERE r.closed_at IS NULL ORDER BY a.created_at DESC, a.rowid DESC LIMIT 10
    `).all() as {
      id: string; scenario: 'bulk_votes' | 'credential_checks'; requested_count: 100 | 1000 | 10000 | null
      status: 'queued' | 'running' | 'completed' | 'failed'; summary_json: string; duration_ms: number | null
    }[]
    return { body: { items: rows.map(row => {
      const summary = JSON.parse(row.summary_json) as { modes?: RouteOutput<'runs'>['items'][number]['modes']; checks?: RouteOutput<'runs'>['items'][number]['checks'] }
      return { id: row.id, scenario: row.scenario, status: row.status, count: row.requested_count,
        durationMs: row.duration_ms, modes: summary.modes ?? null, checks: summary.checks ?? [] }
    }) } }
  })

  tools.register(router, 'democracy', 'reset', (input, ctx) => {
    if (!ctx.config.demoEnabled) throw new ApiError('DEMO_DISABLED', 'Demo reset is disabled.')
    const adminId = ctx.session!.adminId!
    const roundId = ctx.db.transaction(() => {
      const time = ctx.now()
      if (ctx.db.prepare("SELECT 1 FROM attack_runs WHERE status IN ('queued', 'running')").get()) {
        throw new ApiError('RUN_IN_PROGRESS', 'Wait for the active simulation run to finish before resetting.')
      }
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
