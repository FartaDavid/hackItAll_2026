import { z } from 'zod'

export const appNames = ['wallet', 'democracy'] as const
export const appNameSchema = z.enum(appNames)
export type AppName = z.infer<typeof appNameSchema>
export const apiPrefix = (app: AppName) => `/api/v1/${app}`

export const localApps = {
  wallet: { title: 'ORIGIN Wallet', port: 5174, description: 'Your biometric passkey wallet' },
  democracy: { title: 'ORIGIN Democracy', port: 5175, description: 'Vote with your wallet' },
} as const
export const localOrigin = (app: AppName) => `http://${app}.localhost:${localApps[app].port}`

export const errorsByStatus = {
  400: ['INVALID_INPUT', 'STATE_MISMATCH', 'OPTION_INVALID'],
  401: ['SESSION_REQUIRED', 'BAD_LOGIN', 'WEBAUTHN_FAILED', 'AUTHORIZATION_REQUIRED', 'CODE_INVALID'],
  403: ['FORBIDDEN', 'CSRF_FAILED', 'ORIGIN_DENIED', 'DEMO_DISABLED'],
  404: ['NOT_FOUND', 'LINK_INVALID'],
  409: ['CHALLENGE_USED', 'CREDENTIAL_EXISTS', 'WALLET_MISMATCH', 'DEVICE_LIMIT', 'REQUEST_CLOSED', 'CODE_USED', 'DUPLICATE_VOTE', 'POLL_CLOSED'],
  410: ['CHALLENGE_EXPIRED', 'REQUEST_EXPIRED', 'CODE_EXPIRED', 'LINK_EXPIRED'],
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
// One-time code that lets a new device join a wallet: 16 random bytes, base64url.
export const linkToken = z.string().regex(/^[A-Za-z0-9_-]{21}[AQgw]$/)
export const errorEnvelopeSchema = z.strictObject({
  error: z.strictObject({ code: errorCodeSchema, message: z.string(), requestId: idSchema }),
})
export const principalSchema = z.enum(['anonymous', 'wallet', 'admin', 'operator'])
export type Principal = z.infer<typeof principalSchema>
export const sessionSchema = z.strictObject({ principal: principalSchema, csrfToken: secret32 })
export type SessionView = z.infer<typeof sessionSchema>
export const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9-]{3,32}$/)
export const passwordSchema = z.string().min(12).max(128)
