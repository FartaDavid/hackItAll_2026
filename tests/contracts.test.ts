import { describe, expect, it } from 'vitest'
import { createApiClient } from '@origin/api-client'
import { createMockTransport, validateMockFixtures } from '@origin/api-client/mock'
import { routes } from '@origin/shared'

describe('shared API', () => {
  it('validates every mock response against the live contract', () => {
    expect(validateMockFixtures).not.toThrow()
  })

  it('rejects an unexpected ballot field and defaults the passkey method to this device', () => {
    expect(routes.completeVote.input.safeParse({ body: { optionId: 'opt_1' } }).success).toBe(false)
    expect(routes.registerOptions.input.parse({ body: {} })).toEqual({ body: { method: 'device', known: [] } })
    expect(routes.registerOptions.input.parse({ body: { method: 'phone' } })).toEqual({ body: { method: 'phone', known: [] } })
    expect(routes.registerOptions.input.safeParse({ body: { method: 'usb' } }).success).toBe(false)
  })

  it('has no Authority, enrollment or Human Pass in the contract', () => {
    expect(Object.keys(routes).filter(key => /enroll|pass|roster|stats|audit/i.test(key))).toEqual([])
    expect(Object.values(routes).flatMap(route => route.apps as readonly string[])).not.toContain('authority')
    expect(JSON.stringify(Object.values(routes).map(route => route.errors))).not.toMatch(/PASS_|ENROLLMENT_/)
  })

  it('bootstraps once for concurrent actions and sends authenticated POST headers', async () => {
    let count = 0
    const mock = createMockTransport()
    const client = createApiClient('democracy', request => {
      if (request.key === 'session') count++
      if (request.init.method === 'POST') {
        expect(new Headers(request.init.headers).get('X-CSRF-Token')).toMatch(/^[A-Za-z0-9_-]{43}$/)
        expect(request.init.credentials).toBe('same-origin')
      }
      return mock(request)
    })
    await Promise.all([
      client.request('createVerification', { body: { pollId: 'round_1_protected', optionId: 'round_1_protected_no' } }),
      client.request('polls', {}),
    ])
    expect(count).toBe(1)
    await expect(client.logout()).resolves.toBeUndefined()
    await expect(client.request('walletProfile', {})).rejects.toThrow('different app')
  })

  it('returns typed fixture errors and terminal states', async () => {
    const client = createApiClient('democracy', createMockTransport('duplicate'))
    await expect(client.request('completeVote', { body: {} }))
      .rejects.toMatchObject({ code: 'AUTHORIZATION_REQUIRED', status: 401 })
    await expect(client.request('verificationResult', { params: { requestId: 'vr_1' } }))
      .resolves.toEqual({ status: 'rejected', reason: 'DUPLICATE_VOTE' })
    // Like the live server, a signed-out browser cannot read a wallet.
    const wallet = createApiClient('wallet', createMockTransport())
    await expect(wallet.request('walletProfile', {})).rejects.toMatchObject({ code: 'SESSION_REQUIRED' })
  })

  it('tells the app when the server stops accepting its session, so the screen can catch up', async () => {
    const wallet = createApiClient('wallet', createMockTransport())
    const lost: string[] = []
    const stop = wallet.onSessionLost(code => lost.push(code))
    await expect(wallet.request('walletProfile', {})).rejects.toBeTruthy()
    expect(lost).toEqual(['SESSION_REQUIRED'])
    stop()
    await expect(wallet.request('walletProfile', {})).rejects.toBeTruthy()
    expect(lost).toHaveLength(1)
  })

  it('treats a whole IPv6 /64 as one visitor for rate limits', async () => {
    const { clientKey } = await import('../server/src/platform/rate-limit.js')
    expect(clientKey('2001:db8:abcd:12:1::5')).toBe(clientKey('2001:db8:abcd:12:ffff::1'))
    expect(clientKey('2001:db8:abcd:12::1')).toBe('2001:db8:abcd:12::/64')
    expect(clientKey('2001:db8:abcd:13::1')).not.toBe(clientKey('2001:db8:abcd:12::1'))
    expect(clientKey('::ffff:203.0.113.7')).toBe('203.0.113.7')
    expect(clientKey('203.0.113.7')).toBe('203.0.113.7')
    expect(clientKey(undefined)).toBe('unknown')
  })

  it('creates a wallet in mock mode with either passkey method', async () => {
    const wallet = createApiClient('wallet', createMockTransport())
    for (const method of ['device', 'phone'] as const) {
      const options = await wallet.request('registerOptions', { body: { method } })
      expect(options.optionsJSON.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' })
    }
    await expect(wallet.request('registerVerify', {
      body: {
        challengeId: 'ch_1',
        response: { id: 'AQ', rawId: 'AQ', type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: 'AQ', attestationObject: 'AQ' } },
      },
    })).resolves.toMatchObject({ principal: 'wallet' })
    await expect(wallet.request('walletProfile', {})).resolves.toMatchObject({ devices: 1, passkeys: [{ synced: true }] })
  })

  it('adds a device to a wallet in mock mode', async () => {
    const wallet = createApiClient('wallet', createMockTransport())
    const proof = { id: 'AQ', rawId: 'AQ', type: 'public-key' as const, clientExtensionResults: {}, response: { clientDataJSON: 'AQ', attestationObject: 'AQ' } }
    await wallet.request('registerVerify', { body: { challengeId: 'ch_1', response: proof } })
    const confirm = await wallet.request('linkOptions', { body: {} })
    const link = await wallet.request('linkCreate', {
      body: {
        challengeId: confirm.challengeId,
        response: { id: 'AQ', rawId: 'AQ', type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: 'AQ', authenticatorData: 'AQ', signature: 'AQ' } },
      },
    })
    const code = new URLSearchParams(new URL(link.url).hash.slice(1)).get('code')!
    const joining = await wallet.request('joinOptions', { body: { code } })
    await wallet.request('joinVerify', { body: { code, challengeId: joining.challengeId, response: proof } })
    const profile = await wallet.request('walletProfile', {})
    expect(profile.passkeys).toHaveLength(2)
    expect(profile.devices).toBe(2)
    expect(profile.link).toMatchObject({ status: 'joined', joinedDevice: 'iPhone · Safari' })
  })

  it('supports interactive Democracy voting, duplicate detection, and round reset in mock mode', async () => {
    const democracy = createApiClient('democracy', createMockTransport())
    const before = await democracy.request('polls', {})

    const vr = await democracy.request('createVerification', {
      body: { pollId: before.polls[1].id, optionId: before.polls[1].options[0].id },
    })
    const receipt = await democracy.request('completeVote', {
      body: { code: 'C'.repeat(42) + 'A', state: vr.state },
    })
    expect(receipt).toEqual({ status: 'accepted', reason: null })

    // Second protected ballot in same round rejects with DUPLICATE_VOTE
    await expect(democracy.request('completeVote', {
      body: { code: 'C'.repeat(42) + 'A', state: vr.state },
    })).rejects.toMatchObject({ code: 'DUPLICATE_VOTE', status: 409 })

    // Operator reset rotates round and clears counts
    await democracy.request('adminLogin', { body: { username: 'demo-operator', password: 'origin-demo-2080' } })
    const reset = await democracy.request('reset', { body: { roundId: before.id, confirm: true } })
    expect(reset.roundId).not.toBe(before.id)
    const afterReset = await democracy.request('polls', {})
    expect(afterReset.id).toBe(reset.roundId)
    expect(afterReset.polls[0].accepted).toBe(0)
    expect(afterReset.polls[1].accepted).toBe(0)
  })
})
