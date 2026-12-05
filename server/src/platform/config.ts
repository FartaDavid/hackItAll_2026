import { createPrivateKey, createPublicKey } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appNames, localOrigin, secret32 } from '@origin/shared'
import type { AppName } from '@origin/shared'
import { z } from 'zod'

export const root = fileURLToPath(new URL('../../../', import.meta.url))
export const envPath = resolve(root, '.env')
const origin = z.string().refine(value => {
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value
  } catch {
    return false
  }
})
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.string().regex(/^\d{1,5}$/).transform(Number).pipe(z.int().min(1).max(65535)).default(4000),
  AUTHORITY_ORIGIN: origin.default(localOrigin('authority')),
  WALLET_ORIGIN: origin.default(localOrigin('wallet')),
  DEMOCRACY_ORIGIN: origin.default(localOrigin('democracy')),
  WEBAUTHN_RP_ID: z.string().min(1).default('wallet.localhost'),
  WEBAUTHN_RP_NAME: z.string().min(1).default('ORIGIN Wallet'),
  DATABASE_PATH: z.string().min(1).default('./var/origin.sqlite'),
  ISSUER_ACTIVE_KID: z.string().min(1).max(128).default('origin-demo-1'),
  ISSUER_PRIVATE_KEY_PATH: z.string().min(1).default('./var/keys/issuer.pem'),
  ISSUER_PUBLIC_JWKS_PATH: z.string().min(1).default('./var/keys/issuer.jwks.json'),
  VOTER_HMAC_KEY: secret32,
  DEMO_ENABLED: z.enum(['true', 'false']).default('false'),
})

export function loadLocalEnvironment() {
  if (process.env.NODE_ENV !== 'production' && existsSync(envPath)) process.loadEnvFile(envPath)
}

export function readConfig(environment: NodeJS.ProcessEnv) {
  const parsed = envSchema.safeParse(environment)
  if (!parsed.success) {
    throw new Error(`Invalid server configuration: ${parsed.error.issues.map(issue => issue.path.join('.')).join(', ')}`)
  }
  const env = parsed.data
  const origins: Record<AppName, string> = {
    authority: env.AUTHORITY_ORIGIN, wallet: env.WALLET_ORIGIN, democracy: env.DEMOCRACY_ORIGIN,
  }
  if (new Set(Object.values(origins)).size !== appNames.length) throw new Error('App origins must be distinct')
  if (env.NODE_ENV === 'production' && Object.values(origins).some(value => !value.startsWith('https://'))) {
    throw new Error('Production app origins must use HTTPS')
  }
  if (new URL(origins.wallet).hostname !== env.WEBAUTHN_RP_ID) throw new Error('Wallet RP ID must match the Wallet hostname')
  return {
    environment: env.NODE_ENV,
    port: env.PORT,
    origins,
    webauthn: { rpId: env.WEBAUTHN_RP_ID, rpName: env.WEBAUTHN_RP_NAME, origin: origins.wallet },
    democracyCallback: `${origins.democracy}/verify/callback`,
    databasePath: env.DATABASE_PATH === ':memory:' ? env.DATABASE_PATH : resolve(root, env.DATABASE_PATH),
    signingKid: env.ISSUER_ACTIVE_KID,
    privateKeyPath: resolve(root, env.ISSUER_PRIVATE_KEY_PATH),
    publicJwksPath: resolve(root, env.ISSUER_PUBLIC_JWKS_PATH),
    voterKey: Buffer.from(env.VOTER_HMAC_KEY, 'base64url'),
    demoEnabled: env.DEMO_ENABLED === 'true',
  }
}

export type Config = ReturnType<typeof readConfig>
const publicJwks = z.strictObject({
  keys: z.array(z.strictObject({ kty: z.literal('OKP'), crv: z.literal('Ed25519'), x: secret32,
    kid: z.string().min(1), alg: z.literal('Ed25519').optional(), use: z.literal('sig').optional() })).min(1),
})

export function loadIssuerKeys(config: Config) {
  try {
    const privateKey = createPrivateKey(readFileSync(config.privateKeyPath))
    const { keys } = publicJwks.parse(JSON.parse(readFileSync(config.publicJwksPath, 'utf8')))
    const active = keys.find(key => key.kid === config.signingKid)
    if (new Set(keys.map(key => key.kid)).size !== keys.length || privateKey.asymmetricKeyType !== 'ed25519'
      || active?.x !== createPublicKey(privateKey).export({ format: 'jwk' }).x) {
      throw new Error('Key mismatch')
    }
    const verificationKeys = new Map(keys.map(key => [key.kid, createPublicKey({ format: 'jwk', key })]))
    return { privateKey, verificationKeys, kid: config.signingKid }
  } catch {
    throw new Error('Issuer configuration must contain a matching Ed25519 key pair and public-only JWKS')
  }
}

export type IssuerKeys = ReturnType<typeof loadIssuerKeys>
