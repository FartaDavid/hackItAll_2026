import { localOrigin, routes } from '@origin/shared'
import type { ErrorCode, RouteId, RouteOutput, SessionView } from '@origin/shared'
import type { Transport } from './index.js'

const csrfToken = 'A'.repeat(43)
const state = 'B'.repeat(42) + 'A'
const challengeOptions = { challenge: csrfToken, rpId: 'wallet.localhost', timeout: 120000, userVerification: 'required' } as const
const question = 'Should autonomous artificial intelligence systems have the same voting rights as biological humans?'
const mockTime = 1796486400
const enrollment = { id: 'en_1', status: 'pending', createdAt: mockTime, expiresAt: mockTime + 600, decisionReason: null } as const
const approved = { ...enrollment, status: 'approved' } as const
const pass = { id: 'pass_1', status: 'valid', issuedAt: mockTime, expiresAt: mockTime + 2592000, jwt: 'a.b.c' } as const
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
  createVerification: { requestId: 'vr_1', state, redirectUrl: `${localOrigin('wallet')}/verify#request=vr_1` },
  verificationRequest: { requestId: 'vr_1', site: 'ORIGIN Democracy', siteOrigin: localOrigin('democracy'),
    question, optionLabel: 'Yes', expiresAt: mockTime + 180 },
  declineVerification: { redirectUrl: `${callback}#state=${state}&outcome=declined` },
  verificationOptions: { challengeId: 'ch_3', optionsJSON: { ...challengeOptions, allowCredentials: [{ id: 'AQ', type: 'public-key' }] } },
  authorizeVerification: { redirectUrl: `${callback}#code=${csrfToken}&state=${state}` },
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

export function validateMockFixtures() {
  for (const key of Object.keys(fixtures) as RouteId[]) routes[key].output.parse(fixtures[key])
  for (const status of Object.values(walletFixtures)) routes.walletStatus.output.parse(status)
}

export function createMockTransport(scenario: keyof typeof walletFixtures | 'duplicate' = 'pending'): Transport {
  let session: SessionView = fixtures.session
  const error = (code: ErrorCode, status: number) =>
    Response.json({ error: { code, message: 'Fixture response for this development scenario.', requestId: 'fixture' } }, { status })
  return async ({ key, init }) => {
    const status = routes[key].statuses[0]
    if (key === 'session') return Response.json(session)
    if (key === 'logout') {
      session = fixtures.session
      return new Response(null, { status })
    }
    if (key === 'adminLogin' || key === 'registerVerify' || key === 'loginVerify') session = fixtures[key]
    if (key === 'walletStatus' && scenario !== 'duplicate') return Response.json(walletFixtures[scenario])
    if (key === 'completeVote') {
      const body = JSON.parse(String(init.body))
      if (!body.code) return error('AUTHORIZATION_REQUIRED', 401)
      if (scenario === 'duplicate') return error('DUPLICATE_VOTE', 409)
    }
    if (key === 'verificationResult' && scenario === 'duplicate') {
      return Response.json({ status: 'rejected', reason: 'DUPLICATE_VOTE' })
    }
    if (key === 'startRun') {
      const body = JSON.parse(String(init.body))
      const run = body.scenario === 'credential_checks'
        ? { ...initialRun, checks: [], scenario: 'credential_checks', count: null, modes: null }
        : { ...fixtures.startRun, count: body.count }
      return Response.json(run, { status })
    }
    return Response.json(fixtures[key], { status })
  }
}
