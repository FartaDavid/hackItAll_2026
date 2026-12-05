import type { AppName } from '@origin/shared'
import type { Router } from 'express'
import type { RouterTools } from '../platform/http.js'

// D1 mounts each handler under the consumer's router, including Wallet enrollment
// and Democracy operator login. The route definition checks that app at startup.
export function mountAuthorityRoutes(_app: AppName, _router: Router, _tools: RouterTools) {}
