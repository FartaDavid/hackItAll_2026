import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const vite = resolve(dirname(require.resolve('vite/package.json')), 'bin/vite.js')

console.log(`
======================================================================
  ORIGIN 2080 — All 3 Websites (Interactive Mock Preview Mode)
======================================================================

  1. ORIGIN Authority : http://authority.localhost:5173
     - Sign in with: demo-admin / origin-demo-2080 (any 12+ chars)
     - Scan QR or paste code, approve/reject seats, revoke passes, audit

  2. ORIGIN Wallet    : http://wallet.localhost:5174
     - Create passkey (generates live QR) or Sign in (valid Human Pass)
     - Use the top preview bar to inspect Pending / Approved / Rejected / Expired / Revoked

  3. ORIGIN Democracy : http://democracy.localhost:5175
     - Vote in Unprotected or ORIGIN-Protected mode (redirects to Wallet!)
     - Operator console (/operator): demo-operator / origin-demo-2080
     - Run 100 / 1,000 / 10,000 synthetic attacks, credential checks & reset

  Press Ctrl+C to stop all three servers.
======================================================================
`)

const env = { ...process.env, VITE_API_MODE: 'mock' }
const children = ['authority', 'wallet', 'democracy'].map(app =>
  spawn(process.execPath, [vite], {
    cwd: resolve('apps', app),
    env,
    stdio: 'inherit',
  }),
)

let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
  }
}

for (const child of children) {
  child.once('error', () => stop(1))
  child.once('exit', (code, signal) => stop(code ?? (signal ? 1 : 0)))
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
