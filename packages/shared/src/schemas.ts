import type {
  AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/browser'
import { z } from 'zod'
import { base64url, count, errorCodeSchema, idSchema, linkToken, secret32, unixSeconds } from './platform.js'

const binary = base64url.min(2).max(64 * 1024)
export const credentialId = base64url.min(2).max(2048)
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
// How the passkey is created. Both paths require a user-verifying authenticator (fingerprint, face, or screen lock).
// `device` uses the built-in platform authenticator. `phone` uses a nearby phone or tablet through a QR code.
export const registrationMethod = z.enum(['device', 'phone'])
// Credential IDs this browser remembers from earlier visits. The server asks the authenticator to refuse a new
// passkey if it already holds one of them, so a returning person is signed in instead of getting a second wallet.
export const knownCredentials = z.array(credentialId).max(4)
// A device the wallet was used on, named from its browser ("iPhone · Safari"). Shown only to the wallet's owner.
export const deviceUse = z.strictObject({ label: z.string().min(1).max(64), lastSeenAt: unixSeconds })
// A wallet holds one passkey per device that was added to it, and one vote however many devices it has. A passkey
// that Apple Passwords or Google Password Manager syncs is one passkey used on several devices, so `usedOn` lists them.
export const walletPasskey = z.strictObject({
  createdAt: unixSeconds,
  // The passkey provider the authenticator reported ("Apple Passwords"), or null when it is unknown.
  provider: z.string().min(1).max(64).nullable(),
  // True when the provider syncs the passkey to the owner's other devices. Null for passkeys that predate the record.
  synced: z.boolean().nullable(),
  usedOn: z.array(deviceUse).max(32),
})
export const walletProfile = z.strictObject({
  createdAt: unixSeconds,
  passkeys: z.array(walletPasskey).min(1).max(16),
  // Distinct devices across all passkeys. A passkey with no device on record counts as one.
  devices: count,
  // The newest link this browser session made, and what happened to it: still open, used by a device (named in
  // `joinedDevice`), closed without a device (cancelled, replaced, or signed out), or expired. Null if it made none.
  link: z.strictObject({
    expiresAt: unixSeconds,
    status: z.enum(['open', 'joined', 'closed', 'expired']),
    joinedDevice: z.string().nullable(),
  }).nullable(),
})
export const deviceLink = z.strictObject({ url: z.url({ protocol: /^https?$/ }), expiresAt: unixSeconds })
export const linkCode = z.strictObject({ code: linkToken })
// What a new device sees before it joins, so a person can tell whether this is their own wallet.
export const linkPreview = z.strictObject({ createdAt: unixSeconds, devices: z.array(z.string()).max(32), expiresAt: unixSeconds })
export const joinRequest = z.strictObject({ code: linkToken, method: registrationMethod.default('device') })
export const joinProof = z.strictObject({ code: linkToken, challengeId: idSchema, response: registrationProof.shape.response })
export const optionKey = z.enum(['yes', 'no', 'abstain'])
const pollMode = z.enum(['unprotected', 'protected'])
const poll = z.strictObject({
  id: idSchema, mode: pollMode, question: z.string(),
  // True when this browser session already cast a vote in the poll, so the page can disable the vote button.
  voted: z.boolean(),
  options: z.array(z.strictObject({ id: idSchema, key: optionKey, label: z.string(), votes: count })).length(3),
  attempted: count, accepted: count, rejected: count,
  sources: z.strictObject({ visitor: count, synthetic: count, wallet: count }),
})
export const round = z.strictObject({
  id: idSchema, demoEnabled: z.boolean(),
  polls: z.tuple([poll.extend({ mode: z.literal('unprotected') }), poll.extend({ mode: z.literal('protected') })]),
})
export const redirect = z.strictObject({ redirectUrl: z.url({ protocol: /^https?$/ }) })
export const verificationRequest = z.strictObject({
  requestId: idSchema, site: z.string(), siteOrigin: z.url({ protocol: /^https?$/ }),
  question: z.string(), optionLabel: z.string(), expiresAt: unixSeconds,
  // The option this wallet already voted for in the poll, or null. Wallet shows it instead of asking again.
  previousChoice: z.string().nullable(),
})
export const result = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal(['pending', 'authorized', 'declined', 'accepted', 'expired']), reason: z.null() }),
  z.strictObject({ status: z.literal('rejected'), reason: errorCodeSchema }),
])
export const list = <T extends z.ZodType>(item: T) => z.strictObject({ items: z.array(item) })
