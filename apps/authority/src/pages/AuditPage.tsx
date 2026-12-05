import { useState } from 'react'
import {
  Button,
  Card,
  EmptyState,
  ErrorDisplay,
  LoadingState,
  RefreshIcon,
  StatusBadge,
  formatUnixTime,
  usePolling,
} from '@origin/ui'
import type { Tone } from '@origin/ui'
import { api } from '../api.js'

function eventTone(event: string): Tone {
  if (event.includes('approved')) return 'success'
  if (event.includes('revoked') || event.includes('rejected')) return 'danger'
  if (event.includes('reset') || event.includes('superseded')) return 'pending'
  return 'info'
}

export function AuditPage() {
  const [limit, setLimit] = useState<'10' | '20' | '50'>('20')

  const auditPoll = usePolling({
    fetcher: () => api.request('audit', { query: { limit } }),
    intervalMs: 4000,
    errorBackoffMs: 5000,
  })

  function changeLimit(next: '10' | '20' | '50') {
    setLimit(next)
    setTimeout(() => void auditPoll.refresh(), 0)
  }

  const items = auditPoll.data?.items ?? []

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-origin-text sm:text-3xl">
            Administrative audit log
          </h1>
          <p className="mt-1 text-sm text-origin-muted">
            Allowlisted administrative events using private opaque identifiers only. No PII, pass JWTs, or authenticator secrets are logged.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="audit-limit" className="text-xs font-medium text-origin-muted">
            Show
          </label>
          <select
            id="audit-limit"
            value={limit}
            onChange={event => changeLimit(event.target.value as '10' | '20' | '50')}
            className="rounded-lg border border-origin-border-strong bg-origin-panel px-2.5 py-1.5 text-xs text-origin-text"
          >
            <option value="10">Latest 10</option>
            <option value="20">Latest 20</option>
            <option value="50">Latest 50</option>
          </select>
          <Button variant="secondary" size="sm" onClick={() => void auditPoll.refresh()}>
            <RefreshIcon size={14} />
            Refresh
          </Button>
        </div>
      </div>

      <Card title="Recent events" accent="cyan">
        {auditPoll.loading && !auditPoll.data ? (
          <LoadingState label="Loading audit log…" />
        ) : auditPoll.error && !auditPoll.data ? (
          <ErrorDisplay error={auditPoll.error} title="Could not load audit events" onRetry={() => void auditPoll.refresh()} />
        ) : items.length === 0 ? (
          <EmptyState
            title="No audit events yet"
            description="Sign-ins, enrollment approvals, rejections, pass revocations, simulation starts, and demo resets are recorded here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-origin-border text-xs uppercase tracking-wider text-origin-muted">
                  <th className="py-2.5 pr-4 font-semibold">Timestamp</th>
                  <th className="px-4 py-2.5 font-semibold">Event</th>
                  <th className="px-4 py-2.5 font-semibold">Outcome</th>
                  <th className="px-4 py-2.5 font-semibold">Actor</th>
                  <th className="pl-4 py-2.5 font-semibold">Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-origin-border/60">
                {items.map(row => (
                  <tr key={row.id} className="hover:bg-origin-surface/60">
                    <td className="py-3 pr-4 font-mono text-xs text-origin-muted whitespace-nowrap">
                      {formatUnixTime(row.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge tone={eventTone(row.event)}>{row.event}</StatusBadge>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-origin-text">{row.outcome}</td>
                    <td className="px-4 py-3 font-mono text-xs text-origin-muted">{row.actorAdminId ?? '—'}</td>
                    <td className="pl-4 py-3 font-mono text-xs text-origin-muted">{row.targetId ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
