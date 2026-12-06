import type { RouteOutput } from '@origin/shared'
import { ExternalLinkIcon, FingerprintIcon, StatusBadge, formatUnixTime, siteOrigin } from '@origin/ui'

type Profile = RouteOutput<'walletProfile'>
type Passkey = Profile['passkeys'][number]

// A passkey that Apple Passwords or Google Password Manager syncs is one key on several devices. List the devices,
// and say which passkey they share, so two devices never look like one.
function describePasskey(passkey: Passkey) {
  if (passkey.synced) return passkey.provider ? `Synced by ${passkey.provider}` : 'Synced by your passkey provider'
  if (passkey.synced === false) return passkey.provider ? `Kept on this device by ${passkey.provider}` : 'Kept on this device'
  return passkey.provider ?? 'Passkey'
}

export function WalletCard({ profile, current }: { profile: Profile; current: string }) {
  const devices = profile.passkeys.flatMap((passkey, index) => (passkey.usedOn.length ? passkey.usedOn : [{ label: 'Device', lastSeenAt: passkey.createdAt }])
    .map(device => ({ ...device, passkey, index })))
  const shared = profile.passkeys.some(passkey => passkey.usedOn.length > 1)

  return (
    <section
      aria-label="ORIGIN Wallet"
      className="rounded-2xl border border-origin-teal/55 bg-gradient-to-br from-[#12263b] via-origin-panel to-[#0c1d2e] p-6 shadow-xl"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-origin-teal/50 bg-origin-teal/15 text-origin-teal">
            <FingerprintIcon size={26} />
          </div>
          <h2 className="text-xl font-bold tracking-tight text-origin-text">Biometric wallet</h2>
        </div>
        <StatusBadge tone="success">Ready to vote</StatusBadge>
      </div>

      <dl className="mt-6 grid gap-4 rounded-xl border border-origin-border/80 bg-origin-bg/55 p-4 sm:grid-cols-3">
        <div>
          <dt className="text-xs font-medium uppercase tracking-wider text-origin-muted">Created</dt>
          <dd className="mt-1 font-mono text-xs text-origin-text">{formatUnixTime(profile.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium uppercase tracking-wider text-origin-muted">Devices</dt>
          <dd className="mt-1 text-sm text-origin-text" data-testid="device-count">{profile.devices}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium uppercase tracking-wider text-origin-muted">Votes</dt>
          <dd className="mt-1 text-sm text-origin-text">One per poll, from any device</dd>
        </div>
      </dl>

      <ul aria-label="Devices in this wallet" className="mt-3 space-y-2">
        {devices.map(device => (
          <li
            key={`${device.index}-${device.label}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-origin-border/80 bg-origin-bg/40 px-3 py-2 text-sm"
          >
            <span className="flex items-center gap-2 text-origin-text">
              {device.label}
              {device.label === current && <StatusBadge tone="info">This device</StatusBadge>}
            </span>
            <span className="text-xs text-origin-muted">
              {profile.passkeys.length > 1 ? `Passkey ${device.index + 1} · ` : ''}
              {describePasskey(device.passkey)} · last used {formatUnixTime(device.lastSeenAt)}
            </span>
          </li>
        ))}
      </ul>
      {shared && (
        <p className="mt-2 text-xs text-origin-muted">
          Devices on the same Apple or Google account share one passkey. They still count as one wallet with one vote.
        </p>
      )}

      <div className="mt-5 flex justify-end">
        <a
          href={siteOrigin('democracy')}
          className="inline-flex items-center gap-2 rounded-lg bg-origin-teal px-4 py-2 text-sm font-semibold text-origin-bg hover:bg-[#6cf0d3] transition-colors"
        >
          <span>Vote on ORIGIN Democracy</span>
          <ExternalLinkIcon size={15} />
        </a>
      </div>
    </section>
  )
}
