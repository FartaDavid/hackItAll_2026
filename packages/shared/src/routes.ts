import { z } from 'zod'
import {
  appNames, count, empty, enrollmentToken, idSchema, passwordSchema, secret32, sessionSchema, unixSeconds, usernameSchema,
} from './platform.js'
import type { AppName, ErrorCode } from './platform.js'
import {
  authenticationProof, creationOptions, enrollment, enrollmentDecision, enrollmentStatus, list, optionKey, passStatus,
  redirect, registrationProof, requestOptions, result, rosterSeat, round, run, runCount, verificationRequest, walletStatus,
} from './schemas.js'

export type Access = 'public' | 'session' | 'anonymous' | 'wallet' | 'admin' | 'operator+'
export type RouteDefinition = {
  apps: readonly AppName[]
  owner: 'platform' | 'D1' | 'D2' | 'D3'
  method: 'GET' | 'POST'
  path: string
  access: Access
  input: z.ZodType
  output: z.ZodType
  statuses: readonly number[]
  errors: readonly ErrorCode[]
}
const get = <T extends z.ZodType>(output: T) => ({ method: 'GET', input: empty, output, statuses: [200] } as const)
const post = <T extends z.ZodType, U extends z.ZodType>(body: T, output: U, statuses = [200]) =>
  ({ method: 'POST', input: z.strictObject({ body }), output, statuses } as const)
const requestId = z.strictObject({ requestId: idSchema })
const challengeErrors = ['CHALLENGE_USED', 'CHALLENGE_EXPIRED', 'WEBAUTHN_FAILED'] as const
const passErrors = ['PASS_REQUIRED', 'PASS_INVALID', 'PASS_EXPIRED', 'PASS_REVOKED'] as const
const requestErrors = ['NOT_FOUND', 'REQUEST_EXPIRED', 'REQUEST_CLOSED'] as const
const enrollmentErrors = ['ENROLLMENT_TOKEN_INVALID', 'ENROLLMENT_EXPIRED', 'ENROLLMENT_CLOSED'] as const

export const routes = {
  session: { ...get(sessionSchema), apps: appNames, owner: 'platform', path: '/session', access: 'public', errors: [] },
  logout: { ...post(empty, z.undefined(), [204]), apps: appNames, owner: 'platform', path: '/session/logout', access: 'session', errors: [] },
  adminLogin: {
    ...post(z.strictObject({ username: usernameSchema, password: passwordSchema }), sessionSchema),
    apps: ['authority', 'democracy'], owner: 'D1', path: '/admin/login', access: 'anonymous', errors: ['BAD_LOGIN'],
  },
  registerOptions: {
    ...post(empty, creationOptions), apps: ['wallet'], owner: 'D2',
    path: '/webauthn/register/options', access: 'anonymous', errors: [],
  },
  registerVerify: {
    ...post(registrationProof, sessionSchema, [201]), apps: ['wallet'], owner: 'D2',
    path: '/webauthn/register/verify', access: 'anonymous', errors: [...challengeErrors, 'CREDENTIAL_EXISTS'],
  },
  loginOptions: {
    ...post(empty, requestOptions), apps: ['wallet'], owner: 'D2',
    path: '/webauthn/login/options', access: 'anonymous', errors: [],
  },
  loginVerify: {
    ...post(authenticationProof, sessionSchema), apps: ['wallet'], owner: 'D2',
    path: '/webauthn/login/verify', access: 'anonymous', errors: challengeErrors,
  },
  createEnrollment: {
    ...post(z.strictObject({ replaceEnrollmentId: idSchema.optional() }), z.strictObject({ enrollment, token: enrollmentToken }), [201]),
    apps: ['wallet'], owner: 'D1', path: '/enrollments', access: 'wallet',
    errors: ['ENROLLMENT_PENDING', 'ENROLLMENT_CLOSED', 'DUPLICATE_ENROLLMENT'],
  },
  walletStatus: {
    ...get(walletStatus), apps: ['wallet'], owner: 'D1', path: '/status', access: 'wallet', errors: [],
  },
  enrollments: {
    ...get(list(enrollment)), input: z.strictObject({ query: z.strictObject({ status: enrollmentStatus.default('pending') }).default({ status: 'pending' }) }),
    apps: ['authority'], owner: 'D1', path: '/enrollments', access: 'admin', errors: [],
  },
  resolveEnrollment: {
    ...post(z.strictObject({ token: enrollmentToken }), enrollment), apps: ['authority'], owner: 'D1',
    path: '/enrollments/resolve', access: 'admin', errors: enrollmentErrors,
  },
  decideEnrollment: {
    ...post(enrollmentDecision, z.strictObject({ enrollment, passId: idSchema.nullable() })),
    input: z.strictObject({ params: z.strictObject({ enrollmentId: idSchema }), body: enrollmentDecision }),
    apps: ['authority'], owner: 'D1', path: '/enrollments/:enrollmentId/decision', access: 'admin',
    errors: [...enrollmentErrors, 'NOT_FOUND', 'DUPLICATE_ENROLLMENT'],
  },
  roster: {
    ...get(list(rosterSeat)), apps: ['authority'], owner: 'D1', path: '/roster', access: 'admin', errors: [],
  },
  passes: {
    ...get(list(z.strictObject({ id: idSchema, seatCode: z.string(), status: passStatus, expiresAt: unixSeconds }))),
    apps: ['authority'], owner: 'D1', path: '/passes', access: 'admin', errors: [],
  },
  revokePass: {
    ...post(empty, z.strictObject({ id: idSchema, status: z.literal('revoked') })),
    input: z.strictObject({
      params: z.strictObject({ passId: idSchema }),
      body: z.strictObject({ reason: z.enum(['enrollment_error', 'holder_request', 'demo_end']) }),
    }),
    apps: ['authority'], owner: 'D1', path: '/passes/:passId/revoke', access: 'admin', errors: ['NOT_FOUND'],
  },
  createVerification: {
    ...post(z.strictObject({ pollId: idSchema, optionId: idSchema }), redirect.extend({ requestId: idSchema, state: secret32 }), [201]),
    apps: ['democracy'], owner: 'D3', path: '/verifications', access: 'session', errors: ['NOT_FOUND', 'OPTION_INVALID', 'POLL_CLOSED'],
  },
  verificationRequest: {
    ...get(verificationRequest), input: z.strictObject({ params: requestId }),
    apps: ['wallet'], owner: 'D2', path: '/verifications/:requestId', access: 'wallet', errors: requestErrors,
  },
  declineVerification: {
    ...post(empty, redirect), input: z.strictObject({ params: requestId, body: empty }),
    apps: ['wallet'], owner: 'D2', path: '/verifications/:requestId/decline', access: 'wallet', errors: requestErrors,
  },
  verificationOptions: {
    ...post(empty, requestOptions), input: z.strictObject({ params: requestId, body: empty }),
    apps: ['wallet'], owner: 'D2', path: '/verifications/:requestId/options', access: 'wallet', errors: [...requestErrors, ...passErrors],
  },
  authorizeVerification: {
    ...post(authenticationProof, redirect), input: z.strictObject({ params: requestId, body: authenticationProof }),
    apps: ['wallet'], owner: 'D2', path: '/verifications/:requestId/authorize', access: 'wallet',
    errors: [...challengeErrors, 'REQUEST_EXPIRED', 'REQUEST_CLOSED', 'POLL_CLOSED', ...passErrors],
  },
  completeVote: {
    ...post(z.union([z.strictObject({ code: secret32, state: secret32 }), empty]), result, [201]),
    apps: ['democracy'], owner: 'D3', path: '/votes/complete', access: 'session',
    errors: ['AUTHORIZATION_REQUIRED', 'CODE_INVALID', 'STATE_MISMATCH', 'CODE_EXPIRED', 'CODE_USED', 'REQUEST_EXPIRED', 'REQUEST_CLOSED', 'POLL_CLOSED', 'DUPLICATE_VOTE', ...passErrors],
  },
  verificationResult: {
    ...get(result), input: z.strictObject({ params: requestId }),
    apps: ['democracy'], owner: 'D3', path: '/verifications/:requestId/result', access: 'session', errors: ['NOT_FOUND'],
  },
  polls: {
    ...get(round), apps: ['democracy'], owner: 'D3', path: '/polls', access: 'public', errors: [],
  },
  visitVote: {
    ...post(z.strictObject({ pollId: idSchema, optionId: idSchema, submissionId: idSchema }), z.strictObject({ status: z.literal('accepted') }), [201, 200]),
    apps: ['democracy'], owner: 'D3', path: '/votes/unprotected', access: 'session', errors: ['POLL_CLOSED', 'NOT_FOUND', 'OPTION_INVALID', 'DEMO_DISABLED', 'INVALID_INPUT'],
  },
  startRun: {
    ...post(z.discriminatedUnion('scenario', [
      z.strictObject({ scenario: z.literal('bulk_votes'), count: runCount, optionKey }),
      z.strictObject({ scenario: z.literal('credential_checks') }),
    ]), run, [202]),
    apps: ['democracy'], owner: 'D3', path: '/simulation/runs', access: 'operator+', errors: ['RUN_IN_PROGRESS', 'POLL_CLOSED', 'DEMO_DISABLED'],
  },
  runs: { ...get(list(run)), apps: ['democracy'], owner: 'D3', path: '/simulation/runs', access: 'public', errors: [] },
  reset: {
    ...post(z.strictObject({ roundId: idSchema, confirm: z.literal(true) }), z.strictObject({ roundId: idSchema }), [201]),
    apps: ['democracy'], owner: 'D3', path: '/demo/reset', access: 'operator+', errors: ['RUN_IN_PROGRESS', 'POLL_CLOSED', 'DEMO_DISABLED'],
  },
  stats: {
    ...get(z.strictObject({ pending: count, approved: count, rejected: count, expired: count, validPasses: count, revokedPasses: count })),
    apps: ['authority'], owner: 'D1', path: '/stats', access: 'admin', errors: [],
  },
  audit: {
    ...get(list(z.strictObject({
      id: idSchema, event: z.string(), actorAdminId: idSchema.nullable(), targetId: idSchema.nullable(),
      outcome: z.string(), createdAt: unixSeconds,
    }))),
    input: z.strictObject({
      query: z.strictObject({ limit: z.string().regex(/^(?:[1-9]|[1-4][0-9]|50)$/).default('20') }).default({ limit: '20' }),
    }),
    apps: ['authority'], owner: 'D1', path: '/audit', access: 'admin', errors: [],
  },
} as const satisfies Record<string, RouteDefinition>

export type RouteId = keyof typeof routes
export type RouteInput<K extends RouteId> = z.input<(typeof routes)[K]['input']>
export type RouteArguments<K extends RouteId> = z.output<(typeof routes)[K]['input']>
export type RouteOutput<K extends RouteId> = z.output<(typeof routes)[K]['output']>
