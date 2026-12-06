import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const vite = resolve(dirname(require.resolve('vite/package.json')), 'bin/vite.js')

console.log(`
======================================================================
  ORIGIN 2080 — Both Websites (Interactive Mock Preview Mode)
======================================================================

  1. ORIGIN Wallet    : http://wallet.localhost:5174
     - Create a wallet (the mock skips the real fingerprint prompt)
     - Each site keeps its own mock state, so use live mode to vote end to end

  2. ORIGIN Democracy : http://democracy.localhost:5175
     - Vote with ORIGIN Wallet (redirects to Wallet!)
     - Operator console (/operator): demo-operator / origin-demo-2080
     - Run 100 / 1,000 / 10,000 synthetic attacks, credential checks & reset

  Press Ctrl+C to stop both servers.
======================================================================
`)

const env = { ...process.env, VITE_API_MODE: 'mock' }
const children = ['wallet', 'democracy'].map(app =>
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
