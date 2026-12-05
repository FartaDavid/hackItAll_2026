import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { apiPrefix, localApps } from '../packages/shared/src/index.js'
import type { AppName } from '../packages/shared/src/index.js'

const envFile = fileURLToPath(new URL('../.env', import.meta.url))

export function defineOriginApp(app: AppName) {
  return defineConfig(({ command }) => {
    const local = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {}
    const apiMode = process.env.VITE_API_MODE ?? local.VITE_API_MODE ?? 'live'
    if (apiMode !== 'live' && apiMode !== 'mock') throw new Error('VITE_API_MODE must be live or mock')
    if (command === 'build' && apiMode === 'mock') throw new Error('Builds require VITE_API_MODE=live')
    const host = `${app}.localhost`
    const { port } = localApps[app]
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
              if (req.headers.host !== `${host}:${port}`) {
                res.statusCode = 403
                res.end(`Open http://${host}:${port}.`)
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
      define: { 'import.meta.env.VITE_API_MODE': JSON.stringify(apiMode) },
      server: {
        host: '127.0.0.1',
        port,
        strictPort: true,
        allowedHosts: [host],
        proxy: {
          [`^${apiPrefix(app)}(?:/|\\?|$)`]: {
            target: `http://127.0.0.1:${apiPort}`,
            configure(proxy) {
              proxy.on('proxyReq', (outgoing, incoming) => {
                outgoing.removeHeader('Forwarded')
                for (const header of Object.keys(incoming.headers)) {
                  if (header.startsWith('x-forwarded-')) outgoing.removeHeader(header)
                }
                outgoing.setHeader('X-Origin-App', app)
                outgoing.setHeader('X-Forwarded-For', incoming.socket.remoteAddress ?? '127.0.0.1')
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
