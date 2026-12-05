import { startAuthentication, startRegistration } from '@simplewebauthn/browser'
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import type { RouteInput } from '@origin/shared'
import { isMock } from './api.js'

type RegistrationWire = RouteInput<'registerVerify'>['body']['response']
type AuthenticationWire = RouteInput<'loginVerify'>['body']['response']

export class WebAuthnCancelledError extends Error {
  constructor() {
    super('Authenticator prompt was cancelled before completion.')
    this.name = 'WebAuthnCancelledError'
  }
}

export function isWebAuthnSupported(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext && typeof window.PublicKeyCredential !== 'undefined'
}

function classifyBrowserError(error: unknown): never {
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
