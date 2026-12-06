import { apiPrefix, errorEnvelopeSchema, routes } from '@origin/shared'
import type { AppName, ErrorCode, RouteDefinition, RouteId, RouteInput, RouteOutput, SessionView } from '@origin/shared'

export class OriginApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
    readonly requestId?: string,
    readonly retryAfter?: string,
  ) {
    super(message)
    this.name = 'OriginApiError'
  }
}

export type Transport = (request: {
  app: AppName
  key: RouteId
  url: string
  init: RequestInit
}) => Promise<Response>

type WireInput = {
  params?: Record<string, string>
  query?: Record<string, string | undefined>
  body?: unknown
}
const live: Transport = ({ url, init }) => fetch(url, init)
const startsSession = new Set<RouteId>(['session', 'adminLogin', 'registerVerify', 'loginVerify', 'joinVerify', 'joinWithExisting'])

// The server no longer accepts the session the page thinks it has (it expired, was signed out elsewhere, or
// changed). The app re-reads the session so the screen matches.
const sessionLostCodes = new Set<ErrorCode>(['SESSION_REQUIRED', 'FORBIDDEN', 'CSRF_FAILED'])

export function createApiClient(app: AppName, transport: Transport = live) {
  let csrf: string | undefined
  let bootstrap: Promise<SessionView> | undefined
  const sessionLost = new Set<(code: ErrorCode) => void>()

  async function send<K extends RouteId>(key: K, input: RouteInput<K>): Promise<RouteOutput<K>> {
    const route: RouteDefinition = routes[key]
    if (!route.apps.includes(app)) throw new Error(`The ${key} endpoint belongs to a different app`)
    const parsed = route.input.parse(input) as WireInput
    const path = route.path.replace(/:(\w+)/g, (_match, name: string) => encodeURIComponent(parsed.params![name]))
    const query = new URLSearchParams()
    for (const [name, value] of Object.entries(parsed.query ?? {})) {
      if (value !== undefined) query.set(name, value)
    }
    const url = `${apiPrefix(app)}${path}${query.size ? '?' + query.toString() : ''}`
    const headers = new Headers({ Accept: 'application/json' })
    const init: RequestInit = { method: route.method, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error' }
    if (route.method === 'POST') {
      if (!csrf) await getSession()
      headers.set('Content-Type', 'application/json')
      headers.set('X-CSRF-Token', csrf!)
      init.body = JSON.stringify(parsed.body)
    }

    const response = await transport({ app, key, url, init })
    if (!response.ok) {
      const error = errorEnvelopeSchema.safeParse(await response.json().catch(() => undefined))
      if (error.success) {
        const { code, message, requestId } = error.data.error
        if (code === 'SESSION_REQUIRED' || code === 'CSRF_FAILED') csrf = undefined
        if (sessionLostCodes.has(code) && key !== 'session' && key !== 'logout') for (const listener of sessionLost) listener(code)
        throw new OriginApiError(code, message, response.status, requestId, response.headers.get('Retry-After') ?? undefined)
      }
      throw new OriginApiError('INTERNAL_ERROR', 'The server returned an unexpected response.', response.status)
    }
    if (!route.statuses.includes(response.status)) throw new Error(`Unexpected HTTP status for ${key}`)
    const value = route.output.parse(response.status === 204 ? undefined : await response.json())
    if (startsSession.has(key)) csrf = (value as SessionView).csrfToken
    if (key === 'logout') csrf = undefined
    return value as RouteOutput<K>
  }

  function getSession() {
    bootstrap ??= send('session', {}).finally(() => { bootstrap = undefined })
    return bootstrap
  }

  return {
    request: send,
    getSession,
    logout: () => send('logout', { body: {} }),
    onSessionLost(listener: (code: ErrorCode) => void) {
      sessionLost.add(listener)
      return () => { sessionLost.delete(listener) }
    },
  }
}

export type ApiClient = ReturnType<typeof createApiClient>
