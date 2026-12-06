import { siteOrigin } from '@origin/ui'
import { createApiClient } from '@origin/api-client'

export const isMock = import.meta.env.DEV && import.meta.env.VITE_API_MODE === 'mock'

const mockModule = isMock ? await import('@origin/api-client/mock') : null

export const api = createApiClient(
  'wallet',
  mockModule ? mockModule.createMockTransport('default', { persist: true }) : undefined,
)

export function resetWalletMock() {
  mockModule?.resetBrowserMockState('wallet')
}

export const ecosystemLinks = [
  { label: 'Wallet', href: siteOrigin('wallet'), current: true },
  { label: 'Democracy', href: siteOrigin('democracy') },
]

const PENDING_REQUEST_KEY = 'origin_wallet_pending_request_v1'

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
  clearPendingRequestId()
}

const KNOWN_KEY = 'origin_wallet_known_v1'

// Credential IDs are public identifiers, not secrets. Remembering them lets "Create" notice a wallet this browser
// already has and sign in instead. The list is small because browsers limit how many IDs they accept.
export function knownCredentials(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KNOWN_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string').slice(0, 4) : []
  } catch {
    return []
  }
}

export function rememberCredential(id: string) {
  try {
    const next = [id, ...knownCredentials().filter(known => known !== id)].slice(0, 4)
    window.localStorage.setItem(KNOWN_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage unavailability
  }
}
