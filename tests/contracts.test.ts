import { describe, expect, it } from 'vitest'
import { createApiClient } from '@origin/api-client'
import { createMockTransport, validateMockFixtures } from '@origin/api-client/mock'
import { routes } from '@origin/shared'

describe('shared API', () => {
  it('validates every mock response against the live contract', () => {
    expect(validateMockFixtures).not.toThrow()
  })

  it('normalizes URL inputs and rejects an unexpected ballot field', () => {
    expect(routes.enrollments.input.parse({})).toEqual({ query: { status: 'pending' } })
    expect(routes.audit.input.parse({ query: {} })).toEqual({ query: { limit: '20' } })
    expect(routes.completeVote.input.safeParse({ body: { optionId: 'opt_1' } }).success).toBe(false)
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
      client.request('createVerification', { body: { pollId: 'poll_protected', optionId: 'opt_no' } }),
      client.request('visitVote', { body: { pollId: 'poll_open', optionId: 'opt_no', submissionId: 'sample_1' } }),
    ])
    expect(count).toBe(1)
    await expect(client.logout()).resolves.toBeUndefined()
    await expect(client.request('walletStatus', {})).rejects.toThrow('different app')
  })

  it('returns typed fixture errors and terminal states', async () => {
    const client = createApiClient('democracy', createMockTransport('duplicate'))
    await expect(client.request('completeVote', { body: {} }))
      .rejects.toMatchObject({ code: 'AUTHORIZATION_REQUIRED', status: 401 })
    await expect(client.request('verificationResult', { params: { requestId: 'vr_1' } }))
      .resolves.toEqual({ status: 'rejected', reason: 'DUPLICATE_VOTE' })
    const wallet = createApiClient('wallet', createMockTransport('revoked'))
    await expect(wallet.request('walletStatus', {})).resolves.toMatchObject({ status: 'revoked' })
  })

  it('supports interactive stateful Authority enrollment, pass issuance, and revocation in mock mode', async () => {
    const authority = createApiClient('authority', createMockTransport('pending'))
    await expect(authority.request('adminLogin', {
      body: { username: 'demo-admin', password: 'origin-demo-2080' },
    })).resolves.toMatchObject({ principal: 'admin' })

    const resolved = await authority.request('resolveEnrollment', { body: { token: 'A'.repeat(22) } })
    expect(resolved.status).toBe('pending')

    // Seat JURY-01 is pre-issued in mock state
    await expect(authority.request('decideEnrollment', {
      params: { enrollmentId: resolved.id },
      body: { token: 'A'.repeat(22), decision: 'approve', seatCode: 'JURY-01', presenceConfirmed: true },
    })).rejects.toMatchObject({ code: 'DUPLICATE_ENROLLMENT', status: 409 })

    const approved = await authority.request('decideEnrollment', {
      params: { enrollmentId: resolved.id },
      body: { token: 'A'.repeat(22), decision: 'approve', seatCode: 'JURY-03', presenceConfirmed: true },
    })
    expect(approved.enrollment.status).toBe('approved')
    expect(approved.passId).toBeTruthy()

    const passes = await authority.request('passes', {})
    expect(passes.items.some(p => p.id === approved.passId && p.seatCode === 'JURY-03' && p.status === 'valid')).toBe(true)

    // No seat is needed: the mock assigns one, like the live server.
    const second = await authority.request('resolveEnrollment', { body: { token: 'B'.repeat(21) + 'A' } })
    const seatless = await authority.request('decideEnrollment', {
      params: { enrollmentId: second.id },
      body: { token: 'B'.repeat(21) + 'A', decision: 'approve', presenceConfirmed: true },
    })
    expect(seatless.passId).toBeTruthy()

    const revoked = await authority.request('revokePass', {
      params: { passId: approved.passId! },
      body: { reason: 'holder_request' },
    })
    expect(revoked).toEqual({ id: approved.passId, status: 'revoked' })

    const audit = await authority.request('audit', { query: { limit: '10' } })
    expect(audit.items[0].event).toBe('pass.revoked')
  })

  it('supports interactive Democracy voting, duplicate detection, and round reset in mock mode', async () => {
    const democracy = createApiClient('democracy', createMockTransport('pending'))
    const before = await democracy.request('polls', {})
    const openBefore = before.polls[0].options[1].votes

    await democracy.request('visitVote', {
      body: { pollId: before.polls[0].id, optionId: before.polls[0].options[1].id, submissionId: 'sub_1' },
    })
    const afterOpen = await democracy.request('polls', {})
    expect(afterOpen.polls[0].options[1].votes).toBe(openBefore + 1)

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
