import { localOrigin, routes } from '@origin/shared'
import type { AppName, ErrorCode, RouteId, RouteOutput, SessionView } from '@origin/shared'
import type { Transport } from './index.js'

const csrfToken = 'A'.repeat(43)
const sharedMockState = 'B'.repeat(42) + 'A'
const sharedMockCode = 'C'.repeat(42) + 'A'
const challengeOptions = { challenge: csrfToken, rpId: 'wallet.localhost', timeout: 120000, userVerification: 'required' } as const
const question = 'Should autonomous artificial intelligence systems have the same voting rights as biological humans?'
const mockTime = 1796486400

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input)
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function makeMockPassJwt(passId: string, issuedAt: number, expiresAt: number): string {
  const header = toBase64Url(JSON.stringify({ alg: 'Ed25519', typ: 'origin-human-pass+jwt', kid: 'origin-demo-1' }))
  const payload = toBase64Url(JSON.stringify({
    iss: localOrigin('authority'),
    aud: 'origin-verifier',
    jti: passId,
    sub: 'holder_demo_01',
    credential_type: 'ORIGIN_HUMAN_PASS',
    verification_method: 'IN_PERSON_DEMO_ROSTER',
    cnf: { webauthn_binding: csrfToken },
    iat: issuedAt,
    exp: expiresAt,
  }))
  const signature = 'D'.repeat(85) + 'A'
  return `${header}.${payload}.${signature}`
}

const sampleJwt = makeMockPassJwt('pass_1', mockTime, mockTime + 2592000)
const enrollment = { id: 'en_1', status: 'pending', createdAt: mockTime, expiresAt: mockTime + 600, decisionReason: null } as const
const approved = { ...enrollment, status: 'approved' } as const
const pass = { id: 'pass_1', status: 'valid', issuedAt: mockTime, expiresAt: mockTime + 2592000, jwt: sampleJwt } as const
const polls: RouteOutput<'polls'> = {
  id: 'round_1', demoEnabled: true,
  polls: [
    { id: 'poll_open', mode: 'unprotected', question, options: [
      { id: 'opt_yes', key: 'yes', label: 'Yes', votes: 10 },
      { id: 'opt_no', key: 'no', label: 'No', votes: 1 },
      { id: 'opt_abstain', key: 'abstain', label: 'Abstain', votes: 0 },
    ], attempted: 11, accepted: 11, rejected: 0, sources: { visitor: 1, synthetic: 10, verified: 0 } },
    { id: 'poll_protected', mode: 'protected', question, options: [
      { id: 'opt_yes', key: 'yes', label: 'Yes', votes: 0 },
      { id: 'opt_no', key: 'no', label: 'No', votes: 1 },
      { id: 'opt_abstain', key: 'abstain', label: 'Abstain', votes: 0 },
    ], attempted: 1, accepted: 1, rejected: 0, sources: { visitor: 0, synthetic: 0, verified: 1 } },
  ],
}
const callback = `${localOrigin('democracy')}/verify/callback`
const metrics = { attempted: 0, accepted: 0, rejected: 0, rejectionReasons: {} }
const initialRun = { id: 'run_1', status: 'queued', durationMs: null, checks: [] } as const

const fixtures: { [K in RouteId]: RouteOutput<K> } = {
  session: { principal: 'anonymous', csrfToken },
  logout: undefined,
  adminLogin: { principal: 'admin', csrfToken },
  registerOptions: {
    challengeId: 'ch_1', optionsJSON: {
      challenge: csrfToken, rp: { id: 'wallet.localhost', name: 'ORIGIN Wallet' },
      user: { id: csrfToken, name: 'origin-guest', displayName: 'ORIGIN participant' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], timeout: 120000, attestation: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    },
  },
  registerVerify: { principal: 'wallet', csrfToken },
  loginOptions: { challengeId: 'ch_2', optionsJSON: challengeOptions },
  loginVerify: { principal: 'wallet', csrfToken },
  createEnrollment: { enrollment, token: 'A'.repeat(22) },
  walletStatus: { status: 'pending', enrollment, pass: null },
  enrollments: { items: [enrollment] },
  resolveEnrollment: enrollment,
  decideEnrollment: { enrollment: approved, passId: pass.id },
  roster: { items: [{ seatCode: 'JURY-01', label: 'Jury seat 01', issued: false }] },
  passes: { items: [{ id: pass.id, seatCode: 'JURY-01', status: pass.status, expiresAt: pass.expiresAt }] },
  revokePass: { id: pass.id, status: 'revoked' },
  createVerification: { requestId: 'vr_1', state: sharedMockState, redirectUrl: `${localOrigin('wallet')}/verify#request=vr_1` },
  verificationRequest: { requestId: 'vr_1', site: 'ORIGIN Democracy', siteOrigin: localOrigin('democracy'),
    question, optionLabel: 'Yes', expiresAt: mockTime + 180 },
  declineVerification: { redirectUrl: `${callback}#state=${sharedMockState}&outcome=declined` },
  verificationOptions: { challengeId: 'ch_3', optionsJSON: { ...challengeOptions, allowCredentials: [{ id: 'AQ', type: 'public-key' }] } },
  authorizeVerification: { redirectUrl: `${callback}#code=${sharedMockCode}&state=${sharedMockState}` },
  completeVote: { status: 'accepted', reason: null },
  verificationResult: { status: 'accepted', reason: null },
  polls,
  visitVote: { status: 'accepted' },
  startRun: { ...initialRun, checks: [], scenario: 'bulk_votes', count: 100, modes: { unprotected: metrics, protected: metrics } },
  runs: { items: [] },
  reset: { roundId: 'round_2' },
  stats: { pending: 1, approved: 0, rejected: 0, expired: 0, validPasses: 0, revokedPasses: 0 },
  audit: { items: [] },
}

export const walletFixtures = {
  pending: fixtures.walletStatus,
  approved: { status: 'approved', enrollment: approved, pass },
  rejected: { status: 'rejected', enrollment: { ...enrollment, status: 'rejected', decisionReason: 'not_present' }, pass: null },
  expired: { status: 'expired', enrollment: { ...enrollment, status: 'expired' }, pass: null },
  revoked: { status: 'revoked', enrollment: approved, pass: { ...pass, status: 'revoked' } },
} satisfies Record<string, RouteOutput<'walletStatus'>>

export type MockScenario = keyof typeof walletFixtures | 'registered' | 'duplicate'

export function validateMockFixtures() {
  for (const key of Object.keys(fixtures) as RouteId[]) routes[key].output.parse(fixtures[key])
  for (const status of Object.values(walletFixtures)) routes.walletStatus.output.parse(status)
}

type StoredEnrollment = RouteOutput<'resolveEnrollment'> & { token?: string }
type StoredPass = RouteOutput<'passes'>['items'][number]
type StoredRoster = RouteOutput<'roster'>['items'][number]
type StoredAudit = RouteOutput<'audit'>['items'][number]
type StoredRun = RouteOutput<'startRun'> & { _completesAt?: number; _applied?: boolean; _optionKey?: 'yes' | 'no' | 'abstain' }
type StoredVerification = {
  requestId: string
  pollId: string
  optionId: string
  optionKey: 'yes' | 'no' | 'abstain'
  optionLabel: string
  state: string
  status: RouteOutput<'verificationResult'>['status']
  reason: RouteOutput<'verificationResult'>['reason']
  expiresAt: number
}

type MockState = {
  session: SessionView
  seq: number
  walletState: RouteOutput<'walletStatus'>
  enrollments: StoredEnrollment[]
  roster: StoredRoster[]
  passes: StoredPass[]
  audit: StoredAudit[]
  round: RouteOutput<'polls'>
  runs: StoredRun[]
  visitorSubmissions: Record<string, string>
  verifications: Record<string, StoredVerification>
  protectedVotedInRound: boolean
}

const credentialCheckResults: RouteOutput<'startRun'>['checks'] = [
  { fixture: 'Synthetic identities without enrollment', expected: 'AUTHORIZATION_REQUIRED', observed: 'AUTHORIZATION_REQUIRED', passed: true },
  { fixture: 'Fabricated pass (unknown key)', expected: 'PASS_INVALID', observed: 'PASS_INVALID', passed: true },
  { fixture: 'Modified pass claims (tampered JWS)', expected: 'PASS_INVALID', observed: 'PASS_INVALID', passed: true },
  { fixture: 'Copied pass without fresh WebAuthn proof', expected: 'WEBAUTHN_FAILED', observed: 'WEBAUTHN_FAILED', passed: true },
  { fixture: 'Previously claimed challenge replay', expected: 'CHALLENGE_USED', observed: 'CHALLENGE_USED', passed: true },
  { fixture: 'Previously consumed authorization code', expected: 'CODE_USED', observed: 'CODE_USED', passed: true },
  { fixture: 'Second approved ballot for same participant', expected: 'DUPLICATE_VOTE', observed: 'DUPLICATE_VOTE', passed: true },
  { fixture: 'Expired Human Pass at redemption', expected: 'PASS_EXPIRED', observed: 'PASS_EXPIRED', passed: true },
  { fixture: 'Revoked Human Pass at redemption', expected: 'PASS_REVOKED', observed: 'PASS_REVOKED', passed: true },
  { fixture: 'Valid control (bound pass + fresh UV)', expected: 'ACCEPTED', observed: 'ACCEPTED', passed: true },
]

function nowUnix() {
  return Math.floor(Date.now() / 1000)
}

function makeWalletState(scenario: MockScenario, now: number): RouteOutput<'walletStatus'> {
  const en = { id: 'en_live_1', status: 'pending' as const, createdAt: now - 45, expiresAt: now + 555, decisionReason: null }
  const enApproved = { ...en, status: 'approved' as const }
  const validPass = {
    id: 'pass_live_1',
    status: 'valid' as const,
    issuedAt: now - 300,
    expiresAt: now + 30 * 86400,
    jwt: makeMockPassJwt('pass_live_1', now - 300, now + 30 * 86400),
  }
  switch (scenario) {
    case 'registered':
      return { status: 'registered', enrollment: null, pass: null }
    case 'approved':
    case 'duplicate':
      return { status: 'approved', enrollment: enApproved, pass: validPass }
    case 'rejected':
      return { status: 'rejected', enrollment: { ...en, status: 'rejected', decisionReason: 'not_present' }, pass: null }
    case 'expired':
      return { status: 'expired', enrollment: { ...en, status: 'expired', expiresAt: now - 30 }, pass: null }
    case 'revoked':
      return { status: 'revoked', enrollment: enApproved, pass: { ...validPass, status: 'revoked' } }
    case 'pending':
    default:
      return { status: 'pending', enrollment: en, pass: null }
  }
}

function createInitialState(scenario: MockScenario): MockState {
  const now = nowUnix()
  const roster: StoredRoster[] = Array.from({ length: 12 }, (_, idx) => {
    const num = String(idx + 1).padStart(2, '0')
    return { seatCode: `JURY-${num}`, label: `Jury seat ${num}`, issued: idx < 2 }
  })
  const initialEnrollments: StoredEnrollment[] = [
    { id: 'en_1', status: 'pending', createdAt: now - 90, expiresAt: now + 510, decisionReason: null, token: 'A'.repeat(22) },
    { id: 'en_2', status: 'pending', createdAt: now - 210, expiresAt: now + 390, decisionReason: null, token: 'B'.repeat(21) + 'A' },
    { id: 'en_3', status: 'approved', createdAt: now - 1400, expiresAt: now - 800, decisionReason: null },
    { id: 'en_4', status: 'approved', createdAt: now - 2200, expiresAt: now - 1600, decisionReason: null },
    { id: 'en_5', status: 'rejected', createdAt: now - 3100, expiresAt: now - 2500, decisionReason: 'not_present' },
    { id: 'en_6', status: 'expired', createdAt: now - 4200, expiresAt: now - 3600, decisionReason: null },
  ]
  const initialPasses: StoredPass[] = [
    { id: 'pass_2', seatCode: 'JURY-02', status: 'valid', expiresAt: now + 30 * 86400 },
    { id: 'pass_1', seatCode: 'JURY-01', status: 'valid', expiresAt: now + 30 * 86400 },
  ]
  const initialAudit: StoredAudit[] = [
    { id: 'audit_3', event: 'enrollment.approved', actorAdminId: 'admin_demo_1', targetId: 'en_3', outcome: 'ok', createdAt: now - 1340 },
    { id: 'audit_2', event: 'enrollment.approved', actorAdminId: 'admin_demo_1', targetId: 'en_4', outcome: 'ok', createdAt: now - 2100 },
    { id: 'audit_1', event: 'admin.login', actorAdminId: 'admin_demo_1', targetId: null, outcome: 'ok', createdAt: now - 2400 },
  ]
  const initialRound: RouteOutput<'polls'> = {
    id: 'round_1',
    demoEnabled: true,
    polls: [
      {
        id: 'poll_open',
        mode: 'unprotected',
        question,
        options: [
          { id: 'opt_yes', key: 'yes', label: 'Yes', votes: 10 },
          { id: 'opt_no', key: 'no', label: 'No', votes: 1 },
          { id: 'opt_abstain', key: 'abstain', label: 'Abstain', votes: 0 },
        ],
        attempted: 11,
        accepted: 11,
        rejected: 0,
        sources: { visitor: 1, synthetic: 10, verified: 0 },
      },
      {
        id: 'poll_protected',
        mode: 'protected',
        question,
        options: [
          { id: 'opt_yes', key: 'yes', label: 'Yes', votes: 0 },
          { id: 'opt_no', key: 'no', label: 'No', votes: 1 },
          { id: 'opt_abstain', key: 'abstain', label: 'Abstain', votes: 0 },
        ],
        attempted: 1,
        accepted: 1,
        rejected: 0,
        sources: { visitor: 0, synthetic: 0, verified: 1 },
      },
    ],
  }
  return {
    session: { ...fixtures.session },
    seq: 10,
    walletState: makeWalletState(scenario, now),
    enrollments: initialEnrollments,
    roster,
    passes: initialPasses,
    audit: initialAudit,
    round: initialRound,
    runs: [],
    visitorSubmissions: {},
    verifications: {},
    protectedVotedInRound: scenario === 'duplicate',
  }
}

function getStorageKey(app: AppName) {
  return `origin_mock_v1_${app}`
}

function canUseStorage() {
  try {
    return typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined'
  } catch {
    return false
  }
}

export function setBrowserMockWalletScenario(scenario: MockScenario) {
  if (!canUseStorage()) return
  const key = getStorageKey('wallet')
  const raw = window.sessionStorage.getItem(key)
  const state: MockState = raw ? JSON.parse(raw) : createInitialState(scenario)
  state.walletState = makeWalletState(scenario, nowUnix())
  if (state.session.principal === 'anonymous') {
    state.session = { principal: 'wallet', csrfToken }
  }
  window.sessionStorage.setItem(key, JSON.stringify(state))
}

export function resetBrowserMockState(app: AppName) {
  if (!canUseStorage()) return
  window.sessionStorage.removeItem(getStorageKey(app))
}

export function createMockTransport(
  scenario: keyof typeof walletFixtures | 'duplicate' = 'pending',
  options: { persist?: boolean } = {},
): Transport {
  const persist = options.persist ?? false
  let memoryState = createInitialState(scenario)

  const readState = (app: AppName): MockState => {
    if (persist && canUseStorage()) {
      const raw = window.sessionStorage.getItem(getStorageKey(app))
      if (raw) {
        try {
          return JSON.parse(raw) as MockState
        } catch {
          // Fall through to reset
        }
      }
      const fresh = createInitialState(scenario)
      window.sessionStorage.setItem(getStorageKey(app), JSON.stringify(fresh))
      return fresh
    }
    return memoryState
  }

  const writeState = (app: AppName, state: MockState) => {
    memoryState = state
    if (persist && canUseStorage()) {
      window.sessionStorage.setItem(getStorageKey(app), JSON.stringify(state))
    }
  }

  const error = (code: ErrorCode, status: number, message = 'Fixture response for this development scenario.') =>
    Response.json({ error: { code, message, requestId: 'fixture' } }, { status })

  const advanceRuns = (state: MockState) => {
    const nowMs = Date.now()
    for (const run of state.runs) {
      if ((run.status === 'queued' || run.status === 'running') && run._completesAt && nowMs >= run._completesAt) {
        run.status = 'completed'
        if (run.scenario === 'bulk_votes' && run.count && !run._applied) {
          run._applied = true
          const optionKey = run._optionKey ?? 'yes'
          const unprotected = state.round.polls[0]
          const opt = unprotected.options.find(o => o.key === optionKey)
          if (opt) opt.votes += run.count
          unprotected.attempted += run.count
          unprotected.accepted += run.count
          unprotected.sources.synthetic += run.count
          run.durationMs = run.count === 100 ? 184 : run.count === 1000 ? 642 : 2890
          run.modes = {
            unprotected: { attempted: run.count, accepted: run.count, rejected: 0, rejectionReasons: {} },
            protected: {
              attempted: run.count,
              accepted: 0,
              rejected: run.count,
              rejectionReasons: { AUTHORIZATION_REQUIRED: run.count },
            },
          }
        } else if (run.scenario === 'credential_checks') {
          run.durationMs = 215
          run.checks = credentialCheckResults
        }
      } else if (run.status === 'queued' && run._completesAt && nowMs >= run._completesAt - 900) {
        run.status = 'running'
      }
    }
  }

  const sanitizeRun = (run: StoredRun): RouteOutput<'startRun'> => ({
    id: run.id,
    scenario: run.scenario,
    status: run.status,
    count: run.count,
    durationMs: run.durationMs,
    modes: run.modes,
    checks: run.checks,
  })

  return async ({ app, key, url, init }) => {
    const state = readState(app)
    const now = nowUnix()
    const status = routes[key].statuses[0]
    const parsedUrl = new URL(url, 'http://localhost')
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}

    if (key === 'session') {
      return Response.json(state.session)
    }

    if (key === 'logout') {
      if (state.session.principal === 'admin' || state.session.principal === 'operator') {
        state.audit.unshift({
          id: `audit_${++state.seq}`,
          event: 'admin.logout',
          actorAdminId: 'admin_demo_1',
          targetId: null,
          outcome: 'ok',
          createdAt: now,
        })
      }
      state.session = { principal: 'anonymous', csrfToken }
      writeState(app, state)
      return new Response(null, { status })
    }

    if (key === 'adminLogin') {
      const username = String(body.username ?? '')
      if (username === 'bad-user' || String(body.password ?? '') === 'wrong-password-test') {
        return error('BAD_LOGIN', 401, 'Invalid username or password.')
      }
      const principal = app === 'democracy' && username.includes('operator') ? 'operator' : 'admin'
      state.session = { principal, csrfToken }
      state.audit.unshift({
        id: `audit_${++state.seq}`,
        event: 'admin.login',
        actorAdminId: principal === 'operator' ? 'operator_demo_1' : 'admin_demo_1',
        targetId: null,
        outcome: 'ok',
        createdAt: now,
      })
      writeState(app, state)
      return Response.json(state.session)
    }

    if (key === 'registerVerify') {
      state.session = { principal: 'wallet', csrfToken }
      state.walletState = { status: 'registered', enrollment: null, pass: null }
      writeState(app, state)
      return Response.json(state.session, { status })
    }

    if (key === 'loginVerify') {
      state.session = { principal: 'wallet', csrfToken }
      writeState(app, state)
      return Response.json(state.session)
    }

    if (key === 'createEnrollment') {
      if (state.walletState.pass) {
        return error('DUPLICATE_ENROLLMENT', 409, 'This Wallet already has an issued Human Pass.')
      }
      if (state.walletState.enrollment?.status === 'pending' && !body.replaceEnrollmentId) {
        return error('ENROLLMENT_PENDING', 409, 'An enrollment request is already pending.')
      }
      const newEnrollment = {
        id: `en_${++state.seq}`,
        status: 'pending' as const,
        createdAt: now,
        expiresAt: now + 600,
        decisionReason: null,
      }
      const token = 'A'.repeat(22)
      state.walletState = { status: 'pending', enrollment: newEnrollment, pass: null }
      writeState(app, state)
      return Response.json({ enrollment: newEnrollment, token }, { status })
    }

    if (key === 'walletStatus') {
      if (!persist && scenario !== 'duplicate') {
        return Response.json(walletFixtures[scenario])
      }
      return Response.json(state.walletState)
    }

    if (key === 'enrollments') {
      const requestedStatus = parsedUrl.searchParams.get('status') ?? 'pending'
      const items = state.enrollments
        .filter(item => item.status === requestedStatus)
        .map(({ token: _t, ...view }) => view)
      return Response.json({ items })
    }

    if (key === 'resolveEnrollment') {
      const token = String(body.token ?? '')
      if (token.startsWith('BAD')) {
        return error('ENROLLMENT_TOKEN_INVALID', 404, 'Enrollment code not found.')
      }
      const match = state.enrollments.find(item => item.token === token && item.status === 'pending')
        ?? state.enrollments.find(item => item.status === 'pending')
      if (!match) {
        const fresh: StoredEnrollment = {
          id: `en_${++state.seq}`,
          status: 'pending',
          createdAt: now - 20,
          expiresAt: now + 580,
          decisionReason: null,
          token,
        }
        state.enrollments.unshift(fresh)
        writeState(app, state)
        const { token: _t, ...view } = fresh
        return Response.json(view)
      }
      const { token: _t, ...view } = match
      return Response.json(view)
    }

    if (key === 'decideEnrollment') {
      const matchId = parsedUrl.pathname.match(/\/enrollments\/([^/]+)\/decision$/)?.[1]
      const target = state.enrollments.find(item => item.id === matchId)
      if (!target) return error('NOT_FOUND', 404, 'Enrollment request not found.')
      if (target.status !== 'pending') return error('ENROLLMENT_CLOSED', 409, 'Enrollment request already decided.')

      if (body.decision === 'approve') {
        // A seat is optional. Without one the mock records a fresh seat, like the live server.
        let seatCode = String(body.seatCode ?? '').trim().toUpperCase()
        if (seatCode) {
          const seat = state.roster.find(r => r.seatCode === seatCode)
          if (!seat) return error('NOT_FOUND', 404, 'Roster seat not found.')
          if (seat.issued) {
            return error('DUPLICATE_ENROLLMENT', 409, 'That roster seat already has an issued Human Pass.')
          }
          seat.issued = true
        } else {
          seatCode = `P-${String(++state.seq).padStart(8, '0')}`
          state.roster.push({ seatCode, label: 'Verified participant', issued: true })
        }
        target.status = 'approved'
        target.decisionReason = null
        const newPassId = `pass_${++state.seq}`
        state.passes.unshift({ id: newPassId, seatCode, status: 'valid', expiresAt: now + 30 * 86400 })
        state.audit.unshift({
          id: `audit_${++state.seq}`,
          event: 'enrollment.approved',
          actorAdminId: 'admin_demo_1',
          targetId: target.id,
          outcome: 'ok',
          createdAt: now,
        })
        writeState(app, state)
        const { token: _t, ...view } = target
        return Response.json({ enrollment: view, passId: newPassId })
      }

      target.status = 'rejected'
      target.decisionReason = body.reason as 'not_present' | 'not_on_roster' | 'other'
      state.audit.unshift({
        id: `audit_${++state.seq}`,
        event: 'enrollment.rejected',
        actorAdminId: 'admin_demo_1',
        targetId: target.id,
        outcome: String(body.reason),
        createdAt: now,
      })
      writeState(app, state)
      const { token: _t, ...view } = target
      return Response.json({ enrollment: view, passId: null })
    }

    if (key === 'roster') {
      return Response.json({ items: state.roster })
    }

    if (key === 'passes') {
      return Response.json({ items: state.passes })
    }

    if (key === 'revokePass') {
      const passId = parsedUrl.pathname.match(/\/passes\/([^/]+)\/revoke$/)?.[1]
      const target = state.passes.find(p => p.id === passId)
      if (!target) return error('NOT_FOUND', 404, 'Human Pass not found.')
      if (target.status !== 'revoked') {
        target.status = 'revoked'
        state.audit.unshift({
          id: `audit_${++state.seq}`,
          event: 'pass.revoked',
          actorAdminId: 'admin_demo_1',
          targetId: target.id,
          outcome: String(body.reason ?? 'holder_request'),
          createdAt: now,
        })
        writeState(app, state)
      }
      return Response.json({ id: target.id, status: 'revoked' })
    }

    if (key === 'stats') {
      const stats = {
        pending: state.enrollments.filter(e => e.status === 'pending').length,
        approved: state.enrollments.filter(e => e.status === 'approved').length,
        rejected: state.enrollments.filter(e => e.status === 'rejected').length,
        expired: state.enrollments.filter(e => e.status === 'expired').length,
        validPasses: state.passes.filter(p => p.status === 'valid').length,
        revokedPasses: state.passes.filter(p => p.status === 'revoked').length,
      }
      return Response.json(stats)
    }

    if (key === 'audit') {
      const limit = Number(parsedUrl.searchParams.get('limit') ?? '20')
      return Response.json({ items: state.audit.slice(0, limit) })
    }

    if (key === 'polls') {
      advanceRuns(state)
      writeState(app, state)
      return Response.json(state.round)
    }

    if (key === 'visitVote') {
      if (!state.round.demoEnabled) return error('DEMO_DISABLED', 403, 'Demo voting is disabled.')
      const unprotected = state.round.polls[0]
      if (body.pollId !== unprotected.id) return error('POLL_CLOSED', 409, 'This voting round has closed.')
      const opt = unprotected.options.find(o => o.id === body.optionId)
      if (!opt) return error('OPTION_INVALID', 400, 'Option not found on this poll.')
      const submissionId = String(body.submissionId ?? '')
      if (state.visitorSubmissions[submissionId]) {
        if (state.visitorSubmissions[submissionId] !== opt.id) {
          return error('INVALID_INPUT', 400, 'Submission ID reused with another option.')
        }
        return Response.json({ status: 'accepted' }, { status: 200 })
      }
      state.visitorSubmissions[submissionId] = opt.id
      opt.votes += 1
      unprotected.attempted += 1
      unprotected.accepted += 1
      unprotected.sources.visitor += 1
      writeState(app, state)
      return Response.json({ status: 'accepted' }, { status: 201 })
    }

    if (key === 'createVerification') {
      const protectedPoll = state.round.polls[1]
      if (body.pollId !== protectedPoll.id) return error('POLL_CLOSED', 409, 'This voting round has closed.')
      const opt = protectedPoll.options.find(o => o.id === body.optionId)
      if (!opt) return error('OPTION_INVALID', 400, 'Option not found on this poll.')
      const requestId = `vr_${opt.key}_${++state.seq}`
      state.verifications[requestId] = {
        requestId,
        pollId: protectedPoll.id,
        optionId: opt.id,
        optionKey: opt.key,
        optionLabel: opt.label,
        state: sharedMockState,
        status: 'pending',
        reason: null,
        expiresAt: now + 180,
      }
      writeState(app, state)
      return Response.json({
        requestId,
        state: sharedMockState,
        redirectUrl: `${localOrigin('wallet')}/verify#request=${requestId}`,
      }, { status: 201 })
    }

    if (key === 'verificationRequest') {
      const requestId = parsedUrl.pathname.match(/\/verifications\/([^/]+)$/)?.[1] ?? 'vr_1'
      const optionLabel = requestId.startsWith('vr_no_')
        ? 'No'
        : requestId.startsWith('vr_abstain_')
          ? 'Abstain'
          : 'Yes'
      return Response.json({
        requestId,
        site: 'ORIGIN Democracy',
        siteOrigin: localOrigin('democracy'),
        question,
        optionLabel,
        expiresAt: now + 180,
      })
    }

    if (key === 'verificationOptions') {
      if (state.walletState.status === 'revoked' || state.walletState.pass?.status === 'revoked') {
        return error('PASS_REVOKED', 403, 'Your ORIGIN Human Pass has been revoked.')
      }
      if (state.walletState.pass?.status === 'expired') {
        return error('PASS_EXPIRED', 403, 'Your ORIGIN Human Pass has expired.')
      }
      if (persist && state.walletState.status !== 'approved') {
        return error('PASS_REQUIRED', 403, 'Enroll and receive an approved Human Pass first.')
      }
      return Response.json(fixtures.verificationOptions)
    }

    if (key === 'authorizeVerification') {
      if (state.walletState.status === 'revoked' || state.walletState.pass?.status === 'revoked') {
        return error('PASS_REVOKED', 403, 'Your ORIGIN Human Pass has been revoked.')
      }
      if (state.walletState.pass?.status === 'expired') {
        return error('PASS_EXPIRED', 403, 'Your ORIGIN Human Pass has expired.')
      }
      if (persist && state.walletState.status !== 'approved') {
        return error('PASS_REQUIRED', 403, 'Enroll and receive an approved Human Pass first.')
      }
      return Response.json({
        redirectUrl: `${callback}#code=${sharedMockCode}&state=${sharedMockState}`,
      })
    }

    if (key === 'declineVerification') {
      return Response.json({
        redirectUrl: `${callback}#state=${sharedMockState}&outcome=declined`,
      })
    }

    if (key === 'completeVote') {
      if (!body.code) return error('AUTHORIZATION_REQUIRED', 401, 'Missing authorization grant.')
      if (body.state !== sharedMockState) return error('STATE_MISMATCH', 400, 'Verification state did not match.')
      const pending = Object.values(state.verifications).reverse().find(v => v.state === body.state && v.status === 'pending')
      if (scenario === 'duplicate' || state.protectedVotedInRound) {
        if (pending) {
          pending.status = 'rejected'
          pending.reason = 'DUPLICATE_VOTE'
        }
        state.round.polls[1].attempted += 1
        state.round.polls[1].rejected += 1
        writeState(app, state)
        return error('DUPLICATE_VOTE', 409, 'This participant already voted in this poll.')
      }
      const protectedPoll = state.round.polls[1]
      const targetOption = pending
        ? protectedPoll.options.find(o => o.id === pending.optionId)
        : protectedPoll.options[0]
      if (targetOption) targetOption.votes += 1
      protectedPoll.attempted += 1
      protectedPoll.accepted += 1
      protectedPoll.sources.verified += 1
      state.protectedVotedInRound = true
      if (pending) {
        pending.status = 'accepted'
        pending.reason = null
      }
      writeState(app, state)
      return Response.json({ status: 'accepted', reason: null }, { status: 201 })
    }

    if (key === 'verificationResult') {
      const requestId = parsedUrl.pathname.match(/\/verifications\/([^/]+)\/result$/)?.[1]
      if (scenario === 'duplicate') {
        return Response.json({ status: 'rejected', reason: 'DUPLICATE_VOTE' })
      }
      if (requestId && state.verifications[requestId]) {
        const record = state.verifications[requestId]
        if (record.status === 'pending') {
          record.status = 'declined'
          writeState(app, state)
        }
        return Response.json({ status: record.status, reason: record.reason })
      }
      return Response.json(fixtures.verificationResult)
    }

    if (key === 'startRun') {
      advanceRuns(state)
      if (!state.round.demoEnabled) return error('DEMO_DISABLED', 403, 'Demo simulator is disabled.')
      if (state.runs.some(r => r.status === 'queued' || r.status === 'running')) {
        return error('RUN_IN_PROGRESS', 409, 'Another simulation run is already in progress.')
      }
      const runId = `run_${++state.seq}`
      const isChecks = body.scenario === 'credential_checks'
      const newRun: StoredRun = isChecks
        ? {
            id: runId,
            scenario: 'credential_checks',
            status: 'queued',
            count: null,
            durationMs: null,
            modes: null,
            checks: [],
            _completesAt: Date.now() + (persist ? 1300 : 10_000),
          }
        : {
            id: runId,
            scenario: 'bulk_votes',
            status: 'queued',
            count: body.count as 100 | 1000 | 10000,
            durationMs: null,
            modes: { unprotected: { ...metrics }, protected: { ...metrics } },
            checks: [],
            _optionKey: body.optionKey as 'yes' | 'no' | 'abstain',
            _completesAt: Date.now() + (persist ? 1500 : 10_000),
          }
      state.runs.unshift(newRun)
      writeState(app, state)
      return Response.json(sanitizeRun(newRun), { status })
    }

    if (key === 'runs') {
      advanceRuns(state)
      writeState(app, state)
      return Response.json({ items: state.runs.slice(0, 10).map(sanitizeRun) })
    }

    if (key === 'reset') {
      advanceRuns(state)
      if (!state.round.demoEnabled) return error('DEMO_DISABLED', 403, 'Demo reset is disabled.')
      if (state.runs.some(r => r.status === 'queued' || r.status === 'running')) {
        return error('RUN_IN_PROGRESS', 409, 'Wait for the active simulation run to finish before resetting.')
      }
      if (body.roundId !== state.round.id) {
        return error('POLL_CLOSED', 409, 'This round has already been closed.')
      }
      const nextNum = ++state.seq
      const newRoundId = `round_${nextNum}`
      state.round = {
        id: newRoundId,
        demoEnabled: true,
        polls: [
          {
            id: `poll_open_${nextNum}`,
            mode: 'unprotected',
            question,
            options: [
              { id: `opt_yes_${nextNum}`, key: 'yes', label: 'Yes', votes: 0 },
              { id: `opt_no_${nextNum}`, key: 'no', label: 'No', votes: 0 },
              { id: `opt_abstain_${nextNum}`, key: 'abstain', label: 'Abstain', votes: 0 },
            ],
            attempted: 0,
            accepted: 0,
            rejected: 0,
            sources: { visitor: 0, synthetic: 0, verified: 0 },
          },
          {
            id: `poll_protected_${nextNum}`,
            mode: 'protected',
            question,
            options: [
              { id: `opt_p_yes_${nextNum}`, key: 'yes', label: 'Yes', votes: 0 },
              { id: `opt_p_no_${nextNum}`, key: 'no', label: 'No', votes: 0 },
              { id: `opt_p_abstain_${nextNum}`, key: 'abstain', label: 'Abstain', votes: 0 },
            ],
            attempted: 0,
            accepted: 0,
            rejected: 0,
            sources: { visitor: 0, synthetic: 0, verified: 0 },
          },
        ],
      }
      state.runs = []
      state.visitorSubmissions = {}
      state.verifications = {}
      state.protectedVotedInRound = false
      writeState(app, state)
      return Response.json({ roundId: newRoundId }, { status: 201 })
    }

    return Response.json(fixtures[key], { status })
  }
}
