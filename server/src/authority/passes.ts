import { createHash } from 'node:crypto'
import { SignJWT, errors, jwtVerify } from 'jose'
import type { Services } from '../platform/http.js'
import { ApiError } from '../platform/errors.js'
import type { Database } from '../platform/database.js'

export const passType = 'origin-human-pass+jwt'
export const passAudience = 'origin-verifier'
export const passLifetimeSeconds = 30 * 24 * 60 * 60

export type PassRow = {
  id: string
  user_id: string
  credential_id: string
  roster_id: string
  enrollment_id: string
  jwt: string
  signing_kid: string
  issued_at: number
  expires_at: number
  revoked_at: number | null
  holder_sub: string
  public_key: Buffer
}

// Private-profile binding between a pass and its WebAuthn credential.
export function webauthnBinding(rpId: string, credentialId: string, publicKey: Buffer) {
  return createHash('sha256')
    .update(JSON.stringify(['origin-webauthn-v1', rpId, credentialId, publicKey.toString('base64url')]))
    .digest('base64url')
}

export function signPass(services: Pick<Services, 'config' | 'issuer'>, pass: {
  id: string; holderSub: string; binding: string; issuedAt: number
}) {
  const expiresAt = pass.issuedAt + passLifetimeSeconds
  const jwt = new SignJWT({
    credential_type: 'ORIGIN_HUMAN_PASS',
    verification_method: 'IN_PERSON_DEMO_ROSTER',
    cnf: { webauthn_binding: pass.binding },
  })
    .setProtectedHeader({ alg: 'Ed25519', typ: passType, kid: services.issuer.kid })
    .setIssuer(services.config.origins.authority)
    .setAudience(passAudience)
    .setJti(pass.id)
    .setSubject(pass.holderSub)
    .setIssuedAt(pass.issuedAt)
    .setExpirationTime(expiresAt)
    .sign(services.issuer.privateKey)
  return jwt.then(token => ({ jwt: token, expiresAt }))
}

const passQuery = `
  SELECT p.*, u.holder_sub, c.public_key FROM human_passes p
  JOIN users u ON u.id = p.user_id
  JOIN webauthn_credentials c ON c.id = p.credential_id
`
export const findPassByUser = (db: Database, userId: string) =>
  db.prepare(`${passQuery} WHERE p.user_id = ?`).get(userId) as PassRow | undefined
export const findPassById = (db: Database, passId: string) =>
  db.prepare(`${passQuery} WHERE p.id = ?`).get(passId) as PassRow | undefined

// Live status check. Callers repeat it inside their write transaction.
export function assertPassActive(row: PassRow | undefined, time: number): asserts row is PassRow {
  if (!row) throw new ApiError('PASS_REQUIRED', 'Enroll and receive an approved Human Pass first.')
  if (row.revoked_at !== null) throw new ApiError('PASS_REVOKED', 'Your ORIGIN Human Pass has been revoked.')
  if (row.expires_at <= time) throw new ApiError('PASS_EXPIRED', 'Your ORIGIN Human Pass has expired.')
}

// Verify the signed JWT against the configured issuer keys and the persisted record.
export async function verifyPassRecord(services: Pick<Services, 'config' | 'issuer' | 'now'>, row: PassRow) {
  const time = services.now()
  try {
    const { payload, protectedHeader } = await jwtVerify(row.jwt, async header => {
      const key = header.kid ? services.issuer.verificationKeys.get(header.kid) : undefined
      if (!key) throw new Error('Unknown key')
      return key
    }, {
      algorithms: ['Ed25519'], typ: passType, issuer: services.config.origins.authority, audience: passAudience,
      currentDate: new Date(time * 1000), requiredClaims: ['iss', 'aud', 'jti', 'sub', 'iat', 'exp'],
    })
    const binding = webauthnBinding(services.config.webauthn.rpId, row.credential_id, row.public_key)
    const cnf = payload.cnf as { webauthn_binding?: unknown } | undefined
    if (protectedHeader.kid !== row.signing_kid || payload.jti !== row.id || payload.sub !== row.holder_sub
      || payload.iat !== row.issued_at || payload.exp !== row.expires_at
      || payload.credential_type !== 'ORIGIN_HUMAN_PASS' || cnf?.webauthn_binding !== binding) {
      throw new Error('Pass does not match its record')
    }
  } catch (error) {
    if (error instanceof errors.JWTExpired) throw new ApiError('PASS_EXPIRED', 'Your ORIGIN Human Pass has expired.')
    throw new ApiError('PASS_INVALID', 'Your ORIGIN Human Pass could not be verified.')
  }
}

// D1's read-only entry point for Wallet and the verifier.
export async function readValidHumanPass(services: Pick<Services, 'config' | 'issuer' | 'db' | 'now'>, userId: string) {
  const row = findPassByUser(services.db, userId)
  assertPassActive(row, services.now())
  await verifyPassRecord(services, row)
  return row
}
