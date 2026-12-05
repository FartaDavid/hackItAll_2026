import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { emitKeypressEvents } from 'node:readline'
import { parseArgs } from 'node:util'
import { passwordSchema, usernameSchema } from '@origin/shared'
import { envPath, loadIssuerKeys, loadLocalEnvironment, readConfig, root } from './platform/config.js'
import { assertVoterKey, migrate, openDatabase, seedLocal, unixNow } from './platform/database.js'
import { hashAdminPassword } from './platform/passwords.js'

function writeNewFile(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  try {
    writeFileSync(path, text, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

function ensureLocalEnvironment() {
  if (existsSync(envPath)) return
  const template = readFileSync(resolve(root, '.env.example'), 'utf8')
  writeNewFile(envPath, template.replace(/^VOTER_HMAC_KEY=$/m, `VOTER_HMAC_KEY=${randomBytes(32).toString('base64url')}`))
}

function ensureLocalKeys(config: ReturnType<typeof readConfig>) {
  if (!existsSync(config.privateKeyPath)) {
    if (existsSync(config.publicJwksPath)) throw new Error('Restore the private key for the existing issuer JWKS before running setup')
    const { privateKey } = generateKeyPairSync('ed25519')
    writeNewFile(config.privateKeyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  }
  if (!existsSync(config.publicJwksPath)) {
    const privateKey = createPrivateKey(readFileSync(config.privateKeyPath))
    const publicKey = createPublicKey(privateKey).export({ format: 'jwk' })
    writeNewFile(config.publicJwksPath, JSON.stringify({
      keys: [{ ...publicKey, kid: config.signingKid, alg: 'Ed25519', use: 'sig' }],
    }, null, 2) + '\n')
  }
}

function readPassword(prompt: string): Promise<string> {
  const input = process.stdin
  if (!input.isTTY) throw new Error('Run admin:create in an interactive terminal')
  emitKeypressEvents(input)
  const wasRaw = input.isRaw
  input.setRawMode(true)
  return new Promise((resolve, reject) => {
    let password = ''
    const finish = () => {
      input.off('keypress', onKey)
      input.setRawMode(wasRaw)
      input.pause()
      process.stdout.write('\n')
    }
    function onKey(text: string | undefined, key: { name?: string; ctrl?: boolean }) {
      if (key.ctrl && (key.name === 'c' || key.name === 'd')) {
        finish()
        reject(new Error('Administrator creation cancelled'))
      } else if (key.name === 'return' || key.name === 'enter') {
        finish()
        resolve(password)
      } else if (key.name === 'backspace' && password.length) {
        password = Array.from(password).slice(0, -1).join('')
        process.stdout.write('\b \b')
      } else if (!key.ctrl && text && !/[\x00-\x1f\x7f]/.test(text) && password.length + text.length <= 128) {
        password += text
        process.stdout.write('*'.repeat(Array.from(text).length))
      }
    }
    input.on('keypress', onKey)
    input.resume()
    process.stdout.write(prompt)
  })
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'setup') ensureLocalEnvironment()
  loadLocalEnvironment()
  const config = readConfig(process.env)
  if (command === 'setup') {
    if (config.environment === 'production') throw new Error('Use db:migrate with provisioned keys in production')
    ensureLocalKeys(config)
  }
  loadIssuerKeys(config)
  const db = openDatabase(config.databasePath)
  try {
    migrate(db)
    assertVoterKey(db, config.voterKey)
    if (command === 'setup') {
      seedLocal(db, config.voterKey)
      console.log('Local configuration, database and demo seed are ready.')
    } else if (command === 'migrate') {
      console.log('Database migrations are up to date.')
    } else if (command === 'admin') {
      const { values } = parseArgs({ args, options: { username: { type: 'string' }, role: { type: 'string' } } })
      const username = usernameSchema.parse(values.username)
      if (values.role !== 'admin' && values.role !== 'operator') throw new Error('Use --role admin or --role operator')
      if (db.prepare('SELECT 1 FROM admins WHERE username = ?').get(username)) throw new Error('Username is already provisioned')
      const password = passwordSchema.parse(await readPassword('Administrator password (12–128 characters) '))
      if ((await readPassword('Confirm password ')) !== password) throw new Error('The passwords did not match')
      const verifier = await hashAdminPassword(password)
      db.prepare('INSERT INTO admins (id, username, password_verifier, role, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(randomUUID(), username, verifier, values.role, unixNow())
      console.log(`Provisioned ${values.role} ${username}.`)
    } else {
      throw new Error('Expected setup, migrate, or admin')
    }
  } finally {
    db.close()
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Local command failed')
  process.exitCode = 1
})
