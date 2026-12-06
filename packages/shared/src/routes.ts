import { z } from 'zod'
import {
  appNames, empty, idSchema, passwordSchema, secret32, sessionSchema, usernameSchema,
} from './platform.js'
import type { AppName, ErrorCode } from './platform.js'
import {
  authenticationProof, creationOptions, deviceLink, joinProof, joinRequest, knownCredentials, linkCode, linkPreview, redirect,
  registrationMethod, registrationProof, requestOptions, result, round, verificationRequest, walletProfile,
} from './schemas.js'

export type Access = 'public' | 'session' | 'anonymous' | 'wallet' | 'operator+'
export type RouteDefinition = {
  apps: readonly AppName[]
  owner: 'platform' | 'D2' | 'D3'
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
const requestErrors = ['NOT_FOUND', 'REQUEST_EXPIRED', 'REQUEST_CLOSED'] as const

export const routes = {
  session: { ...get(sessionSchema), apps: appNames, owner: 'platform', path: '/session', access: 'public', errors: [] },
  logout: { ...post(empty, z.undefined(), [204]), apps: appNames, owner: 'platform', path: '/session/logout', access: 'session', errors: [] },
  adminLogin: {
    ...post(z.strictObject({ username: usernameSchema, password: passwordSchema }), sessionSchema),
    apps: ['democracy'], owner: 'D3', path: '/admin/login', access: 'anonymous', errors: ['BAD_LOGIN', 'RATE_LIMITED'],
  },
  registerOptions: {
    ...post(z.strictObject({ method: registrationMethod.default('device'), known: knownCredentials.default([]) }), creationOptions), apps: ['wallet'], owner: 'D2',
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
  walletProfile: {
    ...get(walletProfile), apps: ['wallet'], owner: 'D2', path: '/profile', access: 'wallet', errors: [],
  },
  // Add another device to the same wallet. The signed-in device proves it is in the person's hands with a fresh
  // fingerprint check, receives a short-lived link, and the new device opens it and creates its own passkey.
  linkOptions: {
    ...post(empty, requestOptions), apps: ['wallet'], owner: 'D2', path: '/devices/link/options', access: 'wallet', errors: [],
  },
  linkCreate: {
    ...post(authenticationProof, deviceLink, [201]), apps: ['wallet'], owner: 'D2', path: '/devices/link', access: 'wallet',
    errors: [...challengeErrors, 'DEVICE_LIMIT'],
  },
  linkCancel: {
    ...post(empty, z.undefined(), [204]), apps: ['wallet'], owner: 'D2', path: '/devices/link/cancel', access: 'wallet', errors: [],
  },
  // The new device reads who it is joining before it creates a passkey.
  linkPreview: {
    ...post(linkCode, linkPreview), apps: ['wallet'], owner: 'D2', path: '/devices/link/preview', access: 'session',
    errors: ['LINK_INVALID', 'LINK_EXPIRED'],
  },
  joinOptions: {
    ...post(joinRequest, creationOptions), apps: ['wallet'], owner: 'D2', path: '/devices/join/options', access: 'anonymous',
    errors: ['LINK_INVALID', 'LINK_EXPIRED', 'DEVICE_LIMIT'],
  },
  joinVerify: {
    ...post(joinProof, sessionSchema, [201]), apps: ['wallet'], owner: 'D2', path: '/devices/join/verify', access: 'anonymous',
    errors: [...challengeErrors, 'CREDENTIAL_EXISTS', 'LINK_INVALID', 'LINK_EXPIRED', 'DEVICE_LIMIT'],
  },
  // Sign-in options limited to the passkeys of the link's wallet, so a device that holds several ORIGIN passkeys is
  // only offered the right one.
  joinExistingOptions: {
    ...post(linkCode, requestOptions), apps: ['wallet'], owner: 'D2', path: '/devices/join/existing/options', access: 'anonymous',
    errors: ['LINK_INVALID', 'LINK_EXPIRED'],
  },
  // A device whose passkey is already in the wallet (Apple Passwords or Google Password Manager synced it) joins by
  // signing in with that passkey. The link proves the person meant to add this device, so it is spent and recorded.
  joinWithExisting: {
    ...post(linkCode.extend({ challengeId: idSchema, response: authenticationProof.shape.response }), sessionSchema, [201]),
    apps: ['wallet'], owner: 'D2', path: '/devices/join/existing', access: 'anonymous',
    errors: [...challengeErrors, 'LINK_INVALID', 'LINK_EXPIRED', 'WALLET_MISMATCH'],
  },
  createVerification: {
    ...post(z.strictObject({ pollId: idSchema, optionId: idSchema }), redirect.extend({ requestId: idSchema, state: secret32 }), [201]),
    apps: ['democracy'], owner: 'D3', path: '/verifications', access: 'session', errors: ['NOT_FOUND', 'OPTION_INVALID', 'POLL_CLOSED', 'DUPLICATE_VOTE'],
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
    apps: ['wallet'], owner: 'D2', path: '/verifications/:requestId/options', access: 'wallet', errors: [...requestErrors, 'DUPLICATE_VOTE'],
  },
  authorizeVerification: {
    ...post(authenticationProof, redirect), input: z.strictObject({ params: requestId, body: authenticationProof }),
    apps: ['wallet'], owner: 'D2', path: '/verifications/:requestId/authorize', access: 'wallet',
    errors: [...challengeErrors, 'REQUEST_EXPIRED', 'REQUEST_CLOSED', 'POLL_CLOSED', 'DUPLICATE_VOTE'],
  },
  completeVote: {
    ...post(z.union([z.strictObject({ code: secret32, state: secret32 }), empty]), result, [201]),
    apps: ['democracy'], owner: 'D3', path: '/votes/complete', access: 'session',
    errors: ['AUTHORIZATION_REQUIRED', 'CODE_INVALID', 'STATE_MISMATCH', 'CODE_EXPIRED', 'CODE_USED', 'REQUEST_EXPIRED', 'REQUEST_CLOSED', 'POLL_CLOSED', 'DUPLICATE_VOTE'],
  },
  verificationResult: {
    ...get(result), input: z.strictObject({ params: requestId }),
    apps: ['democracy'], owner: 'D3', path: '/verifications/:requestId/result', access: 'session', errors: ['NOT_FOUND'],
  },
  polls: {
    ...get(round), apps: ['democracy'], owner: 'D3', path: '/polls', access: 'public', errors: ['NOT_FOUND'],
  },
  reset: {
    ...post(z.strictObject({ roundId: idSchema, confirm: z.literal(true) }), z.strictObject({ roundId: idSchema }), [201]),
    apps: ['democracy'], owner: 'D3', path: '/demo/reset', access: 'operator+', errors: ['POLL_CLOSED', 'DEMO_DISABLED'],
  },
} as const satisfies Record<string, RouteDefinition>

export type RouteId = keyof typeof routes
export type RouteInput<K extends RouteId> = z.input<(typeof routes)[K]['input']>
export type RouteArguments<K extends RouteId> = z.output<(typeof routes)[K]['input']>
export type RouteOutput<K extends RouteId> = z.output<(typeof routes)[K]['output']>
