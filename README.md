# ORIGIN 2080: your device is your vote

**Vote with your fingerprint or face. No authority, no paperwork, no account.**

A wallet is a passkey that lives on one device and unlocks only with that device's fingerprint, face, or screen lock. Voting sites never see the passkey or the biometric. They receive a one-time code that says "this wallet just confirmed this exact ballot".

| Website | Role |
| --- | --- |
| **ORIGIN Wallet** | A person creates a biometric passkey wallet on their device, signs back in with it, and confirms each vote with a fresh fingerprint or face check. |
| **ORIGIN Democracy** | A public voting site. It asks Wallet to confirm one exact choice, redeems a one-time code, and shows the live tally. An operator console resets the round. |

**Status.** The shared workspace provides both app shells, live browser sessions, the SQLite schema, and typed API fixtures. Wallet registration, sign-in, devices, consent, and Democracy voting, receipts, and reset are implemented and tested in a real browser with a virtual authenticator.

## What ORIGIN claims, and what it does not

ORIGIN verifies a narrow claim: a passkey that the authenticator unlocks with user verification authorized this specific ballot just now, and each wallet votes at most once per poll.

- **Biometric means "user verified".** WebAuthn tells the server that the authenticator verified the user, not how. On most phones and laptops that is a fingerprint or face. The same flag is also set by a device PIN or pattern. The server cannot tell the two apart, and the Wallet UI cannot force a biometric.
- **A wallet is one or more passkeys, not a person.** Wallet makes the common case hard: if the device or browser already holds a wallet passkey, **Create** signs the person in instead of making a second one (see [One wallet per person](#one-wallet-per-person)), and a wallet or browser that already voted cannot vote again. A person who deletes the passkey from Apple Passwords or Google Password Manager and creates a new one gets a new wallet. A phone and a laptop that do not share a passkey (for example Chrome on a Mac and Safari on an iPhone) can be joined into one wallet with **Add another device**, and a wallet votes once however many devices it has. Nothing proves one human is behind a wallet.
- **A script can call the API.** The server enforces user verification on every ceremony, but it cannot prove that the authenticator is a real phone sensor, because attestation is off (see [Security](#security-and-threat-model)).

This is the tradeoff of removing the authority. An in-person check bought a stronger claim ("a trusted person met this human"). A device passkey buys a simpler product, with privacy and no gatekeeper.

## Contents

- [Architecture and ownership](#architecture-and-ownership)
- [Local development and deployment](#local-development-and-deployment)
- [Identity and protocol flows](#identity-and-protocol-flows)
- [Database contract](#database-contract)
- [API contract](#api-contract)
- [Security and threat model](#security-and-threat-model)
- [UI and accessibility](#ui-and-accessibility)
- [Testing and acceptance](#testing-and-acceptance)
- [Limits and future work](#limits-and-future-work)
- [References](#references)

## Architecture and ownership

```mermaid
flowchart LR
    subgraph Browser["Two public web origins"]
        W["Wallet · passkeys and consent"]
        D["Democracy · public poll and operator controls"]
        K["Fingerprint, face or screen-lock authenticator"]
        P["Phone or tablet (optional)"]
        W <-->|WebAuthn at Wallet RP| K
        W <-.->|hybrid QR| P
        D -->|Top-level navigation to consent| W
        W -->|Top-level callback with code and state| D
    end
    subgraph Private["Private host boundary"]
        X["HTTPS reverse proxy · fixed origin-to-route mapping"]
        E["One Express process · separate feature modules"]
        S[("SQLite")]
        V["Voter HMAC secret"]
        X --> E
        E --> S
        E --- V
    end
    W -->|Same-origin JSON| X
    D -->|Same-origin JSON| X
```

| Decision | Rationale and cost |
| --- | --- |
| React, TypeScript, Vite, Tailwind CSS v4, npm workspaces | Two independent builds share styles and runtime schemas. One lockfile and checked-in fixtures keep parallel development aligned. |
| Node.js 24 LTS, Express 5, Zod, `better-sqlite3` | One process and synchronous, short SQLite transactions simplify consistency and deployment. SQLite's single-writer model bounds throughput. |
| `@simplewebauthn/browser` and `@simplewebauthn/server` | The libraries handle WebAuthn messages and verification. Wallet owns the only relying party. |
| Opaque one-time authorization codes | Democracy receives no credential and no identity. One transaction enforces authorization and vote uniqueness. Redemption needs the live backend. |
| Two-second polling, Vitest, Supertest, Playwright | Polling keeps live views simple. Tests cover service behavior and real browser redirects with a virtual authenticator. |

```text
origin-2080/
├── apps/
│   ├── wallet/             # D2 · passkey wallet and consent UI
│   └── democracy/          # D3 · poll, callback and operator UI
├── packages/
│   ├── shared/             # Strict Zod schemas, inferred types
│   ├── ui/                 # Design tokens and accessible UI primitives
│   └── api-client/         # Typed same-origin fetch, CSRF, errors and mock adapter
├── server/
│   ├── src/wallet/         # D2 · Wallet sessions, WebAuthn and consent
│   ├── src/democracy/      # D3 · requests, redemption, votes, operator login and reset
│   ├── src/platform/       # Shared ingress, sessions, CSRF, errors and database setup
│   └── migrations/         # Ordered SQL migrations
├── tests/                  # Integration, migration and Playwright journeys
└── README.md
```

Each app serves its own SPA routes and proxies only its own API prefix. Express validates the app at ingress. Frontends never access SQLite. D2 owns the consent service that issues codes from a verified Wallet ceremony. D3 owns the immutable poll action and the redemption transaction. Democracy is the only registered relying site. A new one would need its own audience, exact callback, session, and action schema.

## Local development and deployment

| Surface | Local origin | HTTPS example | API prefix |
| --- | --- | --- | --- |
| Wallet | `http://wallet.localhost:5174` | `https://wallet.origin2080.example` | `/api/v1/wallet` |
| Democracy | `http://democracy.localhost:5175` | `https://democracy.origin2080.example` | `/api/v1/democracy` |
| Express | `127.0.0.1:4000` | Private loopback upstream | App prefixes above |

Local rehearsal uses desktop Chromium and the named loopback hosts above. Wallet's local RP ID is `wallet.localhost` with exact expected origin `http://wallet.localhost:5174`. For HTTPS use the actual Wallet hostname as RP ID and its exact HTTPS origin. Passkeys are bound to the RP ID, so a passkey created for one host does not work on another. Chromium treats `.localhost` as potentially trustworthy. Ordinary LAN HTTP does not qualify for WebAuthn on phones. [Chromium WebAuthn origins](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/webauth/origins.md)

```bash
npm ci
npm run setup:local       # Write missing local secrets and env, then migrate and seed
npm run admin:create -- --username demo-operator --role operator   # Only for /operator
npm run dev
npm run typecheck
npm test                  # Vitest unit, integration and migration suites
npm run test:e2e          # Playwright with a virtual fingerprint sensor
npm run build
npm start                 # Built Express application, behind the HTTPS reverse proxy
```

`setup:local` is idempotent and preserves existing data. `admin:create` prompts for a password on a masked terminal and stores only a salted verifier. `db:migrate` applies migrations for a built deployment. The server, `setup:local`, and `db:migrate` all open a voting round when none exists, so a fresh deployment can vote straight away.

**Upgrading a database.** Before it applies a migration to a database that already has data, the migrator writes a full copy next to it as `<database>.before-<migration>.bak` (mode `0600`). Migration `002_remove_authority.sql` removes the Authority tables. It keeps wallets, passkeys, polls, and votes, and it closes any request that was waiting on a pass. Votes cast before it keep counting, and their voters can vote once more because the voter key now derives from the wallet instead of the roster seat.

| Server environment variable | Contract |
| --- | --- |
| `NODE_ENV`, `PORT` | `development` or `production`, port `4000`. Bind the backend to loopback. Tests set `NODE_ENV=test` and use isolated databases. |
| `WALLET_ORIGIN`, `DEMOCRACY_ORIGIN` | Exact origins from the table. Reject duplicates, paths, query strings, and fragments on startup. Require HTTPS in production. |
| `WEBAUTHN_RP_ID`, `WEBAUTHN_RP_NAME` | Wallet hostname only and display name `ORIGIN Wallet`. Expected WebAuthn origin is `WALLET_ORIGIN`. The Democracy callback is exactly `DEMOCRACY_ORIGIN + '/verify/callback'`. |
| `DATABASE_PATH` | Local default `./var/origin.sqlite`. In deployment use a private persistent local volume. |
| `VOTER_HMAC_KEY` | Dedicated 32 random bytes, base64url. Keep it fixed for the life of every active poll. A new key needs a fresh demo database. |
| `DEMO_ENABLED` | `true` for the controlled demo. Default `false` on deployment. Disables reset when false. |
| `VITE_API_MODE` | Frontend-only `live` by default, or `mock` in development. Release builds fail if set to `mock`. |

The old `AUTHORITY_ORIGIN` and `ISSUER_*` variables and the `var/keys` directory are no longer read. You can delete them.

Serve each built SPA on its own HTTPS hostname using one reverse proxy. Map only that host's API prefix to Express and reject other API prefixes and unknown hosts. Inject a fixed `X-Origin-App` value per route after stripping client-supplied values, and overwrite forwarded headers. The local Vite proxies enforce the same mapping. Give SPA routes such as `/verify/callback` history fallback and keep API routes out of that fallback.

### Use a phone or tablet

**Anywhere, nothing to install on the other device:** `npm run demo:public` opens two Cloudflare quick tunnels and prints two `https://<random>.trycloudflare.com` links. Those have a certificate every browser already trusts, so a MacBook, iPhone or Android phone opens the Wallet link and creates a wallet with Touch ID, Face ID or a fingerprint straight away. On first run it downloads `cloudflared` into `var/bin` after checking its SHA-256 (or it uses one already on your `PATH`). It runs a separate stack with its own database (`var/public/origin.sqlite`, `--fresh` empties it) and does not touch your dev stack. The links change on every start, and anyone who has them can create a wallet and vote, so use it for demos.

**Same Wi-Fi, no internet:** `npm run demo:lan` serves Wallet and Democracy over HTTPS to other devices on your network, with its own empty database (`var/lan/origin.sqlite`) and its own ports, so your dev stack keeps running. It names the sites `wallet.<your-ip>.sslip.io` and `democracy.<your-ip>.sslip.io`, makes a certificate authority that can sign only those two names and expires in 7 days (its key is deleted right after signing), and serves it at `http://<your-ip>:8080`. The other device downloads it once and trusts it, then opens the Wallet address. Pass `--fresh` to empty the database. If the router blocks `sslip.io` lookups, or the Wi-Fi isolates clients (a guest network), the other device cannot reach it. If a firewall is on, allow ports 8443 and 8080.

**Your own domain:** a phone needs HTTPS and a hostname it can reach.

1. Put an HTTPS reverse proxy or tunnel in front of each dev server (Wallet on `127.0.0.1:5174`, Democracy on `127.0.0.1:5175`). The proxy must pass the `Host` header through.
2. In `.env`, set `WALLET_ORIGIN`, `DEMOCRACY_ORIGIN`, and `WEBAUTHN_RP_ID` (the Wallet hostname) to the public addresses, then restart `npm run dev`. The dev servers accept those hosts as well as the `.localhost` ones.
3. Open Wallet on the phone and choose **Create on this device**. Face ID, Touch ID, Android biometrics, and Windows Hello all work.

Browsers on Linux cannot use a laptop's fingerprint reader for passkeys, so **Create on this device** there falls back to a PIN (in Chrome, a Google Password Manager PIN). Wallet shows a note on desktop Linux. Use the phone path to get a fingerprint or face check.

A computer without a sensor can use the other path. Choose **Use my phone**, scan the QR code the browser shows, and approve on the phone. The passkey lives on the phone, and the computer can then sign in and confirm votes the same way.

## Identity and protocol flows

| Artifact | Owner and meaning |
| --- | --- |
| WebAuthn credential key pair | The authenticator holds the private key and signs challenges only after user verification. Wallet's backend stores the public key and credential metadata. |
| Wallet account | A pseudonymous user and its single discoverable credential. It is created in one transaction when the passkey is registered. |
| Verification authorization code | An opaque, short-lived, single-use grant for Democracy and one already-confirmed ballot. It only works with the originating session, state, and matching current server records. |

### Create a wallet

```mermaid
sequenceDiagram
    actor Person
    participant W as Wallet
    participant S as Backend
    participant K as Authenticator
    Person->>W: Create on this device or Use my phone
    W->>S: Registration options for the chosen method
    S-->>W: Challenge, platform or cross-platform attachment, UV required
    W->>K: Create a discoverable passkey
    K->>Person: Fingerprint, face or screen lock
    K-->>W: Attestation with the user-verified flag
    W->>S: Verify and create the wallet
    S->>S: Check challenge, origin, RP ID and user verification, then insert user and credential
    S-->>W: Signed-in session
```

Call `generateRegistrationOptions` with a server-generated 32-byte `userID`, a generated pseudonymous username, `residentKey: 'required'`, `userVerification: 'required'`, and `attestationType: 'none'`. The `method` in the request chooses the authenticator: `device` sets `preferredAuthenticatorType: 'localDevice'` (platform attachment, `client-device` hint) and `phone` sets `'remoteDevice'` (cross-platform attachment, `hybrid` hint). Verification passes `expectedOrigin`, `expectedRPID`, `expectedChallenge`, and `requireUserVerification: true`, so a passkey created without user verification is refused. The server stores the credential ID, public key, counter, transports, and whether the authenticator reported the passkey as `singleDevice` or `multiDevice` and backed up.

Before it offers **Create on this device**, Wallet calls `isUserVerifyingPlatformAuthenticatorAvailable()`. If the device has no fingerprint, face, or screen lock, the button is disabled and the phone path stays open.

Sign-in uses a discoverable credential with no `allowCredentials`, so the browser offers any wallet passkey, including one on a nearby phone. The server matches the credential and the user handle to the same account.

The server rejects cross-origin ceremonies and binds each challenge to its purpose, the originating Wallet session, and, for consent, the request and credential. Challenges expire after 120 seconds and are claimed atomically before the crypto check. A claimed challenge cannot be retried even when verification fails. The counter is compared and set from the verified snapshot, so a concurrent change needs a fresh ceremony. Authenticators that keep the counter at zero still need fresh single-use challenges. Registration and sign-in rotate the session and CSRF token.

### One wallet per person

The server never learns who a visitor is, so it cannot recognize a person on its own. It can ask the person's authenticator, which is the only place that knows whether a wallet passkey already exists.

- **Create becomes sign-in.** `registerOptions` returns `excludeCredentials` with the passkeys this browser remembers (sent as `known`, at most four, kept in `localStorage`) followed by the newest wallets, 12 in all. If the authenticator holds any of them, the browser refuses with `InvalidStateError`, and Wallet signs the person in with a discoverable sign-in and says so. A browser that has made a wallet leads with **Sign in**.
- **The list is short on purpose.** Chrome fails the whole creation with a `NotAllowedError`, which looks like a cancelled prompt, when the list passes about 22 entries. Listing every wallet is therefore not possible. This protects a returning person on the same browser always, and on another device of the same account while their wallet is among the newest 12. Past that, **Sign in** still works and is the default for a returning browser.
- **What it cannot stop.** Deleting the passkey and creating a new one, a second device that does not share the passkey, and a script that skips the browser all produce a new wallet. Preventing that needs an identity the product does not collect.

### One wallet on several devices

A wallet is one person with one vote, on as many of their devices as they like (up to eight passkeys). There are two ways a device ends up in a wallet, and the wallet lists every device either way:

- **The passkey syncs.** Apple Passwords (iCloud Keychain) and Google Password Manager copy a passkey to the owner's other devices. A Mac and an iPhone on the same Apple account then hold **the same passkey**, so the iPhone signs in and is already in the wallet. Nothing new is created.
- **The device gets its own passkey.** A passkey that does not sync (Chrome on a Mac keeping it in the Chrome profile, a Windows PC, an Android phone on another account) never reaches the other device. The new device joins with **Add another device** and makes its own passkey for the same wallet.

Because one synced passkey can be on several devices, counting passkeys undercounts devices. The server therefore records, for each passkey, every device it proved itself on (wallet creation, sign-in, joining, making a link, confirming a vote), named from the browser's user agent such as "iPhone · Safari". When the passkey answered from another authenticator (a phone over the QR code, a security key; the browser reports `authenticatorAttachment: 'cross-platform'`), it is recorded as "Phone or security key" instead of the browser that showed the prompt. The wallet card lists those devices, marks the one in use, and says which share a passkey. The names are for the owner only and are never used for a security decision. They can be vague, because browsers blur the user agent: a recent iPad reports itself as a Mac.

```mermaid
sequenceDiagram
    actor Person
    participant A as First device
    participant S as Backend
    participant B as New device
    Person->>A: Add a device
    A->>S: Challenge for a fresh check
    Person->>A: Fingerprint or face
    A->>S: Signed response
    S-->>A: Link and QR code, one use, five minutes
    Person->>B: Scan the QR code or open the link
    B->>S: Preview: when the wallet was made, which devices use it
    Person->>B: Add this device
    B->>S: Registration options for the same user handle, excluding the wallet's passkeys
    alt The device has no passkey of this wallet
        Person->>B: Fingerprint or face
        B->>S: New passkey (join/verify)
    else The provider already synced a passkey of this wallet here
        B-->>B: The browser refuses a second passkey (InvalidStateError)
        B->>S: Sign-in challenge for this wallet's passkeys only, bound to the link
        Person->>B: Fingerprint or face
        B->>S: Assertion from the synced passkey (join/existing)
    end
    S->>S: Spend the link, record the device, rotate the session
    S-->>B: Signed in to the wallet
    S-->>A: The next profile read shows the device, and the link closed
```

- **The first device confirms.** `linkOptions` and `linkCreate` need a signed-in wallet and a fresh user-verified assertion from one of its passkeys, so a stolen session cookie cannot add a device.
- **The link is a bearer secret.** It is 16 random bytes, stored as a SHA-256 digest, valid for five minutes, and usable once. A newer link replaces an older one, **Cancel link** closes the link this device made (not one another device is showing), and signing out on the device that made it closes it too. It travels in the URL fragment, which the browser does not send to servers, and the page removes it from the address bar on load. An unknown link and a used link give the same answer.
- **The new device sees whose wallet it is joining.** `linkPreview` shows when the wallet was made and which devices use it, before anything is created. Someone who scans a stranger's link can tell it is not theirs.
- **A new passkey registers as the same user.** `joinOptions` uses the wallet's user handle and account name, so every device shows one account, and excludes every passkey the wallet already has. `joinVerify` checks the passkey with user verification required and spends the link in the same transaction that stores it, so a failed attempt can be retried.
- **A synced passkey confirms with a sign-in.** `joinExistingOptions` issues a challenge bound to the link that lists only the wallet's passkeys, so a device holding several ORIGIN passkeys is offered the right one. `joinWithExisting` verifies the user-verified assertion against that challenge. The passkey has to belong to the wallet the link is for, otherwise it is `WALLET_MISMATCH` and the link is kept for the right device. The page does this by itself when the browser refuses a second passkey, and also offers it as **This device already has the passkey**.
- **The first device notices.** While a link is open the wallet card reads the profile every two seconds. The profile reports what happened to the newest link this session made: `open`, `joined` with the device's name, `closed` without a device (cancelled, replaced, signed out), or `expired`. The card never has to guess, and another device's links never show up as a join.
- **Any device can confirm a vote.** Consent lists all of the wallet's passkeys, the one that signs is recorded on the code, and the voter key depends on the wallet, not the passkey.
- **Limits.** A signed-in browser cannot join another wallet. A wallet holds at most eight passkeys (`DEVICE_LIMIT`). There is no way yet to remove a device or a passkey.

### Protected vote

```mermaid
sequenceDiagram
    actor Person
    participant D as Democracy
    participant S as Backend
    participant W as Wallet
    participant K as Authenticator
    Person->>D: Pick an option and choose Vote with ORIGIN Wallet
    D->>S: Create immutable poll action in the Democracy session
    S-->>D: Request ID, state, and Wallet URL
    D->>W: Open Wallet in the same tab
    W->>S: Read the action in the Wallet session
    S-->>W: Requesting site, exact ballot, and expiry
    Person->>W: Approve with biometrics
    W->>S: Obtain a challenge bound to the action
    W->>K: Request a fresh user-verified assertion
    K->>Person: Fingerprint, face or screen lock
    K-->>W: Signed WebAuthn response
    W->>S: Verify the response
    S-->>W: Registered callback URL with code and state
    W->>D: Navigate to the callback
    D->>S: Complete using code, state, and the Democracy session
    S->>S: Consume the code and insert a unique vote in one transaction
    S-->>D: Vote receipt or rejection code
```

1. **Start.** Democracy creates a 3-minute request bound to its anonymous session, audience `origin-democracy`, exact callback, the active protected poll and option, and an independent 32-byte `state`. The API builds the Wallet URL `/verify#request=...`. Democracy stores the state and request ID in tab session storage before navigating. Wallet asks the person to sign in if needed and keeps the request ID in tab storage. The request link is private. A signed-in wallet that receives it can read the action, but the grant is redeemable only by the original Democracy session with its matching state.
2. **Consent.** Wallet shows the registered site origin, question, exact choice, and expiry from the immutable server record. **Approve with biometrics** requests a fresh ceremony. Signing in alone cannot authorize an action. **Decline** ends the request. If the person leaves the authenticator prompt, the request stays pending until retried, declined, or expired.
3. **Issue code.** The server verifies the challenge and the signed response against the wallet's own credential with user verification required. A transaction then re-checks that the Democracy session is live, the poll is open, and the request is pending. It updates the counter, stores a random 32-byte code as a SHA-256 digest, and marks the request authorized. The code expires 60 seconds after issue, or with the request if that is sooner.
4. **Return.** Wallet navigates only to the backend-built Democracy callback `/verify/callback#code=…&state=…`. A decline returns to the same callback with `#state=…&outcome=declined` and no code. Democracy reads and clears the fragment with `history.replaceState`, checks that the state matches the pending request in this tab, then posts the code and state to complete. Pages and sensitive responses send `Referrer-Policy: no-referrer` and `Cache-Control: no-store`. There is no public token exchange that returns identity data.
   A wallet that already voted is stopped earlier. The consent screen shows the choice it made and no approve button, `options` and `authorize` return `DUPLICATE_VOTE` before any fingerprint prompt or code, and the Democracy session that voted gets `voted: true` on `GET D/polls`, so its button is off. `createVerification` also refuses a session that already voted.
5. **Commit ballot.** The server re-validates the session, state, callback, code digest and expiry, open poll, and wallet. It derives `voter_key = HMAC-SHA-256(VOTER_HMAC_KEY, JSON.stringify(["origin-voter-v1", pollId, userId]))`, consumes the code, and inserts the vote under `UNIQUE(poll_id, voter_key)`. A valid grant that reaches a deterministic rejection (a duplicate or a closed poll) is consumed and gets a terminal result. A wrong session or state cannot burn a valid grant. A replayed code returns `CODE_USED`. A status read from the original session recovers the outcome if the browser loses the response.

The browser never supplies the ballot option on redemption. Democracy receives only its request reference, a terminal status, and counts. The backend can link a wallet to a ballot for the length of the flow and keeps the poll-specific voter key. ORIGIN provides scoped pseudonymity at the voting site. Ballot secrecy and cryptographic anonymity are out of scope.

## Database contract

Use `STRICT` tables and parameterized statements. Enable `foreign_keys=ON`, `journal_mode=WAL` for the live file, and a 1-second `busy_timeout`. SQLite serializes writes, so use short `BEGIN IMMEDIATE` transactions when reading and changing shared state. All times are Unix seconds as `INTEGER`. IDs and enumerations are `TEXT`, digests and raw key bytes are `BLOB`. Foreign keys restrict deletion. [SQLite transactions](https://www.sqlite.org/lang_transaction.html), [foreign keys](https://www.sqlite.org/foreignkeys.html)

```mermaid
erDiagram
    USERS ||--|| WEBAUTHN_CREDENTIALS : registers
    USERS o|--o{ SESSIONS : signs_in
    ADMINS o|--o{ SESSIONS : operates
    SESSIONS ||--o{ WEBAUTHN_CHALLENGES : starts
    WEBAUTHN_CREDENTIALS o|--o{ WEBAUTHN_CHALLENGES : binds
    SESSIONS ||--o{ VERIFICATION_REQUESTS : originates
    VERIFICATION_REQUESTS o|--o{ WEBAUTHN_CHALLENGES : scopes
    VERIFICATION_REQUESTS ||--o| AUTHORIZATION_CODES : grants
    WEBAUTHN_CREDENTIALS ||--o{ AUTHORIZATION_CODES : confirms
    WEBAUTHN_CREDENTIALS ||--o{ CREDENTIAL_DEVICES : used_on
    USERS ||--o{ DEVICE_LINKS : invites
    DEMO_ROUNDS ||--|{ POLLS : groups
    POLLS ||--|{ POLL_OPTIONS : offers
    POLL_OPTIONS ||--o{ VERIFICATION_REQUESTS : chosen_for
    POLL_OPTIONS ||--o{ PROTECTED_VOTES : tallied_in
    POLL_OPTIONS ||--o{ UNPROTECTED_VOTES : tallied_in
    POLLS ||--o{ VOTE_COUNTERS : tracks
    ADMINS o|--o{ AUDIT_EVENTS : acts
```

| Entity / owner | Fields and constraints | Lifecycle and sensitivity |
| --- | --- | --- |
| `users` / D2 | `id PK`, `holder_sub U`, `webauthn_user_handle U` (32 bytes), `created_at`. | A pseudonymous account and authenticator handle. Private. |
| `webauthn_credentials` / D2 | `id PK` (credential ID), `user_id → users` (several per wallet), `public_key` (COSE), `counter` (0 to 2³²−1), `transports_json`, `device_type?` (`singleDevice\|multiDevice`), `backed_up?` (0 or 1), `aaguid?` (the passkey provider), `created_at`. `U(id,user_id)`. | At most eight per wallet. Public key and ID are correlators. The nullable fields are null for passkeys that predate them. `aaguid` names the provider through `packages/shared/src/devices.ts`. |
| `credential_devices` / D2 | `credential_id → webauthn_credentials`, `label` (1–64 chars), `first_seen_at`, `last_seen_at`. `PK(credential_id, label)`. | Each device a passkey proved itself on. Shown only to the wallet's owner. Kept as long as the passkey. |
| `admins` / D3 | `id PK`, `username U`, `password_verifier`, `role` (`admin\|operator`), `created_at`, `disabled_at?`. | CLI-provisioned, used only by the operator console. Both roles have the same Democracy powers. The verifier is secret. |
| `sessions` / platform | `id PK`, `token_hash U`, `csrf_token`, `app` (`wallet\|democracy`), `user_id?`, `admin_id?`, times, `revoked_at?`. | Wallet sessions carry a user, Democracy sessions carry an admin or nothing. Tokens are secret. The `app` check still lists `authority` because rebuilding the table is not worth the risk, and no code writes it. |
| `webauthn_challenges` / D2 | `id PK`, `session_id`, `purpose` (`register\|login\|authorize\|confirm\|link`), `challenge U`, `registration_handle?`, `request_id?`, `credential_id?`, `link_id?`, `created_at`, `expires_at`, `claimed_at?`. | Private. Claimed once before any crypto check. Only `register` has a handle, only `authorize` has a request, only `link` has a link. |
| `device_links` / D2 | `id PK`, `user_id → users`, `code_hash U` (SHA-256), `created_at`, `expires_at`, `consumed_at?`, `created_session_id?`, `joined_label?`. | One-time codes that add a device to a wallet. Digest only. Closed on use, cancel, replacement, or sign-out of the session that made it. Deleted a day after expiry. |
| `demo_rounds`, `polls`, `poll_options` / D3 | One active round. Each round has exactly one poll per mode, and each poll three options. | `voter_key_check` stops startup if `VOTER_HMAC_KEY` does not match the active round. Reset closes the round and seeds a new pair. |
| `verification_requests` / D3 | `id PK`, `democracy_session_id`, `poll_id`, `option_id`, `poll_mode='protected'`, `audience`, `callback_uri`, `state U`, `status` (`pending\|authorized\|declined\|accepted\|rejected\|expired`), `terminal_code?`, times. | The session, nonce, and choice are sensitive. One terminal outcome. `terminal_code` is set only for rejection. Migration `005` rewrites Authority-era `PASS_*` codes to `AUTHORIZATION_REQUIRED`, and a receipt maps any unknown code the same way. |
| `authorization_codes` / D2 | `request_id PK`, `code_hash U` (SHA-256), `user_id`, `credential_id` (composite FK to the wallet's credential), `issued_at`, `expires_at`, `consumed_at?`. | One per request. The digest is kept to recognize a replay. |
| `protected_votes` / D3 | `id PK`, `poll_id`, `option_id`, `voter_key` (32 bytes), `created_at`. `U(poll_id, voter_key)`. | Only successful redemption inserts rows. The voter key is sensitive. |
| `option_tallies` / D3 | `poll_id`, `option_id`, `votes`. `PK(poll_id, option_id)`, composite FK to `poll_options`. | Votes per option, updated inside the vote transaction and backfilled by migration `003`. The dashboard reads these three rows per poll instead of counting vote rows. |
| `vote_counters` / D3 | `poll_id`, `outcome` (`ACCEPTED` or an error code), `count`. | Accepted and rejected totals for the dashboard. |
| `unprotected_votes`, `attack_runs` / D3 | Left from earlier versions. | Nothing writes them. Kept because dropping them gains nothing and old rows still reference sessions. |
| `audit_events` / D3 | `id PK`, `actor_admin_id?`, `event` (`admin.login\|admin.logout\|demo.reset`; `simulation.started` is allowed but unused), `target_kind`, `target_id?`, `outcome`, `created_at`. | Operator events only. Opaque IDs, no secrets. |

Validate poll and option relationships in both application code and composite foreign keys. A conditional status update and database uniqueness constraints decide the outcome under contention. Grant issuance and vote redemption each commit their state and counters together. Pending requests are expired by checking the server clock on every read and write. When an authorized request's code expires unredeemed, the request is marked expired. Reset closes the round, marks pending and authorized requests as rejected with `POLL_CLOSED`, consumes unused codes, creates fresh polls, and audits the operation in one transaction. 
**Capacity.** The application sets no limit on wallets, passkeys, or votes. SQLite stores up to 281 TB, and a wallet with its passkey and a vote takes about 0.9 KB. With 1,000,000 wallets, 1,000,000 votes, and 300,000 sessions (a 0.9 GB file), a request costs about 4 ms to read the tally or list the newest wallets, 15 ms to create a wallet or issue a code, and 5 ms to record a vote. Those figures come from a single process on one laptop with the demo's software passkeys. The limits that remain are SQLite's single writer, which serializes votes, so throughput is a few hundred votes a second, and the cost of passkey verification on each request. Past that, a deployment needs a database server instead of SQLite. Two things keep the cost of a request flat as data grows:

- **Indexes and tallies.** The newest-wallet lookup uses an index on `created_at`, and vote counts come from `option_tallies`. Both were full scans before migration `003`, at 306 ms and 106 ms for a million rows.
- **Cleanup.** A second after start and every five minutes the server deletes what has been dead for over a day: expired passkey challenges, device links, authorization codes, finished vote requests, sessions that nothing refers to, and audit events older than a week. It deletes in batches of 2,000 and lets other requests run between batches. A session that cast a visitor ballot is kept. Wallets, passkeys, the devices they were used on, and votes are never deleted.

## API contract

### Conventions and shared schemas

`W` and `D` denote the two API prefixes in the deployment table. A route's first letter is its frontend consumer. GET entries use `{}` to denote no request body. Responses are direct JSON objects with `200 OK` unless specified. `204` has no body. All endpoints inherit the shared transport and error rules below.

- Use JSON `Content-Type` for POST. All POSTs require the same-origin `Origin` header, the site's session cookie, and `X-CSRF-Token` from its `GET /session`. This includes registration, sign-in, and logout. Public reads need no session unless labeled otherwise.
- Every app implements `GET /session` and `POST /session/logout` on its own origin. Bootstrap creates an anonymous cookie only if no valid cookie exists. Fetches use `credentials: 'same-origin'`, `cache: 'no-store'`, and no automatic retry for mutations.
- Strict Zod objects in `packages/shared` define every request and response and give the inferred TypeScript types. Opaque routing IDs use 1 to 64 base64url characters. Session tokens, CSRF tokens, codes, state, and user handles are 32 bytes. The JSON request limit is 64 KiB.
- Only server configuration sets audiences, paths, and callback URLs. `redirectUrl` is an absolute URL created by the server and validated against the exact configured origin and path before navigation. The server never accepts a browser-supplied callback.
- Session principals are `anonymous`, `wallet`, `admin`, or `operator`. `operator+` allows `operator` or `admin` on Democracy. In tables, `wallet` means a signed-in Wallet session and `session` allows an anonymous principal.

```ts
type UnixSeconds = number // Non-negative, safe integer
type Id = string
type SessionView = { principal: 'anonymous' | 'wallet' | 'admin' | 'operator'; csrfToken: string }
type Options<T> = { challengeId: Id; optionsJSON: T }
type Proof<T> = { challengeId: Id; response: T }
type WalletPasskey = {
  createdAt: UnixSeconds
  provider: string | null // "Apple Passwords", "Google Password Manager", … from the AAGUID, or null
  synced: boolean | null // null if recorded before this field existed
  usedOn: { label: string; lastSeenAt: UnixSeconds }[] // "iPhone · Safari", newest first
}
type WalletProfile = {
  createdAt: UnixSeconds
  passkeys: WalletPasskey[]
  devices: number // distinct devices across passkeys; a passkey with none on record counts as one
  // the newest link this session made, and what happened to it
  link: { expiresAt: UnixSeconds; status: 'open' | 'joined' | 'closed' | 'expired'; joinedDevice: string | null } | null
}
type RequestView = {
  requestId: Id; site: string; siteOrigin: string; question: string
  optionLabel: string; expiresAt: UnixSeconds
  previousChoice: string | null // the option this wallet already voted for in the poll
}
type ResultView = {
  status: 'pending' | 'authorized' | 'declined' | 'accepted' | 'rejected' | 'expired'
  reason: ErrorCode | null
}
```

`Options` and `Proof` use the library's `PublicKeyCredentialCreationOptionsJSON`, `PublicKeyCredentialRequestOptionsJSON`, `RegistrationResponseJSON`, and `AuthenticationResponseJSON`. Endpoints validate the nested response shape and bound every binary field before library verification.

### Errors

```json
{"error":{"code":"DUPLICATE_VOTE","message":"This wallet has already voted in the current poll.","requestId":"req_1"}}
```

The request ID is generated at ingress for error correlation and differs from a verification request ID. `message` is user-safe. Frontends branch on `code`. Errors never include keys, signed responses, session IDs, or database exceptions.

| HTTP | Shared error codes |
| --- | --- |
| 400 | `INVALID_INPUT`, `STATE_MISMATCH`, `OPTION_INVALID` |
| 401 | `SESSION_REQUIRED`, `BAD_LOGIN`, `WEBAUTHN_FAILED`, `AUTHORIZATION_REQUIRED`, `CODE_INVALID` |
| 403 | `FORBIDDEN`, `CSRF_FAILED`, `ORIGIN_DENIED`, `DEMO_DISABLED` |
| 404 | `NOT_FOUND`, `LINK_INVALID` |
| 409 | `CHALLENGE_USED`, `CREDENTIAL_EXISTS`, `WALLET_MISMATCH`, `DEVICE_LIMIT`, `REQUEST_CLOSED`, `CODE_USED`, `DUPLICATE_VOTE`, `POLL_CLOSED` |
| 410 | `CHALLENGE_EXPIRED`, `REQUEST_EXPIRED`, `CODE_EXPIRED`, `LINK_EXPIRED` |
| 429 | `RATE_LIMITED` with `Retry-After` |
| 500 / 503 | `INTERNAL_ERROR` / `TEMPORARY_UNAVAILABLE` |

A challenge in another session or of another purpose, an assertion without user verification, and a response signed by another key are all `WEBAUTHN_FAILED`. A request ID owned by a different Democracy session is `NOT_FOUND` on the receipt route. A bad code and session pairing is `CODE_INVALID`. A used code and a terminal request reveal their status only after the original session and state check out.

### Sessions and operator sign-in

| Method and URL | Owner / access / purpose | Request and response | Errors and effects |
| --- | --- | --- | --- |
| GET `W/D/session` | Platform / public / bootstrap | `{}` → `SessionView` | Create or resume an app-scoped session and return its CSRF value. Cookies are never shared between app hosts. |
| POST `W/D/session/logout` | Platform / session / end the login | `{}` → `204` | Revoke the app's current session, clear its cookie, and invalidate unfinished challenges (Wallet) or outstanding requests (Democracy) bound to it. |
| POST `D/admin/login` | D3 / anonymous / operator login | `{username,password}` → `SessionView` | `BAD_LOGIN`, `RATE_LIMITED`. Verify an enabled account, rotate the session, and audit the outcome. Five failures per IP and username in five minutes lock that pair out. At most two password checks run at once. The lockout map forgets old windows and holds at most 10,000 pairs. |

### Wallet: passkey, sign-in and consent

| Method and URL | Access / purpose | Request and response | Errors and effects |
| --- | --- | --- | --- |
| POST `W/webauthn/register/options` | anonymous / start wallet creation | `{method?: 'device'\|'phone', known?: string[]}` (default `device`, at most 4 remembered credential IDs) → `Options<Creation>` | Create a `register` challenge with a provisional user handle. Expire after 120 seconds. `excludeCredentials` lists the remembered IDs as sent (so the answer does not reveal which exist), then the newest wallets, 12 at most. A signed-in caller gets `FORBIDDEN`. |
| POST `W/webauthn/register/verify` | anonymous / create the wallet | `Proof<Registration>` → `201 SessionView` | `CHALLENGE_USED`, `CHALLENGE_EXPIRED`, `WEBAUTHN_FAILED`, `CREDENTIAL_EXISTS`. Claim the challenge, verify with user verification required, insert the user and credential, then rotate the session in the same transaction. |
| POST `W/webauthn/login/options` | anonymous / start discoverable sign-in | `{}` → `Options<Request>` | Create a `login` challenge. The response is identical for everyone. |
| POST `W/webauthn/login/verify` | anonymous / sign in | `Proof<Authentication>` → `SessionView` | `CHALLENGE_USED`, `CHALLENGE_EXPIRED`, `WEBAUTHN_FAILED`. Verify the signature, user handle, and user verification. Persist the verified counter and rotate the session. |
| GET `W/profile` | wallet / show the wallet | `{}` → `WalletProfile` | Read only the signed-in wallet, its passkeys, the devices they were used on, and the outcome of this session's newest link. |
| POST `W/devices/link/options` | wallet / start adding a device | `{}` → `Options<Request>` | Create a `confirm` challenge that lists the wallet's passkeys. |
| POST `W/devices/link` | wallet / make the link | `Proof<Authentication>` → `201 {url,expiresAt}` | `CHALLENGE_USED`, `CHALLENGE_EXPIRED`, `WEBAUTHN_FAILED`, `DEVICE_LIMIT`. Needs user verification. Replaces the wallet's earlier link. |
| POST `W/devices/link/cancel` | wallet / close the open link | `{}` → `204` | Closes the open link this session made. |
| POST `W/devices/link/preview` | session / show whose wallet a link joins | `{code}` → `{createdAt, devices: string[], expiresAt}` | `LINK_INVALID`, `LINK_EXPIRED`. Does not spend the link. |
| POST `W/devices/join/options` | anonymous / the new device starts | `{code, method?}` → `Options<Creation>` | `LINK_INVALID`, `LINK_EXPIRED`, `DEVICE_LIMIT`. Registration for the wallet's own user handle, excluding its passkeys. A signed-in caller gets `FORBIDDEN`. |
| POST `W/devices/join/verify` | anonymous / the new device joins | `{code, challengeId, response}` → `201 SessionView` | `CHALLENGE_USED`, `CHALLENGE_EXPIRED`, `WEBAUTHN_FAILED`, `CREDENTIAL_EXISTS`, `LINK_INVALID`, `LINK_EXPIRED`, `DEVICE_LIMIT`. Verify with user verification, spend the link, store the passkey, and rotate the session in one transaction. |
| POST `W/devices/join/existing/options` | anonymous / start joining with a synced passkey | `{code}` → `Options<Request>` | `LINK_INVALID`, `LINK_EXPIRED`. A `link` challenge bound to the link, listing only the wallet's passkeys. |
| POST `W/devices/join/existing` | anonymous / join with a synced passkey | `{code, challengeId, response}` (a challenge from `join/existing/options`) → `201 SessionView` | `CHALLENGE_USED`, `CHALLENGE_EXPIRED`, `WEBAUTHN_FAILED`, `LINK_INVALID`, `LINK_EXPIRED`, `WALLET_MISMATCH`. Verify a user-verified assertion against the link's challenge, require the passkey to belong to the link's wallet, spend the link, record the device, and rotate the session in one transaction. |
| GET `W/verifications/:requestId` | wallet / show the exact action | `{}` → `RequestView` | `NOT_FOUND`, `REQUEST_EXPIRED`, `REQUEST_CLOSED`. Only unexpired, pending requests with a live initiating session. The site, question, and option come from the backend. `previousChoice` is set when this wallet already voted. |
| POST `W/verifications/:requestId/decline` | wallet / cancel consent | `{}` → `{redirectUrl}` | `NOT_FOUND`, `REQUEST_EXPIRED`, `REQUEST_CLOSED`. Move a pending request to declined. No code. |
| POST `W/verifications/:requestId/options` | wallet / begin the consent ceremony | `{}` → `Options<Request>` | `NOT_FOUND`, `REQUEST_EXPIRED`, `REQUEST_CLOSED`, `DUPLICATE_VOTE` (the wallet already voted, so no challenge is issued). Create an `authorize` challenge bound to the request, session, and the wallet's credential. Its lifetime ends no later than the request's. |
| POST `W/verifications/:requestId/authorize` | wallet / confirm the vote | `Proof<Authentication>` → `{redirectUrl}` | `CHALLENGE_USED`, `CHALLENGE_EXPIRED`, `WEBAUTHN_FAILED`, `REQUEST_EXPIRED`, `REQUEST_CLOSED`, `POLL_CLOSED`, `DUPLICATE_VOTE`. Verify a fresh action proof, update the counter, and issue one code in one transaction. |

### Democracy: request, redemption and operator

| Method and URL | Access / purpose | Request and response | Errors and effects |
| --- | --- | --- | --- |
| POST `D/verifications` | session / start a vote | `{pollId,optionId}` → `201 {requestId,state,redirectUrl}` | `NOT_FOUND`, `OPTION_INVALID`, `POLL_CLOSED`, `DUPLICATE_VOTE` (this session already voted). Only the active protected poll. Persist the immutable action, nonce, session, and expiry. |
| POST `D/votes/complete` | original session / redeem the code and cast the vote | `{code,state}` → `201 ResultView` | `AUTHORIZATION_REQUIRED` (empty body), `CODE_INVALID`, `STATE_MISMATCH`, `CODE_EXPIRED`, `CODE_USED`, `REQUEST_EXPIRED`, `REQUEST_CLOSED`, `POLL_CLOSED`, `DUPLICATE_VOTE`. Atomically consume the grant and record the result. A body with option or identity fields is `INVALID_INPUT`. |
| GET `D/verifications/:requestId/result` | original session / read the receipt | `{}` → `ResultView` | `NOT_FOUND`. Recompute expiry if needed. The reason is non-null only for a rejection. |
| GET `D/polls` | public / dashboard | `{}` → `RoundView` (`NOT_FOUND` if no round is open) | The active round and both poll totals from one read snapshot. `sources.wallet` counts protected votes. `voted` is true when the caller's session already had a vote accepted in that poll. |
| POST `D/demo/reset` | operator+ / reset the polls | `{roundId,confirm:true}` → `201 {roundId}` | `POLL_CLOSED`, `DEMO_DISABLED`. Require the round to still be current. Close it, invalidate its outstanding requests, create a fresh poll pair, and audit. Wallets and live sessions are kept. |

`RoundView` always orders the unprotected poll before the protected one, with all three options in seeded order. Dashboard `attempted` is the sum of accepted and rejected decisions in `vote_counters`. An eligible protected decision is counted once, when its grant is consumed. Ingress failures, invalid grants, and receipt reads are not counted.

## Security and threat model

**Claim and trust boundary.** WebAuthn verifies that an authenticator holding a specific private key signed a challenge, and that the authenticator says it verified the user. ORIGIN has no issuer and no enrollment, so it does not assert that a wallet belongs to a unique human or to a human at all. An AI could win by controlling a device (for example a phone it can unlock), by driving a software authenticator against the API, or by being authorized by a willing person. The system cannot guarantee that a vote was cast by a biological human.

| Control | Implementation |
| --- | --- |
| User verification | Registration, sign-in, and consent all pass `requireUserVerification: true` to the verifier and `userVerification: 'required'` to the authenticator. A response whose user-verified flag is unset is `WEBAUTHN_FAILED`, and an unverified registration creates no wallet. |
| Attestation | Off (`attestationType: 'none'`). Platform passkeys, especially synced ones, often return none, and requiring attestation would lock out common phones. The cost is that the server cannot tell a real phone sensor from a software authenticator. |
| Operator authentication | Asynchronous scrypt with unique 16-byte salts (`N=2^15, r=8, p=3`, 64 MiB), a dummy verifier for unknown accounts, timing-safe comparison, and at most two concurrent checks. Five failed sign-ins per IP and username in five minutes are rejected before any hashing. [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) |
| Sessions and CSRF | One host-only cookie per app, `HttpOnly; SameSite=Lax; Path=/`, with `Secure` and a `__Host-origin-<app>` name on HTTPS. Cookie tokens are hashed at rest, rotated on privilege changes, and revoked on logout. Every POST needs an exact Origin and a session-bound synchronizer token. Sessions last 8 hours, with 15 minutes idle for operators and 30 for everyone else. |
| Ingress, CORS and redirects | Same-origin APIs, no credentialed CORS, exact Origin on writes, and a required `X-Origin-App` that the proxy sets. WebAuthn is restricted to Wallet's exact RP ID and origin. Only top-level navigations to fixed configuration are allowed. The callback state is checked in the tab and again on the server. |
| Token handling | `crypto.randomBytes` and URL-safe encoding. Codes are stored as SHA-256 digests. State and CSRF are compared with timing-safe equality after a length check. Codes and challenges expire quickly. Democracy never receives a credential, a user ID, or authenticator data. |
| Throttling | Per-visitor limits of 120 reads and 120 writes a minute and 60 session bootstraps a minute, in in-memory counters that drop the oldest window when 8,192 are tracked, plus the operator sign-in lockout above. A whole IPv6 /64 counts as one visitor. Behind the demo's own HTTPS proxy or a Cloudflare tunnel, the dev proxy takes the visitor's address from `CF-Connecting-IP` or the last `X-Forwarded-For` entry, and only when a public origin is configured. There is no per-wallet-creation limit yet. |
| Storage and validation | Strict shared schemas, bounded JSON, parameterized SQL, short transactions, and database uniqueness. Only known enums select queries. The server fails closed if the database is unavailable. |
| Browser presentation | React renders data as text. Responses carry `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and `X-Content-Type-Options: nosniff`. No third-party scripts or fonts. A Content-Security-Policy is not set by the app and belongs on the reverse proxy. |
| Logging and audit | Errors carry an opaque request ID, status, and code. Logs exclude URLs, codes, and ballot values. The audit log holds operator events only. |

| Threat | Capability and target | Defense | Remaining limitation |
| --- | --- | --- | --- |
| Mass synthetic wallets | A script creates wallets with a software authenticator | The user-verified flag, one vote per wallet and poll, and per-IP request limits | Anyone can call the API with a software authenticator, so many wallets can be created and each can vote. This is the main weakness of having no authority. |
| One person, many devices | A real person registers a wallet on every device they own | One vote per wallet | A synced passkey is one wallet, but separate devices are separate wallets and can vote separately. |
| Replay or action mismatch | Knows an old challenge, code, or a different ballot choice | One-time challenges and grants, an immutable request, and scoped state and session | A person can deliberately approve the displayed choice for someone else. |
| Copied passkey or cross-origin proof | Holds an assertion made for another origin or request | A fresh challenge bound to the request, RP ID and origin binding, and user verification | A synced passkey available to another person on the same account can be used by them. |
| Stolen unlocked device or coerced person | Can satisfy the local biometric or PIN | Per-vote consent that shows the exact choice | A valid approval inside the trust model succeeds. A shoulder-surfed PIN works where a fingerprint would not. |
| Login CSRF, open redirect, session confusion | Browser is steered to another flow or session | App-scoped cookies, CSRF, an exact registered callback, tab state, and database session binding | A compromised app origin can affect its own consent screen. |
| Duplicate ballot under concurrency | One wallet sends two valid grants at once | Poll-specific HMAC and a unique constraint | Exactly one wins. The other gets `DUPLICATE_VOTE`. |
| Improper reset | A visitor or wallet tries operator actions | Operator sessions, role checks, CSRF, audit, and the demo switch | Stolen operator credentials can reset the demo. |
| Correlation or disclosure | An observer inspects frontend data or storage | Per-poll HMAC, no identity in Democracy responses, and a private store | The backend can link a wallet to a ballot during the flow and in its retained data. |

## UI and accessibility

Use dark navy `#08111F` for the background, `#122133` for panels, cyan `#56DDF2` and electric teal `#42E8C4` for actions, neon pink `#FF73AE` for rejected checks, amber `#FFD279` for pending, green `#79E5A5` for success, and near-white `#EDF6FF` text. Use a local system sans stack, with monospace for codes and timestamps. Pair status colors with plain-language labels and icons. Keep the question, the primary action, and the status visible on narrow screens.

| App and page | Layout and interactions |
| --- | --- |
| Wallet `/` | Signed out: **Create on this device**, **Use my phone**, and **Sign in**. A browser that has made a wallet shows **Welcome back / Sign in** first, and **Create** signs the person in if the authenticator already holds a wallet. **Create on this device** is disabled, with an explanation, when the device has no fingerprint, face, or screen lock. After creating or signing in, a person who came from a vote goes straight back to it. Signed in: a wallet card with its device count and one row per device (marking **This device**, its passkey provider, whether it syncs, and when it was last used), **Add another device** (a fingerprint check, then a QR code and link with **Cancel link**, which the card watches until a device joins and then names it), and a link to Democracy. Logout clears local state. |
| Wallet `/link` | Where the new device lands. It removes the code from the address bar, shows whose wallet it is joining, and offers **Add this device**, **This device already has the passkey**, and **Use my phone instead**. A used or expired link says so at once. |
| Wallet `/verify` | A wallet that already voted sees the choice it made and no approve button. Otherwise a consent card names Democracy and shows its registered domain, the question, the exact choice, and a countdown. **Approve with biometrics** and **Decline** are separate actions. It shows cancelled, request expired, and retry states, and offers sign-in when needed. |
| Democracy `/` | The seeded question, three radio options, and **Vote with ORIGIN Wallet**. After a vote the options and button are disabled (**Already voted**), from the server session and a marker in the browser. **Someone else wants to vote on this computer** starts a fresh Democracy session; the next person's wallet still decides whether they may vote. Live results with bars, counts, and accepted and rejected totals. A closed-round notice clears a stale choice after a reset. A link to the operator controls. |
| Democracy `/verify/callback` | Clears the URL fragment on load. Shows counting, counted, declined, expired, duplicate, and unavailable states. Resolves an ambiguous response through the receipt endpoint. Returns to the poll without starting a new vote. |
| Democracy `/operator` | Sign in with an operator account on Democracy. The vote and rejection totals for the round, and a confirmed **Reset demo**. |

Poll the live tally every two seconds, pause while the tab is hidden, and back off to five seconds after an error. Show when results are stale and keep the last good counts. Only the newest response may change the screen, and turning a poll off (sign-out) stops it and forgets its data. When the server stops accepting a session (it expired or was signed out elsewhere) the app re-reads it, so the screen never shows a wallet that is no longer signed in. A page restored with the browser's Back button clears its busy spinners. Links between the two sites use the addresses the build was given (`WALLET_ORIGIN`, `DEMOCRACY_ORIGIN`), not fixed local ports. Support keyboard navigation and visible focus, native form controls, screen-reader announcements for state changes, readable results with counts, WCAG AA contrast, and reduced motion. If a device cannot unlock a passkey, offer the phone path or a prepared compatible device.

## Testing and acceptance

**Unit and integration.** Vitest and Supertest against a fresh migrated in-memory SQLite database, with cookies, Origin, and CSRF exercised at ingress. A software authenticator in `tests/helpers/authenticator.ts` produces real registration and assertion messages, including ones with the user-verified flag unset, so the real library verification runs. **Migration.** A file database built from migration `001` with people, passes, codes, and votes is upgraded, and the test checks what is kept, what is dropped, and that the backup is made. **End to end.** Playwright drives Chrome with its virtual authenticator for browser ceremonies and redirects. A virtual authenticator proves the integration with the browser API. A real phone still needs a manual check, as below. [Chrome DevTools WebAuthn](https://developer.chrome.com/docs/devtools/webauthn)

| Acceptance case | Level | Observable pass condition |
| --- | --- | --- |
| Create a wallet on this device | E2E + real device | The wallet opens with no approval step and has one stored public credential. |
| Create a wallet with a phone | E2E + real device | The cross-platform, `hybrid` path produces a wallet from a phone's passkey. |
| Sign out and back in | E2E | Sign-in with the same sensor works, and the old session is unusable after logout. |
| No user verification, no wallet | Integration + E2E | A registration, sign-in, or consent without the user-verified flag fails with `WEBAUTHN_FAILED`, and no user or code is created. |
| Challenge lifecycle and RP | Integration | Used, expired, foreign-session, and wrong-credential proofs fail through real verification. |
| Session, state, CSRF and action binding | Integration | A wrong session or state and a wrong origin fail with no ballot. The intact flow can still finish while its grant is valid. |
| Successful ballot and lost-response receipt | E2E + integration | Exactly the consented choice is counted once. The receipt is readable from the initiating session alone. |
| Code replay and expiry | Integration | A redeemed code returns `CODE_USED`. A late code returns `CODE_EXPIRED`. Tallies do not change. |
| One vote per wallet | Integration + E2E | A wallet that voted sees no approve button and no fingerprint prompt, and Democracy disables the vote button in that browser. Two codes issued before either is redeemed still yield one vote and a `DUPLICATE_VOTE`. Two wallets each get one vote. |
| A synced passkey on a second device | Integration + E2E | A Mac and an iPhone that share one synced passkey (simulated by copying the virtual authenticator's credential) show as two devices of one wallet with one passkey. The iPhone joins with one tap on **Add this device**, the Mac names it without a reload, a passkey from another wallet gets `WALLET_MISMATCH` and leaves the link usable, and a plain sign-in from a new device also adds it to the list. |
| A second device joins the wallet | Integration + E2E | After a fingerprint check the first device gets a one-use, five-minute link. The new device, with its own sensor, joins the same wallet, shows two devices, signs in on its own, and the two share one vote. A used, expired, replaced, or unknown link is refused, and a failed attempt does not spend it. |
| Create signs in an existing wallet | Integration + E2E | The authenticator refuses a second passkey and Wallet signs the person in, from a browser that remembers the wallet and from one that does not. No second user is created. |
| Operator reset | Integration | Reset rotates both poll IDs, invalidates old requests, keeps wallets, and lets a wallet vote again. A wallet or visitor cannot reset. |
| Database upgrade | Migration | Wallets, credentials, votes, and consumed codes survive. Passes, enrollments, and roster rows are gone. A backup exists and foreign keys check clean. Existing votes are counted into the tallies. Migration `005` adds device records and maps old `PASS_*` codes, keeping the counts. Migration `004` rebuilds the credential and challenge tables with foreign keys off, checks them before it commits, and keeps every wallet, passkey, and consumed code. |
| Cleanup | Integration | Expired sessions, challenges, links, requests, and codes go after a day. Recent ones, wallets, passkeys, devices, votes, and sessions that a ballot refers to stay. A backlog of 12,000 rows is cleared, and other work runs between batches. |
| Phone on HTTPS | Manual | Create a wallet on a real phone, then vote from a computer using the phone's passkey. Run a keyboard-only path on the computer. |

The boot checklist is `npm run typecheck`, `npm test`, `npm run build`, one real-device passkey smoke test, and `npm run test:e2e`.

## Limits and future work

The prototype is a centralized service. A wallet proves possession of an unlocked device and nothing about who holds it. Many devices mean many wallets, and no proof ties a wallet to a person, so a determined actor can cast many votes. There are no anonymous ballots, no coercion resistance, and no zero-knowledge proofs. Passkeys that sync move with their owner's cloud account, and the account recovery of that provider decides who regains one. A lost device loses its wallet. Production voting would need election-specific independent review, ballot secrecy, verifiable tallying, accessibility testing, and a different governance model.

Ways to raise the bar without bringing back a gatekeeper, each needing its own evaluation:

- **Attestation with an allowlist.** Accept only authenticators whose attested AAGUID the FIDO Metadata Service lists with a biometric user-verification method. This blocks software authenticators but excludes passkeys that return no attestation.
- **Registration cost.** Per-IP creation limits, proof of work, or a device-integrity signal (Play Integrity, App Attest) before a wallet can vote.
- **Federated uniqueness.** Let independent issuers vouch for a wallet, and keep the issuer optional per poll.
- **Personhood credentials and selective disclosure.** Research on privacy-preserving personhood proofs. [Adler et al., *Personhood credentials*](https://arxiv.org/abs/2408.07892)

## References

- Passkey ceremonies, RP IDs, user verification, and authenticator metadata. [W3C WebAuthn Level 3](https://www.w3.org/TR/webauthn-3/), [SimpleWebAuthn server](https://simplewebauthn.dev/docs/packages/server/), [SimpleWebAuthn browser](https://simplewebauthn.dev/docs/packages/browser/)
- Hybrid (QR) passkeys and synced credentials. [FIDO Alliance passkeys](https://fidoalliance.org/passkeys/)
- Session, CSRF, authentication, and application security. [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/)
- Storage behavior and choice of library. [SQLite transactions](https://www.sqlite.org/lang_transaction.html), [SQLite foreign keys](https://www.sqlite.org/foreignkeys.html), [better-sqlite3](https://github.com/WiseLibs/better-sqlite3)
