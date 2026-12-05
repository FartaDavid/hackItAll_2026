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
})
