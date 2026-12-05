import { createApiClient } from '@origin/api-client'
import { localOrigin } from '@origin/shared'

export const isMock = import.meta.env.DEV && import.meta.env.VITE_API_MODE === 'mock'

const mockModule = isMock ? await import('@origin/api-client/mock') : null

export const api = createApiClient(
  'authority',
  mockModule ? mockModule.createMockTransport('pending', { persist: true }) : undefined,
)

export function resetAuthorityMock() {
  mockModule?.resetBrowserMockState('authority')
}

export const ecosystemLinks = [
  { label: 'Authority', href: localOrigin('authority'), current: true },
  { label: 'Wallet', href: localOrigin('wallet') },
  { label: 'Democracy', href: localOrigin('democracy') },
]
