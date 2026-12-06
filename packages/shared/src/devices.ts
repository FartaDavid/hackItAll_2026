// Names for the passkey providers that matter to ORIGIN users, keyed by the AAGUID the authenticator reports when a
// passkey is created. Source: the community list at github.com/passkeydeveloper/passkey-authenticator-aaguids.
// An authenticator that is not listed, or that reports all zeros, is shown without a provider name.
export const passkeyProviders: Readonly<Record<string, string>> = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'Apple Passwords',
  'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'Apple Passwords',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
  'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome on Mac',
  '771b48fd-d3d4-4f74-9232-fc157ab0507a': 'Edge on Mac',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
  'd3452668-01fd-4c12-926c-83a4204853aa': 'Microsoft Password Manager',
  '53414d53-554e-4700-0000-000000000000': 'Samsung Pass',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
  '531126d6-e717-415c-9320-3d9aa6981239': 'Dashlane',
  '50726f74-6f6e-5061-7373-50726f746f6e': 'Proton Pass',
  'b84e4048-15dc-4dd0-8640-f4f60813c8af': 'NordPass',
  '0ea242b4-43c4-4a1b-8b17-dd6d0b6baec6': 'Keeper',
  'f3809540-7f14-49c1-a8b3-8f813b225541': 'Enpass',
  'fdb141b2-5d84-443e-8a35-4698c205a502': 'KeePassXC',
}

export const providerName = (aaguid: string | null | undefined) => (aaguid ? passkeyProviders[aaguid.toLowerCase()] ?? null : null)

// A passkey that lives on another device (a phone over the QR code, or a USB or NFC security key) proves itself on
// that device, not on the one running the browser. This label is used instead of the browser's.
export const otherAuthenticatorLabel = 'Phone or security key'

// A short, human name for the device a browser runs on, such as "iPhone · Safari" or "Mac · Chrome". It is shown only
// to the wallet's owner, to tell their devices apart. Browsers freeze or blur parts of the user agent, so the name
// can be vague (a recent iPad may say Mac), and it is never used for a security decision.
export function deviceLabel(userAgent: string | undefined | null): string {
  const agent = userAgent ?? ''
  const os = /iPhone/.test(agent) ? 'iPhone'
    : /iPad/.test(agent) ? 'iPad'
      : /Android/.test(agent) ? (/Mobile/.test(agent) ? 'Android phone' : 'Android tablet')
        : /Macintosh|Mac OS X/.test(agent) ? 'Mac'
          : /Windows/.test(agent) ? 'Windows PC'
            : /CrOS/.test(agent) ? 'Chromebook'
              : /Linux/.test(agent) ? 'Linux PC'
                : 'Device'
  const browser = /EdgA?\//.test(agent) ? 'Edge'
    : /SamsungBrowser\//.test(agent) ? 'Samsung Internet'
      : /OPR\/|Opera/.test(agent) ? 'Opera'
        : /Firefox\/|FxiOS\//.test(agent) ? 'Firefox'
          : /CriOS\/|Chrome\//.test(agent) ? 'Chrome'
            : /Safari\//.test(agent) ? 'Safari'
              : null
  return browser ? `${os} · ${browser}` : os
}
