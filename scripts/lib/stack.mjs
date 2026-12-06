// Starts a second, separate ORIGIN stack (Express + both Vite apps) for demos, with its own database and ports.
import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, mkdirSync } from 'node:fs'
import net from 'node:net'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const tsx = ['--import', 'tsx', '--conditions=development']

export function createRunner(logDir) {
  mkdirSync(logDir, { recursive: true, mode: 0o700 })
  const children = []
  const closers = []
  let stopping = false

  function stop(code = 0) {
    if (stopping) return
    stopping = true
    process.exitCode = code
    for (const child of children) if (child.exitCode === null) child.kill('SIGTERM')
    for (const close of closers) close()
    setTimeout(() => process.exit(code), 300).unref()
  }
  process.on('SIGINT', () => stop(0))
  process.on('SIGTERM', () => stop(0))

  function start(name, command, args, { env = {}, cwd = root, onLine } = {}) {
    const log = createWriteStream(resolve(logDir, `${name}.log`))
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    for (const stream of [child.stdout, child.stderr]) {
      stream.pipe(log)
      if (onLine) stream.on('data', chunk => onLine(String(chunk)))
    }
    child.once('exit', code => {
      if (!stopping) {
        console.error(`${name} stopped (exit ${code}). See ${resolve(logDir, `${name}.log`)}`)
        stop(1)
      }
    })
    children.push(child)
    return child
  }

  return { start, stop, onStop: close => closers.push(close) }
}

// Fails early, with a clear message, when a port the demo needs is already taken.
export function assertPortsFree(ports) {
  return Promise.all(Object.entries(ports).map(([name, port]) => new Promise((done, fail) => {
    const probe = net.createServer()
    probe.once('error', () => fail(new Error(`Port ${port} (${name}) is in use. Stop what is using it, or the other demo, and try again.`)))
    probe.listen(port, '0.0.0.0', () => probe.close(done))
  })))
}

export function waitForPort(port, name, logDir, timeoutMs = 40_000) {
  const started = Date.now()
  return new Promise((done, fail) => {
    const attempt = () => {
      const socket = net.connect(port, '127.0.0.1')
      socket.once('connect', () => { socket.destroy(); done() })
      socket.once('error', () => {
        socket.destroy()
        if (Date.now() - started > timeoutMs) fail(new Error(`${name} did not start. See ${logDir}/${name}.log`))
        else setTimeout(attempt, 300)
      })
    }
    attempt()
  })
}

// Migrates and seeds the database, then starts Express and both Vite apps behind the given public origins.
export async function startStack(runner, { logDir, database, origins, rpId, apiPort, devPorts, fresh = false }) {
  const env = {
    NODE_ENV: 'development', PORT: String(apiPort), DATABASE_PATH: database, DEMO_ENABLED: 'true',
    WALLET_ORIGIN: origins.wallet, DEMOCRACY_ORIGIN: origins.democracy, WEBAUTHN_RP_ID: rpId,
  }
  if (fresh) {
    const { rmSync } = await import('node:fs')
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${database}${suffix}`, { force: true })
  }
  const setup = spawnSync(process.execPath, [...tsx, 'server/src/local-cli.ts', 'setup'], {
    cwd: root, env: { ...process.env, ...env }, stdio: 'inherit',
  })
  if (setup.status !== 0) throw new Error('Database setup failed')
  runner.start('server', process.execPath, [...tsx, 'server/src/index.ts'], { env })

  const require = createRequire(import.meta.url)
  const vite = resolve(dirname(require.resolve('vite/package.json')), 'bin/vite.js')
  for (const app of ['wallet', 'democracy']) {
    runner.start(app, process.execPath, [vite, '--bypass-lock'], {
      env: { ...env, VITE_API_MODE: 'live', [`${app.toUpperCase()}_DEV_PORT`]: String(devPorts[app]) },
      cwd: resolve(root, 'apps', app),
    })
  }
  await Promise.all([
    waitForPort(apiPort, 'server', logDir),
    waitForPort(devPorts.wallet, 'wallet', logDir),
    waitForPort(devPorts.democracy, 'democracy', logDir),
  ])
}
