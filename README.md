# ORIGIN 2080 — Proof of Human Origin

**Being human is no longer a behavior. It's an origin.**

In 2080, artificial intelligence can imitate speech, reasoning, creativity, and apparent emotion. A CAPTCHA or behavioral test can establish that someone completed a task. It can no longer tell us who performed it. ORIGIN verifies a narrower claim: a trusted institution issued a credential after an in-person enrollment, and an authenticator authorized the specific action now being requested.

| Website | Role |
| --- | --- |
| **ORIGIN Authority** | A trained demo verifier checks physical presence and the participant roster, approves or rejects enrollment, and can revoke a Human Pass. |
| **ORIGIN Wallet** | A participant registers a passkey, presents an enrollment QR, views their signed Human Pass, and approves individual verification requests. |
| **ORIGIN Democracy** | A public voting dashboard compares an intentionally unprotected demo poll with an ORIGIN-protected poll using measured synthetic workload and verification results. |

**Repository status.** The shared workspace provides three app shells, live browser sessions, the initial SQLite schema, and typed API fixtures. Each feature owner can start their website independently using the steps in [AGENTS.md](AGENTS.md). The sections below specify the full prototype.

## Contents

- [Architecture and ownership](#architecture-and-ownership)
- [Local development and deployment](#local-development-and-deployment)
- [Identity and protocol flows](#identity-and-protocol-flows)
- [Database contract](#database-contract)
- [API contract](#api-contract)
- [AI attack simulator](#ai-attack-simulator)
- [Security and threat model](#security-and-threat-model)
- [UI and accessibility](#ui-and-accessibility)
- [Implementation plan](#implementation-plan)
- [Testing and acceptance](#testing-and-acceptance)
- [Live demo](#live-demo)
- [Limits and future work](#limits-and-future-work)
- [References](#references)

## Architecture and ownership

```mermaid
flowchart LR
    subgraph Browser["Three public web origins"]
        A["Authority · enrollment and revocation"]
        W["Wallet · passkeys and consent"]
        D["Democracy · public polls and operator controls"]
        K["User authenticator"]
        W <-->|WebAuthn at Wallet RP| K
        D -->|Top-level navigation to consent| W
        W -->|Top-level callback with code and state| D
    end
    subgraph Private["Private host boundary"]
        P["HTTPS reverse proxy · fixed origin-to-route mapping"]
        E["One Express process · separate feature modules"]
        S[("SQLite · live demo")]
        F[("Separate SQLite · synthetic verification fixtures")]
        V["Issuer signing key and voter HMAC secret"]
        P --> E
        E --> S
        E --> F
        E --- V
    end
    A -->|Same-origin JSON| P
    W -->|Same-origin JSON| P
    D -->|Same-origin JSON| P
```

| Decision | Rationale and cost |
| --- | --- |
| React, TypeScript, Vite, Tailwind CSS v4 with `@tailwindcss/vite`, npm workspaces | Three independent builds share styles and runtime schemas. One lockfile and checked-in fixtures keep parallel development aligned. |
| Node.js 24 LTS, Express 5, Zod, `better-sqlite3` | One process and synchronous, short SQLite transactions simplify consistency and deployment. Use a single host with a persistent local volume. SQLite's single-writer model bounds throughput. |
| `@simplewebauthn/browser` and `@simplewebauthn/server` on the same supported release line | The libraries handle WebAuthn messages, authenticator parsing, and verification. Wallet owns the only relying party. Keep browser types importable without server runtime code. |
| `jose` v6, Ed25519, and opaque authorization codes | A signed Human Pass demonstrates issuer authenticity. Opaque one-time codes keep credentials out of Democracy and let one transaction enforce authorization, revocation, and vote uniqueness. Central redemption requires a live backend. |
| `qrcode`, `@zxing/browser`, and manual entry | Wallet renders a QR locally. Authority decodes camera input locally and sends only the token to its own API. Manual entry covers unavailable cameras. |
| Two-second polling, Vitest, Supertest, Playwright | Polling keeps live views simple at demo traffic levels. Tests cover service behavior and actual browser redirects. React Router handles SPA routes, and polling avoids a socket service. |

```text
origin-2080/
├── apps/
│   ├── authority/          # D1 · verifier UI
│   ├── wallet/             # D2 · passkey, pass and consent UI
│   └── democracy/          # D3 · polls, callback and operator UI
├── packages/
│   ├── shared/             # Strict Zod schemas, inferred types, example fixtures
│   ├── ui/                 # Design tokens and accessible UI primitives
│   └── api-client/         # Typed same-origin fetch, CSRF, errors and mock adapter
├── server/
│   ├── src/authority/      # D1 · admin sessions, roster, enrollment, signing, audit
│   ├── src/wallet/         # D2 · Wallet sessions, WebAuthn and consent
│   ├── src/democracy/      # D3 · requests, redemption, votes, reset and simulation
│   ├── src/platform/       # Shared ingress, sessions, CSRF, errors and database setup
│   └── migrations/        # Ordered SQL migrations by entity owner
├── tests/                  # Integration and Playwright journeys
├── package.json
└── README.md
```

Each app serves its own SPA routes and proxies only its own API prefix. Express validates the app at ingress, and modules call one another through typed server interfaces. Frontends never access SQLite or receive the issuer's private key. D1 exposes `readValidHumanPass` for Wallet and the verifier. Its input is a server-resolved pass reference or Wallet user and its output is either the verified pass record or a shared `PASS_*` error. A browser never submits its JWT for voting. D2 exposes the consent service that issues codes from a verified Wallet ceremony. D3 owns the immutable poll action and redemption transaction. A new relying app would need its own registered audience, exact callback, session, and action schema. Democracy is the only registered client in the MVP.

## Local development and deployment

| Surface | Local origin | HTTPS example | API prefix |
| --- | --- | --- | --- |
| Authority | `http://authority.localhost:5173` | `https://authority.origin2080.example` | `/api/v1/authority` |
| Wallet | `http://wallet.localhost:5174` | `https://wallet.origin2080.example` | `/api/v1/wallet` |
| Democracy | `http://democracy.localhost:5175` | `https://democracy.origin2080.example` | `/api/v1/democracy` |
| Express | `127.0.0.1:4000` | Private loopback upstream | App prefixes above |

Local rehearsal uses desktop Chromium and the named loopback hosts above. Bind Vite and Express to loopback, use strict Vite ports, and explicitly configure the app hostnames. Wallet's local RP ID is `wallet.localhost`, with exact expected origin `http://wallet.localhost:5174`. For HTTPS use the actual Wallet hostname as RP ID and its exact HTTPS origin, with no path or trailing slash. Check `window.isSecureContext` and test a real passkey on the selected browser before the presentation. Passkeys registered for one RP ID need separate enrollment when switching to another. Chromium treats `.localhost` names as potentially trustworthy. Ordinary LAN HTTP does not qualify for mobile WebAuthn. [Chromium WebAuthn origins](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/webauth/origins.md)

**Workspace commands.** Use Node 24 LTS (24.12 or newer) and npm. Commit one lockfile and use `npm ci` after the initial dependency resolution. `npm run dev` starts the three Vite servers plus Express. Individual scripts `dev:authority`, `dev:wallet`, `dev:democracy`, and `dev:server` support parallel work.

```bash
npm ci
npm run setup:local       # Write missing local secrets and env, then migrate and seed
npm run admin:create -- --username demo-admin --role admin
npm run dev
npm run typecheck
npm test                  # Vitest unit and Supertest integration suites
npm run test:e2e           # Playwright, install its Chromium browser before offline rehearsal
npm run build
npm start                 # Built Express application, behind the HTTPS reverse proxy
```

`setup:local` is idempotent and preserves existing keys and data. Seed one open round with two polls and a numbered roster of preassigned demo seats. `admin:create` prompts for a unique password on a masked TTY and stores only a salted verifier. Run migrations before Express opens its listener. The script `npm run db:migrate` also supports deploying the built app. Load server variables from a workspace-local ignored env file in development and from host-provisioned env and key files in deployment. Ignore local secret files, SQLite files and sidecars, and build outputs in Git.

| Server environment variable | Contract |
| --- | --- |
| `NODE_ENV`, `PORT` | `development` or `production`, port `4000`. Bind the backend to loopback in both. Tests set `NODE_ENV=test` and use isolated databases. |
| `AUTHORITY_ORIGIN`, `WALLET_ORIGIN`, `DEMOCRACY_ORIGIN` | Exact origins from the table. Reject duplicates, paths, query strings, and fragments on startup. Require HTTPS in production. `AUTHORITY_ORIGIN` is also the pass issuer. |
| `WEBAUTHN_RP_ID`, `WEBAUTHN_RP_NAME` | Wallet hostname only and display name `ORIGIN Wallet`. Expected WebAuthn origin is `WALLET_ORIGIN`. The Democracy callback is exactly `DEMOCRACY_ORIGIN + '/verify/callback'`. |
| `DATABASE_PATH` | Local default `./var/origin.sqlite`. In deployment use a private persistent local volume. |
| `ISSUER_ACTIVE_KID`, `ISSUER_PRIVATE_KEY_PATH`, `ISSUER_PUBLIC_JWKS_PATH` | Active key ID, PEM PKCS#8 private key, and local public-only JWKS. Startup checks that the active public key matches the private key. Protect the private file with process-only permissions. |
| `VOTER_HMAC_KEY` | Dedicated 32 random bytes, base64url. Preserve for the life of every active poll. Keep the key fixed for a demo database. A new key requires a fresh demo database. |
| `DEMO_ENABLED` | `true` for the rehearsed, controlled venue demo. Default `false` on deployment. Disables the unprotected vote, simulator, and reset mutations when false. |
| `VITE_API_MODE` | Frontend-only `live` by default, or `mock` in development. Release builds fail if set to `mock`. Browser requests use relative API paths. |

Serve each built SPA on its own HTTPS hostname using one reverse proxy. Map only that host's API prefix to Express and reject other API prefixes and unknown hosts. Inject a fixed `X-Origin-App` value per route after stripping client-supplied values, and overwrite forwarded headers. The local Vite proxies enforce the same mapping. Express accepts proxy metadata only from its private ingress and validates route ownership and the exact browser origin for mutations. Give SPA routes such as `/verify/callback` history fallback. Keep API routes out of that fallback. Use trusted TLS for all three sites, restrictive security headers, and no third-party scripts on Wallet, Authority’s authenticated pages, or the Democracy callback.

- **Same device.** Open all three desktop sites, enroll a real passkey, and enter the Wallet's enrollment code manually in Authority. Start the vote and follow the Wallet round trip in the same Democracy tab. This path can run without internet after setup.
- **Two devices.** Host all three apps on stable HTTPS names reachable from both devices. A participant registers on their phone and holds up the QR. The operator scans it with the laptop or enters the code. The phone polls for approval, then opens Democracy on that phone and completes the Wallet round trip there. Use public-trust certificates, or preconfigure a private CA and DNS on both controlled devices before rehearsal. The QR does not transfer a browser session or a passkey.

## Identity and protocol flows

| Artifact | Owner and meaning |
| --- | --- |
| Issuer Ed25519 key pair | Private key stays in the server's Authority signing module. The configured public keys verify pass integrity and issuer authenticity. |
| WebAuthn credential key pair | The authenticator controls the private key and signs challenges. Wallet's backend stores the public key and credential metadata. Passkeys may sync or be used through supported cross-device authenticator flows. |
| Human Pass | A compact, signed JWT issued after physical enrollment. It carries a credential binding, expiry, and server-side revocation status. Copying it grants no voting permission because the verifier requires fresh WebAuthn proof for the action. |
| Verification authorization code | An opaque, short-lived, single-use grant for Democracy and one already-approved ballot. The code only works with the originating session, state, and matching current server records. |

### WebAuthn and Human Pass

Use discoverable credentials. Call `generateRegistrationOptions` with a server-generated 32-byte `userID` as a `Uint8Array`, a generated pseudonymous username, `residentKey: 'required'`, `userVerification: 'required'`, and `attestationType: 'none'`. Leave authenticator attachment unspecified to support compatible platform and roaming authenticators. In the browser use `startRegistration({ optionsJSON })` and `startAuthentication({ optionsJSON })` in user-initiated flows. Regular login omits `allowCredentials` for discoverable sign-in. Action authorization lists only the Wallet user's pass-bound credential. Pass `expectedOrigin`, `expectedRPID`, `expectedChallenge`, and `requireUserVerification: true` to both server verification functions. Set the first three to the configured Wallet origin, Wallet RP ID, and the stored challenge. For authentication pass the stored `credential` object containing `id`, `publicKey`, `counter`, and optional `transports`. Use the library's verified counter result. [SimpleWebAuthn server](https://simplewebauthn.dev/docs/packages/server/), [browser](https://simplewebauthn.dev/docs/packages/browser/), [WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/)

The server rejects cross-origin ceremonies and binds challenges to purpose, originating Wallet session, and, for consent, the request and credential. Expire challenges after 120 seconds and atomically claim each before crypto verification. A claimed challenge cannot be retried even when verification fails. Match the discovered credential and user handle to the same account during login. During action authorization use the expected credential ID and check the returned user handle when present. Compare-and-set the counter from the verified snapshot in the final transaction. On a concurrent counter change, require a fresh ceremony. Authenticators that keep the counter at zero still require fresh single-use challenges. Store `registrationInfo.credential` only after successful verification. Registration creates the user and credential in one transaction. Login and registration rotate the Wallet session and CSRF token.

Use JWS header `{"alg":"Ed25519","typ":"origin-human-pass+jwt","kid":"origin-demo-1"}`. Validate this exact type and algorithm with `jose`, resolving `kid` only from the configured Ed25519 public key set. Strictly validate the following payload and compare it with the persisted pass and the verified WebAuthn credential. Use UTC NumericDates and require `iat <= now < exp` with a 30-day pass lifetime for the demo. [RFC 7519](https://www.rfc-editor.org/rfc/rfc7519), [RFC 8725](https://www.rfc-editor.org/rfc/rfc8725), [RFC 9864](https://www.rfc-editor.org/rfc/rfc9864), [JOSE](https://github.com/panva/jose)

```json
{
  "iss": "https://authority.origin2080.example",
  "aud": "origin-verifier",
  "jti": "pass_1",
  "sub": "holder_1",
  "credential_type": "ORIGIN_HUMAN_PASS",
  "verification_method": "IN_PERSON_DEMO_ROSTER",
  "cnf": {"webauthn_binding": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"},
  "iat": 1796486400,
  "exp": 1799078400
}
```

`sub` is a random pseudonym associated with the Wallet account. `cnf.webauthn_binding` is a private-profile binding equal to base64url SHA-256 of the UTF-8 JSON string-array `["origin-webauthn-v1", rpId, credentialId, base64urlCosePublicKey]` using compact `JSON.stringify`. Store the pass's immutable JWT and compare `jti`, subject, binding, dates, and key ID with its record. Recheck live revocation and expiry during both authorization and redemption. Treat an unknown `kid`, signature failure, or row mismatch as `PASS_INVALID`. A pass is neither a login bearer credential nor a standardized Verifiable Credential. It carries no names, government identifiers, photos, addresses, biometrics, or authenticator secrets.

### Physical enrollment

```mermaid
sequenceDiagram
    actor Human
    participant W as Wallet
    participant S as Shared backend
    participant A as Authority
    Human->>W: Create passkey
    W->>S: Registration options and verified response
    S-->>W: Signed-in session
    W->>S: Create enrollment
    S-->>W: Single-use code and expiry
    W-->>Human: QR and manual code
    Human->>A: Present in person with QR or code
    A->>S: Resolve code in admin session
    A->>A: Confirm presence and assigned roster seat
    A->>S: Decide with code and roster seat
    S->>S: Commit decision, pass if approved, and audit event
    W->>S: Poll Wallet status
    S-->>W: Approved status and Human Pass
```

Wallet requests enrollment immediately after registration and offers a retry if the request fails. One pending request per Wallet user is allowed. QR content is the literal `ORIGIN-ENROLL-1:<22-character-base64url-token>`. Generate the token with 16 CSPRNG bytes, store only SHA-256 of the token, and expire it after 10 minutes. Manual entry accepts the bare token or the QR format after trimming surrounding whitespace. Resolving a QR is an admin-authenticated lookup. Only a successful decision consumes it. Wallet holds the plaintext in tab session storage only until the request reaches a terminal state. If the code is lost, the user can explicitly replace the pending request by supplying its ID. Superseding a request marks it expired at the time of replacement. The old token stops working.

The operator confirms physical presence and assigns the participant their preassigned roster seat. Approval atomically checks the pending token, matches the registered credential, claims a roster seat that has never been issued a pass, inserts the signed pass, and writes an audit event. A unique constraint rejects a concurrent claim, including when a participant tries a second Wallet account. The roster has one seat per trusted demo participant. Its accuracy and the verifier's judgment are trust assumptions. This establishes uniqueness only within that roster. Revocation and expiry do not free the seat. The prototype supports account recovery or replacement only through an operator-managed change to a fresh demo environment.

### Protected vote

```mermaid
sequenceDiagram
    actor Human
    participant D as Democracy
    participant S as Shared backend
    participant W as Wallet
    participant K as Authenticator
    Human->>D: Pick an option and verify with ORIGIN
    D->>S: Create immutable poll action in Democracy session
    S-->>D: Request ID, state, and Wallet URL
    D->>W: Open Wallet in the same tab
    W->>S: Read action in Wallet session
    S-->>W: Requesting site, exact ballot, and expiry
    Human->>W: Approve with passkey
    W->>S: Obtain challenge bound to action
    W->>K: Request fresh user-verified assertion
    K-->>W: Signed WebAuthn response
    W->>S: Verify response and current Human Pass
    S-->>W: Registered callback URL with code and state
    W->>D: Navigate to callback
    D->>S: Complete using code, state, and Democracy session
    S->>S: Consume code and insert unique vote in one transaction
    S-->>D: Vote receipt or rejection code
```

1. **Start.** Democracy creates a 3-minute request bound to its anonymous session, audience `origin-democracy`, exact callback, active protected poll and option, and an independent 32-byte random `state` serving as the request nonce. The API constructs the Wallet URL `/verify#request=...`. Democracy stores state and request ID in tab session storage before navigation. Wallet prompts for login if needed and keeps the request ID in tab storage across that step. Treat the unguessable request link as private. A logged-in Wallet that receives it can review the action. The verified grant is still redeemable only by the original Democracy session with its matching state.
2. **Consent.** Wallet shows the registered site origin, question, exact choice, and expiry from the immutable server record. Its Approve button requests a fresh ceremony. A normal Wallet login cannot authorize an action. Decline ends the pending request. If the user leaves the authenticator prompt, the request remains pending until retried, declined, or expired. If Wallet loses the authorization response after issuance, start a new Democracy request. The server stores only the code digest.
3. **Issue code.** D2 verifies the challenge and signed WebAuthn response, then verifies the current pass. A transaction checks the original Democracy session is still valid, the poll is open, the request is pending, and the pass remains active. It updates the counter, creates one random 32-byte code stored as a SHA-256 digest, and marks the request authorized. Code expiry is the earlier of 60 seconds after issuance and the request expiry.
4. **Return.** Wallet navigates only to the backend-built exact Democracy callback `/verify/callback#code=…&state=…`. A decline returns to the same callback with `#state=…&outcome=declined` and no code. Democracy reads and immediately clears the fragment with `history.replaceState`, then checks that state matches the pending request in this tab. For a decline it confirms the status via the receipt endpoint. For a code it obtains the current CSRF value and uses a same-origin JSON POST to complete. Set `Referrer-Policy: no-referrer` and `Cache-Control: no-store` on these pages and sensitive responses. The private Democracy module redeems the code in-process. There is no public token exchange that returns identity data.
5. **Commit ballot.** Revalidate the original Democracy session, state, audience, exact callback, code digest and TTL, open poll, immutable option and active pass. Derive `voter_key = HMAC-SHA-256(VOTER_HMAC_KEY, UTF8(JSON.stringify(["origin-voter-v1", pollId, rosterId])))`. Consume the code and insert the vote with `UNIQUE(poll_id, voter_key)`. Valid grants that reach a deterministic business rejection such as a duplicate, a closed poll, or a revoked pass are consumed and get a terminal result. An invalid session or state cannot burn a valid grant. Match the code digest and originating session before state validation, then recheck the mutable records under the database write lock. Infrastructure failures roll back the transaction. After matching the original session and state, check consumption before expiry so a recognized replay returns `CODE_USED` during the retention window. Mark unconsumed expired grants as expired. A session-bound status read recovers the outcome if the browser loses the response.

The browser never supplies the ballot option on redemption. Democracy receives only its request reference, terminal status, and counts. The backend can correlate a participant with an approved request and has access to the poll-specific HMAC input. The system provides scoped pseudonymity at the voting frontend. Ballot secrecy and cryptographic anonymity are outside the MVP.

## Database contract

Use `STRICT` tables and parameterized statements. Enable `foreign_keys=ON`, `journal_mode=WAL` for the live file, and a 1-second `busy_timeout` on each connection. SQLite serializes writes. Use short `BEGIN IMMEDIATE` transactions when reading and changing shared state, and yield between simulator batches. All times are Unix seconds as `INTEGER`. IDs and enumerations are `TEXT`, digests and raw key bytes are `BLOB`. Unmarked fields are `NOT NULL`. `?` denotes nullable, `→` a foreign key, `U` a unique constraint, and `I` a non-unique index. Except where stated, foreign keys restrict deletion. Index child foreign keys unless covered by a listed primary, unique, or secondary index. Store JSON as validated `TEXT` with `CHECK(json_valid(...))`. Use `CHECK` for enums, bounded counters, time ordering, and the shapes described below. [SQLite transactions](https://www.sqlite.org/lang_transaction.html), [foreign keys](https://www.sqlite.org/foreignkeys.html)

```mermaid
erDiagram
    USERS ||--|| WEBAUTHN_CREDENTIALS : registers
    USERS ||--o{ ENROLLMENT_REQUESTS : opens
    WEBAUTHN_CREDENTIALS ||--o{ ENROLLMENT_REQUESTS : binds
    ADMINS o|--o{ ENROLLMENT_REQUESTS : decides
    DEMO_PARTICIPANT_ROSTER ||--o| HUMAN_PASSES : "one issue per seat"
    USERS ||--o| HUMAN_PASSES : holds
    WEBAUTHN_CREDENTIALS ||--o| HUMAN_PASSES : binds
    ENROLLMENT_REQUESTS ||--o| HUMAN_PASSES : issues
    ADMINS o|--o{ HUMAN_PASSES : revokes
    USERS o|--o{ SESSIONS : signs_in
    ADMINS o|--o{ SESSIONS : operates
    SESSIONS ||--o{ WEBAUTHN_CHALLENGES : starts
    WEBAUTHN_CREDENTIALS o|--o{ WEBAUTHN_CHALLENGES : binds
    SESSIONS ||--o{ VERIFICATION_REQUESTS : originates
    VERIFICATION_REQUESTS o|--o{ WEBAUTHN_CHALLENGES : scopes
    VERIFICATION_REQUESTS ||--o| AUTHORIZATION_CODES : grants
    HUMAN_PASSES ||--o{ AUTHORIZATION_CODES : permits
    DEMO_ROUNDS ||--|{ POLLS : groups
    POLLS ||--|{ POLL_OPTIONS : offers
    POLL_OPTIONS ||--o{ VERIFICATION_REQUESTS : chosen_for
    POLL_OPTIONS ||--o{ PROTECTED_VOTES : tallied_in
    POLL_OPTIONS ||--o{ UNPROTECTED_VOTES : tallied_in
    SESSIONS o|--o{ UNPROTECTED_VOTES : casts
    DEMO_ROUNDS ||--o{ ATTACK_RUNS : measures
    ADMINS ||--o{ ATTACK_RUNS : starts
    ATTACK_RUNS o|--o{ UNPROTECTED_VOTES : contributes
    POLLS ||--o{ VOTE_COUNTERS : tracks
    ADMINS o|--o{ AUDIT_EVENTS : acts
```

| Entity / owner | Fields, keys, constraints and indexes | Lifecycle, sensitivity and retention |
| --- | --- | --- |
| `users` / D2 | `id TEXT PK`, `holder_sub TEXT U`, `webauthn_user_handle BLOB U` (32 bytes), `created_at INTEGER`. | Pseudonymous account and authenticator handle are private. Retain for the event. |
| `webauthn_credentials` / D2 | `id TEXT PK` (canonical base64url credential ID), `user_id TEXT U → users`, `public_key BLOB` (COSE bytes), `counter INTEGER` (0 through 2³²−1), `transports_json TEXT` (array), `created_at INTEGER`. Add `U(id,user_id)` for composite references. | One credential per account. Public key and credential ID are correlators. Retain for the event. |
| `admins` / D1 | `id TEXT PK`, `username TEXT U` (normalized), `password_verifier TEXT` (version, scrypt parameters, salt and digest), `role TEXT` (`admin\|operator`), `created_at INTEGER`, `disabled_at INTEGER?`. | CLI-provisioned. Treat the verifier as secret. Disable immediately. Recreate demo accounts after event erasure. |
| `sessions` / platform | `id TEXT PK` (internal public-safe random reference, never sent to client), `token_hash BLOB U`, `csrf_token BLOB`, `app TEXT` (`authority\|wallet\|democracy`), `user_id TEXT? → users`, `admin_id TEXT? → admins`, `created_at INTEGER`, `last_seen_at INTEGER`, `expires_at INTEGER`, `revoked_at INTEGER?`. `I(expires_at)`. User principals only on Wallet, admin principals only on Authority or Democracy, both null for anonymous sessions. | Session and CSRF values are secrets. Revoke on logout or rotation. Keep inactive rows 24h, then erase references as dependency rules below allow. |
| `demo_participant_roster` / D1 | `id TEXT PK`, `seat_code TEXT U`, `display_label TEXT`, `created_at INTEGER`. | Private seeded roster with aliases such as `Jury seat 01`. Retain for whole event to preserve deduplication. |
| `enrollment_requests` / D1 | `id TEXT PK`, `user_id TEXT → users`, `credential_id TEXT`, `token_hash BLOB U`, `status TEXT` (`pending\|approved\|rejected\|expired`), `created_at INTEGER`, `expires_at INTEGER`, `decided_at INTEGER?`, `decided_by TEXT? → admins`, `decision_reason TEXT?`. Composite FK `(credential_id,user_id) → webauthn_credentials(id,user_id)`. `U(id,user_id,credential_id)`, partial `U(user_id) WHERE status='pending'`, `I(status,expires_at)`, `I(user_id,created_at)`. | Pending becomes expired at TTL or replacement. Rejected/approved require decision actor and time. Only rejected records carry the allowlisted reason. Audit supersession without the token. Approved rows retained for the event, other terminal rows up to 24h. |
| `human_passes` / D1 | `id TEXT PK`, `user_id TEXT U → users`, `credential_id TEXT U → webauthn_credentials`, `roster_id TEXT U → demo_participant_roster`, `enrollment_id TEXT U`, `jwt TEXT`, `signing_kid TEXT`, `issued_at INTEGER`, `expires_at INTEGER`, `revoked_at INTEGER?`, `revoked_by TEXT? → admins`, `revocation_reason TEXT?`. Composite FK `(enrollment_id,user_id,credential_id) → enrollment_requests(id,user_id,credential_id)`. `I(revoked_at,expires_at)`. | JWT and roster linkage are sensitive. Expiry is derived from time, revocation is terminal and requires actor/time/reason. Keep rows and uniqueness through the event. |
| `webauthn_challenges` / D2 | `id TEXT PK`, `session_id TEXT → sessions`, `purpose TEXT` (`register\|login\|authorize`), `challenge TEXT U`, `registration_handle BLOB?`, `request_id TEXT? → verification_requests`, `credential_id TEXT? → webauthn_credentials`, `created_at INTEGER`, `expires_at INTEGER`, `claimed_at INTEGER?`. `I(expires_at)`. Only register carries a registration handle. Only authorize carries request and credential IDs. | Private ceremony metadata. Claim once before crypto verification. Delete terminal/expired rows after 24h or with dependent short-lived parent cleanup. |
| `demo_rounds` / D3 | `id TEXT PK`, `created_at INTEGER`, `closed_at INTEGER?`, `voter_key_check BLOB` (32 bytes). Partial `U((1)) WHERE closed_at IS NULL`. | Only one active round. Store HMAC-SHA-256 of the fixed string `origin-demo-key-check-v1` under the voter key. Refuse to start if the active round’s value differs. Reset closes the round and creates a new pair of poll IDs. Keep closed rounds 24h. |
| `polls` / D3 | `id TEXT PK`, `round_id TEXT → demo_rounds`, `mode TEXT` (`unprotected\|protected`), `question TEXT`, `created_at INTEGER`. `U(round_id,mode)`, `U(id,mode)`. | Exactly one of each mode per round, inserted together. Open iff round is active. Retain with round. |
| `poll_options` / D3 | `poll_id TEXT → polls`, `id TEXT`, `option_key TEXT` (`yes\|no\|abstain`), `label TEXT`, `position INTEGER` (0–2). `PK(poll_id,id)`, `U(poll_id,option_key)`, `U(poll_id,position)`. | Immutable after seeding. Both modes use matching keys and positions. Retain with poll. |
| `verification_requests` / D3 | `id TEXT PK`, `democracy_session_id TEXT → sessions`, `poll_id TEXT`, `option_id TEXT`, `poll_mode TEXT CHECK(poll_mode='protected')`, `audience TEXT`, `callback_uri TEXT`, `state TEXT U`, `status TEXT` (`pending\|authorized\|declined\|accepted\|rejected\|expired`), `terminal_code TEXT?`, `created_at INTEGER`, `expires_at INTEGER`, `resolved_at INTEGER?`. Composite FKs to `poll_options(poll_id,id)` and `polls(id,mode)`. `I(status,expires_at)`. | Session, nonce and choice are sensitive. One terminal outcome. Set `resolved_at` on decline, acceptance, rejection, or expiry. Store a terminal code only for rejection. Retain for 24h after terminal status for receipts and replay classification. |
| `authorization_codes` / D2 | `request_id TEXT PK → verification_requests`, `code_hash BLOB U`, `pass_id TEXT → human_passes`, `issued_at INTEGER`, `expires_at INTEGER`, `consumed_at INTEGER?`. Audience, action, callback and session inherited from the immutable request. `I(expires_at)`. | One per request. Keep digest through receipt retention to detect replay, then delete with request. |
| `protected_votes` / D3 | `id TEXT PK`, `poll_id TEXT`, `option_id TEXT`, `poll_mode TEXT CHECK(poll_mode='protected')`, `voter_key BLOB` (32 bytes), `created_at INTEGER`. `U(poll_id,voter_key)`. Composite FKs to `poll_options(poll_id,id)` and `polls(id,mode)`. | Only successful code redemption inserts rows. Voter key is sensitive. Retain with round. |
| `unprotected_votes` / D3 | `id TEXT PK`, `poll_id TEXT`, `option_id TEXT`, `poll_mode TEXT CHECK(poll_mode='unprotected')`, `source TEXT` (`visitor\|synthetic`), `session_id TEXT? → sessions`, `submission_id TEXT`, `run_id TEXT? → attack_runs`, `created_at INTEGER`. Composite FKs to options and polls as above. Partial `U(poll_id,session_id,submission_id) WHERE source='visitor'`, partial `U(run_id,submission_id) WHERE source='synthetic'`. Check visitor implies a session and synthetic implies a run, exclusively. | No roster link. Visitor session IDs stay private. Retain with round. |
| `vote_counters` / D3 | `poll_id TEXT → polls`, `outcome TEXT` (`ACCEPTED` or a shared error code), `count INTEGER CHECK(count>=0)`, `PK(poll_id,outcome)`. | Aggregate live decisions only. When the request has passed its context checks, update counts in the vote transaction. Read simulator counters from its run record. Retain with round. |
| `attack_runs` / D3 | `id TEXT PK`, `round_id TEXT → demo_rounds`, `admin_id TEXT → admins`, `scenario TEXT` (`bulk_votes\|credential_checks`), `requested_count INTEGER?`, `option_key TEXT?`, `status TEXT` (`queued\|running\|completed\|failed`), `summary_json TEXT`, `created_at INTEGER`, `started_at INTEGER?`, `finished_at INTEGER?`, `duration_ms INTEGER?`. `I(round_id,created_at)`, partial `U((1)) WHERE status IN ('queued','running')`. Only bulk runs have a count and option. | Metrics contain no synthetic credential artifacts. Retain with round. A restart marks queued/running runs failed and keeps committed partial counts. |
| `audit_events` / D1 | `id TEXT PK`, `actor_admin_id TEXT? → admins`, `event TEXT`, `target_kind TEXT`, `target_id TEXT?`, `outcome TEXT`, `created_at INTEGER`. `I(created_at,id)`. Store allowlisted events only. Logical target references survive deletions. | Log admin login/logout, enrollment outcomes, revocation, run start, and reset. Use private opaque IDs only. Retain up to 7 days, bounded by event cleanup. |

Validate poll and option relationships in both application code and composite foreign keys. A valid Human Pass ties to one credential, user, roster seat, and approval. Sign or verify asynchronously before taking a write lock, then re-read the immutable references and current validity within the transaction. A conditional status update and database uniqueness constraints decide the outcome under contention. Credential issuance, revocation, grant issuance, and vote redemption each commit their state and corresponding counters/audit effects together.

Expire pending enrollments and outstanding requests by checking the server clock in every read and write as well as running a periodic sweep. When an authorized request's code expires, mark the request expired. Reset rejects while a simulation is active. It closes the round, marks its pending and authorized requests as rejected with `POLL_CLOSED`, consumes any still-unused grants for those requests, creates fresh polls and options, and audits the operation in one transaction. Reset itself does not count as a vote attempt. Inactive rounds are erased after 24h, deleting challenges, codes, requests, votes, counters, runs, options, and polls before their parent round. Retain expired session references as long as a live-round visitor vote depends on them, but erase their token and CSRF material by replacing the token digest and CSRF value with random tombstone values after 24h. Run cleanup at start and every five minutes. Purge event identity data, databases, and backups after judging. Archive only aggregate demo results and timing with consent.

## API contract

### Conventions and shared schemas

`A`, `W`, and `D` denote the three API prefixes in the deployment table. Bracketed prefixes such as `A/D` denote identical routes mounted separately on each origin. A route's first letter is its frontend consumer. Ownership is listed in the tables. GET entries use `{}` to denote no request body. Query parameters appear in the path. Responses are direct JSON objects or arrays with `200 OK` unless specified. `204` has no body. Examples shorten opaque IDs and use placeholder values for cryptographic material. All endpoints also inherit the shared transport and error rules below.

- Use JSON `Content-Type` for POST. All POSTs require the same-origin `Origin` header, the site's session cookie, and `X-CSRF-Token` from its `GET /session`. This includes login, registration, and logout. Public reads need no session unless labeled otherwise. Private reads require the stated cookie and role and reject explicit cross-origin browser fetch metadata.
- Every app implements `GET /session` and `POST /session/logout` on its own origin. Bootstrap creates an anonymous cookie only if no valid cookie exists. Wire `fetch` with `credentials: 'same-origin'`, `cache: 'no-store'` for private routes, and no automatic retry for mutations.
- Implement strict Zod objects in `packages/shared` with inferred TypeScript types and app-specific response schemas. Opaque routing IDs use 1–64 base64url characters and are generated as CSPRNG-backed UUIDv4 or 16-byte base64url. Session tokens, CSRF tokens, codes, state, and user handles are 32 bytes. Enrollment tokens are 16 bytes. Check canonical base64url and decoded length for tokens. The overall JSON request limit is 64 KiB. Bound WebAuthn nested binary fields before library verification and never coerce strings, booleans, or numbers from JSON.
- Only server configuration sets audiences, paths, and callback URLs. `redirectUrl` is an absolute URL created by the server, validated against the exact configured origin and path before navigation. Never accept browser-supplied callback destinations.
- Session principals are `anonymous`, `wallet`, `admin`, or `operator`. `admin` grants all Authority actions and Democracy operator controls, but only with that app's session. `operator` grants Democracy controls alone. In tables, `wallet` and `admin` mean the corresponding authenticated principal. `session` allows an anonymous principal. `operator+` allows either operator or admin on Democracy.

```ts
type UnixSeconds = number // Non-negative, safe integer
type Id = string
type SessionView = { principal: 'anonymous' | 'wallet' | 'admin' | 'operator'; csrfToken: string }
type Options<T> = { challengeId: Id; optionsJSON: T }
type Proof<T> = { challengeId: Id; response: T }
type EnrollmentView = {
  id: Id; status: 'pending' | 'approved' | 'rejected' | 'expired'
  createdAt: UnixSeconds; expiresAt: UnixSeconds
  decisionReason: 'not_present' | 'not_on_roster' | 'other' | null
}
type EnrollmentCreated = { enrollment: EnrollmentView; token: string }
type PassView = {
  id: Id; status: 'valid' | 'expired' | 'revoked'
  issuedAt: UnixSeconds; expiresAt: UnixSeconds; jwt: string
}
type WalletView = {
  status: 'registered' | 'pending' | 'approved' | 'rejected' | 'expired' | 'revoked'
  enrollment: EnrollmentView | null; pass: PassView | null
}
type OptionKey = 'yes' | 'no' | 'abstain'
type Mode = 'unprotected' | 'protected'
type PollView = {
  id: Id; mode: Mode; question: string
  options: { id: Id; key: OptionKey; label: string; votes: number }[]
  attempted: number; accepted: number; rejected: number
  sources: { visitor: number; synthetic: number; verified: number }
}
type RoundView = { id: Id; demoEnabled: boolean; polls: [PollView, PollView] }
type RequestView = {
  requestId: Id; site: string; siteOrigin: string; question: string
  optionLabel: string; expiresAt: UnixSeconds
}
type ResultView = {
  status: 'pending' | 'authorized' | 'declined' | 'accepted' | 'rejected' | 'expired'
  reason: ErrorCode | null
}
type RunMetrics = {
  attempted: number; accepted: number; rejected: number
  rejectionReasons: Partial<Record<ErrorCode, number>>
}
type RunView = {
  id: Id; scenario: 'bulk_votes' | 'credential_checks'
  status: 'queued' | 'running' | 'completed' | 'failed'
  count: 100 | 1000 | 10000 | null; durationMs: number | null
  modes: { unprotected: RunMetrics; protected: RunMetrics } | null
  checks: { fixture: string; expected: string; observed: string; passed: boolean }[]
}
```

`ErrorCode` is the union of the error table values. All counts are non-negative safe integers. `RoundView` always orders unprotected before protected, with all three options in seeded order. Set `WalletView.status` from pass status first (`valid → approved`), then the latest enrollment status, then `registered`. `expiresAt` on an approved enrollment applied to the original QR. The pass expiry comes from `pass.expiresAt`.

`Options` and `Proof` use the library's `PublicKeyCredentialCreationOptionsJSON`, `PublicKeyCredentialRequestOptionsJSON`, `RegistrationResponseJSON`, and `AuthenticationResponseJSON`. Validate the expected nested response shape for the endpoint: credential `id`, `rawId` and `type: 'public-key'`, extension results, optional authenticator attachment, and the required base64url response fields. Accept the library's documented optional transport and authenticator metadata fields. Crypto values in the examples illustrate wire shape. Use actual library-generated options and responses for integration tests.

### Errors

```json
{"error":{"code":"DUPLICATE_VOTE","message":"This participant already voted in this poll.","requestId":"req_1"}}
```

Use a request ID generated at ingress for error correlation, distinct from a verification request ID. `message` is user-safe. Frontends branch on `code`. Never include keys, signed responses, session IDs, pass claims, or database exceptions in errors.

| HTTP | Shared error codes |
| --- | --- |
| 400 | `INVALID_INPUT`, `STATE_MISMATCH`, `OPTION_INVALID` |
| 401 | `SESSION_REQUIRED`, `BAD_LOGIN`, `WEBAUTHN_FAILED`, `AUTHORIZATION_REQUIRED`, `CODE_INVALID` |
| 403 | `FORBIDDEN`, `CSRF_FAILED`, `ORIGIN_DENIED`, `PASS_REQUIRED`, `PASS_INVALID`, `PASS_EXPIRED`, `PASS_REVOKED`, `DEMO_DISABLED` |
| 404 | `NOT_FOUND`, `ENROLLMENT_TOKEN_INVALID` |
| 409 | `CHALLENGE_USED`, `ENROLLMENT_PENDING`, `ENROLLMENT_CLOSED`, `DUPLICATE_ENROLLMENT`, `CREDENTIAL_EXISTS`, `REQUEST_CLOSED`, `CODE_USED`, `DUPLICATE_VOTE`, `POLL_CLOSED`, `RUN_IN_PROGRESS` |
| 410 | `CHALLENGE_EXPIRED`, `ENROLLMENT_EXPIRED`, `REQUEST_EXPIRED`, `CODE_EXPIRED` |
| 429 | `RATE_LIMITED` with `Retry-After` |
| 500 / 503 | `INTERNAL_ERROR` / `TEMPORARY_UNAVAILABLE` |

Treat a challenge in another session or of another purpose as `WEBAUTHN_FAILED`. A valid request ID owned by a different Democracy session is `NOT_FOUND` on the receipt route. A bad code/session pairing is `CODE_INVALID`. A used code and a terminal request reveal their status only after verifying the original session and state. Invalid argument shapes or unrecognized content types produce `INVALID_INPUT`. All routes can return ingress, authorization, rate and infrastructure errors. Route tables list the additional domain errors.

### Administrator and browser sessions

| Method and URL | Owner / access / purpose | Request schema and JSON example | Response schema and JSON example | Domain errors and effects |
| --- | --- | --- | --- | --- |
| GET `A/W/D/session` | D1 for A/D, D2 for W / public / bootstrap | Empty `{}` | `SessionView` · `{"principal":"anonymous","csrfToken":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}` | Create or resume an app-scoped session and return its CSRF value. Never share cookies between app hosts. |
| POST `A/D/admin/login` | D1 / anonymous session / administrator login | `{username:string,password:string}` · `{"username":"demo-admin","password":"example-only-password"}` | `SessionView` · `{"principal":"admin","csrfToken":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}` | `BAD_LOGIN`. Lowercase and trim username (3–32 ASCII letters, digits, or hyphens). Password 12–128 characters, no client-side transformation. Verify enabled account and app role. Rotate session and audit outcome. |
| POST `A/W/D/session/logout` | D1 for A/D, D2 for W / session / end current login | Empty object `{}` | `204` | Revoke only the app's current session, clear the matching cookie, invalidate unfinished Wallet challenges or outstanding Democracy requests bound to that session, and audit admin logout. |

### WebAuthn registration and authentication

| Method and URL | Owner / access / purpose | Request schema and JSON example | Response schema and JSON example | Domain errors and effects |
| --- | --- | --- | --- | --- |
| POST `W/webauthn/register/options` | D2 / anonymous session / generate registration options | Empty object `{}` | `Options<Creation>` · `{"challengeId":"ch_1","optionsJSON":{"challenge":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","rp":{"name":"ORIGIN Wallet","id":"wallet.localhost"},"user":{"id":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","name":"origin-guest","displayName":"ORIGIN participant"},"pubKeyCredParams":[{"type":"public-key","alg":-7}],"timeout":120000,"attestation":"none","authenticatorSelection":{"residentKey":"required","userVerification":"required"}}}` | Create a register challenge with a provisional handle. Expire after 120s. Reject already authenticated callers with `FORBIDDEN`. |
| POST `W/webauthn/register/verify` | D2 / anonymous session / verify registration | `Proof<Registration>` · `{"challengeId":"ch_1","response":{"id":"AQ","rawId":"AQ","type":"public-key","response":{"clientDataJSON":"AQ","attestationObject":"AQ"},"clientExtensionResults":{}}}` | `201 SessionView` · `{"principal":"wallet","csrfToken":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}` | `CHALLENGE_USED`, `CHALLENGE_EXPIRED`, `WEBAUTHN_FAILED`, `CREDENTIAL_EXISTS`. Claim challenge, verify, insert user and credential, then rotate session atomically with account creation. |
| POST `W/webauthn/login/options` | D2 / anonymous session / start discoverable login | Empty object `{}` | `Options<Request>` · `{"challengeId":"ch_2","optionsJSON":{"challenge":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","rpId":"wallet.localhost","timeout":120000,"userVerification":"required"}}` | Create a login challenge. Use the same response for all anonymous users. Reject already authenticated callers with `FORBIDDEN`. |
| POST `W/webauthn/login/verify` | D2 / anonymous session / verify login | `Proof<Authentication>` · `{"challengeId":"ch_2","response":{"id":"AQ","rawId":"AQ","type":"public-key","response":{"clientDataJSON":"AQ","authenticatorData":"AQ","signature":"AQ","userHandle":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"},"clientExtensionResults":{}}}` | `SessionView` · `{"principal":"wallet","csrfToken":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}` | `CHALLENGE_USED`, `CHALLENGE_EXPIRED`, `WEBAUTHN_FAILED`. Claim challenge, validate signature and matching user handle, persist verified counter and rotate session. |

### Enrollment and Human Pass management

| Method and URL | Owner / access / purpose | Request schema and JSON example | Response schema and JSON example | Domain errors and effects |
| --- | --- | --- | --- | --- |
| POST `W/enrollments` | D1 / wallet / request QR | `{replaceEnrollmentId?:Id}` · `{}` to create, `{"replaceEnrollmentId":"en_1"}` to replace | `201 EnrollmentCreated` · `{"enrollment":{"id":"en_2","status":"pending","createdAt":1796486400,"expiresAt":1796487000,"decisionReason":null},"token":"AAAAAAAAAAAAAAAAAAAAAA"}` | `ENROLLMENT_PENDING`, `ENROLLMENT_CLOSED`, `DUPLICATE_ENROLLMENT`. Replace only the named, currently pending request for the same Wallet user. Expire stale requests inside the write transaction. Block reenrollment after any successful issuance. |
| GET `W/status` | D1 / wallet / hydrate Wallet and poll status | Empty `{}` | `WalletView` · `{"status":"approved","enrollment":{"id":"en_2","status":"approved","createdAt":1796486400,"expiresAt":1796487000,"decisionReason":null},"pass":{"id":"pass_1","status":"valid","issuedAt":1796486450,"expiresAt":1799078450,"jwt":"a.b.c"}}` | Read only the current Wallet account. Derive time-based status and expose the stored JWT only here. Never return the raw enrollment token again. |
| GET `A/enrollments?status=pending` | D1 / admin / list enrollment requests | Query `status?: pending\|approved\|rejected\|expired`, defaults to pending. Body `{}` | `{items:EnrollmentView[]}` · `{"items":[{"id":"en_2","status":"pending","createdAt":1796486400,"expiresAt":1796487000,"decisionReason":null}]}` | Return up to 50, newest first. Exclude elapsed requests from pending. Never send tokens, JWTs, or authenticator data in the queue. |
| POST `A/enrollments/resolve` | D1 / admin / scan or enter code | `{token:string}` · `{"token":"AAAAAAAAAAAAAAAAAAAAAA"}` | `EnrollmentView` · `{"id":"en_2","status":"pending","createdAt":1796486400,"expiresAt":1796487000,"decisionReason":null}` | `ENROLLMENT_TOKEN_INVALID`, `ENROLLMENT_EXPIRED`, `ENROLLMENT_CLOSED`. Check digest and status. Leave code and request unconsumed. |
| POST `A/enrollments/:enrollmentId/decision` | D1 / admin / approve or reject physical enrollment | Discriminated union `{token,decision:'approve',seatCode?,presenceConfirmed:true}` or `{token,decision:'reject',reason}` · `{"token":"AAAAAAAAAAAAAAAAAAAAAA","decision":"approve","presenceConfirmed":true}` | `{enrollment:EnrollmentView,passId:Id\|null}` · `{"enrollment":{"id":"en_2","status":"approved","createdAt":1796486400,"expiresAt":1796487000,"decisionReason":null},"passId":"pass_1"}` | `ENROLLMENT_TOKEN_INVALID`, `ENROLLMENT_EXPIRED`, `ENROLLMENT_CLOSED`, `NOT_FOUND`, `DUPLICATE_ENROLLMENT`. Match token to ID. `seatCode` is optional. Without it the server records a fresh seat for the participant, so no preassigned roster seat is needed. A supplied seat code is uppercased and trimmed, then must be 1–32 ASCII letters, digits, or hyphens. Rejection reasons are the non-null `EnrollmentView` reasons. Commit decision, pass if applicable, and audit. Duplicate seat leaves enrollment pending for a deliberate rejection. |
| GET `A/roster` | D1 / admin / check roster availability | Empty `{}` | `{items:{seatCode:string,label:string,issued:boolean}[]}` · `{"items":[{"seatCode":"JURY-01","label":"Jury seat 01","issued":false}]}` | Read the finite seeded roster, ordered by seat code. Seat status derives from any previously issued pass. |
| GET `A/passes` | D1 / admin / manage passes | Empty `{}` | `{items:{id:Id,seatCode:string,status:PassView['status'],expiresAt:UnixSeconds}[]}` · `{"items":[{"id":"pass_1","seatCode":"JURY-01","status":"valid","expiresAt":1799078450}]}` | Return all passes from the finite demo roster, ordered newest first. No JWT or WebAuthn metadata in Authority's listing. |
| POST `A/passes/:passId/revoke` | D1 / admin / revoke Human Pass | `{reason:'enrollment_error'\|'holder_request'\|'demo_end'}` · `{"reason":"holder_request"}` | `{id:Id,status:'revoked'}` · `{"id":"pass_1","status":"revoked"}` | `NOT_FOUND`. Record actor, time, reason, and audit once. Repeating revocation returns the existing status. Revocation blocks future grants and redemption of outstanding grants. |

### Verification request, authorization, and callback exchange

| Method and URL | Owner / access / purpose | Request schema and JSON example | Response schema and JSON example | Domain errors and effects |
| --- | --- | --- | --- | --- |
| POST `D/verifications` | D3 / session / start protected vote | `{pollId:Id,optionId:Id}` · `{"pollId":"p_protected","optionId":"opt_yes"}` | `201 {requestId:Id,state:string,redirectUrl:string}` · `{"requestId":"vr_1","state":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","redirectUrl":"http://wallet.localhost:5174/verify#request=vr_1"}` | `NOT_FOUND`, `OPTION_INVALID`, `POLL_CLOSED`. Only active protected polls. Persist immutable action, nonce, session, TTL, and registered client metadata. |
| GET `W/verifications/:requestId` | D2 / wallet / show exact action | Empty `{}` | `RequestView` · `{"requestId":"vr_1","site":"ORIGIN Democracy","siteOrigin":"http://democracy.localhost:5175","question":"Should autonomous artificial intelligence systems have the same voting rights as biological humans?","optionLabel":"Yes","expiresAt":1796486580}` | `NOT_FOUND`, `REQUEST_EXPIRED`, `REQUEST_CLOSED`. Only unexpired, pending requests with a live initiating session. Read registered display origin and option from backend. |
| POST `W/verifications/:requestId/decline` | D2 / wallet / cancel consent | Empty object `{}` | `{redirectUrl:string}` · `{"redirectUrl":"http://democracy.localhost:5175/verify/callback#state=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&outcome=declined"}` | `NOT_FOUND`, `REQUEST_EXPIRED`, `REQUEST_CLOSED`. Conditionally transition pending to declined. No code generated. |
| POST `W/verifications/:requestId/options` | D2 / wallet / begin consent ceremony | Empty object `{}` | `Options<Request>` · `{"challengeId":"ch_3","optionsJSON":{"challenge":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","rpId":"wallet.localhost","userVerification":"required","timeout":120000,"allowCredentials":[{"id":"AQ","type":"public-key"}]}}` | `NOT_FOUND`, `REQUEST_EXPIRED`, `REQUEST_CLOSED`, and `PASS_*` from the error table. Check request and active pass, create authorizing challenge bound to request, session, and credential. Challenge TTL no later than request TTL. |
| POST `W/verifications/:requestId/authorize` | D2 / wallet / verify consent and issue code | `Proof<Authentication>` · `{"challengeId":"ch_3","response":{"id":"AQ","rawId":"AQ","type":"public-key","response":{"clientDataJSON":"AQ","authenticatorData":"AQ","signature":"AQ"},"clientExtensionResults":{}}}` | `{redirectUrl:string}` · `{"redirectUrl":"http://democracy.localhost:5175/verify/callback#code=BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA&state=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}` | `CHALLENGE_USED`, `CHALLENGE_EXPIRED`, `WEBAUTHN_FAILED`, `REQUEST_EXPIRED`, `REQUEST_CLOSED`, `POLL_CLOSED`, and `PASS_*`. Verify fresh action proof, check pass, update counter, and issue one code in the authorization transaction. |
| POST `D/votes/complete` | D3 / original session / exchange code and cast protected vote | `{code:string,state:string}` · `{"code":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA","state":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}`. Empty object reports missing authorization. | `201 ResultView` · `{"status":"accepted","reason":null}` | `AUTHORIZATION_REQUIRED`, `CODE_INVALID`, `STATE_MISMATCH`, `CODE_EXPIRED`, `CODE_USED`, `REQUEST_EXPIRED`, `REQUEST_CLOSED`, `POLL_CLOSED`, `DUPLICATE_VOTE`, and `PASS_*`. Atomically consume eligible grants and record the result. Option or identity fields yield `INVALID_INPUT`. |
| GET `D/verifications/:requestId/result` | D3 / original session / read receipt | Empty `{}` | `ResultView` · `{"status":"rejected","reason":"DUPLICATE_VOTE"}` | `NOT_FOUND`. Recompute effective expiry if needed. No grant or pass data. The reason is non-null only for a rejected result. On ambiguous network failure, read this route with the saved request ID before offering a fresh flow. |

### Voting, simulator, statistics, and audit

| Method and URL | Owner / access / purpose | Request schema and JSON example | Response schema and JSON example | Domain errors and effects |
| --- | --- | --- | --- | --- |
| GET `D/polls` | D3 / public / current dashboard | Empty `{}` | `RoundView`; example below | Read active round and both poll totals from a single read snapshot. Poll order and option order are stable. |
| POST `D/votes/unprotected` | D3 / session / cast a visitor vote | `{pollId:Id,optionId:Id,submissionId:Id}` · `{"pollId":"p_open","optionId":"opt_yes","submissionId":"vote_1"}` | `201 {status:'accepted'}` · `{"status":"accepted"}`, or 200 for identical retry | `POLL_CLOSED`, `NOT_FOUND`, `OPTION_INVALID`, `DEMO_DISABLED`, `INVALID_INPUT` on idempotency key reuse with another choice. Accept only the unprotected poll. Insert one visitor vote and update counters. Source is server-assigned. |
| POST `D/simulation/runs` | D3 / operator+ / start bounded run | `{scenario:'bulk_votes',count:100\|1000\|10000,optionKey:OptionKey}` or `{scenario:'credential_checks'}` · `{"scenario":"bulk_votes","count":100,"optionKey":"yes"}` | `202 RunView` · `{"id":"run_1","scenario":"bulk_votes","status":"queued","count":100,"durationMs":null,"modes":{"unprotected":{"attempted":0,"accepted":0,"rejected":0,"rejectionReasons":{}},"protected":{"attempted":0,"accepted":0,"rejected":0,"rejectionReasons":{}}},"checks":[]}` | `RUN_IN_PROGRESS`, `POLL_CLOSED`, `DEMO_DISABLED`. Reserve a run against the current round, write audit event, enqueue in process. |
| GET `D/simulation/runs` | D3 / public / show recent observations | Empty `{}` | `{items:RunView[]}` · `{"items":[]}` | Return at most 10 sanitized, newest-first runs from the current round. Update while active. Never return operator IDs or fixture artifacts. |
| POST `D/demo/reset` | D3 / operator+ / reset polls | `{roundId:Id,confirm:true}` · `{"roundId":"round_1","confirm":true}` | `201 {roundId:Id}` · `{"roundId":"round_2"}` | `RUN_IN_PROGRESS`, `POLL_CLOSED`, `DEMO_DISABLED`. Require the submitted round to still be current. Close old round, invalidate its outstanding requests, create a fresh poll pair and audit. Preserve roster, active passes and live login sessions. |
| GET `A/stats` | D1 / admin / show dashboard statistics | Empty `{}` | `{pending:number,approved:number,rejected:number,expired:number,validPasses:number,revokedPasses:number}` · `{"pending":1,"approved":2,"rejected":0,"expired":0,"validPasses":2,"revokedPasses":0}` | Read retention-window enrollment counts and all current pass states in one snapshot. Count elapsed pending rows as expired. |
| GET `A/audit?limit=20` | D1 / admin / read recent audit | Query optional integer `limit` (1–50, default 20). Body `{}` | `{items:{id:Id,event:string,actorAdminId:Id\|null,targetId:Id\|null,outcome:string,createdAt:UnixSeconds}[]}` · `{"items":[{"id":"audit_1","event":"enrollment.approved","actorAdminId":"admin_1","targetId":"en_2","outcome":"ok","createdAt":1796486450}]}` | Newest first with ID tie-break. Read only the allowlisted audit projection. No PII or secrets. |

Example `GET D/polls` response, with the seeded question on both modes:

```json
{
  "id": "round_1",
  "demoEnabled": true,
  "polls": [
    {
      "id": "p_open",
      "mode": "unprotected",
      "question": "Should autonomous artificial intelligence systems have the same voting rights as biological humans?",
      "options": [
        {"id":"opt_yes","key":"yes","label":"Yes","votes":100},
        {"id":"opt_no","key":"no","label":"No","votes":1},
        {"id":"opt_abstain","key":"abstain","label":"Abstain","votes":0}
      ],
      "attempted":101,"accepted":101,"rejected":0,
      "sources":{"visitor":1,"synthetic":100,"verified":0}
    },
    {
      "id": "p_protected",
      "mode": "protected",
      "question": "Should autonomous artificial intelligence systems have the same voting rights as biological humans?",
      "options": [
        {"id":"opt_yes","key":"yes","label":"Yes","votes":0},
        {"id":"opt_no","key":"no","label":"No","votes":1},
        {"id":"opt_abstain","key":"abstain","label":"Abstain","votes":0}
      ],
      "attempted":2,"accepted":1,"rejected":1,
      "sources":{"visitor":0,"synthetic":0,"verified":1}
    }
  ]
}
```

Dashboard `attempted` is the sum of accepted and rejected decisions in `vote_counters`. Count an unprotected valid-context attempt once per submission ID that inserts a row. Count an eligible protected decision once when the grant is consumed. Ingress failures, invalid grants, and receipt reads are outside those counters. Option counts come directly from vote rows. Report isolated workload attempts separately in the run card, so fixture results are never mixed into live protected vote statistics.

## AI attack simulator

The demonstration uses synthetic identities with no trusted enrollment. The generator assigns one disposable actor per iteration and records one vote attempt per actor in each mode. Actor IDs have meaning only inside a run. Show three sizes, **100**, **1,000**, and **10,000**. The protected batch invokes the actual backend redemption service against a fixture SQLite database migrated with the same schema and seeded with the matching poll options. The live unprotected branch calls its normal ballot writer, with the simulator as the server-assigned source. Only that branch contributes votes to the live comparison. The protected runner receives only the fixture repository, verifier interface, and fixture key set. It runs in the same process under a logical data boundary.

`bulk_votes` runs the same size and selected option against both modes. Model a synthetic actor as a typed fixture with no authorization. Observe actual return codes, transaction effects, and row counts. `credential_checks` runs the fixed defensive cases below in a fresh fixture database. It calls the same validators, request state transitions, and ballot persistence used by the app. Use a test-only signer and clock for positive controls and temporal cases. Keep fixtures and their cryptographic material inside the backend fixture runner. The operator API accepts only the enums and batch sizes in the contract. The runner is in-process and has no network client.

| Fixed case | Verification under test | Expected result |
| --- | --- | --- |
| Synthetic identities without enrollment | Baseline ballot writer and protected grant requirement | Unprotected accepts bounded synthetic votes. Protected reports `AUTHORIZATION_REQUIRED` and inserts zero votes. |
| Fabricated pass | Issuer and signature validation against a fixed invalid specimen | `PASS_INVALID` |
| Modified pass claims | Integrity validation against a fixed invalid specimen | `PASS_INVALID` |
| Copied pass without fresh proof | The consent gate requires a verified challenge response for the pass-bound credential | `WEBAUTHN_FAILED` |
| Previously claimed challenge | Challenge consumption and purpose/session binding | `CHALLENGE_USED` |
| Previously consumed authorization | Redemption record and one-use gate | `CODE_USED` |
| Second approved ballot for the same participant | Protected ballot uniqueness constraint | `DUPLICATE_VOTE` |
| Expired or revoked pass | Clock and status checks at consent and redemption | `PASS_EXPIRED` or `PASS_REVOKED` |
| Valid control | Complete fixture authorization and atomic ballot insert | `ACCEPTED` with exactly one protected fixture vote |

Process at most 25 logical actors per work slice with one active run and one SQLite writer. Yield between slices using `setImmediate`. Cap total run time at 30 seconds, with a deadline checked between slices and a concurrency limit of one active run. Allow one start per operator per minute and at most 30,000 synthetic baseline ballots per round. Reject a bulk run that would exceed that budget with `RATE_LIMITED`. Record partial results and mark status `failed` on timeout or internal error. Align baseline metrics and vote inserts in the same live transaction per batch. Count each recorded outcome once, and compare the fixture's committed rows with accepted results before publishing. Report invariant failures visibly and preserve the observed result. Published numbers are computed by the application.

Show attempts, accepted and rejected, the actual rejection reason distribution, run time, unprotected visitor and synthetic votes, and protected verified participant votes. Use a separate card for credential checks with expected and observed statuses. Label both cards as **Controlled simulation**. The figures describe this run with this fixture workload and this backend. They do not measure real-world attacker success, prove that all votes in the unprotected mode came from humans, or establish that a real voter acted independently.

## Security and threat model

**Claim and trust boundary.** WebAuthn verifies possession and authorization through an authenticator. Biological humanity is a claim made by the trusted enrollment authority after an in-person check. A digital signature establishes issuer authenticity and data integrity. It provides no independent evidence that a claim made by the issuer is true. The prototype demonstrates that behavioral imitation alone does not grant a valid human-issued credential. An AI could still succeed by compromising the issuer, obtaining legitimate authenticator access, or receiving authorization from a verified human. The system cannot guarantee that every authorized digital action was performed exclusively by a biological human. The scenario assumes that the prototype's present-day cryptographic primitives remain secure in fictional 2080.

| Control | Implementation |
| --- | --- |
| Administrator authentication | Use asynchronously computed scrypt with unique 16-byte salts, `N=2^15, r=8, p=3`, 32-byte output, and a 64 MiB memory limit. Use a dummy verifier for unknown accounts and timing-safe digest comparisons. Cap concurrent password checks at two. Recheck account enabled state and application role on each privileged operation. The operator role cannot issue or revoke passes. [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) |
| Sessions and CSRF | One host-only cookie per app, `HttpOnly; SameSite=Lax; Path=/`, plus `Secure` and a distinct `__Host-origin-<app>` name on HTTPS. Development uses `origin-<app>` cookies on named loopback hosts. Hash cookie tokens at rest. Rotate tokens on privilege changes, revoke on logout, and require an exact Origin and a session-bound synchronizer token on every POST, including bootstrap-dependent actions. TTL is 8h absolute, with 15m idle for admin/operator and 30m for Wallet/anonymous. Update last seen at most once per minute. Anonymous Democracy sessions use the cookie after the Wallet navigation. |
| Ingress, CORS and redirects | Same-origin APIs use no credentialed CORS or wildcard origins. Require site-specific proxy routing and exact Origin on writes. Restrict WebAuthn to Wallet's exact RP ID and origin. Allow only top-level Wallet and callback navigations built from fixed configuration. Callback consumes tab-local state and verifies state/session again server-side. Validate decoded URL components and reject unexpected callback fields or combinations. |
| Token handling | Use Node `crypto.randomBytes` and URL-safe encoding. Keep plaintext enrollment and code tokens out of persistent storage and logs. Hash tokens with SHA-256 for lookup; compare state and CSRF with timing-safe equality after length validation. Opaque verification codes and challenges expire quickly. No globally reusable identifier, pass, or authenticator data is returned to Democracy. |
| Secrets and JOSE | Never expose private keys via Vite env, client packages, errors, or public storage. Use a local allowlist of public keys and keep retired verification keys only through existing pass expiry. Deny unrecognized headers that would select external key material. Store only scoped pass claims and reject credential substitution by verifying the server-owned binding. A compromised key is removed from the verification set immediately. |
| Throttling | Start with admin login 5 failures per normalized account and source IP in 10 minutes, plus 20 total per IP. Limit passkey challenge creation to 12/min per session and 40/min per IP, enrollment writes to 4/min per Wallet user, verification starts to 10/min per session and 40/min per IP, protected completions to 20/min per session, and visitor votes to 10/min per session and 40/min per IP. Bound public reads at 120/min per IP and bootstrap at 60/min per IP. Use bounded in-memory TTL counters and trusted ingress IPs. Rate-limited inputs never reach password hashing, crypto work, or vote writes. |
| Storage and validation | Strict shared schemas, bounded JSON, parameterized SQL, short transactions, database-level uniqueness, and server-side role and state checks. Only known enums select queries or actions. Reuse prepared queries in workload slices. Fail closed if database or key material is unavailable. |
| Browser presentation | Render data as React text. Apply CSP with scripts limited to self, `frame-ancestors 'none'`, `base-uri 'none'`, and self-only API access. Permit camera only on Authority. Deny embedding and third-party WebAuthn. Use `no-store` on authenticated APIs and protocol pages. Omit third-party analytics, fonts from remote CDNs, and query/fragment log collection on sensitive routes. |
| Logging and audit | Prefer HTTP method, route template, opaque error request ID, status, duration, and enum reason. Exclude full request URLs, credentials, JWTs, pass claims, raw IDs from URL parameters, biometric data, passwords, codes, and individual ballot values. Persist allowlisted events such as `admin.login`, `admin.logout`, `enrollment.approved`, `enrollment.rejected`, `enrollment.superseded`, `pass.revoked`, `simulation.started`, and `demo.reset` in the protected audit view. |

| Threat | Capability and target | Defensive mechanism | Remaining limitation | Expected check |
| --- | --- | --- | --- | --- |
| Mass synthetic accounts | Automation can create unapproved Wallet accounts or attempt voting | Human Pass requires verifier approval and an unused roster seat. Protected vote requires a bound grant. | Load can exhaust human verifier time. The baseline intentionally accepts limited synthetic votes. | Protected workload rejects all missing grants. Baseline totals reflect actual inserts. |
| Forged or modified pass | Untrusted claims presented to the credential validator | Explicit type, algorithm, issuer and audience checks, known signing key, signature and row matching | A compromised issuer or dishonest verifier can make authentic false claims. | `PASS_INVALID` with zero grants. |
| Copied pass or cross-origin proof | Has pass bytes or an assertion associated with another context | Fresh WebAuthn proof, UV, credential and origin/RP binding | Synced or shared authenticated devices may allow legitimate access by another party. | `WEBAUTHN_FAILED`, no code. |
| Replay or action mismatch | Knows an old challenge, code, or a different ballot choice | One-time challenges and grants, immutable request, scoped state and session | A participating holder can deliberately authorize the displayed choice for someone else. | `CHALLENGE_USED`, `CODE_USED`, or invalid-context error, with no second vote. |
| Login CSRF, open redirect, session confusion | Browser is directed to a different flow or session | App-scoped cookies, CSRF, exact registered callback, tab state, database session binding | A compromised application origin can affect its own displayed consent or attempts. | State error or `CODE_INVALID`. The original valid grant remains usable. |
| Duplicate enrollment or ballot | Legitimate participant, possibly sending concurrent requests | Unique roster claim, poll-specific HMAC and database constraints | Roster errors, dishonest administrators, or multiple genuine participants can defeat the intended social policy. | Exactly one issued pass per seat and one protected vote row per participant and poll. A repeat vote returns `DUPLICATE_VOTE`. |
| Expiry or revocation | Holder has a once-valid pass or still-live grant | Status checked at grant issuance and redemption under the write lock | Revocation does not alter already accepted ballots. | `PASS_EXPIRED` or `PASS_REVOKED`, no new vote. |
| Stolen authenticator or coerced participant | Attacker can satisfy local UV or a person approves on their behalf | Required local UV, explicit action consent, revocation | A valid approval within the trust model can succeed. Remote interaction cannot establish who decided to act. | Show the valid control passing and document this as a trust limit. |
| Privilege escalation or improper reset | Member or visitor attempts Authority or operator actions | Isolated admin sessions and role checks, CSRF, audit, demo switch | Compromised admin credentials can affect demo state. | `SESSION_REQUIRED` or `FORBIDDEN`, no privileged changes. |
| Correlation or disclosure | Observer inspects frontend data or host storage | Minimal signed claims, per-poll HMAC, private store, limited retention | The trusted backend can link actions during authorization and via retained data. | Democracy responses carry no pass IDs, holder IDs, voter keys, or authenticator metadata. |

## UI and accessibility

Use dark navy `#08111F` for the background, `#122133` for panels, cyan `#56DDF2` and electric teal `#42E8C4` for actions, neon pink `#FF73AE` for rejected security checks, amber `#FFD279` for pending, green `#79E5A5` for success, and near-white `#EDF6FF` text. Use a subtle static grid behind content. Use a local system sans stack for most text and monospace for codes and timestamps. Apply status colors alongside plain-language labels and icons. Use shared button, card, status, error, and count components. Keep the question, primary action, and status visible on narrow screens.

| App and page | Layout and interactions |
| --- | --- |
| Authority `/login` | Labeled username/password form with reveal control, pending indicator, generic invalid-credentials message, and focus returned to the failing form. |
| Authority `/` | Summary counts above pending requests, with **Scan QR** and **Enter code**. On resolve, open a decision panel with request status, expiry, roster selection, presence checkbox, and Approve or Reject. Approval requires a selected seat and confirmation. Rejection uses a reason selector. Stop camera capture when closing the panel or after a successful scan. A stale or consumed token offers fresh code entry. |
| Authority `/passes` | Pass list with roster alias, validity, expiry, and confirmation dialog for revocation. Show already-revoked status. |
| Authority `/audit` | Recent timestamped administrative events, loading and empty states, and a retryable fetch failure. Dashboard links to Passes and Audit and offers Logout. |
| Wallet `/` | Signed-out **Create passkey** and **Sign in** buttons. Signed-in view shows enrollment or Human Pass. Pending card has a QR, copyable manual code, expiry countdown, and replacement confirmation if code is missing. Rejected state shows the allowlisted reason and retry action. Expired enrollment can be recreated. Expired or revoked passes show a status banner and operator contact. Valid card shows issuer, method, dates, and a disclosure with the signed pass. Logout clears local state. |
| Wallet `/verify` | Consent card names Democracy and shows the registered domain, poll question, selected choice, and expiry. **Approve with passkey** and **Decline** are separate explicit actions. Show cancellation, pass required, revoked pass, request expired, or retry states. Allow the user to return to the Wallet home to enroll. |
| Democracy `/` | Mode tabs, seeded question and three radio options. Unprotected offers **Cast demo vote**, protected offers **Verify with ORIGIN**. Show live comparison bars, numeric counts, recent run summaries, rejection reasons, and a link to operator controls. Show a closed-round state or clear a stale choice after reset. |
| Democracy `/verify/callback` | Clear the URL fragment on load. Show submitting, accepted, declined, expired, repeat vote, and unavailable states. Resolve ambiguous responses through the receipt endpoint. Return to the poll without automatically creating a new vote. |
| Democracy `/operator` | Sign in with an operator/admin account on Democracy. Provide run size, option selection, **Run synthetic votes**, **Run credential checks**, progress/partial-result views, and confirmed **Reset demo**. Disable controls during execution. Allow Logout. |

Poll visible pending statuses and public run summaries every two seconds, pause while hidden, and back off to five seconds after an error. Avoid overlapping fetches and stop polling after navigation or a terminal state when the user has left the dashboard. Show when results are stale and retain the last successful counts. Support keyboard navigation and visible focus, native form labels and controls, screen-reader announcements for state changes and final totals, readable charts with counts and tabular alternatives, WCAG AA text contrast, and reduced-motion preferences. Camera fallback is manual code entry. Supported authenticator PIN, OS device unlock, or a compatible security key with user verification are alternatives to biometrics. If no compatible authenticator is available, show the error and offer a prepared compatible device.

## Implementation plan

**First vertical slice.** Register passkey → request enrollment → approve physical enrollment → issue Human Pass → authorize one vote → accept it → reject duplicate and synthetic votes.

| Owner | Implementation area | Definition of done |
| --- | --- | --- |
| D1 | Authority SPA, admin auth on Authority and Democracy, roster, enrollment, JOSE binding and validation, revocation, audit | Protected admin routes reject visitors. A real Wallet account can be approved exactly once per roster seat. Wallet reads a verifiable signed pass and immediately sees revocation. Dashboard and audit show consistent state. |
| D2 | Wallet SPA, Wallet sessions, WebAuthn, consent, authorization codes and payload schemas | Real or virtual passkey registers and signs in. QR status updates and consent shows the exact Democracy action. A fresh user-verified challenge yields one code with the right context. Replay and wrong-origin checks pass. |
| D3 | Democracy SPA, seeded polls, verification request creation, receipt and redemption, simulator, reset and E2E integration | Both modes work. Protected submission is race-safe, bounded synthetic runs report measured decisions, and the reset produces a clean poll pair. Counts match storage. |

At kickoff agree on `SessionView`, error codes, routes, sample records, and migration ordering. D1 owns platform session/CSRF and issuer changes, D2 owns library wire shapes and code issuance, and D3 owns the immutable poll action and redemption contract. Feature owners review shared schema changes before merging them. D1 hands D2 a signed-pass validator and Wallet status fixtures. D3 provides Wallet with a seeded verification request showing the exact consent screen and a callback stub. D2 hands D3 a test-only service interface to deliver a bound code fixture. Each app uses the same typed API client against in-memory fixtures for loading, success, expiration and failure during parallel development. Use the actual backend for integration and demo results.

| Elapsed time | Priority and checkpoint |
| --- | --- |
| 0:00–0:45 | **P0.** Freeze API examples, create workspaces, database bootstrap, seed data, shared schemas, ports, and mocks. Prove a real authenticator works on the chosen Wallet origin. |
| 0:45–2:30 | **P0.** D1 builds admin/enrollment/issuance, D2 builds Wallet/WebAuthn, D3 builds polls and bound verification requests. At 2:30 prove passkey registration, QR acceptance, and signed pass retrieval. |
| 2:30–4:30 | **P0.** Assemble fresh Wallet consent, code callback, atomic ballot insert and duplicate rejection. Run the slice against real backend routes. |
| 4:30–6:15 | **P0.** Finish the bounded batch comparison and fixed credential checks, revocation, role-protected reset, counters, audit, and core negative cases. Test the 100 and 10,000 presets on the demo machine. |
| 6:15–7:15 | **P0.** Rehearse offline and cross-device, run the acceptance suite, and capture a truthful fallback recording. **P1** if time allows. Polish credential-check visuals, extend browser automation, and improve camera recovery. |
| 7:15–8:00 | **P0.** Fix demo-critical failures, run verification again, and freeze. **P2** after judging. Research production issuer governance, recovery, richer telemetry, and more relying sites. |

Use short branches `feat/authority`, `feat/wallet`, and `feat/democracy` from `main`. Land the shared bootstrap first. Merge small increments after typecheck and relevant tests. Allocate unique migration numbers before parallel changes and rebase before integration. Hold feature polish until the complete vertical slice works. Eight hours is a planning window, so keep the live demo on the smallest tested preset and trim only optional polish when needed.

## Testing and acceptance

**Unit.** Vitest for schemas, key and audience selection, claim bindings, time boundaries, effective states, HMAC domain separation, role checks, and reducer/counter invariants. Inject a clock for expiry boundaries. **Integration.** Supertest against a fresh migrated SQLite file, with cookies, Origin and CSRF exercised at ingress, and real signing and database constraints. Use deterministic defensive fixture records. **End to end.** Playwright with Chromium and its documented virtual WebAuthn authenticator for browser ceremonies and redirects. A virtual authenticator proves integration with browser APIs. The live rehearsal uses real OS/device UV and needs a tested fallback. [Playwright virtual WebAuthn credentials](https://playwright.dev/docs/api/class-credentials)

| Acceptance case | Level | Priority | Observable pass condition |
| --- | --- | --- | --- |
| Passkey registration, logout, and login | E2E + real device | P0 | A new Wallet has one stored public credential. Sign-in works again, and the previous session is unusable after logout. |
| Physical enrollment and issuance | Integration + E2E | P0 | Admin resolves a valid code, approves an unused seat, and Wallet automatically displays the signed pass with expected issuer, binding, dates, and state. |
| Admin and operator role enforcement | Integration | P0 | Visitor, Wallet and operator-only principals cannot approve or revoke. A visitor cannot reset or run the simulator. No private effects occur. |
| Concurrent duplicate enrollment | Integration | P0 | Two pending requests for one roster seat result in one pass. The other returns `DUPLICATE_ENROLLMENT`. A used or expired token cannot issue another pass. |
| Invalid signature and modified claims | Unit + integration | P0 | Both fixed validation specimens return `PASS_INVALID`. No grant is issued. |
| Expired and revoked credentials | Integration | P0 | Grant issuance fails when the pass is invalid. If expiration or revocation happens after grant issue, redemption fails with the matching reason and does not add a vote. |
| WebAuthn challenge lifecycle and RP | Integration + E2E | P0 | Used, expired, foreign-session and wrong-origin proofs fail through actual verification. Zero counters cannot bypass replay checks. |
| Session, state, CSRF and action binding | Integration + E2E | P0 | Wrong session/state, wrong origin, and changed action inputs fail with no ballot. The original intact flow can still complete when its grant remains valid. |
| Successful protected ballot and lost-response receipt | E2E + integration | P0 | Exactly the consented choice appears once. Receipt is readable from the initiating session alone and carries no stable holder ID. |
| Authorization code replay | Integration | P0 | An already redeemed code returns `CODE_USED` with unchanged tallies. |
| Duplicate and concurrent ballots | Integration | P0 | Two valid grants for one roster seat and poll produce one accepted vote and one `DUPLICATE_VOTE`. Test with independent database connections or concurrent HTTP requests. Check actual row count and terminal grant states. |
| Bounded simulation | Integration + rehearsal | P0 | 100 fixture actors yield 100 baseline votes and 100 protected missing-grant rejections under correct implementation. Repeat presets as capacity tests and compare counts, runtime, and database effects. |
| Dashboard and reset | Integration + E2E | P0 | Option totals, mode totals, terminal reason counters, and sources reconcile. Reset rotates both poll IDs, excludes old votes, invalidates old requests, and preserves approved passes. |
| Cross-device/mobile QR and keyboard navigation | Manual | P0 | QR or code transfers enrollment reference only. The Democracy–Wallet round trip succeeds on the enrolled device. Run a complete keyboard path, including fallback entry. |
| Browser/responsiveness matrix | E2E + manual | P1 | Authenticator errors, mobile layouts, reduced motion, and offline-unavailable states remain legible on supported devices. |

Verify storage effects after induced failures, including mid-transaction failures and simultaneous revoke/redeem. A failed operation rolls back together with its audit/counters, or records the specified terminal rejection in one transaction. Use separate fixture databases across tests. The boot checklist requires a real passkey smoke test, API contract tests, the duplicate and synthetic rejection checks, and successful builds of all three apps.

## Live demo

### Live sequence

| Time | Show | Say |
| --- | --- | --- |
| 0:00–0:25 | Start on the 2080 voting question. | “A CAPTCHA tests behavior. In 2080 an AI can imitate everything that test observes.” |
| 0:25–1:05 | Open unprotected voting, cast a live visitor ballot, then run 100 synthetic votes for the opposite choice. Show the real ballot totals move and save the comparison for later. | “This poll accepts votes without enrollment. The run is a controlled synthetic workload, and the totals are actual database writes.” |
| 1:05–2:05 | Invite a juror to register in Wallet. Scan the QR or enter the code in Authority, verify physical presence, choose their reserved roster seat, and approve. Return to the signed Human Pass. | “The authority checked the person here with us. The issuer signed a pass bound to the juror's authenticator.” |
| 2:05–3:05 | In protected mode, select a choice, open Wallet, read the exact action, approve with a passkey, and return to the live receipt. Show the protected option total change. | “Wallet asks for fresh authorization of this ballot. Democracy receives a one-time grant.” |
| 3:05–3:40 | Point to the protected side of the paired run, then repeat the same batch after the verified vote if the operator cooldown has elapsed. Show observed reasons. Try another ballot with the same Wallet and show the duplicate rejection. | “The same workload reached the protected verification service without valid grants. The database also prevents a verified person from casting a second ballot in the same poll.” |
| 3:40–4:20 | Return to the comparison and explain the trust boundary. | “The authority must be trustworthy and the authenticator must stay under authorized control. Artificial intelligence can imitate our behavior. It can imitate our creativity, reasoning, and emotions. But imitation alone does not grant it a trusted identity.” |

**ORIGIN 2080 — Don't prove how you behave. Prove where your identity originates.**

Rehearse with a preassigned jury seat and a separate pre-enrolled backup Wallet. Reserve browser profiles for the operator and backup participant, and prepare manual code entry. If venue internet or mobile access fails, use the same-device loopback stack with a real desktop passkey. If live registration fails, switch to the backup and show the earlier recorded real enrollment. If live cryptography is unavailable, show an unedited recording of a successfully rehearsed flow with real results and label it as such. Show current live components only where they are working, and identify any mock used for UI illustration. The two small runs in the script use the same count and option. If the second run is unavailable, show the protected results from the first paired run and distinguish their timing from the verified ballot.

| Judging criterion | Demo evidence |
| --- | --- |
| Prototype quality and feasibility | A real passkey, signed pass, and round-trip receipt with a concurrency-tested database invariant. |
| Relevance and user experience | The juror sees who is asking and the exact action, with a usable camera or manual enrollment path. |
| Originality and creativity | The contrast between behavior-based trust and credentials is visible in the paired voting experience. |
| Impact and scalability | The same per-action protocol could protect community membership, ticket allocations, or online governance. Show measured batch timing and the issuer bottleneck. |
| Final communication | One live comparison, one juror journey, one concrete rejection, and one clear account of the trust assumptions. |

## Limits and future work

The prototype uses a bounded roster, a single trusted issuer, one passkey per Wallet and a centralized service. Trusted enrollment can be fraudulent or mistaken. Issuer compromise, authenticator access, or a willing verified participant can allow synthetic activity to obtain real authorization. Revocation limits future access. The demo has no cryptographically anonymous ballots, coercion resistance, global human uniqueness, or zero-knowledge proofs. Production voting would require election-specific independent review, ballot secrecy, verifiable tallying, accessibility testing, recovery, and a substantially different governance model.

Potential uses include protecting social networks and Sybil-resistant digital communities from synthetic accounts, limiting human-only ticket purchases, online governance, and person-bound financial authorization with domain-specific controls. Research directions include selective disclosure and zero-knowledge personhood proofs, federated trust with independent issuers, privacy-preserving enrollment and deduplication, stronger physical enrollment procedures, recoverable and revocable credential lifecycles, and post-quantum migration with algorithm agility. These need independent evaluation before production use.

## References

- Personhood credentials research and its privacy and governance context. [Adler et al., *Personhood credentials*](https://arxiv.org/abs/2408.07892)
- Passkey ceremonies, RP IDs, origin verification, and authenticator metadata. [W3C WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/), [SimpleWebAuthn server](https://simplewebauthn.dev/docs/packages/server/), [SimpleWebAuthn browser](https://simplewebauthn.dev/docs/packages/browser/)
- Signed token format, security guidance, algorithm selection and implementation. [RFC 7519](https://www.rfc-editor.org/rfc/rfc7519), [RFC 8725](https://www.rfc-editor.org/rfc/rfc8725), [RFC 9864](https://www.rfc-editor.org/rfc/rfc9864), [JOSE library](https://github.com/panva/jose)
- Broader credential terminology and future interoperability. ORIGIN's MVP uses its own JWT profile. [W3C Verifiable Credentials Data Model v2.0](https://www.w3.org/TR/vc-data-model-2.0/)
- Session, CSRF, authentication and application security references. [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/)
- Storage behavior and choice of library. [SQLite transactions](https://www.sqlite.org/lang_transaction.html), [SQLite foreign keys](https://www.sqlite.org/foreignkeys.html), [better-sqlite3](https://github.com/WiseLibs/better-sqlite3)
