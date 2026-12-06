export function formatUnixTime(seconds: number): string {
  const date = new Date(seconds * 1000)
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date)
}

export function formatShortDate(seconds: number): string {
  const date = new Date(seconds * 1000)
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(date)
}

export function formatCountdown(expiresAt: number, nowSeconds: number): string {
  const remaining = Math.max(0, expiresAt - nowSeconds)
  if (remaining === 0) return 'Expired'
  const days = Math.floor(remaining / 86400)
  const hours = Math.floor((remaining % 86400) / 3600)
  const minutes = Math.floor((remaining % 3600) / 60)
  const seconds = remaining % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return '—'
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value)
}

const errorMessages: Record<string, string> = {
  INVALID_INPUT: 'Please check the entered information and try again.',
  STATE_MISMATCH: 'The verification state did not match this browser tab. Start a fresh vote from Democracy.',
  OPTION_INVALID: 'The selected poll option is no longer valid.',
  SESSION_REQUIRED: 'Your browser session expired. Please sign in or reload and try again.',
  BAD_LOGIN: 'Invalid username or password.',
  WEBAUTHN_FAILED: 'The biometric check did not succeed. Try again with the fingerprint, face or screen lock of the device that holds your passkey.',
  AUTHORIZATION_REQUIRED: 'Confirm your vote with ORIGIN Wallet before it can be counted.',
  CODE_INVALID: 'This authorization code is invalid or does not belong to this browser session.',
  FORBIDDEN: 'Your current account does not have permission for this action.',
  CSRF_FAILED: 'Your security token refreshed. Please try the action again.',
  ORIGIN_DENIED: 'This request was rejected because of an unexpected origin.',
  DEMO_DISABLED: 'Demo controls are disabled in this environment.',
  LINK_INVALID: 'This link no longer works. Make a new one on the device that already has your wallet.',
  LINK_EXPIRED: 'This link expired. Make a new one on the device that already has your wallet.',
  WALLET_MISMATCH: 'This device already has a different ORIGIN wallet. Sign in to that one instead.',
  DEVICE_LIMIT: 'This wallet already holds the most passkeys it can.',
  NOT_FOUND: 'The requested record could not be found.',
  CHALLENGE_USED: 'This authenticator challenge was already used. Start a fresh confirmation.',
  CREDENTIAL_EXISTS: 'This passkey is already registered. Sign in instead.',
  REQUEST_CLOSED: 'This verification request has already been completed or declined.',
  CODE_USED: 'This one-time authorization code has already been redeemed.',
  DUPLICATE_VOTE: 'This wallet has already voted in the current poll.',
  POLL_CLOSED: 'This voting round has closed. Reload to view the active poll.',
  CHALLENGE_EXPIRED: 'The passkey prompt timed out. Please try again.',
  REQUEST_EXPIRED: 'This verification request expired before completion. Start a fresh vote from Democracy.',
  CODE_EXPIRED: 'The one-time authorization code expired before redemption. Start a fresh vote.',
  RATE_LIMITED: 'Too many requests in a short window. Please wait a moment before trying again.',
  INTERNAL_ERROR: 'An unexpected server error occurred. Please try again.',
  TEMPORARY_UNAVAILABLE: 'The service is momentarily busy. Please try again in a few seconds.',
}

export function describeError(error: unknown): { code?: string; message: string; requestId?: string } {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    const code = error.code
    const requestId = 'requestId' in error && typeof error.requestId === 'string' ? error.requestId : undefined
    const fallback = 'message' in error && typeof error.message === 'string' ? error.message : 'The request failed.'
    return { code, message: errorMessages[code] ?? fallback, requestId }
  }
  if (error instanceof Error) return { message: error.message }
  return { message: 'Something went wrong. Please try again.' }
}

// Where the other site lives. The build sets this from WALLET_ORIGIN and DEMOCRACY_ORIGIN, so links between the
// sites work on any address (a tunnel, a LAN name, a real domain), not only on the local *.localhost ports.
export function siteOrigin(app: 'wallet' | 'democracy'): string {
  const configured = app === 'wallet' ? import.meta.env.VITE_WALLET_ORIGIN : import.meta.env.VITE_DEMOCRACY_ORIGIN
  return typeof configured === 'string' && configured ? configured : `http://${app}.localhost:${app === 'wallet' ? 5174 : 5175}`
}

export function validateRedirectUrl(url: string, expectedOrigin: string, expectedPath: string): string {
  const parsed = new URL(url)
  if (parsed.origin !== expectedOrigin || parsed.pathname !== expectedPath) {
    throw new Error('Blocked redirect to an unexpected destination.')
  }
  return parsed.toString()
}
