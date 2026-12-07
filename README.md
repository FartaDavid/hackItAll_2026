# ORIGIN 2080

ORIGIN 2080 is a voting prototype built around WebAuthn passkeys. Wallet asks voters to approve their exact ballot with a passkey. Democracy redeems a one-time code to record the vote and show the live tally.

Each wallet can vote once per poll. WebAuthn user verification can use a fingerprint, face recognition, or screen lock. Voter identity and ballot secrecy are outside the scope of this prototype.

## Quick start

Requires Node.js 24 LTS (24.12 or later). Run from the repository root.

```bash
npm ci
npm run setup:local
npm run dev
```

| App | Local URL | Purpose |
| --- | --- | --- |
| Wallet | [wallet.localhost:5174](http://wallet.localhost:5174) | Create a passkey wallet, link devices, and approve ballots |
| Democracy | [democracy.localhost:5175](http://democracy.localhost:5175) | Cast a vote and view live results |

Create a wallet first, then open Democracy and select an option. Use the hostnames above so browsers can scope passkeys and session cookies correctly.

To access the [operator console](http://democracy.localhost:5175/operator) and reset the demo round, create an operator account. The command prompts for a password.

```bash
npm run admin:create -- --username demo-operator --role operator
```

### Use a phone or tablet

- `npm run demo:public` prints public HTTPS links through Cloudflare Quick Tunnels.
- `npm run demo:lan` serves HTTPS on the local network. Follow its output to trust the generated certificate authority on the other device.

Each demo uses a separate database from local development.

## Development

Run `npm run dev:mock` to preview both apps with fixtures. Use live mode to follow a vote across both sites. See the [contributor workflow](AGENTS.md).

```bash
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Playwright tests the live browser flow with a virtual authenticator. Run `ORIGIN_E2E_MODE=mock npm run test:e2e` to check the fixtures.

## Architecture and ownership

Two React and TypeScript apps share one Express server and a SQLite database.

| Area | Frontend | Server |
| --- | --- | --- |
| Wallet | [apps/wallet](apps/wallet) | [Passkeys, devices, and consent](server/src/wallet) |
| Democracy | [apps/democracy](apps/democracy) | [Polls, vote redemption, and operator controls](server/src/democracy) |
| Platform | [Typed API client](packages/api-client) | [Sessions, request validation, and database setup](server/src/platform) |

### API contract

The apps use same-origin APIs at `/api/v1/wallet` and `/api/v1/democracy`. POST requests require an app-scoped session, the exact app origin, and a CSRF token. Routes and Zod schemas define the typed contract. [Routes](packages/shared/src/routes.ts) · [Schemas](packages/shared/src/schemas.ts)

### Database contract

Schema changes use numbered SQL migrations. The migrator backs up an existing database before upgrading it. Vote redemption consumes the authorization code and records the vote in one transaction. [Migrations](server/migrations) · [Migrator](server/src/platform/database.ts)

## Deployment

Set `WALLET_ORIGIN` and `DEMOCRACY_ORIGIN` to the final HTTPS origins before building. At runtime, set `NODE_ENV=production`, match `WEBAUTHN_RP_ID` to Wallet’s hostname, use a persistent `DATABASE_PATH`, and keep `VOTER_HMAC_KEY` stable across active polls. Run `npm run build` and `npm start`. See the [environment template](.env.example).

Serve each frontend on its own HTTPS hostname with SPA history fallback. Keep Express on loopback and proxy only the matching API prefix for each host. Have the proxy overwrite `X-Origin-App` with `wallet` or `democracy` and replace client-supplied forwarding headers.
