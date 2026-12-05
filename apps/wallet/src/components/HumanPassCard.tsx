import { useState } from 'react'
import { localOrigin } from '@origin/shared'
import type { RouteOutput } from '@origin/shared'
import {
  AlertBanner,
  Button,
  CheckCircleIcon,
  ChevronDownIcon,
  CopyIcon,
  ExternalLinkIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  StatusBadge,
  decodeJwtPreview,
  formatShortDate,
  formatUnixTime,
} from '@origin/ui'

type PassView = NonNullable<RouteOutput<'walletStatus'>['pass']>

export function HumanPassCard({ pass }: { pass: PassView }) {
  const [expanded, setExpanded] = useState(false)
  const [copiedJwt, setCopiedJwt] = useState(false)

  const decoded = decodeJwtPreview(pass.jwt)
  const issuer = typeof decoded?.payload.iss === 'string' ? decoded.payload.iss : localOrigin('authority')
  const method =
    typeof decoded?.payload.verification_method === 'string'
      ? decoded.payload.verification_method
      : 'IN_PERSON_DEMO_ROSTER'
  const holderSub = typeof decoded?.payload.sub === 'string' ? decoded.payload.sub : '—'

  const isValid = pass.status === 'valid'
  const isRevoked = pass.status === 'revoked'

  async function copyJwt() {
    try {
      await navigator.clipboard.writeText(pass.jwt)
      setCopiedJwt(true)
      window.setTimeout(() => setCopiedJwt(false), 2500)
    } catch {
      // Ignore clipboard failure
    }
  }

  return (
    <div className="space-y-5">
      {isRevoked && (
        <AlertBanner tone="error" title="Your ORIGIN Human Pass has been revoked">
          An ORIGIN Authority administrator revoked this credential. It can no longer authorize protected votes. Contact the demo operator if you believe this was an error.
        </AlertBanner>
      )}
      {pass.status === 'expired' && (
        <AlertBanner tone="warning" title="Your ORIGIN Human Pass has expired">
          This credential passed its expiration time and can no longer authorize protected votes. Contact the demo operator for assistance.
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
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-origin-cyan">
                ORIGIN 2080 · Proof of Human Origin
              </p>
              <h2 className="mt-0.5 text-xl font-bold tracking-tight text-origin-text">
                ORIGIN Human Pass
              </h2>
            </div>
          </div>

          <StatusBadge tone={isValid ? 'success' : isRevoked ? 'danger' : 'pending'}>
            {isValid ? 'Valid Human Pass' : isRevoked ? 'Revoked' : 'Expired'}
          </StatusBadge>
        </div>

        <dl className="mt-6 grid gap-4 rounded-xl border border-origin-border/80 bg-origin-bg/55 p-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-origin-muted">Issuer</dt>
            <dd className="mt-1 break-all font-mono text-xs text-origin-text">{issuer}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-origin-muted">Verification method</dt>
            <dd className="mt-1 font-mono text-xs text-origin-teal">{method}</dd>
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
          <div>
            <dt className="text-xs font-medium uppercase tracking-wider text-origin-muted">Holder pseudonym</dt>
            <dd className="mt-1 font-mono text-xs text-origin-muted">{holderSub}</dd>
          </div>
        </dl>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(v => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-origin-border-strong bg-origin-surface px-3.5 py-2 text-xs font-semibold text-origin-text hover:border-origin-cyan/60 cursor-pointer"
          >
            <ChevronDownIcon size={15} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
            {expanded ? 'Hide signed pass (JWS)' : 'Inspect signed pass (JWS)'}
          </button>

          {isValid && (
            <a
              href={localOrigin('democracy')}
              className="inline-flex items-center gap-2 rounded-lg bg-origin-teal px-4 py-2 text-sm font-semibold text-origin-bg hover:bg-[#6cf0d3] transition-colors"
            >
              <span>Vote on ORIGIN Democracy</span>
              <ExternalLinkIcon size={15} />
            </a>
          )}
        </div>

        {expanded && (
          <div className="mt-4 space-y-4 rounded-xl border border-origin-border bg-origin-bg/80 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-origin-muted">
                Compact Ed25519 Signed Pass (JWT)
              </p>
              <Button variant="ghost" size="sm" onClick={() => void copyJwt()}>
                {copiedJwt ? <CheckCircleIcon size={14} /> : <CopyIcon size={14} />}
                {copiedJwt ? 'Copied' : 'Copy JWS'}
              </Button>
            </div>
            <pre className="max-h-32 overflow-x-auto break-all whitespace-pre-wrap rounded-lg border border-origin-border bg-origin-surface p-3 font-mono text-xs text-origin-cyan">
              {pass.jwt}
            </pre>

            {decoded && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-medium text-origin-muted">Protected header</p>
                  <pre className="mt-1 overflow-x-auto rounded-lg border border-origin-border bg-origin-surface p-3 font-mono text-[11px] text-origin-text/90">
                    {JSON.stringify(decoded.header, null, 2)}
                  </pre>
                </div>
                <div>
                  <p className="text-xs font-medium text-origin-muted">Signed claims</p>
                  <pre className="mt-1 overflow-x-auto rounded-lg border border-origin-border bg-origin-surface p-3 font-mono text-[11px] text-origin-text/90">
                    {JSON.stringify(decoded.payload, null, 2)}
                  </pre>
                </div>
              </div>
            )}

            <p className="text-xs text-origin-muted">
              This pass carries no names, government IDs, photos, or biometrics. Copying the JWS grants no voting permission because ORIGIN requires a fresh WebAuthn passkey signature for every individual action.
            </p>
          </div>
        )}
      </section>
    </div>
  )
}
