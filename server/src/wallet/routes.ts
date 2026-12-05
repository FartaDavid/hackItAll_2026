import { randomBytes } from 'node:crypto'
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import type { Router } from 'express'
import { assertPassActive, findPassByUser, readValidHumanPass } from '../authority/passes.js'
import { ApiError } from '../platform/errors.js'
import type { Context, RouterTools } from '../platform/http.js'
import { pollIsOpen, requirePendingRequest, sessionIsLive } from '../platform/requests.js'
import { newId, newSecret32, sha256 } from '../platform/util.js'

const challengeLifetime = 120
const codeLifetime = 60
const transportNames = new Set(['ble', 'hybrid', 'internal', 'nfc', 'usb'])

type ChallengeRow = {
  id: string
  session_id: string
  purpose: 'register' | 'login' | 'authorize'
  challenge: string
  registration_handle: Buffer | null
  request_id: string | null
  credential_id: string | null
  expires_at: number
}
type CredentialRow = {
  id: string
  user_id: string
  public_key: Buffer
  counter: number
  transports_json: string
  webauthn_user_handle: Buffer
}

const parseTransports = (json: string) =>
  (JSON.parse(json) as string[]).filter((name): name is 'ble' | 'hybrid' | 'internal' | 'nfc' | 'usb' => transportNames.has(name))

function storeChallenge(ctx: Context, purpose: ChallengeRow['purpose'], challenge: string, expiresAt: number, extra: {
  registrationHandle?: Buffer; requestId?: string; credentialId?: string
} = {}) {
  const id = newId()
  const time = ctx.now()
  ctx.db.prepare(`
    INSERT INTO webauthn_challenges (id, session_id, purpose, challenge, registration_handle, request_id, credential_id, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, ctx.session!.id, purpose, challenge, extra.registrationHandle ?? null, extra.requestId ?? null, extra.credentialId ?? null, time, expiresAt)
  return id
}

// A challenge is claimed once, before any cryptographic check. A failed ceremony cannot be retried.
function claimChallenge(ctx: Context, challengeId: string, purpose: ChallengeRow['purpose'], requestId?: string): ChallengeRow {
  return ctx.db.transaction(() => {
    const time = ctx.now()
    const row = ctx.db.prepare('SELECT * FROM webauthn_challenges WHERE id = ?').get(challengeId) as
      (ChallengeRow & { claimed_at: number | null }) | undefined
    if (!row || row.session_id !== ctx.session!.id || row.purpose !== purpose || (requestId !== undefined && row.request_id !== requestId)) {
      throw new ApiError('WEBAUTHN_FAILED', 'The passkey check could not be completed. Start again.')
    }
    if (row.claimed_at !== null) throw new ApiError('CHALLENGE_USED', 'This passkey prompt was already used. Start again.')
    if (row.expires_at <= time) throw new ApiError('CHALLENGE_EXPIRED', 'This passkey prompt expired. Start again.')
    const claimed = ctx.db.prepare('UPDATE webauthn_challenges SET claimed_at = ? WHERE id = ? AND claimed_at IS NULL').run(time, row.id)
    if (!claimed.changes) throw new ApiError('CHALLENGE_USED', 'This passkey prompt was already used. Start again.')
    return row
  }).immediate()
}

const webauthnFailed = () => new ApiError('WEBAUTHN_FAILED', 'The passkey check could not be completed. Start again.')
const findCredential = (ctx: Context, id: string) => ctx.db.prepare(`
  SELECT c.*, u.webauthn_user_handle FROM webauthn_credentials c JOIN users u ON u.id = c.user_id WHERE c.id = ?
`).get(id) as CredentialRow | undefined

async function verifyAssertion(ctx: Context, challenge: string, credential: CredentialRow,
  proof: Parameters<typeof verifyAuthenticationResponse>[0]['response'], requireHandle: boolean) {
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

export function mountWalletRoutes(router: Router, tools: RouterTools) {
  tools.register(router, 'wallet', 'registerOptions', async (_input, ctx) => {
    const handle = randomBytes(32)
    const options = await generateRegistrationOptions({
      rpName: ctx.config.webauthn.rpName, rpID: ctx.config.webauthn.rpId,
      userName: `origin-${randomBytes(4).toString('hex')}`, userDisplayName: 'ORIGIN participant', userID: handle,
      challenge: randomBytes(32), attestationType: 'none', timeout: challengeLifetime * 1000,
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    })
    const challengeId = storeChallenge(ctx, 'register', options.challenge, ctx.now() + challengeLifetime, { registrationHandle: handle })
    return { body: { challengeId, optionsJSON: options as never } }
  })

  tools.register(router, 'wallet', 'registerVerify', async (input, ctx) => {
    const challenge = claimChallenge(ctx, input.body.challengeId, 'register')
    let credential
    try {
      const verification = await verifyRegistrationResponse({
        response: input.body.response, expectedChallenge: challenge.challenge,
        expectedOrigin: ctx.config.webauthn.origin, expectedRPID: ctx.config.webauthn.rpId, requireUserVerification: true,
      })
      if (!verification.verified) throw webauthnFailed()
      credential = verification.registrationInfo.credential
    } catch {
      throw webauthnFailed()
    }
    const rotated = ctx.db.transaction(() => {
      if (findCredential(ctx, credential.id)) throw new ApiError('CREDENTIAL_EXISTS', 'This passkey is already registered.')
      const userId = newId()
      const time = ctx.now()
      ctx.db.prepare('INSERT INTO users (id, holder_sub, webauthn_user_handle, created_at) VALUES (?, ?, ?, ?)')
        .run(userId, `holder_${newId()}`, challenge.registration_handle, time)
      ctx.db.prepare(`
        INSERT INTO webauthn_credentials (id, user_id, public_key, counter, transports_json, created_at) VALUES (?, ?, ?, ?, ?, ?)
      `).run(credential.id, userId, Buffer.from(credential.publicKey), credential.counter, JSON.stringify(credential.transports ?? []), time)
      return ctx.sessions.rotate('wallet', ctx.session!, { userId })
    }).immediate()
    ctx.sessions.setCookie('wallet', ctx.res, rotated.token)
    return { status: 201, body: rotated.view }
  })

  tools.register(router, 'wallet', 'loginOptions', async (_input, ctx) => {
    const options = await generateAuthenticationOptions({
      rpID: ctx.config.webauthn.rpId, userVerification: 'required', challenge: randomBytes(32), timeout: challengeLifetime * 1000,
    })
    const challengeId = storeChallenge(ctx, 'login', options.challenge, ctx.now() + challengeLifetime)
    return { body: { challengeId, optionsJSON: options as never } }
  })

  tools.register(router, 'wallet', 'loginVerify', async (input, ctx) => {
    const challenge = claimChallenge(ctx, input.body.challengeId, 'login')
    const credential = findCredential(ctx, input.body.response.id)
    if (!credential) throw webauthnFailed()
    const newCounter = await verifyAssertion(ctx, challenge.challenge, credential, input.body.response, true)
    const rotated = ctx.db.transaction(() => {
      advanceCounter(ctx, credential, newCounter)
      return ctx.sessions.rotate('wallet', ctx.session!, { userId: credential.user_id })
    }).immediate()
    ctx.sessions.setCookie('wallet', ctx.res, rotated.token)
    return { body: rotated.view }
  })

  tools.register(router, 'wallet', 'verificationRequest', (input, ctx) => {
    const request = requirePendingRequest(ctx.db, input.params.requestId, ctx.now())
    const action = ctx.db.prepare(`
      SELECT p.question, o.label FROM polls p JOIN poll_options o ON o.poll_id = p.id WHERE p.id = ? AND o.id = ?
    `).get(request.poll_id, request.option_id) as { question: string; label: string }
    return { body: {
      requestId: request.id, site: 'ORIGIN Democracy', siteOrigin: ctx.config.origins.democracy,
      question: action.question, optionLabel: action.label, expiresAt: request.expires_at,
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
    const request = requirePendingRequest(ctx.db, input.params.requestId, ctx.now())
    const pass = await readValidHumanPass(ctx, ctx.session!.userId!)
    const time = ctx.now()
    const expiresAt = Math.min(time + challengeLifetime, request.expires_at)
    const credential = findCredential(ctx, pass.credential_id)!
    const options = await generateAuthenticationOptions({
      rpID: ctx.config.webauthn.rpId, userVerification: 'required', challenge: randomBytes(32),
      timeout: Math.max(1, expiresAt - time) * 1000,
      allowCredentials: [{ id: credential.id, transports: parseTransports(credential.transports_json) }],
    })
    const challengeId = storeChallenge(ctx, 'authorize', options.challenge, expiresAt, { requestId: request.id, credentialId: credential.id })
    return { body: { challengeId, optionsJSON: options as never } }
  })

  tools.register(router, 'wallet', 'authorizeVerification', async (input, ctx) => {
    const { requestId } = input.params
    const challenge = claimChallenge(ctx, input.body.challengeId, 'authorize', requestId)
    requirePendingRequest(ctx.db, requestId, ctx.now())
    const userId = ctx.session!.userId!
    const pass = await readValidHumanPass(ctx, userId)
    const credential = findCredential(ctx, pass.credential_id)!
    if (challenge.credential_id !== credential.id || input.body.response.id !== credential.id) throw webauthnFailed()
    const newCounter = await verifyAssertion(ctx, challenge.challenge, credential, input.body.response, false)

    const code = newSecret32()
    const request = ctx.db.transaction(() => {
      const time = ctx.now()
      const current = requirePendingRequestForWrite(ctx, requestId, time)
      if (!pollIsOpen(ctx.db, current.poll_id)) throw new ApiError('POLL_CLOSED', 'This voting round has closed.')
      const livePass = findPassByUser(ctx.db, userId)
      assertPassActive(livePass, time)
      if (livePass.id !== pass.id || livePass.credential_id !== credential.id) throw new ApiError('PASS_INVALID', 'Your ORIGIN Human Pass could not be verified.')
      advanceCounter(ctx, credential, newCounter)
      ctx.db.prepare(`
        INSERT INTO authorization_codes (request_id, code_hash, pass_id, issued_at, expires_at) VALUES (?, ?, ?, ?, ?)
      `).run(current.id, sha256(Buffer.from(code, 'base64url')), pass.id, time, Math.min(time + codeLifetime, current.expires_at))
      const authorized = ctx.db.prepare("UPDATE verification_requests SET status = 'authorized' WHERE id = ? AND status = 'pending'").run(current.id)
      if (!authorized.changes) throw new ApiError('REQUEST_CLOSED', 'This verification request is no longer open.')
      return current
    }).immediate()
    return { body: { redirectUrl: `${ctx.config.democracyCallback}#code=${code}&state=${request.state}` } }
  })
}

// Same checks as requirePendingRequest, without writing so that the surrounding transaction decides the outcome.
function requirePendingRequestForWrite(ctx: Context, requestId: string, time: number) {
  const row = ctx.db.prepare('SELECT * FROM verification_requests WHERE id = ?').get(requestId) as
    import('../platform/requests.js').RequestRow | undefined
  if (!row) throw new ApiError('NOT_FOUND', 'Verification request not found.')
  if (row.status === 'expired' || (row.status === 'pending' && row.expires_at <= time)) {
    throw new ApiError('REQUEST_EXPIRED', 'This verification request has expired.')
  }
  if (row.status !== 'pending' || !sessionIsLive(ctx.db, row.democracy_session_id, time)) {
    throw new ApiError('REQUEST_CLOSED', 'This verification request is no longer open.')
  }
  return row
}
