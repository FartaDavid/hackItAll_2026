import type {
  AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/browser'
import { z } from 'zod'
import { base64url, count, enrollmentToken, errorCodeSchema, idSchema, secret32, unixSeconds } from './platform.js'

const binary = base64url.min(2).max(64 * 1024)
const credentialId = base64url.min(2).max(2048)
const transports = z.array(z.string().max(32)).max(16)
const hint = z.enum(['hybrid', 'security-key', 'client-device'])
const attachment = z.enum(['platform', 'cross-platform'])
const extensionResults = z.record(z.string().max(64), z.unknown())
const credential = {
  id: credentialId,
  rawId: credentialId,
  type: z.literal('public-key'),
  authenticatorAttachment: attachment.optional(),
  clientExtensionResults: extensionResults,
}
export const registrationProof = z.strictObject({
  challengeId: idSchema,
  response: z.strictObject({
    ...credential,
    response: z.strictObject({
      clientDataJSON: binary, attestationObject: binary, transports: transports.optional(),
      authenticatorData: binary.optional(), publicKey: binary.optional(), publicKeyAlgorithm: z.int().optional(),
    }),
  }),
}) satisfies z.ZodType<{ challengeId: string; response: RegistrationResponseJSON }>
export const authenticationProof = z.strictObject({
  challengeId: idSchema,
  response: z.strictObject({
    ...credential,
    response: z.strictObject({
      clientDataJSON: binary, authenticatorData: binary, signature: binary,
      userHandle: secret32.nullish().transform(value => value ?? undefined),
    }),
  }),
}) satisfies z.ZodType<{ challengeId: string; response: AuthenticationResponseJSON }>
const descriptor = z.strictObject({ id: credentialId, type: z.literal('public-key'), transports: z.array(z.enum(['ble', 'hybrid', 'internal', 'nfc', 'usb'])).max(16).optional() })
export const creationOptions = z.strictObject({
  challengeId: idSchema,
  optionsJSON: z.strictObject({
    challenge: secret32,
    rp: z.strictObject({ name: z.string(), id: z.string() }),
    user: z.strictObject({ id: secret32, name: z.string(), displayName: z.string() }),
    pubKeyCredParams: z.array(z.strictObject({ type: z.literal('public-key'), alg: z.int() })).min(1),
    timeout: count.optional(),
    attestation: z.literal('none'),
    excludeCredentials: z.array(descriptor).optional(),
    authenticatorSelection: z.strictObject({
      authenticatorAttachment: attachment.optional(),
      requireResidentKey: z.boolean().optional(),
      residentKey: z.literal('required'),
      userVerification: z.literal('required'),
    }),
    extensions: extensionResults.optional(),
    hints: z.array(hint).optional(),
    attestationFormats: z.array(z.enum(['fido-u2f', 'packed', 'android-safetynet', 'android-key', 'tpm', 'apple', 'none'])).optional(),
  }),
}) satisfies z.ZodType<{ challengeId: string; optionsJSON: PublicKeyCredentialCreationOptionsJSON }>
export const requestOptions = z.strictObject({
  challengeId: idSchema,
  optionsJSON: z.strictObject({
    challenge: secret32, rpId: z.string(), timeout: count.optional(),
    allowCredentials: z.array(descriptor).optional(),
    userVerification: z.literal('required'), extensions: extensionResults.optional(),
    hints: z.array(hint).optional(),
  }),
}) satisfies z.ZodType<{ challengeId: string; optionsJSON: PublicKeyCredentialRequestOptionsJSON }>
export const enrollmentStatus = z.enum(['pending', 'approved', 'rejected', 'expired'])
export const decisionReason = z.enum(['not_present', 'not_on_roster', 'other'])
export const seatCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,32}$/)
export const enrollment = z.strictObject({
  id: idSchema, status: enrollmentStatus, createdAt: unixSeconds, expiresAt: unixSeconds,
  decisionReason: decisionReason.nullable(),
})
export const passStatus = z.enum(['valid', 'expired', 'revoked'])
export const walletStatus = z.strictObject({
  status: z.enum(['registered', 'pending', 'approved', 'rejected', 'expired', 'revoked']),
  enrollment: enrollment.nullable(),
  pass: z.strictObject({
    id: idSchema, status: passStatus, issuedAt: unixSeconds, expiresAt: unixSeconds,
    // Display name of the authority that accepted the enrollment and issued the pass.
    authority: z.string().min(1),
  }).nullable(),
})
export const rosterSeat = z.strictObject({ seatCode, label: z.string(), issued: z.boolean() })
export const enrollmentDecision = z.discriminatedUnion('decision', [
  // The verifier confirms presence in person. A seat is optional; without one the server assigns a fresh seat.
  z.strictObject({ token: enrollmentToken, decision: z.literal('approve'), seatCode: seatCode.optional(), presenceConfirmed: z.literal(true) }),
  z.strictObject({ token: enrollmentToken, decision: z.literal('reject'), reason: decisionReason }),
])
export const optionKey = z.enum(['yes', 'no', 'abstain'])
const pollMode = z.enum(['unprotected', 'protected'])
const poll = z.strictObject({
  id: idSchema, mode: pollMode, question: z.string(),
  options: z.array(z.strictObject({ id: idSchema, key: optionKey, label: z.string(), votes: count })).length(3),
  attempted: count, accepted: count, rejected: count,
  sources: z.strictObject({ visitor: count, synthetic: count, verified: count }),
})
export const round = z.strictObject({
  id: idSchema, demoEnabled: z.boolean(),
  polls: z.tuple([poll.extend({ mode: z.literal('unprotected') }), poll.extend({ mode: z.literal('protected') })]),
})
export const redirect = z.strictObject({ redirectUrl: z.url({ protocol: /^https?$/ }) })
export const verificationRequest = z.strictObject({
  requestId: idSchema, site: z.string(), siteOrigin: z.url({ protocol: /^https?$/ }),
  question: z.string(), optionLabel: z.string(), expiresAt: unixSeconds,
})
export const result = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal(['pending', 'authorized', 'declined', 'accepted', 'expired']), reason: z.null() }),
  z.strictObject({ status: z.literal('rejected'), reason: errorCodeSchema }),
])
export const runCount = z.literal([100, 1000, 10000])
const runMetrics = z.strictObject({
  attempted: count, accepted: count, rejected: count,
  rejectionReasons: z.partialRecord(errorCodeSchema, count),
})
export const run = z.strictObject({
  id: idSchema, scenario: z.enum(['bulk_votes', 'credential_checks']),
  status: z.enum(['queued', 'running', 'completed', 'failed']),
  count: runCount.nullable(), durationMs: count.nullable(),
  modes: z.strictObject({ unprotected: runMetrics, protected: runMetrics }).nullable(),
  checks: z.array(z.strictObject({ fixture: z.string(), expected: z.string(), observed: z.string(), passed: z.boolean() })),
})
export const list = <T extends z.ZodType>(item: T) => z.strictObject({ items: z.array(item) })
