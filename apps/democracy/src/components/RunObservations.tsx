import type { RouteOutput } from '@origin/shared'
import {
  ActivityIcon,
  Card,
  EmptyState,
  StatusBadge,
  formatDuration,
  formatNumber,
} from '@origin/ui'

type Run = RouteOutput<'runs'>['items'][number]

function runStatusTone(status: Run['status']) {
  if (status === 'completed') return 'success' as const
  if (status === 'failed') return 'danger' as const
  return 'pending' as const
}

export function RunObservations({ runs, emptyHint }: { runs: Run[]; emptyHint?: string }) {
  const bulkRuns = runs.filter(r => r.scenario === 'bulk_votes')
  const checkRuns = runs.filter(r => r.scenario === 'credential_checks')

  if (runs.length === 0) {
    return (
      <Card
        title="Controlled simulation observations"
        subtitle="Measured synthetic workloads and defensive credential checks from the current voting round."
        badge={<StatusBadge tone="info">Controlled simulation</StatusBadge>}
      >
        <EmptyState
          title="No simulation runs in this round yet"
          description={
            emptyHint ??
            'An operator can trigger a bounded synthetic vote batch (100 / 1,000 / 10,000) or defensive credential checks from the Operator console.'
          }
        />
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      {bulkRuns.length > 0 && (
        <Card
          title="Synthetic bulk vote runs"
          subtitle="Controlled simulation · Synthetic identities with no enrollment tested against the live unprotected writer and an isolated protected fixture database."
          accent="pink"
          badge={<StatusBadge tone="info">Controlled simulation</StatusBadge>}
        >
          <div className="space-y-4">
            {bulkRuns.map(run => (
              <div
                key={run.id}
                className="rounded-xl border border-origin-border bg-origin-surface p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-origin-border/70 pb-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <ActivityIcon size={16} className="text-origin-cyan" />
                    <span className="font-mono text-sm font-semibold text-origin-text">
                      {run.count ? `${formatNumber(run.count)} synthetic actors` : 'Bulk run'}
                    </span>
                    <StatusBadge tone={runStatusTone(run.status)}>{run.status}</StatusBadge>
                  </div>
                  <div className="font-mono text-xs text-origin-muted">
                    Run {run.id} · Duration: <span className="text-origin-text">{formatDuration(run.durationMs)}</span>
                  </div>
                </div>

                {run.modes ? (
                  <div className="mt-3.5 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-origin-amber/30 bg-origin-panel/80 p-3">
                      <p className="text-xs font-semibold uppercase tracking-wider text-origin-amber">
                        Unprotected baseline (live)
                      </p>
                      <p className="mt-1.5 font-mono text-xs text-origin-text tabular-nums">
                        Attempted {formatNumber(run.modes.unprotected.attempted)} ·{' '}
                        <span className="text-origin-amber font-semibold">
                          Accepted {formatNumber(run.modes.unprotected.accepted)}
                        </span>{' '}
                        · Rejected {formatNumber(run.modes.unprotected.rejected)}
                      </p>
                    </div>

                    <div className="rounded-lg border border-origin-teal/35 bg-origin-panel/80 p-3">
                      <p className="text-xs font-semibold uppercase tracking-wider text-origin-teal">
                        ORIGIN-Protected (isolated fixture DB)
                      </p>
                      <p className="mt-1.5 font-mono text-xs text-origin-text tabular-nums">
                        Attempted {formatNumber(run.modes.protected.attempted)} · Accepted{' '}
                        {formatNumber(run.modes.protected.accepted)} ·{' '}
                        <span className="text-origin-pink font-semibold">
                          Rejected {formatNumber(run.modes.protected.rejected)}
                        </span>
                      </p>
                      {Object.keys(run.modes.protected.rejectionReasons).length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {Object.entries(run.modes.protected.rejectionReasons).map(([code, count]) => (
                            <span
                              key={code}
                              className="rounded border border-origin-pink/40 bg-origin-pink/12 px-2 py-0.5 font-mono text-[11px] text-origin-pink"
                            >
                              {code}: {formatNumber(count ?? 0)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-origin-muted">Waiting for batch metrics…</p>
                )}
              </div>
            ))}
          </div>

          <p className="mt-4 text-xs text-origin-muted">
            Controlled simulation notice: figures reflect this bounded fixture workload on this backend. They do not measure real-world attacker success or prove that all unprotected ballots came from biological humans.
          </p>
        </Card>
      )}

      {checkRuns.length > 0 && (
        <Card
          title="Defensive credential checks"
          subtitle="Controlled simulation · Fixed cryptographic, replay, revocation, and uniqueness cases executed against the actual backend verifier in a fresh fixture database."
          accent="cyan"
          badge={<StatusBadge tone="info">Controlled simulation</StatusBadge>}
        >
          {checkRuns.slice(0, 2).map(run => (
            <div key={run.id} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-origin-muted">
                <div className="flex items-center gap-2">
                  <StatusBadge tone={runStatusTone(run.status)}>{run.status}</StatusBadge>
                  <span className="font-mono">Run {run.id}</span>
                </div>
                <span className="font-mono">Duration: {formatDuration(run.durationMs)}</span>
              </div>

              {run.checks.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-origin-border text-xs uppercase tracking-wider text-origin-muted">
                        <th className="py-2 pr-4 font-semibold">Defensive test case</th>
                        <th className="px-3 py-2 font-semibold">Expected</th>
                        <th className="px-3 py-2 font-semibold">Observed</th>
                        <th className="pl-3 py-2 text-right font-semibold">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-origin-border/60">
                      {run.checks.map(check => (
                        <tr key={check.fixture} className="hover:bg-origin-surface/50">
                          <td className="py-2.5 pr-4 text-xs font-medium text-origin-text">{check.fixture}</td>
                          <td className="px-3 py-2.5 font-mono text-xs text-origin-muted">{check.expected}</td>
                          <td className="px-3 py-2.5 font-mono text-xs text-origin-cyan">{check.observed}</td>
                          <td className="pl-3 py-2.5 text-right">
                            <StatusBadge tone={check.passed ? 'success' : 'danger'}>
                              {check.passed ? 'Pass' : 'Mismatch'}
                            </StatusBadge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-origin-muted">Executing fixture verification cases…</p>
              )}
            </div>
          ))}
        </Card>
      )}
    </div>
  )
}
