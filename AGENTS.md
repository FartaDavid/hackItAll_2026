# Working on ORIGIN 2080

The [README](README.md) defines the [API](README.md#api-contract), [database](README.md#database-contract), and [ownership](README.md#architecture-and-ownership). The shared foundation serves live browser sessions, provisions local data, and supplies development fixtures for the feature routes. There is no Authority: a wallet is a biometric passkey on the user's own device.

## Start a website

Use Node 24 LTS (24.12 or newer). From the repository root, run:

```bash
npm ci
npm run setup:local
npm run dev
```

| Website | Local URL | Start it alone | What it does |
| --- | --- | --- | --- |
| Wallet (D2) | http://wallet.localhost:5174 | `npm run dev:wallet` | Creates a biometric passkey wallet and confirms each vote |
| Democracy (D3) | http://democracy.localhost:5175 | `npm run dev:democracy` | Poll dashboard, vote requests, operator controls |

Start Express separately with `npm run dev:server` when working on one frontend in live mode. Open the named host in your browser because cookies and Wallet’s WebAuthn relying party are scoped to that host. The Democracy operator console at `/operator` needs an account: `npm run admin:create -- --username demo-operator --role operator` prompts for a password on a masked terminal. Voters never sign in to Democracy.

To develop a frontend with its fixtures, start it with `VITE_API_MODE=mock npm run dev:wallet` or the Democracy command (or `./run.sh mock` for both). Mock mode needs only that frontend and keeps each site's state separate, so use live mode to follow a vote across both sites. Use the same typed API client in both modes. `packages/api-client/src/mock.ts` supplies the fixtures.

To try a phone or a colleague's laptop, `npm run demo:public` serves both sites on public HTTPS links (a Cloudflare quick tunnel), and `npm run demo:lan` serves them on the local network. Both run their own stack and database beside the dev stack. See [Use a phone or tablet](README.md#use-a-phone-or-tablet).

## Connect a feature

- Add or update the contract in `packages/shared/src/routes.ts` and use the inferred request and response types. Review changes with the endpoint owner and the consuming app in the same PR.
- Register handlers in the owner's server module using `tools.register(router, app, 'routeKey', handler)`. D2 owns `server/src/wallet/routes.ts` and D3 owns `server/src/democracy/routes.ts`. The central server passes each module its own router.
- Access the database, clock, authenticated session, and config through the handler context. For authentication, use `ctx.sessions.rotate` inside the same transaction as account creation or the audit entry. Call `ctx.sessions.setCookie` with the returned token after the outer transaction commits.
- Add a new numbered SQL migration for schema changes and never edit one that has been applied. The migrator copies an existing database to `<database>.before-<migration>.bak` before it applies anything new. Agree on the next number with the other developers.

### A working example

A shell calls `api.getSession()`. The client builds the relative `/api/v1/<app>/session` URL from the shared route. Its Vite proxy identifies the app to Express. The handler in `server/src/platform/app.ts` calls the session service, which finds or inserts the app-scoped SQLite session and returns the CSRF token. The client validates the response with `sessionSchema` and holds the token for subsequent POST requests.

Use the same pattern for feature calls, for example `api.request('registerOptions', { body: { method: 'device' } })` from Wallet. The route definition decides which origin can call it, the shared request middleware validates its body and session, and the handler owns the database transaction.

## Verify changes

Run `npm run typecheck`, `npm test`, and `npm run build`. `npm run test:e2e` drives a real browser against the live stack, including a virtual fingerprint sensor, and `ORIGIN_E2E_MODE=mock npm run test:e2e` runs the fixture checks. Install the browser once with `npx playwright install chromium`, or use `PLAYWRIGHT_CHROMIUM_CHANNEL=chrome` to run against installed Chrome. The stacks the tests start use the ports in the README. To run them beside a dev stack that is already up, set `WALLET_ORIGIN=http://wallet.localhost:6174 DEMOCRACY_ORIGIN=http://democracy.localhost:6175 PORT=4100`.

After the foundation lands, branch `feat/wallet` and `feat/democracy` from the same commit. Integrate Wallet registration first, then the Democracy request, Wallet consent, and vote receipt.
