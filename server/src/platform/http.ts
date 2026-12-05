import type { Request, Response, Router } from 'express'
import { routes } from '@origin/shared'
import type { AppName, RouteArguments, RouteDefinition, RouteId, RouteOutput } from '@origin/shared'
import type { Config, IssuerKeys } from './config.js'
import type { Clock, Database } from './database.js'
import { ApiError } from './errors.js'
import { checkCsrf, createSessions, requireAccess } from './sessions.js'
import type { Session } from './sessions.js'

export type Services = { config: Config; issuer: IssuerKeys; db: Database; now: Clock }
export type Context = Services & {
  app: AppName
  session: Session | undefined
  sessions: ReturnType<typeof createSessions>
  req: Request
  res: Response
}
export type Handler<K extends RouteId> = (
  input: RouteArguments<K>,
  ctx: Context,
) => { body: RouteOutput<K>; status?: number } | Promise<{ body: RouteOutput<K>; status?: number }>

export function makeRouterTools(services: Services) {
  const { db, config, now } = services
  const sessions = createSessions(db, config, now)

  return {
    register<K extends RouteId>(router: Router, app: AppName, key: K, handler: Handler<K>) {
      const route: RouteDefinition = routes[key]
      if (!route.apps.includes(app)) throw new Error(`Route ${key} is not mounted under ${app}`)
      const dispatch = async (req: Request, res: Response) => {
        const session = sessions.read(app, req)
        requireAccess(route.access, session)
        if (route.method === 'POST') checkCsrf(req, session)
        const parsed = route.input.safeParse({
          ...(Object.keys(req.params).length ? { params: req.params } : {}),
          ...(Object.keys(req.query).length ? { query: req.query } : {}),
          ...(route.method === 'POST' ? { body: req.body } : {}),
        })
        if (!parsed.success) throw new ApiError('INVALID_INPUT', 'Check the request and try again.')
        const result = await handler(parsed.data as RouteArguments<K>, { ...services, app, session, sessions, req, res })
        const status = result.status ?? route.statuses[0]
        if (!route.statuses.includes(status)) throw new Error(`Invalid HTTP status for ${key}`)
        const response = route.output.parse(result.body)
        if (status === 204) res.status(status).end()
        else res.status(status).json(response)
      }
      if (route.method === 'POST') router.post(route.path, dispatch)
      else router.get(route.path, dispatch)
    },
  }
}

export type RouterTools = ReturnType<typeof makeRouterTools>
