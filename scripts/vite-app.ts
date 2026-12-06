import { existsSync, readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { apiPrefix, localApps } from '../packages/shared/src/index.js'
import type { AppName } from '../packages/shared/src/index.js'

const envFile = fileURLToPath(new URL('../.env', import.meta.url))

// Cloudflare sets CF-Connecting-IP and overwrites any value a visitor sends. The LAN demo proxy sets X-Forwarded-For
// to the socket it accepted. Take the last X-Forwarded-For entry, which is the one the nearest proxy added.
function forwardedClient(headers: Record<string, string | string[] | undefined>) {
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.trim()
  const cloudflare = first(headers['cf-connecting-ip'])
  if (cloudflare && isIP(cloudflare)) return cloudflare
  const chain = first(headers['x-forwarded-for'])?.split(',').map(part => part.trim()).filter(Boolean)
  const last = chain?.at(-1)
  return last && isIP(last) ? last : undefined
}

// The address a browser uses for a site: its configured public origin, or the local default.
function siteOrigin(app: AppName, local: Record<string, string | undefined>) {
  const configured = process.env[`${app.toUpperCase()}_ORIGIN`] ?? local[`${app.toUpperCase()}_ORIGIN`]
  return configured ? new URL(configured).origin : `http://${app}.localhost:${localApps[app].port}`
}

export function defineOriginApp(app: AppName) {
  return defineConfig(({ command }) => {
    const local = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {}
    const apiMode = process.env.VITE_API_MODE ?? local.VITE_API_MODE ?? 'live'
    if (apiMode !== 'live' && apiMode !== 'mock') throw new Error('VITE_API_MODE must be live or mock')
    if (command === 'build' && apiMode === 'mock') throw new Error('Builds require VITE_API_MODE=live')
    const host = `${app}.localhost`
    // To use a phone, put an HTTPS reverse proxy or tunnel in front of this server and set the app's origin
    // (WALLET_ORIGIN or DEMOCRACY_ORIGIN) to its public address. The dev server then also accepts that host.
    const configured = process.env[`${app.toUpperCase()}_ORIGIN`] ?? local[`${app.toUpperCase()}_ORIGIN`]
    const publicOrigin = configured ? new URL(configured) : undefined
    // A local origin such as http://wallet.localhost:6174 also picks the port, so a second stack can run beside the first.
    // `<APP>_DEV_PORT` moves the listener when a reverse proxy in front owns the public port.
    const override = process.env[`${app.toUpperCase()}_DEV_PORT`]
    const port = override ? Number(override)
      : publicOrigin?.hostname === host && publicOrigin.port ? Number(publicOrigin.port) : localApps[app].port
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${app.toUpperCase()}_DEV_PORT must be a TCP port`)
    const hostHeaders = new Set([`${host}:${port}`, ...(publicOrigin ? [publicOrigin.host] : [])])
    const apiPort = Number(process.env.PORT ?? local.PORT ?? 4000)
    if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) throw new Error('PORT must be a TCP port')
    return {
      plugins: [
        react(),
        tailwind(),
        {
          name: 'origin-dev-ingress',
          configureServer(server) {
            server.middlewares.use((req, res, next) => {
              if (!req.headers.host || !hostHeaders.has(req.headers.host)) {
                res.statusCode = 403
                res.end(`Open ${publicOrigin?.origin ?? `http://${host}:${port}`}.`)
              } else if (req.url?.startsWith('/api/') &&
                !new RegExp(`^${apiPrefix(app)}(?:/|\\?|$)`).test(req.url)) {
                res.writeHead(404, { 'Content-Type': 'application/json' })
                res.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'This endpoint was not found.', requestId: 'dev-ingress' } }))
              } else {
                next()
              }
            })
          },
        },
      ],
      // Publish only the client mode. The server's NODE_ENV and secrets stay private.
      envDir: false,
      // Each site links to the other, so both public addresses are needed in both builds. They are not secrets.
      define: {
        'import.meta.env.VITE_API_MODE': JSON.stringify(apiMode),
        'import.meta.env.VITE_WALLET_ORIGIN': JSON.stringify(siteOrigin('wallet', local)),
        'import.meta.env.VITE_DEMOCRACY_ORIGIN': JSON.stringify(siteOrigin('democracy', local)),
      },
      server: {
        host: '127.0.0.1',
        port,
        strictPort: true,
        allowedHosts: [host, ...(publicOrigin ? [publicOrigin.hostname] : [])],
        hmr: publicOrigin?.protocol === 'https:' ? { clientPort: Number(publicOrigin.port || 443) } : undefined,
        proxy: {
          [`^${apiPrefix(app)}(?:/|\\?|$)`]: {
            target: `http://127.0.0.1:${apiPort}`,
            configure(proxy) {
              proxy.on('proxyReq', (outgoing, incoming) => {
                // The dev server listens on loopback only. With a public origin, the one thing in front of it is the
                // demo's own HTTPS proxy or a Cloudflare tunnel, which name the real visitor. Without one, nothing does.
                const visitor = publicOrigin ? forwardedClient(incoming.headers) : undefined
                outgoing.removeHeader('Forwarded')
                for (const header of Object.keys(incoming.headers)) {
                  if (header.startsWith('x-forwarded-') || header === 'cf-connecting-ip') outgoing.removeHeader(header)
                }
                outgoing.setHeader('X-Origin-App', app)
                outgoing.setHeader('X-Forwarded-For', visitor ?? incoming.socket.remoteAddress ?? '127.0.0.1')
                outgoing.setHeader('X-Forwarded-Host', `${host}:${port}`)
                outgoing.setHeader('X-Forwarded-Proto', 'http')
              })
            },
          },
        },
      },
    }
  })
}
