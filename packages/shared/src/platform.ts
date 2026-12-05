import { z } from 'zod'

export const appNames = ['authority', 'wallet', 'democracy'] as const
export const appNameSchema = z.enum(appNames)
export type AppName = z.infer<typeof appNameSchema>
export const apiPrefix = (app: AppName) => `/api/v1/${app}`

export const localApps = {
  authority: { title: 'ORIGIN Authority', port: 5173, description: 'Review enrollments and manage Human Passes' },
  wallet: { title: 'ORIGIN Wallet', port: 5174, description: 'Manage your passkey and approve requests' },
  democracy: { title: 'ORIGIN Democracy', port: 5175, description: 'View polls and verify your vote' },
} as const
export const localOrigin = (app: AppName) => `http://${app}.localhost:${localApps[app].port}`

export const errorsByStatus = {
  400: ['INVALID_INPUT', 'STATE_MISMATCH', 'OPTION_INVALID'],
  401: ['SESSION_REQUIRED', 'BAD_LOGIN', 'WEBAUTHN_FAILED', 'AUTHORIZATION_REQUIRED', 'CODE_INVALID'],
  403: ['FORBIDDEN', 'CSRF_FAILED', 'ORIGIN_DENIED', 'PASS_REQUIRED', 'PASS_INVALID', 'PASS_EXPIRED', 'PASS_REVOKED', 'DEMO_DISABLED'],
  404: ['NOT_FOUND', 'ENROLLMENT_TOKEN_INVALID'],
  409: ['CHALLENGE_USED', 'ENROLLMENT_PENDING', 'ENROLLMENT_CLOSED', 'DUPLICATE_ENROLLMENT', 'CREDENTIAL_EXISTS', 'REQUEST_CLOSED', 'CODE_USED', 'DUPLICATE_VOTE', 'POLL_CLOSED', 'RUN_IN_PROGRESS'],
  410: ['CHALLENGE_EXPIRED', 'ENROLLMENT_EXPIRED', 'REQUEST_EXPIRED', 'CODE_EXPIRED'],
  429: ['RATE_LIMITED'],
  500: ['INTERNAL_ERROR'],
  503: ['TEMPORARY_UNAVAILABLE'],
} as const
export type ErrorCode = (typeof errorsByStatus)[keyof typeof errorsByStatus][number]
export const errorCodeSchema = z.enum(Object.values(errorsByStatus).flat())

export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
export const unixSeconds = z.int().nonnegative()
export const count = z.int().nonnegative()
export const empty = z.strictObject({})
export const base64url = z.string().regex(/^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2}|[A-Za-z0-9_-]{3})?$/)
export const secret32 = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/)
export const enrollmentToken = z.string().regex(/^[A-Za-z0-9_-]{21}[AQgw]$/)
export const errorEnvelopeSchema = z.strictObject({
  error: z.strictObject({ code: errorCodeSchema, message: z.string(), requestId: idSchema }),
})
export const principalSchema = z.enum(['anonymous', 'wallet', 'admin', 'operator'])
export type Principal = z.infer<typeof principalSchema>
export const sessionSchema = z.strictObject({ principal: principalSchema, csrfToken: secret32 })
export type SessionView = z.infer<typeof sessionSchema>
export const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9-]{3,32}$/)
export const passwordSchema = z.string().min(12).max(128)
