import { localOrigin, routes } from '@origin/shared'
import type { AppName, ErrorCode, RouteId, RouteOutput, SessionView } from '@origin/shared'
import type { Transport } from './index.js'

// Development fixtures that follow the live contract. Each site keeps its own state in its tab, so a flow that crosses
// sites (a vote, a device joining) is a preview of each screen, not an end-to-end run. Use live mode for that.

const csrfToken = 'A'.repeat(43)
const sharedMockState = 'B'.repeat(42) + 'A'
const sharedMockCode = 'C'.repeat(42) + 'A'
const linkCode = 'A'.repeat(22)
const challengeOptions = { challenge: csrfToken, rpId: 'wallet.localhost', timeout: 120000, userVerification: 'required' } as const
const creation: RouteOutput<'registerOptions'>['optionsJSON'] = {
  challenge: csrfToken, rp: { id: 'wallet.localhost', name: 'ORIGIN Wallet' },
  user: { id: csrfToken, name: 'origin-guest', displayName: 'ORIGIN participant' },
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }], timeout: 120000, attestation: 'none',
  authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
}
// The addresses the build was given, so mock redirects work on any port, like the live ones do.
const origin = (app: AppName) => {
  const configured = app === 'wallet' ? import.meta.env?.VITE_WALLET_ORIGIN : import.meta.env?.VITE_DEMOCRACY_ORIGIN
  return typeof configured === 'string' && configured ? configured : localOrigin(app)
}
const question = 'Should autonomous artificial intelligence systems have the same voting rights as biological humans?'
const mockTime = 1796486400
const callback = `${origin('democracy')}/verify/callback`

type Poll = RouteOutput<'polls'>['polls'][number]
const options = (prefix: string, votes: [number, number, number]) => (['yes', 'no', 'abstain'] as const)
  .map((key, index) => ({ id: `${prefix}_${key}`, key, label: key[0].toUpperCase() + key.slice(1), votes: votes[index] }))
const poll = (id: string, mode: Poll['mode'], votes: [number, number, number]): Poll => {
  const total = votes.reduce((sum, count) => sum + count, 0)
  return {
    id, mode, question, voted: false, options: options(id, votes), attempted: total, accepted: total, rejected: 0,
    sources: { visitor: 0, synthetic: 0, wallet: mode === 'protected' ? total : 0 },
  }
}
const round = (id: string, votes: [number, number, number]): RouteOutput<'polls'> =>
  ({ id, demoEnabled: true, polls: [poll(`${id}_open`, 'unprotected', [0, 0, 0]), poll(`${id}_protected`, 'protected', votes)] as RouteOutput<'polls'>['polls'] })

type Wallet = RouteOutput<'walletProfile'>
const newWallet = (time: number, label = 'Mac · Chrome'): Wallet => ({
  createdAt: time, devices: 1, link: null,
  passkeys: [{ createdAt: time, provider: 'Apple Passwords', synced: true, usedOn: [{ label, lastSeenAt: time }] }],
})

const fixtures: { [K in RouteId]: RouteOutput<K> } = {
  session: { principal: 'anonymous', csrfToken },
  logout: undefined,
  adminLogin: { principal: 'admin', csrfToken },
  registerOptions: { challengeId: 'ch_1', optionsJSON: creation },
  registerVerify: { principal: 'wallet', csrfToken },
  loginOptions: { challengeId: 'ch_2', optionsJSON: challengeOptions },
  loginVerify: { principal: 'wallet', csrfToken },
  walletProfile: newWallet(mockTime),
  linkOptions: { challengeId: 'ch_4', optionsJSON: { ...challengeOptions, allowCredentials: [{ id: 'AQ', type: 'public-key' }] } },
  linkCreate: { url: `${origin('wallet')}/link#code=${linkCode}`, expiresAt: mockTime + 300 },
  linkCancel: undefined,
  linkPreview: { createdAt: mockTime, devices: ['Mac · Chrome'], expiresAt: mockTime + 300 },
  joinOptions: { challengeId: 'ch_5', optionsJSON: creation },
  joinVerify: { principal: 'wallet', csrfToken },
  joinExistingOptions: { challengeId: 'ch_6', optionsJSON: { ...challengeOptions, allowCredentials: [{ id: 'AQ', type: 'public-key' }] } },
  joinWithExisting: { principal: 'wallet', csrfToken },
  createVerification: { requestId: 'vr_1', state: sharedMockState, redirectUrl: `${origin('wallet')}/verify#request=vr_1` },
  verificationRequest: {
    requestId: 'vr_1', site: 'ORIGIN Democracy', siteOrigin: origin('democracy'),
    question, optionLabel: 'Yes', expiresAt: mockTime + 180, previousChoice: null,
  },
  declineVerification: { redirectUrl: `${callback}#state=${sharedMockState}&outcome=declined` },
  verificationOptions: { challengeId: 'ch_3', optionsJSON: { ...challengeOptions, allowCredentials: [{ id: 'AQ', type: 'public-key' }] } },
  authorizeVerification: { redirectUrl: `${callback}#code=${sharedMockCode}&state=${sharedMockState}` },
  completeVote: { status: 'accepted', reason: null },
  verificationResult: { status: 'accepted', reason: null },
  polls: round('round_1', [0, 1, 0]),
  reset: { roundId: 'round_2' },
}

export type MockScenario = 'default' | 'duplicate'

export function validateMockFixtures() {
  for (const key of Object.keys(fixtures) as RouteId[]) routes[key].output.parse(fixtures[key])
}

type StoredVerification = {
  requestId: string
  optionId: string
  optionLabel: string
  status: RouteOutput<'verificationResult'>['status']
  reason: RouteOutput<'verificationResult'>['reason']
}

type MockState = {
  session: SessionView
  seq: number
  wallet: Wallet | null
  // The wallet's own vote in the current poll, so the consent screen can show "you already voted".
  walletVote: string | null
  round: RouteOutput<'polls'>
  verifications: Record<string, StoredVerification>
  protectedVotedInRound: boolean
}

const nowUnix = () => Math.floor(Date.now() / 1000)

function createInitialState(scenario: MockScenario): MockState {
  return {
    session: { ...fixtures.session }, seq: 10, wallet: null, walletVote: null, round: round('round_1', [0, 1, 0]),
    verifications: {}, protectedVotedInRound: scenario === 'duplicate',
  }
}

const storageKey = (app: AppName) => `origin_mock_v2_${app}`

function canUseStorage() {
  try {
    return typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined'
  } catch {
    return false
  }
}

export function resetBrowserMockState(app: AppName) {
  if (canUseStorage()) window.sessionStorage.removeItem(storageKey(app))
}

export function createMockTransport(scenario: MockScenario = 'default', settings: { persist?: boolean } = {}): Transport {
  const persist = settings.persist ?? false
  let memoryState = createInitialState(scenario)

  const readState = (app: AppName): MockState => {
    if (!persist || !canUseStorage()) return memoryState
    const raw = window.sessionStorage.getItem(storageKey(app))
    if (raw) {
      try {
        return JSON.parse(raw) as MockState
      } catch {
        // Fall through to a fresh state
      }
    }
    const fresh = createInitialState(scenario)
    window.sessionStorage.setItem(storageKey(app), JSON.stringify(fresh))
    return fresh
  }

  const writeState = (app: AppName, state: MockState) => {
    memoryState = state
    if (persist && canUseStorage()) window.sessionStorage.setItem(storageKey(app), JSON.stringify(state))
  }

  const error = (code: ErrorCode, status: number, message = 'Fixture response for this development scenario.') =>
    Response.json({ error: { code, message, requestId: 'fixture' } }, { status })

  return async ({ app, key, url, init }) => {
    const state = readState(app)
    const now = nowUnix()
    const status = routes[key].statuses[0]
    const path = new URL(url, 'http://localhost').pathname
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
    const signedIn = state.session.principal === 'wallet' && state.wallet
    const save = <T>(response: T) => {
      writeState(app, state)
      return response
    }

    switch (key) {
      case 'session':
        return Response.json(state.session)

      case 'logout':
        state.session = { principal: 'anonymous', csrfToken }
        return save(new Response(null, { status }))

      case 'adminLogin': {
        const username = String(body.username ?? '')
        if (username === 'bad-user' || String(body.password ?? '') === 'wrong-password-test') {
          return error('BAD_LOGIN', 401, 'Invalid username or password.')
        }
        state.session = { principal: username.includes('operator') ? 'operator' : 'admin', csrfToken }
        return save(Response.json(state.session))
      }

      case 'registerVerify':
        state.session = { principal: 'wallet', csrfToken }
        state.wallet = newWallet(now)
        return save(Response.json(state.session, { status }))

      case 'loginVerify':
        state.session = { principal: 'wallet', csrfToken }
        state.wallet ??= newWallet(now)
        return save(Response.json(state.session))

      case 'walletProfile':
        if (!signedIn) return error('SESSION_REQUIRED', 401, 'Sign in again.')
        return Response.json(state.wallet)

      case 'linkCreate':
        if (!signedIn) return error('SESSION_REQUIRED', 401, 'Sign in again.')
        if (state.wallet!.passkeys.length >= 8) return error('DEVICE_LIMIT', 409, 'A wallet can hold at most 8 passkeys.')
        state.wallet!.link = { expiresAt: now + 300, status: 'open', joinedDevice: null }
        return save(Response.json({ url: `${origin('wallet')}/link#code=${linkCode}`, expiresAt: now + 300 }, { status }))

      case 'linkCancel':
        if (state.wallet?.link) state.wallet.link.status = 'closed'
        return save(new Response(null, { status }))

      case 'linkPreview':
        return Response.json({ createdAt: state.wallet?.createdAt ?? mockTime, devices: ['Mac · Chrome'], expiresAt: now + 300 })

      case 'joinVerify':
      case 'joinWithExisting': {
        const wallet = state.wallet ?? newWallet(now)
        if (key === 'joinVerify') {
          wallet.passkeys.push({ createdAt: now, provider: null, synced: false, usedOn: [{ label: 'iPhone · Safari', lastSeenAt: now }] })
        } else {
          wallet.passkeys[0].usedOn.unshift({ label: 'iPhone · Safari', lastSeenAt: now })
        }
        wallet.devices = wallet.passkeys.reduce((sum, passkey) => sum + Math.max(1, passkey.usedOn.length), 0)
        if (wallet.link) wallet.link = { ...wallet.link, status: 'joined', joinedDevice: 'iPhone · Safari' }
        state.wallet = wallet
        state.session = { principal: 'wallet', csrfToken }
        return save(Response.json(state.session, { status }))
      }

      case 'polls':
        state.round.polls[1].voted = state.protectedVotedInRound
        return save(Response.json(state.round))

      case 'createVerification': {
        const protectedPoll = state.round.polls[1]
        if (body.pollId !== protectedPoll.id) return error('POLL_CLOSED', 409, 'This voting round has closed.')
        const option = protectedPoll.options.find(item => item.id === body.optionId)
        if (!option) return error('OPTION_INVALID', 400, 'Option not found on this poll.')
        if (state.protectedVotedInRound) return error('DUPLICATE_VOTE', 409, 'This browser already voted in the current poll.')
        const requestId = `vr_${option.key}_${++state.seq}`
        state.verifications[requestId] = { requestId, optionId: option.id, optionLabel: option.label, status: 'pending', reason: null }
        return save(Response.json({
          requestId, state: sharedMockState, redirectUrl: `${origin('wallet')}/verify#request=${requestId}`,
        }, { status }))
      }

      case 'verificationRequest': {
        const requestId = path.match(/\/verifications\/([^/]+)$/)?.[1] ?? 'vr_1'
        const optionLabel = requestId.startsWith('vr_no_') ? 'No' : requestId.startsWith('vr_abstain_') ? 'Abstain' : 'Yes'
        return Response.json({
          requestId, site: 'ORIGIN Democracy', siteOrigin: origin('democracy'), question, optionLabel,
          expiresAt: now + 180, previousChoice: state.walletVote,
        })
      }

      case 'verificationOptions':
        if (state.walletVote) return error('DUPLICATE_VOTE', 409, 'This wallet has already voted in the current poll.')
        return Response.json(fixtures.verificationOptions)

      case 'authorizeVerification': {
        if (state.walletVote) return error('DUPLICATE_VOTE', 409, 'This wallet has already voted in the current poll.')
        const requestId = path.match(/\/verifications\/([^/]+)\/authorize$/)?.[1] ?? ''
        state.walletVote = requestId.startsWith('vr_no_') ? 'No' : requestId.startsWith('vr_abstain_') ? 'Abstain' : 'Yes'
        return save(Response.json({ redirectUrl: `${callback}#code=${sharedMockCode}&state=${sharedMockState}` }))
      }

      case 'declineVerification':
        return Response.json({ redirectUrl: `${callback}#state=${sharedMockState}&outcome=declined` })

      case 'completeVote': {
        if (!body.code) return error('AUTHORIZATION_REQUIRED', 401, 'Missing authorization grant.')
        if (body.state !== sharedMockState) return error('STATE_MISMATCH', 400, 'Verification state did not match.')
        const pending = Object.values(state.verifications).reverse().find(item => item.status === 'pending')
        const protectedPoll = state.round.polls[1]
        if (state.protectedVotedInRound) {
          if (pending) Object.assign(pending, { status: 'rejected', reason: 'DUPLICATE_VOTE' })
          protectedPoll.attempted += 1
          protectedPoll.rejected += 1
          return save(error('DUPLICATE_VOTE', 409, 'This wallet has already voted in the current poll.'))
        }
        const target = protectedPoll.options.find(item => item.id === pending?.optionId) ?? protectedPoll.options[0]
        target.votes += 1
        protectedPoll.attempted += 1
        protectedPoll.accepted += 1
        protectedPoll.sources.wallet += 1
        state.protectedVotedInRound = true
        if (pending) Object.assign(pending, { status: 'accepted', reason: null })
        return save(Response.json({ status: 'accepted', reason: null }, { status }))
      }

      case 'verificationResult': {
        if (scenario === 'duplicate') return Response.json({ status: 'rejected', reason: 'DUPLICATE_VOTE' })
        const requestId = path.match(/\/verifications\/([^/]+)\/result$/)?.[1]
        const record = requestId ? state.verifications[requestId] : undefined
        if (!record) return Response.json(fixtures.verificationResult)
        // In mock mode Wallet's decline cannot reach this tab's state, so the callback's read stands in for it.
        if (record.status === 'pending') record.status = 'declined'
        return save(Response.json({ status: record.status, reason: record.reason }))
      }

      case 'reset': {
        if (state.session.principal !== 'admin' && state.session.principal !== 'operator') {
          return error('FORBIDDEN', 403, 'This session cannot perform that action.')
        }
        if (body.roundId !== state.round.id) return error('POLL_CLOSED', 409, 'This round has already been closed.')
        state.round = round(`round_${++state.seq}`, [0, 0, 0])
        state.verifications = {}
        state.protectedVotedInRound = false
        state.walletVote = null
        return save(Response.json({ roundId: state.round.id }, { status }))
      }

      default:
        return Response.json(fixtures[key], { status })
    }
  }
}
