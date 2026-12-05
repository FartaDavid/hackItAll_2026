import { createApiClient } from '@origin/api-client'
import { localOrigin } from '@origin/shared'

export const isMock = import.meta.env.DEV && import.meta.env.VITE_API_MODE === 'mock'

const mockModule = isMock ? await import('@origin/api-client/mock') : null

export const api = createApiClient(
  'democracy',
  mockModule ? mockModule.createMockTransport('pending', { persist: true }) : undefined,
)

export function resetDemocracyMock() {
  mockModule?.resetBrowserMockState('democracy')
}

export const ecosystemLinks = [
  { label: 'Authority', href: localOrigin('authority') },
  { label: 'Wallet', href: localOrigin('wallet') },
  { label: 'Democracy', href: localOrigin('democracy'), current: true },
]

export type PendingVote = {
  requestId: string
  state: string
  pollId: string
  optionLabel: string
}

const PENDING_VOTE_KEY = 'origin_democracy_pending_vote_v1'

export function savePendingVote(pending: PendingVote) {
  try {
    window.sessionStorage.setItem(PENDING_VOTE_KEY, JSON.stringify(pending))
  } catch {
    // Ignore storage unavailability
  }
}

export function readPendingVote(): PendingVote | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_VOTE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingVote>
    if (
      typeof parsed.requestId === 'string' &&
      typeof parsed.state === 'string' &&
      typeof parsed.pollId === 'string' &&
      typeof parsed.optionLabel === 'string'
    ) {
      return parsed as PendingVote
    }
    return null
  } catch {
    return null
  }
}

export function clearPendingVote() {
  try {
    window.sessionStorage.removeItem(PENDING_VOTE_KEY)
  } catch {
    // Ignore storage unavailability
  }
}
