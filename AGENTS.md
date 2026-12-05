# Working on ORIGIN 2080

The [README](README.md) defines the [API](README.md#api-contract), [database](README.md#database-contract), and [ownership](README.md#implementation-plan). The shared foundation serves live browser sessions, provisions local data and keys, and supplies development fixtures for the feature routes.

## Start a website

Use Node 24 LTS (24.12 or newer). From the repository root, run:

```bash
npm ci
npm run setup:local
npm run dev
```

| Website | Local URL | Start it alone | First feature |
| --- | --- | --- | --- |
| Authority (D1) | http://authority.localhost:5173 | `npm run dev:authority` | Admin login and enrollment review |
| Wallet (D2) | http://wallet.localhost:5174 | `npm run dev:wallet` | Passkey registration and enrollment state |
| Democracy (D3) | http://democracy.localhost:5175 | `npm run dev:democracy` | Poll dashboard and creation of a verification request |

Start Express separately with `npm run dev:server` when working on one frontend in live mode. Open the named host in your browser because cookies and Wallet’s WebAuthn relying party are scoped to that host. Use `npm run admin:create -- --username demo-admin --role admin` to provision an administrator through the masked terminal prompt.

To develop a frontend with its fixtures, start it with `VITE_API_MODE=mock npm run dev:wallet` or the corresponding Authority or Democracy command. Mock mode needs only that frontend. Use the same typed API client in both modes. `packages/api-client/src/mock.ts` supplies approved, pending, rejected, expired, revoked and duplicate scenarios, and the app shells include a button to preview a fixture.

## Connect a feature

- Add or update the contract in `packages/shared/src/routes.ts` and use the inferred request and response types. Review changes with the endpoint owner and the consuming app in the same PR.
- Register handlers in the feature owner’s server module using `tools.register(router, app, 'routeKey', handler)`. The consumer owns the URL prefix. D1 implements `POST /api/v1/wallet/enrollments` and D2 calls it from Wallet. The central server passes D1 each consumer router and passes D2 and D3 their own router.
- Access the database, clock, authenticated session, and issuer keys through the handler context. For authentication, use `ctx.sessions.rotate` inside the same transaction as account creation or the auth audit. Call `ctx.sessions.setCookie` with the returned token after the outer transaction commits. For admin credentials, `verifyAdminPassword` returns `valid`, `invalid`, or `busy` so D1 can apply the login throttle and map responses.
- Add a new numbered SQL migration for schema changes. Agree on the next number with the other developers and preserve the initial migration after it has been applied.

### A working example

A shell calls `api.getSession()`. The client builds the relative `/api/v1/<app>/session` URL from the shared route. Its Vite proxy identifies the app to Express. The handler in `server/src/platform/app.ts` calls the session service, which finds or inserts the app-scoped SQLite session and returns the CSRF token. The client validates the response with `sessionSchema` and holds the token for subsequent POST requests.

Use the same pattern for feature calls, for example `api.request('createEnrollment', { body: {} })` from Wallet. The route definition decides which origin can call it, the shared request middleware validates its body and session, and the handler owns the database transaction.

## Verify changes

Run `npm run typecheck`, `npm test`, and `npm run build`. Install the Playwright browser once with `npx playwright install chromium`, then use `npm run test:e2e` for the live session checks or `ORIGIN_E2E_MODE=mock npm run test:e2e` for the fixture checks. Use `PLAYWRIGHT_CHROMIUM_CHANNEL=chrome` with either command to run against installed Chrome.

After the foundation lands, branch `feat/authority`, `feat/wallet`, and `feat/democracy` from the same commit. First integrate Wallet registration with Authority approval and pass retrieval. Then integrate the Democracy request, Wallet consent, and vote receipt.
