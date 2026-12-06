// Serve ORIGIN to other devices on the same Wi-Fi over HTTPS, so a phone or a Mac can use its own fingerprint.
//
// Passkeys only work on a secure origin with a real hostname, so this script
//   1. names the two sites after this machine's LAN address with sslip.io (wallet.10-0-0-5.sslip.io),
//   2. makes a throwaway certificate authority that may sign only those two names, and signs a server certificate,
//   3. starts a separate Express and Vite stack on spare ports with its own empty database,
//   4. puts an HTTPS proxy on :8443 in front of it, and a plain page on :8080 where a device downloads the CA.
// Your normal dev stack and database are not touched.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { networkInterfaces } from 'node:os'
import { resolve } from 'node:path'
import { assertPortsFree, createRunner, root, startStack } from './lib/stack.mjs'

const dir = resolve(root, 'var/lan')
const args = process.argv.slice(2)
const option = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const fresh = args.includes('--fresh')

const HTTPS_PORT = Number(option('port') ?? 8443)
const CA_PORT = Number(option('ca-port') ?? 8080)
const API_PORT = 4100
const DEV_PORTS = { wallet: 6174, democracy: 6175 }
const CERT_DAYS = 7

function lanAddress() {
  const forced = option('ip')
  if (forced) return forced
  const candidates = Object.values(networkInterfaces()).flat()
    .filter(entry => entry && entry.family === 'IPv4' && !entry.internal)
    .map(entry => entry.address)
  const isPrivate = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
  return candidates.find(isPrivate) ?? candidates[0]
}

const ip = lanAddress()
if (!ip || !/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
  console.error('No LAN address found. Connect to Wi-Fi, or pass --ip=<address>.')
  process.exit(1)
}
const dashed = ip.replaceAll('.', '-')
const hosts = { wallet: `wallet.${dashed}.sslip.io`, democracy: `democracy.${dashed}.sslip.io` }
const origins = Object.fromEntries(Object.entries(hosts).map(([app, host]) => [app, `https://${host}${HTTPS_PORT === 443 ? '' : `:${HTTPS_PORT}`}`]))

mkdirSync(dir, { recursive: true, mode: 0o700 })

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { encoding: 'utf8', ...options })
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr || result.stdout}`)
  return result.stdout
}

// A throwaway CA that is only allowed to vouch for the two names above. Its key is deleted once the server
// certificate is signed, so nothing can be issued with it later, and it expires with the certificate.
function ensureCertificate() {
  const marker = resolve(dir, 'hosts.txt')
  const files = ['ca.crt', 'server.crt', 'server.key'].map(name => resolve(dir, name))
  const wanted = `${hosts.wallet}\n${hosts.democracy}\n`
  const issued = existsSync(resolve(dir, 'issued-at.txt')) ? Number(readFileSync(resolve(dir, 'issued-at.txt'), 'utf8')) : 0
  const age = (Date.now() - issued) / 86_400_000
  if (existsSync(marker) && readFileSync(marker, 'utf8') === wanted && files.every(existsSync) && age < CERT_DAYS - 1) return false

  const path = name => resolve(dir, name)
  run('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', String(CERT_DAYS),
    '-subj', '/CN=ORIGIN local demo CA', '-keyout', path('ca.key'), '-out', path('ca.crt'),
    '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
    '-addext', `nameConstraints=critical,permitted;DNS:${hosts.wallet},permitted;DNS:${hosts.democracy}`])
  run('openssl', ['req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-subj', `/CN=${hosts.wallet}`, '-keyout', path('server.key'), '-out', path('server.csr')])
  writeFileSync(path('server.ext'), [
    'basicConstraints=CA:FALSE', 'keyUsage=critical,digitalSignature', 'extendedKeyUsage=serverAuth',
    `subjectAltName=DNS:${hosts.wallet},DNS:${hosts.democracy}`,
  ].join('\n') + '\n')
  run('openssl', ['x509', '-req', '-in', path('server.csr'), '-CA', path('ca.crt'), '-CAkey', path('ca.key'), '-CAcreateserial',
    '-days', String(CERT_DAYS), '-extfile', path('server.ext'), '-out', path('server.crt')])
  for (const name of ['ca.key', 'ca.srl', 'server.csr', 'server.ext']) rmSync(path(name), { force: true })
  writeFileSync(marker, wanted)
  writeFileSync(path('issued-at.txt'), String(Date.now()))
  return true
}

const runner = createRunner(dir)
let proxy
let caServer
runner.onStop(() => { proxy?.close(); caServer?.close() })

const targets = { [hosts.wallet]: DEV_PORTS.wallet, [hosts.democracy]: DEV_PORTS.democracy }
function startProxy() {
  const hostOf = request => (request.headers.host ?? '').replace(/:\d+$/, '').toLowerCase()
  proxy = https.createServer({ key: readFileSync(resolve(dir, 'server.key')), cert: readFileSync(resolve(dir, 'server.crt')) })
  proxy.on('request', (req, res) => {
    const port = targets[hostOf(req)]
    if (!port) {
      res.writeHead(421, { 'Content-Type': 'text/plain' }).end('Unknown host')
      return
    }
    const headers = { ...req.headers }
    delete headers['cf-connecting-ip']
    headers['x-forwarded-for'] = req.socket.remoteAddress ?? ''
    const upstream = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers }, answer => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    })
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' }); res.end('Upstream unavailable') })
    req.pipe(upstream)
  })
  // Vite's live-reload socket.
  proxy.on('upgrade', (req, socket, head) => {
    const port = targets[hostOf(req)]
    if (!port) return socket.destroy()
    const upstream = net.connect(port, '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`]
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`)
      upstream.write(lines.join('\r\n') + '\r\n\r\n')
      if (head.length) upstream.write(head)
      socket.pipe(upstream).pipe(socket)
    })
    upstream.on('error', () => socket.destroy())
    socket.on('error', () => upstream.destroy())
  })
  proxy.on('error', error => { console.error(`HTTPS proxy: ${error.message}`); runner.stop(1) })
  proxy.listen(HTTPS_PORT, '0.0.0.0')
}

function startCaServer() {
  const certificate = readFileSync(resolve(dir, 'ca.crt'))
  const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ORIGIN demo certificate</title>
<body style="font:16px/1.5 system-ui;max-width:34rem;margin:2rem auto;padding:0 1rem">
<h1>ORIGIN demo certificate</h1>
<p>Fingerprint login only works on a secure page, so this computer must trust the demo certificate once.</p>
<p><a href="/origin-demo-ca.crt"><b>Download the certificate</b></a></p>
<ol>
<li>Open the downloaded file. Keychain Access opens. Choose <b>System</b> if it asks, and enter your Mac password.</li>
<li>Double-click <b>ORIGIN local demo CA</b>, open <b>Trust</b>, and set <b>When using this certificate</b> to <b>Always Trust</b>.</li>
<li>Close the window and confirm with your password. Then open <a href="${origins.wallet}">${origins.wallet}</a>.</li>
</ol>
<p>The certificate can only vouch for <code>${hosts.wallet}</code> and <code>${hosts.democracy}</code>, and it expires in ${CERT_DAYS} days.
To remove it later, delete <b>ORIGIN local demo CA</b> in Keychain Access.</p>`
  caServer = http.createServer((req, res) => {
    if (req.url === '/origin-demo-ca.crt') {
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="origin-demo-ca.crt"' }).end(certificate)
    } else if (req.url === '/' || req.url === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page)
    } else {
      res.writeHead(404).end()
    }
  })
  caServer.on('error', error => { console.error(`Certificate page: ${error.message}`); runner.stop(1) })
  caServer.listen(CA_PORT, '0.0.0.0')
}

const created = ensureCertificate()
try {
  await assertPortsFree({ https: HTTPS_PORT, certificate: CA_PORT, api: API_PORT, wallet: DEV_PORTS.wallet, democracy: DEV_PORTS.democracy })
  await startStack(runner, {
    logDir: dir, database: resolve(dir, 'origin.sqlite'), origins, rpId: hosts.wallet,
    apiPort: API_PORT, devPorts: DEV_PORTS, fresh,
  })
} catch (error) {
  console.error(error.message)
  runner.stop(1)
  await new Promise(() => {})
}
startProxy()
startCaServer()

console.log(`
ORIGIN is reachable on this Wi-Fi.${created ? ' A new demo certificate was made.' : ''}

  On the other computer (same Wi-Fi):
    1. Open   http://${ip}:${CA_PORT}   and trust the certificate (one time, steps are on that page).
    2. Open   ${origins.wallet}   and choose "Create on this device".
    3. Then   ${origins.democracy}   to vote.

  Wallet     ${origins.wallet}
  Democracy  ${origins.democracy}
  Database   var/lan/origin.sqlite (separate from your dev database${fresh ? ', reset now' : ', kept between runs; use --fresh to start empty'})
  Logs       var/lan/*.log

Press Ctrl+C to stop.`)
