import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { passwordSchema } from '@origin/shared'

const scryptAsync = promisify(scrypt) as (
  password: string, salt: Buffer, keyLength: number, options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>
const version = 'scrypt-v1:32768:8:3'
const params = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }
const dummySalt = Buffer.alloc(16)
const dummyDigest = Buffer.alloc(32)
let activeChecks = 0

export async function hashAdminPassword(password: string) {
  const salt = randomBytes(16)
  const digest = await scryptAsync(passwordSchema.parse(password), salt, 32, params)
  return `${version}:${salt.toString('base64url')}:${digest.toString('base64url')}`
}

export async function verifyAdminPassword(password: string, verifier?: string) {
  if (activeChecks >= 2) return 'busy'
  const fields = verifier?.match(/^scrypt-v1:32768:8:3:([A-Za-z0-9_-]{21}[AQgw]):([A-Za-z0-9_-]{42}[AEIMQUYcgkosw048])$/)
  const salt = fields ? Buffer.from(fields[1], 'base64url') : dummySalt
  const digest = fields ? Buffer.from(fields[2], 'base64url') : dummyDigest
  if (!passwordSchema.safeParse(password).success) return 'invalid'
  activeChecks++
  try {
    const actual = await scryptAsync(password, salt, 32, params)
    return timingSafeEqual(actual, digest) && fields ? 'valid' : 'invalid'
  } finally {
    activeChecks--
  }
}
