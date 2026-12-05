import { createApiClient } from '@origin/api-client'
import { localOrigin } from '@origin/shared'
import type { MockScenario } from '@origin/api-client/mock'

export const isMock = import.meta.env.DEV && import.meta.env.VITE_API_MODE === 'mock'

const mockModule = isMock ? await import('@origin/api-client/mock') : null

export const api = createApiClient(
  'wallet',
  mockModule ? mockModule.createMockTransport('approved', { persist: true }) : undefined,
)

export function setWalletMockScenario(scenario: MockScenario) {
  mockModule?.setBrowserMockWalletScenario(scenario)
}

export function resetWalletMock() {
  mockModule?.resetBrowserMockState('wallet')
}

export const ecosystemLinks = [
  { label: 'Authority', href: localOrigin('authority') },
  { label: 'Wallet', href: localOrigin('wallet'), current: true },
  { label: 'Democracy', href: localOrigin('democracy') },
]

const ENROLLMENT_TOKEN_KEY = 'origin_wallet_enrollment_token_v1'
const PENDING_REQUEST_KEY = 'origin_wallet_pending_request_v1'

export function saveEnrollmentToken(enrollmentId: string, token: string) {
  try {
    window.sessionStorage.setItem(ENROLLMENT_TOKEN_KEY, JSON.stringify({ enrollmentId, token }))
  } catch {
    // Ignore storage unavailability
  }
}

export function readEnrollmentToken(enrollmentId: string): string | null {
  try {
    const raw = window.sessionStorage.getItem(ENROLLMENT_TOKEN_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { enrollmentId?: string; token?: string }
    if (parsed.enrollmentId === enrollmentId && typeof parsed.token === 'string') {
      return parsed.token
    }
    return null
  } catch {
    return null
  }
}

export function clearEnrollmentToken() {
  try {
    window.sessionStorage.removeItem(ENROLLMENT_TOKEN_KEY)
  } catch {
    // Ignore storage unavailability
  }
}

export function savePendingRequestId(requestId: string) {
  try {
    window.sessionStorage.setItem(PENDING_REQUEST_KEY, requestId)
  } catch {
    // Ignore storage unavailability
  }
}

export function readPendingRequestId(): string | null {
  try {
    return window.sessionStorage.getItem(PENDING_REQUEST_KEY)
  } catch {
    return null
  }
}

export function clearPendingRequestId() {
  try {
    window.sessionStorage.removeItem(PENDING_REQUEST_KEY)
  } catch {
    // Ignore storage unavailability
  }
}

export function clearAllWalletTabStorage() {
  clearEnrollmentToken()
  clearPendingRequestId()
}
