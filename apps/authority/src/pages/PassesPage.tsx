import { useState } from 'react'
import type { RouteOutput } from '@origin/shared'
import {
  AlertBanner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorDisplay,
  LoadingState,
  RefreshIcon,
  ShieldAlertIcon,
  StatusBadge,
  describeRevocationReason,
  formatUnixTime,
  usePolling,
} from '@origin/ui'
import { api } from '../api.js'

type PassRow = RouteOutput<'passes'>['items'][number]
type RevokeReason = 'holder_request' | 'enrollment_error' | 'demo_end'

export function PassesPage() {
  const [filter, setFilter] = useState<'all' | 'valid' | 'revoked' | 'expired'>('all')
  const [targetPass, setTargetPass] = useState<PassRow | null>(null)
  const [revokeReason, setRevokeReason] = useState<RevokeReason>('holder_request')
  const [revoking, setRevoking] = useState(false)
  const [actionError, setActionError] = useState<unknown>(null)
  const [revokedNotice, setRevokedNotice] = useState<string | null>(null)

  const passesPoll = usePolling({
    fetcher: () => api.request('passes', {}),
    intervalMs: 4000,
    errorBackoffMs: 5000,
  })

  async function confirmRevoke() {
    if (!targetPass) return
    setActionError(null)
    setRevoking(true)
    try {
      await api.request('revokePass', {
        params: { passId: targetPass.id },
        body: { reason: revokeReason },
      })
      setRevokedNotice(`Human Pass ${targetPass.id} (${targetPass.seatCode}) has been revoked.`)
      setTargetPass(null)
      await passesPoll.refresh()
    } catch (err) {
      setActionError(err)
    } finally {
      setRevoking(false)
    }
  }

  const allPasses = passesPoll.data?.items ?? []
  const filtered = filter === 'all' ? allPasses : allPasses.filter(p => p.status === filter)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-origin-text sm:text-3xl">
            Issued Human Passes
          </h1>
          <p className="mt-1 text-sm text-origin-muted">
            Revocation immediately blocks new authorization grants and unredeemed codes. Revoking or expiring a pass does not let the participant enroll again.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void passesPoll.refresh()}>
          <RefreshIcon size={14} />
          Refresh
        </Button>
      </div>

      {revokedNotice && (
        <AlertBanner tone="warning" title="Pass revoked">
          {revokedNotice}
        </AlertBanner>
      )}

      {actionError ? <ErrorDisplay error={actionError} title="Revocation failed" /> : null}

      <Card
        title="Active Human Passes"
        subtitle={`${allPasses.length} issued pass${allPasses.length === 1 ? '' : 'es'} in this demo environment.`}
        accent="teal"
        badge={
          <div role="tablist" aria-label="Filter passes by status" className="flex flex-wrap gap-1.5">
            {(['all', 'valid', 'revoked', 'expired'] as const).map(status => (
              <button
                key={status}
                type="button"
                role="tab"
                aria-selected={filter === status}
                onClick={() => setFilter(status)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition-colors cursor-pointer ${
                  filter === status
                    ? 'border border-origin-cyan/50 bg-origin-cyan/15 text-origin-cyan'
                    : 'border border-origin-border bg-origin-surface text-origin-muted hover:text-origin-text'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        }
      >
        {passesPoll.loading && !passesPoll.data ? (
          <LoadingState label="Loading issued Human Passes…" />
        ) : passesPoll.error && !passesPoll.data ? (
          <ErrorDisplay error={passesPoll.error} title="Could not load passes" onRetry={() => void passesPoll.refresh()} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No matching Human Passes"
            description={
              filter === 'all'
                ? 'Approve a participant enrollment from the dashboard to issue the first Human Pass.'
                : `There are currently no passes with status "${filter}".`
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-origin-border text-xs uppercase tracking-wider text-origin-muted">
                  <th className="py-2.5 pr-4 font-semibold">Participant</th>
                  <th className="px-4 py-2.5 font-semibold">Pass ID</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">Expires</th>
                  <th className="pl-4 py-2.5 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-origin-border/60">
                {filtered.map(pass => (
                  <tr key={pass.id} className="hover:bg-origin-surface/60">
                    <td className="py-3.5 pr-4 font-mono font-semibold text-origin-text">{pass.seatCode}</td>
                    <td className="px-4 py-3.5 font-mono text-xs text-origin-muted">{pass.id}</td>
                    <td className="px-4 py-3.5">
                      <StatusBadge
                        tone={pass.status === 'valid' ? 'success' : pass.status === 'revoked' ? 'danger' : 'pending'}
                      >
                        {pass.status}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-origin-muted">{formatUnixTime(pass.expiresAt)}</td>
                    <td className="pl-4 py-3.5 text-right">
                      {pass.status === 'revoked' ? (
                        <span className="text-xs font-medium text-origin-muted">Already revoked</span>
                      ) : pass.status === 'expired' ? (
                        <span className="text-xs font-medium text-origin-muted">Expired</span>
                      ) : (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            setRevokeReason('holder_request')
                            setActionError(null)
                            setTargetPass(pass)
                          }}
                        >
                          <ShieldAlertIcon size={14} />
                          Revoke pass
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={targetPass !== null}
        title={`Revoke Human Pass ${targetPass?.seatCode ?? ''}?`}
        description="Revocation is permanent. Future verification requests and unredeemed authorization codes for this pass will be rejected with PASS_REVOKED."
        confirmLabel="Confirm revocation"
        variant="danger"
        loading={revoking}
        onConfirm={() => void confirmRevoke()}
        onCancel={() => setTargetPass(null)}
      >
        <fieldset>
          <legend className="text-xs font-semibold uppercase tracking-wider text-origin-muted">
            Revocation reason
          </legend>
          <div className="mt-2 space-y-2">
            {(['holder_request', 'enrollment_error', 'demo_end'] as const).map(reason => (
              <label
                key={reason}
                className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm ${
                  revokeReason === reason
                    ? 'border-origin-pink/70 bg-origin-pink/12 text-origin-text'
                    : 'border-origin-border bg-origin-surface text-origin-muted hover:text-origin-text'
                }`}
              >
                <input
                  type="radio"
                  name="revoke-reason"
                  value={reason}
                  checked={revokeReason === reason}
                  onChange={() => setRevokeReason(reason)}
                  className="accent-origin-pink"
                />
                <span>{describeRevocationReason(reason)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </ConfirmDialog>
    </div>
  )
}
