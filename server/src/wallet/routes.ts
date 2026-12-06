import { createHash, randomBytes } from 'node:crypto'
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import { deviceLabel, otherAuthenticatorLabel, providerName } from '@origin/shared'
import type { Router } from 'express'
import { ApiError } from '../platform/errors.js'
import type { Context, RouterTools } from '../platform/http.js'
import { pollIsOpen, requirePendingRequest, sessionIsLive } from '../platform/requests.js'
import type { RequestRow } from '../platform/requests.js'
import { previousChoice } from '../platform/votes.js'
import { newId, newSecret32, sha256 } from '../platform/util.js'

const challengeLifetime = 120
const codeLifetime = 60
// Chrome refuses to create a passkey when excludeCredentials holds more than about 22 entries, and it reports the
// refusal as a cancelled prompt. Stay well below that. This list is a best effort to recognize a returning person.
const excludeLimit = 12
// A link is a bearer secret that adds a device to a wallet, so it is short-lived and works once.
const linkLifetime = 5 * 60
const maxPasskeys = 8
const transportNames = new Set(['ble', 'hybrid', 'internal', 'nfc', 'usb'])
const noProvider = '00000000-0000-0000-0000-000000000000'

type Purpose = 'register' | 'login' | 'authorize' | 'confirm' | 'link'
type ChallengeRow = {
  id: string
  session_id: string
  purpose: Purpose
  challenge: string
  registration_handle: Buffer | null
  request_id: string | null
  credential_id: string | null
  link_id: string | null
  expires_at: number
}
type CredentialRow = {
  id: string
  user_id: string
  public_key: Buffer
  counter: number
  transports_json: string
  device_type: 'singleDevice' | 'multiDevice' | null
  backed_up: number | null
  aaguid: string | null
  created_at: number
  webauthn_user_handle: Buffer
}
type LinkRow = { id: string; user_id: string; expires_at: number; consumed_at: number | null }
type NewPasskey = Awaited<ReturnType<typeof verifyNewPasskey>>
type AssertionResponse = Parameters<typeof verifyAuthenticationResponse>[0]['response']

const parseTransports = (json: string) =>
  (JSON.parse(json) as string[]).filter((name): name is 'ble' | 'hybrid' | 'internal' | 'nfc' | 'usb' => transportNames.has(name))
const webauthnFailed = () => new ApiError('WEBAUTHN_FAILED', 'The passkey check could not be completed. Start again.')
const deviceLimit = () => new ApiError('DEVICE_LIMIT', `A wallet can hold at most ${maxPasskeys} passkeys.`)

// The challenge is stored with the same clock reading its expiry was computed from, so it can never be born expired.
function storeChallenge(ctx: Context, purpose: Purpose, challenge: string, time: number, expiresAt: number, extra: {
  registrationHandle?: Buffer; requestId?: string; credentialId?: string; linkId?: string
} = {}) {
  const id = newId()
  ctx.db.prepare(`
    INSERT INTO webauthn_challenges (id, session_id, purpose, challenge, registration_handle, request_id, credential_id, link_id, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, ctx.session!.id, purpose, challenge, extra.registrationHandle ?? null, extra.requestId ?? null, extra.credentialId ?? null,
    extra.linkId ?? null, time, expiresAt)
  return id
}

// A challenge is claimed once, before any cryptographic check. A failed ceremony cannot be retried.
function claimChallenge(ctx: Context, challengeId: string, purpose: Purpose, requestId?: string): ChallengeRow {
  return ctx.db.transaction(() => {
    const time = ctx.now()
    const row = ctx.db.prepare('SELECT * FROM webauthn_challenges WHERE id = ?').get(challengeId) as
      (ChallengeRow & { claimed_at: number | null }) | undefined
    if (!row || row.session_id !== ctx.session!.id || row.purpose !== purpose || (requestId !== undefined && row.request_id !== requestId)) {
      throw webauthnFailed()
    }
    if (row.claimed_at !== null) throw new ApiError('CHALLENGE_USED', 'This passkey prompt was already used. Start again.')
    if (row.expires_at <= time) throw new ApiError('CHALLENGE_EXPIRED', 'This passkey prompt expired. Start again.')
    const claimed = ctx.db.prepare('UPDATE webauthn_challenges SET claimed_at = ? WHERE id = ? AND claimed_at IS NULL').run(time, row.id)
    if (!claimed.changes) throw new ApiError('CHALLENGE_USED', 'This passkey prompt was already used. Start again.')
    return row
  }).immediate()
}

const credentialQuery = 'SELECT c.*, u.webauthn_user_handle FROM webauthn_credentials c JOIN users u ON u.id = c.user_id'
const findCredential = (ctx: Context, id: string) =>
  ctx.db.prepare(`${credentialQuery} WHERE c.id = ?`).get(id) as CredentialRow | undefined
const credentialsOf = (ctx: Context, userId: string) =>
  ctx.db.prepare(`${credentialQuery} WHERE c.user_id = ? ORDER BY c.created_at, c.rowid`).all(userId) as CredentialRow[]
const passkeyCount = (ctx: Context, userId: string) =>
  (ctx.db.prepare('SELECT COUNT(*) AS count FROM webauthn_credentials WHERE user_id = ?').get(userId) as { count: number }).count

// Every passkey of the signed-in wallet.
function walletCredentials(ctx: Context) {
  const credentials = credentialsOf(ctx, ctx.session!.userId!)
  if (!credentials.length) throw new ApiError('SESSION_REQUIRED', 'Sign in again.')
  return credentials
}

// The passkey that signed a response, if it belongs to the signed-in wallet. Any passkey of the wallet may sign.
function ownCredential(ctx: Context, id: string) {
  const credential = findCredential(ctx, id)
  if (!credential || credential.user_id !== ctx.session!.userId) throw webauthnFailed()
  return credential
}

const allowed = (credentials: { id: string; transports_json: string }[]) =>
  credentials.map(row => ({ id: row.id, transports: parseTransports(row.transports_json) }))

// The same name on every device of a wallet, so a passkey picker shows one account.
const accountName = (handle: Buffer) => `origin-${createHash('sha256').update(handle).digest('hex').slice(0, 8)}`

// The device a passkey just proved itself on, named for its owner ("iPhone · Safari"). When the passkey is on
// another authenticator (a phone over the QR code, a security key), that authenticator is the device, not the
// browser. The browser reports which; the name is for display only and never used for a security decision.
function deviceOf(ctx: Context, attachment: string | undefined) {
  return attachment === 'cross-platform' ? otherAuthenticatorLabel : deviceLabel(ctx.req.get('User-Agent'))
}

// Remembers that a passkey was just used on a device. Called only after the passkey proved itself.
function recordDevice(ctx: Context, credentialId: string, time: number, attachment: string | undefined) {
  ctx.db.prepare(`
    INSERT INTO credential_devices (credential_id, label, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(credential_id, label) DO UPDATE SET last_seen_at = MAX(last_seen_at, excluded.last_seen_at)
  `).run(credentialId, deviceOf(ctx, attachment), time, time)
}

// Checks a new passkey with user verification required. Used when a wallet is created and when a device joins one.
async function verifyNewPasskey(ctx: Context, response: Parameters<typeof verifyRegistrationResponse>[0]['response'], expectedChallenge: string) {
  try {
    const verification = await verifyRegistrationResponse({
      response, expectedChallenge,
      expectedOrigin: ctx.config.webauthn.origin, expectedRPID: ctx.config.webauthn.rpId, requireUserVerification: true,
    })
    if (!verification.verified) throw webauthnFailed()
    const { credential, credentialDeviceType, credentialBackedUp, aaguid } = verification.registrationInfo
    return {
      credential, deviceType: credentialDeviceType, backedUp: credentialBackedUp,
      aaguid: aaguid && aaguid !== noProvider ? aaguid.toLowerCase() : null,
    }
  } catch {
    throw webauthnFailed()
  }
}

function insertCredential(ctx: Context, userId: string, passkey: NewPasskey, time: number, attachment: string | undefined) {
  const { credential } = passkey
  ctx.db.prepare(`
    INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, device_type, backed_up, aaguid, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(credential.id, userId, Buffer.from(credential.publicKey), credential.counter, JSON.stringify(credential.transports ?? []),
    passkey.deviceType, passkey.backedUp ? 1 : 0, passkey.aaguid, time)
  recordDevice(ctx, credential.id, time, attachment)
}

// A link that can still be used. Unknown and used links look the same, so a code cannot be probed.
function openLink(ctx: Context, code: string, time = ctx.now()): LinkRow {
  const link = ctx.db.prepare('SELECT id, user_id, expires_at, consumed_at FROM device_links WHERE code_hash = ?')
    .get(sha256(Buffer.from(code, 'base64url'))) as LinkRow | undefined
  if (!link || link.consumed_at !== null) throw new ApiError('LINK_INVALID', 'This link is not valid. Ask for a new one on your other device.')
  if (link.expires_at <= time) throw new ApiError('LINK_EXPIRED', 'This link expired. Ask for a new one on your other device.')
  return link
}

// Spends a link inside the caller's transaction and notes which device used it.
function spendLink(ctx: Context, code: string, time: number, attachment: string | undefined) {
  const link = openLink(ctx, code, time)
  const spent = ctx.db.prepare(`
    UPDATE device_links SET consumed_at = ?, joined_label = ? WHERE id = ? AND consumed_at IS NULL AND expires_at > ?
  `).run(time, deviceOf(ctx, attachment), link.id, time)
  if (!spent.changes) throw new ApiError('LINK_INVALID', 'This link was already used or replaced.')
  return link
}

async function verifyAssertion(ctx: Context, challenge: string, credential: CredentialRow, proof: AssertionResponse, requireHandle: boolean) {
  const handle = proof.response.userHandle
  if ((requireHandle && !handle) || (handle && handle !== credential.webauthn_user_handle.toString('base64url'))) throw webauthnFailed()
  try {
    const verification = await verifyAuthenticationResponse({
      response: proof, expectedChallenge: challenge, expectedOrigin: ctx.config.webauthn.origin,
      expectedRPID: ctx.config.webauthn.rpId, requireUserVerification: true,
      credential: {
        id: credential.id, publicKey: new Uint8Array(credential.public_key), counter: credential.counter,
        transports: parseTransports(credential.transports_json),
      },
    })
    if (!verification.verified) throw webauthnFailed()
    return verification.authenticationInfo.newCounter
  } catch {
    throw webauthnFailed()
  }
}

function advanceCounter(ctx: Context, credential: CredentialRow, newCounter: number) {
  // Compare-and-set from the verified snapshot. A concurrent change requires a fresh ceremony.
  const updated = ctx.db.prepare('UPDATE webauthn_credentials SET counter = ? WHERE id = ? AND counter = ?')
    .run(newCounter, credential.id, credential.counter)
  if (!updated.changes) throw webauthnFailed()
}

// A sign-in: the passkey says which wallet it belongs to, and the user handle must agree when it is sent. A plain
// sign-in is discoverable and must send it.
async function verifySignIn(ctx: Context, challengeId: string, proof: AssertionResponse, purpose: 'login' | 'link' = 'login') {
  const challenge = claimChallenge(ctx, challengeId, purpose)
  const credential = findCredential(ctx, proof.id)
  if (!credential) throw webauthnFailed()
  const newCounter = await verifyAssertion(ctx, challenge.challenge, credential, proof, purpose === 'login')
  return { challenge, credential, newCounter }
}

export function mountWalletRoutes(router: Router, tools: RouterTools) {
  tools.register(router, 'wallet', 'registerOptions', async (input, ctx) => {
    const handle = randomBytes(32)
    // Ask the authenticator to refuse if it already holds a wallet passkey. The IDs this browser remembers are passed
    // through as sent, so the answer does not reveal which of them exist. The newest wallets fill the rest.
    const newest = ctx.db.prepare('SELECT id, transports_json FROM webauthn_credentials ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(excludeLimit) as { id: string; transports_json: string }[]
    const remembered = input.body.known.map(id => ({ id, transports_json: '[]' }))
    const excluded = [...new Map([...remembered, ...newest].map(row => [row.id, row])).values()].slice(0, excludeLimit)
    const time = ctx.now()
    const options = await generateRegistrationOptions({
      rpName: ctx.config.webauthn.rpName, rpID: ctx.config.webauthn.rpId,
      userName: accountName(handle), userDisplayName: 'ORIGIN participant', userID: handle,
      challenge: randomBytes(32), attestationType: 'none', timeout: challengeLifetime * 1000,
      excludeCredentials: allowed(excluded),
      // A passkey the authenticator unlocks with a fingerprint, face, or screen lock, stored on the authenticator.
      // `localDevice` asks for the built-in platform authenticator. `remoteDevice` asks for a nearby phone or tablet.
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      preferredAuthenticatorType: input.body.method === 'phone' ? 'remoteDevice' : 'localDevice',
    })
    const challengeId = storeChallenge(ctx, 'register', options.challenge, time, time + challengeLifetime, { registrationHandle: handle })
    return { body: { challengeId, optionsJSON: options as never } }
  })

  tools.register(router, 'wallet', 'registerVerify', async (input, ctx) => {
    const challenge = claimChallenge(ctx, input.body.challengeId, 'register')
    const passkey = await verifyNewPasskey(ctx, input.body.response, challenge.challenge)
    const rotated = ctx.db.transaction(() => {
      if (findCredential(ctx, passkey.credential.id)) throw new ApiError('CREDENTIAL_EXISTS', 'This passkey is already registered.')
      const userId = newId()
      const time = ctx.now()
      ctx.db.prepare('INSERT INTO users (id, holder_sub, webauthn_user_handle, created_at) VALUES (?, ?, ?, ?)')
        .run(userId, `holder_${newId()}`, challenge.registration_handle, time)
      insertCredential(ctx, userId, passkey, time, input.body.response.authenticatorAttachment)
      return ctx.sessions.rotate('wallet', ctx.session!, { userId })
    }).immediate()
    ctx.sessions.setCookie('wallet', ctx.res, rotated.token)
    return { status: 201, body: rotated.view }
  })

  tools.register(router, 'wallet', 'loginOptions', async (_input, ctx) => {
    const time = ctx.now()
    const options = await generateAuthenticationOptions({
      rpID: ctx.config.webauthn.rpId, userVerification: 'required', challenge: randomBytes(32), timeout: challengeLifetime * 1000,
    })
    const challengeId = storeChallenge(ctx, 'login', options.challenge, time, time + challengeLifetime)
    return { body: { challengeId, optionsJSON: options as never } }
  })

  tools.register(router, 'wallet', 'loginVerify', async (input, ctx) => {
    const { credential, newCounter } = await verifySignIn(ctx, input.body.challengeId, input.body.response)
    const rotated = ctx.db.transaction(() => {
      advanceCounter(ctx, credential, newCounter)
      recordDevice(ctx, credential.id, ctx.now(), input.body.response.authenticatorAttachment)
      return ctx.sessions.rotate('wallet', ctx.session!, { userId: credential.user_id })
    }).immediate()
    ctx.sessions.setCookie('wallet', ctx.res, rotated.token)
    return { body: rotated.view }
  })

  tools.register(router, 'wallet', 'walletProfile', (_input, ctx) => {
    const credentials = walletCredentials(ctx)
    const usedOn = ctx.db.prepare(`
      SELECT credential_id, label, last_seen_at FROM credential_devices
      WHERE credential_id IN (SELECT id FROM webauthn_credentials WHERE user_id = ?) ORDER BY last_seen_at DESC
    `).all(ctx.session!.userId) as { credential_id: string; label: string; last_seen_at: number }[]
    const passkeys = credentials.map(credential => ({
      createdAt: credential.created_at,
      provider: providerName(credential.aaguid),
      synced: credential.device_type === null ? null : credential.device_type === 'multiDevice',
      usedOn: usedOn.filter(row => row.credential_id === credential.id).slice(0, 32)
        .map(row => ({ label: row.label, lastSeenAt: row.last_seen_at })),
    }))
    // Two passkeys used from the same kind of browser are still two devices, so count per passkey.
    const devices = passkeys.reduce((sum, passkey) => sum + Math.max(1, passkey.usedOn.length), 0)
    // Only this session's own newest link, so another device of the wallet making or cancelling a link is never
    // mistaken for a device joining here.
    const link = ctx.db.prepare(`
      SELECT expires_at, consumed_at, joined_label FROM device_links WHERE user_id = ? AND created_session_id = ?
      ORDER BY created_at DESC, rowid DESC LIMIT 1
    `).get(ctx.session!.userId, ctx.session!.id) as { expires_at: number; consumed_at: number | null; joined_label: string | null } | undefined
    const time = ctx.now()
    return { body: {
      createdAt: credentials[0].created_at, passkeys, devices,
      link: link ? {
        expiresAt: link.expires_at,
        status: link.consumed_at === null ? (link.expires_at > time ? 'open' as const : 'expired' as const)
          : link.joined_label ? 'joined' as const : 'closed' as const,
        joinedDevice: link.joined_label,
      } : null,
    } }
  })

  // Step one of adding a device: the signed-in device proves, with a fresh fingerprint check, that the person is there.
  tools.register(router, 'wallet', 'linkOptions', async (_input, ctx) => {
    const credentials = walletCredentials(ctx)
    const time = ctx.now()
    const options = await generateAuthenticationOptions({
      rpID: ctx.config.webauthn.rpId, userVerification: 'required', challenge: randomBytes(32), timeout: challengeLifetime * 1000,
      allowCredentials: allowed(credentials),
    })
    const challengeId = storeChallenge(ctx, 'confirm', options.challenge, time, time + challengeLifetime)
    return { body: { challengeId, optionsJSON: options as never } }
  })

  // Step two: after that check, hand out a link that works once, for five minutes. A newer link replaces an older one.
  tools.register(router, 'wallet', 'linkCreate', async (input, ctx) => {
    const challenge = claimChallenge(ctx, input.body.challengeId, 'confirm')
    const credential = ownCredential(ctx, input.body.response.id)
    const newCounter = await verifyAssertion(ctx, challenge.challenge, credential, input.body.response, false)
    const code = randomBytes(16).toString('base64url')
    const expiresAt = ctx.db.transaction(() => {
      const time = ctx.now()
      advanceCounter(ctx, credential, newCounter)
      recordDevice(ctx, credential.id, time, input.body.response.authenticatorAttachment)
      if (passkeyCount(ctx, credential.user_id) >= maxPasskeys) throw deviceLimit()
      ctx.db.prepare('UPDATE device_links SET consumed_at = ? WHERE user_id = ? AND consumed_at IS NULL').run(time, credential.user_id)
      ctx.db.prepare('INSERT INTO device_links (id, user_id, code_hash, created_at, expires_at, created_session_id) VALUES (?, ?, ?, ?, ?, ?)')
        .run(newId(), credential.user_id, sha256(Buffer.from(code, 'base64url')), time, time + linkLifetime, ctx.session!.id)
      return time + linkLifetime
    }).immediate()
    return { status: 201, body: { url: `${ctx.config.origins.wallet}/link#code=${code}`, expiresAt } }
  })

  // Closes the link this session made. A link another device of the wallet is showing stays open.
  tools.register(router, 'wallet', 'linkCancel', (_input, ctx) => {
    ctx.db.prepare('UPDATE device_links SET consumed_at = ? WHERE user_id = ? AND created_session_id = ? AND consumed_at IS NULL')
      .run(ctx.now(), ctx.session!.userId, ctx.session!.id)
    return { status: 204, body: undefined }
  })

  // The new device reads whose wallet it is about to join, so a person can tell a link from someone else apart.
  tools.register(router, 'wallet', 'linkPreview', (input, ctx) => {
    const link = openLink(ctx, input.body.code)
    const wallet = ctx.db.prepare('SELECT created_at FROM users WHERE id = ?').get(link.user_id) as { created_at: number }
    const labels = ctx.db.prepare(`
      SELECT label FROM credential_devices WHERE credential_id IN (SELECT id FROM webauthn_credentials WHERE user_id = ?)
      GROUP BY label ORDER BY MAX(last_seen_at) DESC LIMIT 32
    `).all(link.user_id) as { label: string }[]
    return { body: { createdAt: wallet.created_at, devices: labels.map(row => row.label), expiresAt: link.expires_at } }
  })

  // The new device. It has no session yet, so the link is the only thing that ties it to a wallet.
  tools.register(router, 'wallet', 'joinOptions', async (input, ctx) => {
    const time = ctx.now()
    const link = openLink(ctx, input.body.code, time)
    const devices = credentialsOf(ctx, link.user_id)
    if (devices.length >= maxPasskeys) throw deviceLimit()
    const handle = devices[0].webauthn_user_handle
    const options = await generateRegistrationOptions({
      rpName: ctx.config.webauthn.rpName, rpID: ctx.config.webauthn.rpId,
      userName: accountName(handle), userDisplayName: 'ORIGIN participant', userID: new Uint8Array(handle),
      challenge: randomBytes(32), attestationType: 'none', timeout: challengeLifetime * 1000,
      // A device that already holds a passkey of the wallet is refused, so the page can join it with that passkey.
      excludeCredentials: allowed(devices),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      preferredAuthenticatorType: input.body.method === 'phone' ? 'remoteDevice' : 'localDevice',
    })
    const expiresAt = Math.min(time + challengeLifetime, link.expires_at)
    if (expiresAt <= time) throw new ApiError('LINK_EXPIRED', 'This link expired. Ask for a new one on your other device.')
    const challengeId = storeChallenge(ctx, 'link', options.challenge, time, expiresAt, { linkId: link.id })
    return { body: { challengeId, optionsJSON: options as never } }
  })

  tools.register(router, 'wallet', 'joinVerify', async (input, ctx) => {
    const challenge = claimChallenge(ctx, input.body.challengeId, 'link')
    const passkey = await verifyNewPasskey(ctx, input.body.response, challenge.challenge)
    const rotated = ctx.db.transaction(() => {
      const time = ctx.now()
      // The code is spent only now, after the passkey checked out, so a failed attempt can be retried.
      if (openLink(ctx, input.body.code, time).id !== challenge.link_id) throw webauthnFailed()
      if (findCredential(ctx, passkey.credential.id)) throw new ApiError('CREDENTIAL_EXISTS', 'This passkey is already registered.')
      const attachment = input.body.response.authenticatorAttachment
      const link = spendLink(ctx, input.body.code, time, attachment)
      if (passkeyCount(ctx, link.user_id) >= maxPasskeys) throw deviceLimit()
      insertCredential(ctx, link.user_id, passkey, time, attachment)
      return ctx.sessions.rotate('wallet', ctx.session!, { userId: link.user_id })
    }).immediate()
    ctx.sessions.setCookie('wallet', ctx.res, rotated.token)
    return { status: 201, body: rotated.view }
  })

  tools.register(router, 'wallet', 'joinExistingOptions', async (input, ctx) => {
    const time = ctx.now()
    const link = openLink(ctx, input.body.code, time)
    const options = await generateAuthenticationOptions({
      rpID: ctx.config.webauthn.rpId, userVerification: 'required', challenge: randomBytes(32), timeout: challengeLifetime * 1000,
      allowCredentials: allowed(credentialsOf(ctx, link.user_id)),
    })
    const expiresAt = Math.min(time + challengeLifetime, link.expires_at)
    if (expiresAt <= time) throw new ApiError('LINK_EXPIRED', 'This link expired. Ask for a new one on your other device.')
    const challengeId = storeChallenge(ctx, 'link', options.challenge, time, expiresAt, { linkId: link.id })
    return { body: { challengeId, optionsJSON: options as never } }
  })

  // The passkey provider already synced this wallet's passkey to the new device (Apple Passwords, Google Password
  // Manager), so the device cannot make a second one. It signs in with the synced passkey instead, the link is spent,
  // and the wallet now lists this device.
  tools.register(router, 'wallet', 'joinWithExisting', async (input, ctx) => {
    const { challenge, credential, newCounter } = await verifySignIn(ctx, input.body.challengeId, input.body.response, 'link')
    const rotated = ctx.db.transaction(() => {
      const time = ctx.now()
      const link = openLink(ctx, input.body.code, time)
      if (link.id !== challenge.link_id) throw webauthnFailed()
      if (link.user_id !== credential.user_id) {
        throw new ApiError('WALLET_MISMATCH', 'This device already has a different wallet. Sign in to that one, or remove its passkey first.')
      }
      const attachment = input.body.response.authenticatorAttachment
      spendLink(ctx, input.body.code, time, attachment)
      advanceCounter(ctx, credential, newCounter)
      recordDevice(ctx, credential.id, time, attachment)
      return ctx.sessions.rotate('wallet', ctx.session!, { userId: credential.user_id })
    }).immediate()
    ctx.sessions.setCookie('wallet', ctx.res, rotated.token)
    return { status: 201, body: rotated.view }
  })

  tools.register(router, 'wallet', 'verificationRequest', (input, ctx) => {
    const request = requirePendingRequest(ctx.db, input.params.requestId, ctx.now())
    const action = ctx.db.prepare(`
      SELECT p.question, o.label FROM polls p JOIN poll_options o ON o.poll_id = p.id WHERE p.id = ? AND o.id = ?
    `).get(request.poll_id, request.option_id) as { question: string; label: string }
    return { body: {
      requestId: request.id, site: 'ORIGIN Democracy', siteOrigin: ctx.config.origins.democracy,
      question: action.question, optionLabel: action.label, expiresAt: request.expires_at,
      previousChoice: previousChoice(ctx.db, ctx.config.voterKey, request.poll_id, ctx.session!.userId!),
    } }
  })

  tools.register(router, 'wallet', 'declineVerification', (input, ctx) => {
    const time = ctx.now()
    const request = requirePendingRequest(ctx.db, input.params.requestId, time)
    const declined = ctx.db.prepare(`
      UPDATE verification_requests SET status = 'declined', resolved_at = ? WHERE id = ? AND status = 'pending' AND expires_at > ?
    `).run(time, request.id, time)
    if (!declined.changes) throw new ApiError('REQUEST_CLOSED', 'This verification request is no longer open.')
    return { body: { redirectUrl: `${ctx.config.democracyCallback}#state=${request.state}&outcome=declined` } }
  })

  tools.register(router, 'wallet', 'verificationOptions', async (input, ctx) => {
    const time = ctx.now()
    const request = requirePendingRequest(ctx.db, input.params.requestId, time)
    // Do not ask for a fingerprint that cannot produce a vote.
    if (previousChoice(ctx.db, ctx.config.voterKey, request.poll_id, ctx.session!.userId!)) {
      throw new ApiError('DUPLICATE_VOTE', 'This wallet has already voted in the current poll.')
    }
    const expiresAt = Math.min(time + challengeLifetime, request.expires_at)
    if (expiresAt <= time) throw new ApiError('REQUEST_EXPIRED', 'This verification request has expired.')
    const options = await generateAuthenticationOptions({
      rpID: ctx.config.webauthn.rpId, userVerification: 'required', challenge: randomBytes(32),
      timeout: (expiresAt - time) * 1000, allowCredentials: allowed(walletCredentials(ctx)),
    })
    const challengeId = storeChallenge(ctx, 'authorize', options.challenge, time, expiresAt, { requestId: request.id })
    return { body: { challengeId, optionsJSON: options as never } }
  })

  tools.register(router, 'wallet', 'authorizeVerification', async (input, ctx) => {
    const { requestId } = input.params
    const challenge = claimChallenge(ctx, input.body.challengeId, 'authorize', requestId)
    requirePendingRequest(ctx.db, requestId, ctx.now())
    // Any passkey of the wallet can confirm the vote.
    const credential = ownCredential(ctx, input.body.response.id)
    const newCounter = await verifyAssertion(ctx, challenge.challenge, credential, input.body.response, false)

    const code = newSecret32()
    const request = ctx.db.transaction(() => {
      const time = ctx.now()
      const current = requirePendingRequestForWrite(ctx, requestId, time)
      if (!pollIsOpen(ctx.db, current.poll_id)) throw new ApiError('POLL_CLOSED', 'This voting round has closed.')
      if (previousChoice(ctx.db, ctx.config.voterKey, current.poll_id, credential.user_id)) {
        throw new ApiError('DUPLICATE_VOTE', 'This wallet has already voted in the current poll.')
      }
      advanceCounter(ctx, credential, newCounter)
      recordDevice(ctx, credential.id, time, input.body.response.authenticatorAttachment)
      ctx.db.prepare(`
        INSERT INTO authorization_codes (request_id, code_hash, user_id, credential_id, issued_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(current.id, sha256(Buffer.from(code, 'base64url')), credential.user_id, credential.id, time,
        Math.min(time + codeLifetime, current.expires_at))
      const authorized = ctx.db.prepare("UPDATE verification_requests SET status = 'authorized' WHERE id = ? AND status = 'pending'").run(current.id)
      if (!authorized.changes) throw new ApiError('REQUEST_CLOSED', 'This verification request is no longer open.')
      return current
    }).immediate()
    return { body: { redirectUrl: `${ctx.config.democracyCallback}#code=${code}&state=${request.state}` } }
  })
}

// Same checks as requirePendingRequest, without writing so that the surrounding transaction decides the outcome.
function requirePendingRequestForWrite(ctx: Context, requestId: string, time: number) {
  const row = ctx.db.prepare('SELECT * FROM verification_requests WHERE id = ?').get(requestId) as RequestRow | undefined
  if (!row) throw new ApiError('NOT_FOUND', 'Verification request not found.')
  if (row.status === 'expired' || (row.status === 'pending' && row.expires_at <= time)) {
    throw new ApiError('REQUEST_EXPIRED', 'This verification request has expired.')
  }
  if (row.status !== 'pending' || !sessionIsLive(ctx.db, row.democracy_session_id, time)) {
    throw new ApiError('REQUEST_CLOSED', 'This verification request is no longer open.')
  }
  return row
}
