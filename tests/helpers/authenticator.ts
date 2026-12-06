import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto'
import { isoCBOR } from '@simplewebauthn/server/helpers'

// A software passkey that produces real WebAuthn registration and assertion messages for tests.
// `userVerified: false` models an authenticator that only proves presence (a tap) and skips the biometric or PIN check.
// `synced: true` models a passkey that the platform backs up to the user's other devices.
export class SoftwareAuthenticator {
  private readonly keys = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  private readonly credentialId = randomBytes(32)
  private counter = 0
  userHandle = ''
  private holds = false

  constructor(private readonly rpId: string, private readonly origin: string) {}

  get id() { return this.credentialId.toString('base64url') }

  private clientData(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }))
  }

  private rpHash() { return createHash('sha256').update(this.rpId).digest() }

  // A real authenticator refuses to create a passkey when it already holds one of `excludeCredentials`, and the
  // browser reports InvalidStateError. `ignoreExclusions` models a script that skips the browser and calls the API.
  register(
    options: { challenge: string; user: { id: string }; excludeCredentials?: { id: string }[] },
    { userVerified = true, synced = false, ignoreExclusions = false, aaguid = '00000000-0000-0000-0000-000000000000' } = {},
  ) {
    if (!ignoreExclusions && this.holds && options.excludeCredentials?.some(entry => entry.id === this.id)) {
      throw Object.assign(new Error('The user attempted to register an authenticator that contains one of the credentials already registered with the relying party.'), { name: 'InvalidStateError' })
    }
    this.holds = true
    this.userHandle = options.user.id
    const jwk = this.keys.publicKey.export({ format: 'jwk' })
    const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([
      [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')],
    ]))
    const counter = Buffer.alloc(4)
    const idLength = Buffer.alloc(2)
    idLength.writeUInt16BE(this.credentialId.length)
    const authData = Buffer.concat([this.rpHash(), Buffer.from([0x01 | 0x40 | (userVerified ? 0x04 : 0) | (synced ? 0x08 | 0x10 : 0)]), counter, Buffer.from(aaguid.replaceAll('-', ''), 'hex'), idLength, this.credentialId, Buffer.from(cose)])
    const attestationObject = isoCBOR.encode(new Map<string, string | Map<string, never> | Uint8Array>([['fmt', 'none'], ['attStmt', new Map<string, never>()], ['authData', authData]]))
    return {
      id: this.id, rawId: this.id, type: 'public-key' as const, clientExtensionResults: {},
      response: {
        clientDataJSON: this.clientData('webauthn.create', options.challenge).toString('base64url'),
        attestationObject: Buffer.from(attestationObject).toString('base64url'), transports: ['internal'],
      },
    }
  }

  authenticate(options: { challenge: string }, { userVerified = true } = {}) {
    const flags = 0x01 | (userVerified ? 0x04 : 0)
    const clientDataJSON = this.clientData('webauthn.get', options.challenge)
    const counter = Buffer.alloc(4)
    counter.writeUInt32BE(++this.counter)
    const authenticatorData = Buffer.concat([this.rpHash(), Buffer.from([flags]), counter])
    const signature = createSign('sha256')
      .update(Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJSON).digest()])).sign(this.keys.privateKey)
    return {
      id: this.id, rawId: this.id, type: 'public-key' as const, clientExtensionResults: {},
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'), authenticatorData: authenticatorData.toString('base64url'),
        signature: signature.toString('base64url'), userHandle: this.userHandle,
      },
    }
  }
}
