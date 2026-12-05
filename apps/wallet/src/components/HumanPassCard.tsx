import { localOrigin } from '@origin/shared'
import type { RouteOutput } from '@origin/shared'
import {
  AlertBanner,
  ExternalLinkIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  StatusBadge,
  formatShortDate,
  formatUnixTime,
} from '@origin/ui'

type PassView = NonNullable<RouteOutput<'walletStatus'>['pass']>

export function HumanPassCard({ pass }: { pass: PassView }) {
  const isValid = pass.status === 'valid'
  const isRevoked = pass.status === 'revoked'

  return (
    <div className="space-y-5">
      {isRevoked && (
        <AlertBanner tone="error" title="Your ORIGIN Human Pass has been revoked">
          {pass.authority} revoked this pass. It can no longer authorize protected votes. Contact the demo operator if you believe this was an error.
        </AlertBanner>
      )}
      {pass.status === 'expired' && (
        <AlertBanner tone="warning" title="Your ORIGIN Human Pass has expired">
          This pass passed its expiration time and can no longer authorize protected votes. Contact the demo operator for assistance.
        </AlertBanner>
      )}

      <section
        aria-label="ORIGIN Human Pass credential"
        className={`relative overflow-hidden rounded-2xl border p-6 shadow-xl ${
          isValid
            ? 'border-origin-teal/55 bg-gradient-to-br from-[#12263b] via-origin-panel to-[#0c1d2e]'
            : 'border-origin-pink/45 bg-origin-panel'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div
              className={`flex h-12 w-12 items-center justify-center rounded-xl border ${
                isValid
                  ? 'border-origin-teal/50 bg-origin-teal/15 text-origin-teal'
                  : 'border-origin-pink/45 bg-origin-pink/15 text-origin-pink'
              }`}
            >
              {isValid ? <ShieldCheckIcon size={26} /> : <ShieldAlertIcon size={26} />}
            </div>
            <h2 className="text-xl font-bold tracking-tight text-origin-text">ORIGIN Human Pass</h2>
          </div>

          <StatusBadge tone={isValid ? 'success' : isRevoked ? 'danger' : 'pending'}>
            {isValid ? 'Verified' : isRevoked ? 'Revoked' : 'Expired'}
          </StatusBadge>
        </div>

        <dl className="mt-6 grid gap-4 rounded-xl border border-origin-border/80 bg-origin-bg/55 p-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-origin-muted">Verified by</dt>
            <dd className="mt-1 text-sm font-semibold text-origin-text">{pass.authority}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-origin-muted">Issued</dt>
            <dd className="mt-1 font-mono text-xs text-origin-text">{formatUnixTime(pass.issuedAt)}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-origin-muted">Expires</dt>
            <dd className="mt-1 font-mono text-xs text-origin-text">{formatShortDate(pass.expiresAt)}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-origin-muted">Pass ID</dt>
            <dd className="mt-1 font-mono text-xs text-origin-muted">{pass.id}</dd>
          </div>
        </dl>

        {isValid && (
          <div className="mt-5 flex justify-end">
            <a
              href={localOrigin('democracy')}
              className="inline-flex items-center gap-2 rounded-lg bg-origin-teal px-4 py-2 text-sm font-semibold text-origin-bg hover:bg-[#6cf0d3] transition-colors"
            >
              <span>Vote on ORIGIN Democracy</span>
              <ExternalLinkIcon size={15} />
            </a>
          </div>
        )}
      </section>
    </div>
  )
}
