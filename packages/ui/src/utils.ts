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

export function extractEnrollmentToken(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('ORIGIN-ENROLL-1:')) {
    return trimmed.slice('ORIGIN-ENROLL-1:'.length).trim()
  }
  return trimmed
}

export function formatEnrollmentQr(token: string): string {
  return `ORIGIN-ENROLL-1:${token}`
}

const errorMessages: Record<string, string> = {
  INVALID_INPUT: 'Please check the entered information and try again.',
  STATE_MISMATCH: 'The verification state did not match this browser tab. Start a fresh vote from Democracy.',
  OPTION_INVALID: 'The selected poll option is no longer valid.',
  SESSION_REQUIRED: 'Your browser session expired. Please sign in or reload and try again.',
  BAD_LOGIN: 'Invalid username or password.',
  WEBAUTHN_FAILED: 'Passkey verification did not succeed. Please retry with your registered authenticator.',
  AUTHORIZATION_REQUIRED: 'A verified ORIGIN authorization grant is required to vote in this poll.',
  CODE_INVALID: 'This authorization code is invalid or does not belong to this browser session.',
  FORBIDDEN: 'Your current account does not have permission for this action.',
  CSRF_FAILED: 'Your security token refreshed. Please try the action again.',
  ORIGIN_DENIED: 'This request was rejected because of an unexpected origin.',
  PASS_REQUIRED: 'You need an approved ORIGIN Human Pass before authorizing a protected vote.',
  PASS_INVALID: 'Your Human Pass signature or binding could not be verified.',
  PASS_EXPIRED: 'Your ORIGIN Human Pass has expired. Contact the demo operator for assistance.',
  PASS_REVOKED: 'Your ORIGIN Human Pass has been revoked and can no longer authorize actions.',
  DEMO_DISABLED: 'Demo controls and unprotected voting are disabled in this environment.',
  NOT_FOUND: 'The requested record could not be found.',
  ENROLLMENT_TOKEN_INVALID: 'That enrollment code was not recognized. Check the code or scan a fresh QR.',
  CHALLENGE_USED: 'This authenticator challenge was already used. Start a fresh confirmation.',
  ENROLLMENT_PENDING: 'An enrollment request is already pending for this Wallet.',
  ENROLLMENT_CLOSED: 'This enrollment request has already been decided or replaced.',
  DUPLICATE_ENROLLMENT: 'This roster seat or participant already has an issued Human Pass.',
  CREDENTIAL_EXISTS: 'This passkey is already registered. Try signing in instead.',
  REQUEST_CLOSED: 'This verification request has already been completed or declined.',
  CODE_USED: 'This one-time authorization code has already been redeemed.',
  DUPLICATE_VOTE: 'This verified participant has already cast a ballot in the current poll.',
  POLL_CLOSED: 'This voting round has closed. Reload to view the active poll.',
  RUN_IN_PROGRESS: 'Another simulation run is currently executing. Wait for it to finish.',
  CHALLENGE_EXPIRED: 'The passkey prompt timed out. Please try again.',
  ENROLLMENT_EXPIRED: 'This enrollment code has expired. Ask the participant to generate a new code.',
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

export function describeRejectionReason(reason: string | null): string {
  switch (reason) {
    case 'not_present':
      return 'Physical presence was not confirmed'
    case 'not_on_roster':
      return 'Participant was not matched on the demo roster'
    case 'other':
      return 'Enrollment declined by authority verifier'
    default:
      return 'No reason recorded'
  }
}

export function describeRevocationReason(reason: string): string {
  switch (reason) {
    case 'holder_request':
      return 'Requested by pass holder'
    case 'enrollment_error':
      return 'Enrollment error'
    case 'demo_end':
      return 'Demo session concluded'
    default:
      return reason
  }
}

export function decodeJwtPreview(jwt: string): { header: Record<string, unknown>; payload: Record<string, unknown> } | null {
  try {
    const parts = jwt.split('.')
    if (parts.length !== 3) return null
    const decode = (segment: string) => {
      const padded = segment.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(segment.length / 4) * 4, '=')
      const bytes = Uint8Array.from(atob(padded), c => c.charCodeAt(0))
      return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>
    }
    return { header: decode(parts[0]), payload: decode(parts[1]) }
  } catch {
    return null
  }
}

export function validateRedirectUrl(url: string, expectedOrigin: string, expectedPath: string): string {
  const parsed = new URL(url)
  if (parsed.origin !== expectedOrigin || parsed.pathname !== expectedPath) {
    throw new Error('Blocked redirect to an unexpected destination.')
  }
  return parsed.toString()
}
