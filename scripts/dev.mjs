import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const vite = resolve(dirname(require.resolve('vite/package.json')), 'bin/vite.js')
const children = [
  spawn(process.execPath, ['--watch', '--import', 'tsx', '--conditions=development', 'server/src/index.ts'], { stdio: 'inherit' }),
  ...['authority', 'wallet', 'democracy'].map(app => spawn(process.execPath, [vite], {
    cwd: resolve('apps', app), stdio: 'inherit',
  })),
]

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
