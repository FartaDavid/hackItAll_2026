import { platformAuthenticatorIsAvailable, startAuthentication, startRegistration } from '@simplewebauthn/browser'
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import type { RouteInput } from '@origin/shared'
import { isMock } from './api.js'

type RegistrationWire = RouteInput<'registerVerify'>['body']['response']
type AuthenticationWire = RouteInput<'loginVerify'>['body']['response']

// The browser closed the prompt without a passkey. That is a cancel, a timeout, or a refusal the browser does not
// explain (WebAuthn reports all of them as NotAllowedError), so the page should not say which.
export class WebAuthnCancelledError extends Error {
  constructor() {
    super('The passkey prompt closed before it finished.')
    this.name = 'WebAuthnCancelledError'
  }
}

// The authenticator already holds one of the wallet passkeys the server listed, so the person has a wallet.
export class AlreadyRegisteredError extends Error {
  constructor() {
    super('This device already has a wallet passkey.')
    this.name = 'AlreadyRegisteredError'
  }
}

export function isWebAuthnSupported(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext && typeof window.PublicKeyCredential !== 'undefined'
}

// True when this device can unlock a passkey with a fingerprint, face or screen lock.
// Phones and tablets can still be used from any browser through the "phone" path, so a false here is not a dead end.
export async function deviceCanVerifyUser(): Promise<boolean> {
  if (isMock) return true
  if (!isWebAuthnSupported()) return false
  try {
    return await platformAuthenticatorIsAvailable()
  } catch {
    return false
  }
}

// Desktop Linux browsers cannot reach the laptop's fingerprint reader for passkeys. Chrome there falls back to
// Google Password Manager, which asks for its own PIN. Android also reports Linux, so it is excluded.
export function isDesktopLinux(userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  return /\bLinux\b/.test(userAgent) && !/Android/.test(userAgent)
}

// The server refused a passkey the authenticator had already made (the link was used or expired meanwhile). Ask the
// passkey provider to remove it, so it does not linger and fail at the next sign-in. Browsers without the API ignore it.
export async function forgetPasskey(credentialId: string, rpId: string) {
  const signal = (PublicKeyCredential as unknown as {
    signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void>
  }).signalUnknownCredential
  if (isMock || typeof signal !== 'function') return
  try {
    await signal.call(PublicKeyCredential, { rpId, credentialId })
  } catch {
    // Best effort
  }
}

function classifyBrowserError(error: unknown): never {
  if (error instanceof Error && (error.name === 'InvalidStateError'
    || (error as { code?: string }).code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED')) {
    throw new AlreadyRegisteredError()
  }
  if (error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError')) {
    throw new WebAuthnCancelledError()
  }
  throw error
}

export async function performRegistration(
  optionsJSON: PublicKeyCredentialCreationOptionsJSON,
): Promise<RegistrationWire> {
  if (isMock) {
    await new Promise(resolve => window.setTimeout(resolve, 350))
    return {
      id: 'AQ',
      rawId: 'AQ',
      type: 'public-key',
      response: {
        clientDataJSON: 'AQ',
        attestationObject: 'AQ',
      },
      clientExtensionResults: {},
    }
  }
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys require a secure context (wallet.localhost or HTTPS) and a compatible authenticator.')
  }
  try {
    const result = await startRegistration({ optionsJSON })
    return {
      ...result,
      clientExtensionResults: { ...result.clientExtensionResults },
    }
  } catch (error) {
    classifyBrowserError(error)
  }
}

export async function performAuthentication(
  optionsJSON: PublicKeyCredentialRequestOptionsJSON,
): Promise<AuthenticationWire> {
  if (isMock) {
    await new Promise(resolve => window.setTimeout(resolve, 350))
    return {
      id: 'AQ',
      rawId: 'AQ',
      type: 'public-key',
      response: {
        clientDataJSON: 'AQ',
        authenticatorData: 'AQ',
        signature: 'AQ',
        userHandle: 'A'.repeat(43),
      },
      clientExtensionResults: {},
    }
  }
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys require a secure context (wallet.localhost or HTTPS) and a compatible authenticator.')
  }
  try {
    const result = await startAuthentication({ optionsJSON })
    return {
      ...result,
      clientExtensionResults: { ...result.clientExtensionResults },
    }
  } catch (error) {
    classifyBrowserError(error)
  }
}
