import type { RouteOutput } from '@origin/shared'
import { Card, formatNumber } from '@origin/ui'

type Poll = RouteOutput<'polls'>['polls'][number]

export function PollResults({ poll }: { poll: Poll }) {
  const totalVotes = poll.options.reduce((sum, opt) => sum + opt.votes, 0)

  return (
    <Card accent="teal" title="Results">
      <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-origin-border bg-origin-surface p-3 text-center">
        <div>
          <p className="text-[11px] uppercase tracking-wider text-origin-muted">Attempted</p>
          <p className="mt-1 font-mono text-lg font-bold tabular-nums text-origin-text">{formatNumber(poll.attempted)}</p>
        </div>
        <div>
          <p className="text-[11px] uppercase tracking-wider text-origin-muted">Accepted</p>
          <p className="mt-1 font-mono text-lg font-bold tabular-nums text-origin-green">{formatNumber(poll.accepted)}</p>
        </div>
        <div>
          <p className="text-[11px] uppercase tracking-wider text-origin-muted">Rejected</p>
          <p className={`mt-1 font-mono text-lg font-bold tabular-nums ${poll.rejected > 0 ? 'text-origin-pink' : 'text-origin-muted'}`}>
            {formatNumber(poll.rejected)}
          </p>
        </div>
      </div>

      <div className="mt-5 space-y-3.5" aria-label="Poll option tallies">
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
                aria-label={`${option.label} votes`}
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="h-full rounded-full bg-origin-teal transition-all duration-300" style={{ width: `${pct}%` }} />
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}
