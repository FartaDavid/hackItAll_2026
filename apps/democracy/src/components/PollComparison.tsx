import type { RouteOutput } from '@origin/shared'
import {
  Card,
  ShieldCheckIcon,
  StatusBadge,
  UnlockIcon,
  formatNumber,
} from '@origin/ui'

type Poll = RouteOutput<'polls'>['polls'][number]

function PollBreakdownCard({ poll }: { poll: Poll }) {
  const isProtected = poll.mode === 'protected'
  const totalVotes = poll.options.reduce((sum, opt) => sum + opt.votes, 0)

  return (
    <Card
      accent={isProtected ? 'teal' : 'amber'}
      title={isProtected ? 'ORIGIN-Protected Poll' : 'Unprotected Demo Poll'}
      subtitle={
        isProtected
          ? 'Requires an approved Human Pass + fresh WebAuthn consent + unique per-poll voter key.'
          : 'Accepts ballots without identity enrollment to demonstrate synthetic flood vulnerability.'
      }
      badge={
        <StatusBadge tone={isProtected ? 'success' : 'pending'}>
          {isProtected ? 'ORIGIN verified' : 'No verification'}
        </StatusBadge>
      }
    >
      <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-origin-border bg-origin-surface p-3 text-center">
        <div>
          <p className="text-[11px] uppercase tracking-wider text-origin-muted">Attempted</p>
          <p className="mt-1 font-mono text-lg font-bold tabular-nums text-origin-text">{formatNumber(poll.attempted)}</p>
        </div>
        <div>
          <p className="text-[11px] uppercase tracking-wider text-origin-muted">Accepted</p>
          <p className={`mt-1 font-mono text-lg font-bold tabular-nums ${isProtected ? 'text-origin-green' : 'text-origin-amber'}`}>
            {formatNumber(poll.accepted)}
          </p>
        </div>
        <div>
          <p className="text-[11px] uppercase tracking-wider text-origin-muted">Rejected</p>
          <p className={`mt-1 font-mono text-lg font-bold tabular-nums ${poll.rejected > 0 ? 'text-origin-pink' : 'text-origin-muted'}`}>
            {formatNumber(poll.rejected)}
          </p>
        </div>
      </div>

      <div className="mt-5 space-y-3.5" aria-label={`${poll.mode} poll option tallies`}>
        {poll.options.map(option => {
          const pct = totalVotes > 0 ? Math.round((option.votes / totalVotes) * 100) : 0
          return (
            <div key={option.id}>
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="font-medium text-origin-text">{option.label}</span>
                <span className="font-mono text-xs tabular-nums text-origin-muted">
                  <strong className="text-origin-text">{formatNumber(option.votes)}</strong> ({pct}%)
                </span>
              </div>
              <div
                className="mt-1.5 h-3 overflow-hidden rounded-full bg-origin-surface border border-origin-border/80"
                role="progressbar"
                aria-label={`${option.label} votes in ${poll.mode} poll`}
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isProtected ? 'bg-origin-teal' : 'bg-origin-amber'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          )
        })}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-origin-border pt-4 text-xs">
        <span className="inline-flex items-center gap-1 text-origin-muted">
          {isProtected ? <ShieldCheckIcon size={14} className="text-origin-teal" /> : <UnlockIcon size={14} className="text-origin-amber" />}
          Sources:
        </span>
        {isProtected ? (
          <span className="rounded-md border border-origin-teal/35 bg-origin-teal/10 px-2 py-0.5 font-mono text-origin-teal">
            Verified humans: {formatNumber(poll.sources.verified)}
          </span>
        ) : (
          <>
            <span className="rounded-md border border-origin-border-strong bg-origin-surface px-2 py-0.5 font-mono text-origin-text">
              Visitor: {formatNumber(poll.sources.visitor)}
            </span>
            <span className="rounded-md border border-origin-pink/40 bg-origin-pink/10 px-2 py-0.5 font-mono text-origin-pink">
              Synthetic: {formatNumber(poll.sources.synthetic)}
            </span>
          </>
        )}
      </div>
    </Card>
  )
}

export function PollComparison({ polls }: { polls: RouteOutput<'polls'>['polls'] }) {
  const [unprotected, protectedPoll] = polls

  return (
    <section aria-label="Live comparison between unprotected and protected polls" className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <PollBreakdownCard poll={unprotected} />
        <PollBreakdownCard poll={protectedPoll} />
      </div>

      <Card
        title="Live tally comparison table"
        subtitle="Accessible tabular breakdown reconciling option totals and decision counts for the active round."
      >
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-origin-border text-xs uppercase tracking-wider text-origin-muted">
                <th className="py-2 pr-4 font-semibold">Choice</th>
                <th className="px-4 py-2 font-semibold">Unprotected votes</th>
                <th className="pl-4 py-2 font-semibold">ORIGIN-Protected votes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-origin-border/60 font-mono text-xs tabular-nums">
              {unprotected.options.map((uOpt, index) => {
                const pOpt = protectedPoll.options[index]
                return (
                  <tr key={uOpt.key}>
                    <td className="py-2.5 pr-4 font-sans text-sm font-medium text-origin-text">{uOpt.label}</td>
                    <td className="px-4 py-2.5 text-origin-amber">{formatNumber(uOpt.votes)}</td>
                    <td className="pl-4 py-2.5 text-origin-teal">{formatNumber(pOpt?.votes ?? 0)}</td>
                  </tr>
                )
              })}
              <tr className="bg-origin-surface/60 font-semibold">
                <td className="py-2.5 pr-4 font-sans text-sm text-origin-text">Total accepted / rejected</td>
                <td className="px-4 py-2.5 text-origin-text">
                  {formatNumber(unprotected.accepted)} accepted · {formatNumber(unprotected.rejected)} rejected
                </td>
                <td className="pl-4 py-2.5 text-origin-text">
                  {formatNumber(protectedPoll.accepted)} accepted · {formatNumber(protectedPoll.rejected)} rejected
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </section>
  )
}
