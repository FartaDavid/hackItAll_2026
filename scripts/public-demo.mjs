// Put ORIGIN on the internet with real HTTPS addresses, so anyone can open a link and create a wallet with
// Touch ID, Face ID, Windows Hello or an Android fingerprint. Nothing to install on the other device.
//
// Cloudflare "quick tunnels" give each site a public https://<random>.trycloudflare.com address with a certificate
// that every browser already trusts. This script
//   1. downloads cloudflared once into var/bin (checked against its published SHA-256) unless it is already installed,
//   2. opens one tunnel per site and reads the addresses Cloudflare assigns,
//   3. starts a separate ORIGIN stack that uses those addresses, with its own empty database,
//   4. waits until both addresses answer from the internet, then prints them.
// Your normal dev stack and database are not touched. The addresses last until you press Ctrl+C.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { assertPortsFree, createRunner, root, startStack } from './lib/stack.mjs'

const dir = resolve(root, 'var/public')
const binDir = resolve(root, 'var/bin')
const fresh = process.argv.includes('--fresh')
const API_PORT = 4200
const DEV_PORTS = { wallet: 6274, democracy: 6275 }

// Pinned release and the checksums Cloudflare publishes on it.
const CLOUDFLARED = {
  version: '2026.12.0',
  assets: {
    'linux-x64': ['cloudflared-linux-amd64', '55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef'],
    'linux-arm64': ['cloudflared-linux-arm64', '113022beb797eb4bb1fa4a32f451aac7ea013dbfad1a55ee22b59c424bf2d373'],
  },
}

function onPath() {
  const found = spawnSync('cloudflared', ['--version'], { encoding: 'utf8' })
  return found.status === 0 ? 'cloudflared' : undefined
}

async function ensureCloudflared() {
  const installed = onPath()
  if (installed) return installed
  const target = resolve(binDir, 'cloudflared')
  if (existsSync(target)) return target
  const asset = CLOUDFLARED.assets[`${process.platform}-${process.arch}`]
  if (!asset) {
    console.error(`No download for ${process.platform}-${process.arch}. Install cloudflared yourself (for example "brew install cloudflared") and run this again.`)
    process.exit(1)
  }
  const [name, sha256] = asset
  console.log(`Downloading cloudflared ${CLOUDFLARED.version} (one time, about 40 MB)…`)
  const response = await fetch(`https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED.version}/${name}`)
  if (!response.ok) throw new Error(`Download failed (${response.status})`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('cloudflared checksum did not match. Not installing it.')
  mkdirSync(binDir, { recursive: true, mode: 0o700 })
  writeFileSync(`${target}.part`, bytes)
  chmodSync(`${target}.part`, 0o700)
  renameSync(`${target}.part`, target)
  return target
}

const runner = createRunner(dir)

// Cloudflare drops a quick tunnel without warning, often after the laptop sleeps or changes network. cloudflared then
// retries for ever with "Tunnel not found" while the links are dead, so stop and say so instead of looking alive.
let ready = false
function tunnelLost(name) {
  console.error(`
The public ${name} link stopped working: Cloudflare dropped the quick tunnel (this happens after the laptop sleeps
or changes network). Run "npm run demo:public" again for new links. Wallets made on the old links will not work on
the new ones, because a passkey belongs to one address.`)
  runner.stop(1)
}

function openTunnel(cloudflared, name, port) {
  return new Promise((done, fail) => {
    let output = ''
    const timer = setTimeout(() => fail(new Error(`The ${name} tunnel did not report an address. See ${dir}/tunnel-${name}.log`)), 60_000)
    runner.start(`tunnel-${name}`, cloudflared, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], {
      onLine: text => {
        if (ready && /Tunnel not found|Unauthorized: Tunnel/.test(text)) return tunnelLost(name)
        output += text
        // The tunnel's own address, never api.trycloudflare.com, which cloudflared mentions in some error lines.
        const match = [...output.matchAll(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/g)].find(found => found[1] !== 'api')
        if (match) {
          clearTimeout(timer)
          done(match[0])
        }
      },
    })
  })
}

// A new quick-tunnel name can take a few seconds to resolve everywhere.
async function waitUntilPublic(url, marker) {
  const deadline = Date.now() + 90_000
  let last = 'no answer'
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(8000) })
      const body = await response.text()
      if (response.ok && body.includes(marker)) return
      last = `HTTP ${response.status}`
    } catch (error) {
      last = error.cause?.code ?? error.message
    }
    await new Promise(resolveWait => setTimeout(resolveWait, 2000))
  }
  throw new Error(`${url} is not reachable from the internet (${last}).`)
}

try {
  await assertPortsFree({ api: API_PORT, wallet: DEV_PORTS.wallet, democracy: DEV_PORTS.democracy })
  const cloudflared = await ensureCloudflared()
  console.log('Opening tunnels…')
  const [wallet, democracy] = await Promise.all([
    openTunnel(cloudflared, 'wallet', DEV_PORTS.wallet),
    openTunnel(cloudflared, 'democracy', DEV_PORTS.democracy),
  ])
  const origins = { wallet, democracy }
  console.log('Starting ORIGIN…')
  await startStack(runner, {
    logDir: dir, database: resolve(dir, 'origin.sqlite'), origins, rpId: new URL(wallet).hostname,
    apiPort: API_PORT, devPorts: DEV_PORTS, fresh,
  })
  console.log('Waiting for the public addresses…')
  await Promise.all([waitUntilPublic(wallet, '<div id="root">'), waitUntilPublic(democracy, '<div id="root">')])

  ready = true
  // Also check from the outside every minute, in case a tunnel dies quietly.
  let misses = 0
  setInterval(async () => {
    const alive = await Promise.all([wallet, democracy].map(url => fetch(url, { signal: AbortSignal.timeout(10_000) }).then(r => r.ok, () => false)))
    misses = alive.every(Boolean) ? 0 : misses + 1
    if (misses >= 3) tunnelLost(alive[0] ? 'Democracy' : 'Wallet')
  }, 60_000).unref()
  console.log(`
ORIGIN is on the internet. Open this on any phone or computer with a fingerprint or face sensor:

  Wallet     ${wallet}
  Democracy  ${democracy}

  1. Open the Wallet address and tap "Create on this device". Touch ID, Face ID, Windows Hello or the
     Android fingerprint prompt appears. Nothing to install or trust first.
  2. Open the Democracy address, pick an answer, and confirm with the same sensor.

  Anyone with these links can create a wallet and vote. The database (${resolve(dir, 'origin.sqlite').replace(root + '/', '')}) is separate from
  your dev database${fresh ? ' and was just emptied' : ' and is kept between runs; use --fresh to empty it'}. The addresses change every time you start this.
  Logs: var/public/*.log

Press Ctrl+C to stop.`)
} catch (error) {
  console.error(error.message)
  runner.stop(1)
  await new Promise(() => {})
}
