import { siteOrigin } from '@origin/ui'
import { createApiClient } from '@origin/api-client'

export const isMock = import.meta.env.DEV && import.meta.env.VITE_API_MODE === 'mock'

const mockModule = isMock ? await import('@origin/api-client/mock') : null

export const api = createApiClient(
  'democracy',
  mockModule ? mockModule.createMockTransport('default', { persist: true }) : undefined,
)

export function resetDemocracyMock() {
  mockModule?.resetBrowserMockState('democracy')
}

export const ecosystemLinks = [
  { label: 'Wallet', href: siteOrigin('wallet') },
  { label: 'Democracy', href: siteOrigin('democracy'), current: true },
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

const VOTED_KEY = 'origin_democracy_voted_v1'

// The server also tells the page when this browser session voted. This marker covers a session that expired,
// so the button stays off in the same browser. Poll IDs change on reset, which clears it.
export function hasVotedLocally(pollId: string): boolean {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(VOTED_KEY) ?? '[]')
    return Array.isArray(parsed) && parsed.includes(pollId)
  } catch {
    return false
  }
}

export function markVotedLocally(pollId: string) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(VOTED_KEY) ?? '[]')
    const known = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
    window.localStorage.setItem(VOTED_KEY, JSON.stringify([pollId, ...known.filter(id => id !== pollId)].slice(0, 20)))
  } catch {
    // Ignore storage unavailability
  }
}

export function forgetLocalVotes() {
  try {
    window.localStorage.removeItem(VOTED_KEY)
  } catch {
    // Ignore storage unavailability
  }
}
