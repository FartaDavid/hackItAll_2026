import { randomUUID } from 'node:crypto'
import express, { Router } from 'express'
import type { ErrorRequestHandler } from 'express'
import { appNames, apiPrefix } from '@origin/shared'
import { mountAuthorityRoutes } from '../authority/routes.js'
import { mountDemocracyRoutes } from '../democracy/routes.js'
import { mountWalletRoutes } from '../wallet/routes.js'
import { ApiError } from './errors.js'
import { makeRouterTools } from './http.js'
import type { Services } from './http.js'
import { rateLimit } from './rate-limit.js'

export function createApp(services: Services) {
  const server = express()
  server.disable('x-powered-by')
  server.enable('case sensitive routing')
  server.set('trust proxy', 'loopback')
  server.use((_req, res, next) => {
    const id = randomUUID()
    res.locals.requestId = id
    res.set({ 'X-Request-Id': id, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' })
    next()
  })
  const tools = makeRouterTools(services)
  const fromIp = (req: express.Request) => req.ip ?? 'loopback'
  const limitRead = rateLimit(fromIp, services.now, 120, 60)
  const limitBootstrap = rateLimit(fromIp, services.now, 60, 60)
  const limitWrite = rateLimit(fromIp, services.now, 120, 60)

  for (const app of appNames) {
    const router = Router({ caseSensitive: true, strict: true })
    router.use((req, _res, next) => {
      const origin = req.get('Origin')
      const fetchSite = req.get('Sec-Fetch-Site')
      if (req.get('X-Origin-App') !== app || (origin && origin !== services.config.origins[app])
        || (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')) {
        throw new ApiError('ORIGIN_DENIED', 'This origin cannot access the app API.')
      }
      if (req.method === 'POST') {
        if (origin !== services.config.origins[app]) throw new ApiError('ORIGIN_DENIED', 'Send the request from this app.')
        if (!req.is('application/json')) throw new ApiError('INVALID_INPUT', 'Send a JSON request.')
      }
      next()
    })
    router.use((req, res, next) => {
      const limit = req.method === 'POST' ? limitWrite : req.path === '/session' ? limitBootstrap : limitRead
      limit(req, res, next)
    })
    router.use(express.json({ limit: '64kb' }))
    tools.register(router, app, 'session', (_input, ctx) =>
      ({ body: ctx.sessions.bootstrap(app, ctx.res, ctx.session) }))
    tools.register(router, app, 'logout', (_input, ctx) => {
      if (!ctx.session) throw new ApiError('SESSION_REQUIRED', 'Start a session and try again.')
      ctx.sessions.logout(app, ctx.res, ctx.session)
      return { body: undefined }
    })
    mountAuthorityRoutes(app, router, tools)
    if (app === 'wallet') mountWalletRoutes(router, tools)
    if (app === 'democracy') mountDemocracyRoutes(router, tools)
    server.use(apiPrefix(app), router)
  }

  server.use((_req, _res, next) => next(new ApiError('NOT_FOUND', 'This endpoint was not found.')))
  const handleError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error)
    let failure: ApiError
    if (error instanceof ApiError) failure = error
    else if (error instanceof URIError || ['entity.too.large', 'entity.parse.failed', 'charset.unsupported', 'encoding.unsupported'].includes(error?.type)) {
      failure = new ApiError('INVALID_INPUT', 'Check the JSON body and its size.')
    } else if (error?.code === 'SQLITE_BUSY') {
      failure = new ApiError('TEMPORARY_UNAVAILABLE', 'The database is busy. Try again shortly.')
    } else {
      failure = new ApiError('INTERNAL_ERROR', 'The request could not be completed.')
      console.error(JSON.stringify({ requestId: res.locals.requestId, code: failure.code }))
    }
    res.status(failure.status).json({ error: {
      code: failure.code, message: failure.message, requestId: res.locals.requestId,
    } })
  }
  server.use(handleError)
  return server
}
