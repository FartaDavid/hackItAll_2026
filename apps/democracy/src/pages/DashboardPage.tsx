import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { localOrigin } from '@origin/shared'
import {
  AlertBanner,
  Button,
  Card,
  CheckCircleIcon,
  ErrorDisplay,
  ExternalLinkIcon,
  LoadingState,
  RefreshIcon,
  ShieldCheckIcon,
  StatusBadge,
  TerminalIcon,
  UnlockIcon,
  VoteIcon,
  usePolling,
} from '@origin/ui'
import { api, savePendingVote } from '../api.js'
import { PollComparison } from '../components/PollComparison.js'
import { RunObservations } from '../components/RunObservations.js'

function makeSubmissionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `vote_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`
  }
  return `vote_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

export function DashboardPage() {
  const navigate = useNavigate()
  const [activeMode, setActiveMode] = useState<'unprotected' | 'protected'>('protected')
  const [selectedOptionId, setSelectedOptionId] = useState<string>('')
  const [submitting, setSubmitting] = useState(false)
  const [voteError, setVoteError] = useState<unknown>(null)
  const [visitorSuccess, setVisitorSuccess] = useState<string | null>(null)
  const [roundResetNotice, setRoundResetNotice] = useState(false)
  const lastRoundIdRef = useRef<string | null>(null)

  const pollsPoll = usePolling({
    fetcher: () => api.request('polls', {}),
    intervalMs: 2000,
    errorBackoffMs: 5000,
    onData: nextRound => {
      if (lastRoundIdRef.current && lastRoundIdRef.current !== nextRound.id) {
        setSelectedOptionId('')
        setVisitorSuccess(null)
        setVoteError(null)
        setRoundResetNotice(true)
      }
      lastRoundIdRef.current = nextRound.id
    },
  })

  const runsPoll = usePolling({
    fetcher: () => api.request('runs', {}),
    intervalMs: 2000,
    errorBackoffMs: 5000,
  })

  const round = pollsPoll.data
  const activePoll = round ? (activeMode === 'unprotected' ? round.polls[0] : round.polls[1]) : null

  function switchMode(next: 'unprotected' | 'protected') {
    setActiveMode(next)
    setSelectedOptionId('')
    setVoteError(null)
    setVisitorSuccess(null)
  }

  async function handleCastUnprotected() {
    if (!activePoll || !selectedOptionId) return
    setVoteError(null)
    setVisitorSuccess(null)
    setSubmitting(true)
    try {
      const option = activePoll.options.find(o => o.id === selectedOptionId)
      await api.request('visitVote', {
        body: {
          pollId: activePoll.id,
          optionId: selectedOptionId,
          submissionId: makeSubmissionId(),
        },
      })
      setVisitorSuccess(`Unprotected demo ballot recorded for "${option?.label ?? 'your choice'}".`)
      setSelectedOptionId('')
      await pollsPoll.refresh()
    } catch (err) {
      setVoteError(err)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleStartProtectedVote() {
    if (!activePoll || !selectedOptionId) return
    setVoteError(null)
    setVisitorSuccess(null)
    setSubmitting(true)
    try {
      const option = activePoll.options.find(o => o.id === selectedOptionId)
      const created = await api.request('createVerification', {
        body: {
          pollId: activePoll.id,
          optionId: selectedOptionId,
        },
      })
      const parsedRedirect = new URL(created.redirectUrl)
      if ((parsedRedirect.protocol !== 'http:' && parsedRedirect.protocol !== 'https:') || parsedRedirect.pathname !== '/verify') {
        throw new Error('Blocked redirect to an unexpected Wallet destination.')
      }
      savePendingVote({
        requestId: created.requestId,
        state: created.state,
        pollId: activePoll.id,
        optionLabel: option?.label ?? 'Selected option',
      })
      window.location.assign(parsedRedirect.toString())
    } catch (err) {
      setVoteError(err)
      setSubmitting(false)
    }
  }

  if (pollsPoll.loading && !round) {
    return <LoadingState label="Loading ORIGIN Democracy polls…" />
  }

  if (pollsPoll.error && !round) {
    return (
      <ErrorDisplay
        error={pollsPoll.error}
        title="Could not load the active voting round"
        onRetry={() => void pollsPoll.refresh()}
      />
    )
  }

  if (!round || !activePoll) return null

  return (
    <div className="space-y-8">
      {/* Framing hero & question */}
      <section className="rounded-2xl border border-origin-cyan/35 bg-gradient-to-br from-[#10243a] via-origin-panel to-origin-surface p-6 sm:p-8 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="info">Year 2080 · Live Public Vote</StatusBadge>
            <span className="rounded-full border border-origin-border-strong bg-origin-bg/70 px-2.5 py-0.5 font-mono text-xs text-origin-muted">
              Round {round.id}
            </span>
            {(pollsPoll.stale || runsPoll.stale) && (
              <StatusBadge tone="pending">Stale · Reconnecting</StatusBadge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => navigate('/operator')}>
              <TerminalIcon size={14} />
              Operator controls
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void Promise.all([pollsPoll.refresh(), runsPoll.refresh()])}
            >
              <RefreshIcon size={14} />
              Refresh
            </Button>
          </div>
        </div>

        <p className="mt-4 font-mono text-xs uppercase tracking-[0.16em] text-origin-teal">
          Being human is no longer a behavior. It&apos;s an origin.
        </p>
        <h1 className="mt-2 text-2xl font-bold leading-snug tracking-tight text-origin-text sm:text-3xl">
          {activePoll.question}
        </h1>
        <p className="mt-2.5 max-w-3xl text-sm text-origin-muted">
          Compare an intentionally unprotected baseline poll against an ORIGIN-protected poll backed by in-person enrollment, signed Human Passes, fresh WebAuthn consent, and one-person-one-vote database invariants.
        </p>
      </section>

      {roundResetNotice && (
        <AlertBanner tone="info" title="New voting round started">
          An operator reset the demo round. Stale ballot selections were cleared and live tallies now reflect round{' '}
          <code className="font-mono">{round.id}</code>.
        </AlertBanner>
      )}

      {/* Interactive voting box */}
      <Card
        title="Cast your vote"
        subtitle="Switch modes to compare unprotected demo voting against ORIGIN Human Pass verification."
        accent={activeMode === 'protected' ? 'teal' : 'amber'}
        badge={
          <div role="tablist" aria-label="Select poll voting mode" className="inline-flex rounded-xl border border-origin-border bg-origin-surface p-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'unprotected'}
              onClick={() => switchMode('unprotected')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                activeMode === 'unprotected'
                  ? 'bg-origin-amber/20 text-origin-amber border border-origin-amber/45'
                  : 'text-origin-muted hover:text-origin-text border border-transparent'
              }`}
            >
              <UnlockIcon size={14} />
              Unprotected poll
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'protected'}
              onClick={() => switchMode('protected')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                activeMode === 'protected'
                  ? 'bg-origin-teal/20 text-origin-teal border border-origin-teal/45'
                  : 'text-origin-muted hover:text-origin-text border border-transparent'
              }`}
            >
              <ShieldCheckIcon size={14} />
              ORIGIN-Protected poll
            </button>
          </div>
        }
      >
        {activeMode === 'unprotected' && !round.demoEnabled && (
          <div className="mb-4">
            <AlertBanner tone="warning" title="Unprotected demo voting is disabled">
              Unprotected voting is turned off in this deployment configuration. Switch to ORIGIN-Protected mode to cast a verified ballot.
            </AlertBanner>
          </div>
        )}

        {visitorSuccess && (
          <div className="mb-4">
            <AlertBanner tone="success" title="Ballot accepted">
              {visitorSuccess}
            </AlertBanner>
          </div>
        )}

        {voteError ? (
          <div className="mb-4">
            <ErrorDisplay error={voteError} title="Could not submit vote" />
          </div>
        ) : null}

        <fieldset>
          <legend className="text-sm font-medium text-origin-text">
            Choose your response ({activeMode === 'protected' ? 'verified via ORIGIN Wallet' : 'no identity check'})
          </legend>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {activePoll.options.map(option => {
              const checked = selectedOptionId === option.id
              return (
                <label
                  key={option.id}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3.5 transition-colors ${
                    checked
                      ? activeMode === 'protected'
                        ? 'border-origin-teal bg-origin-teal/15 text-origin-text'
                        : 'border-origin-amber bg-origin-amber/15 text-origin-text'
                      : 'border-origin-border-strong bg-origin-surface text-origin-muted hover:border-origin-cyan/50 hover:text-origin-text'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <input
                      type="radio"
                      name={`poll-choice-${activeMode}`}
                      value={option.id}
                      checked={checked}
                      disabled={submitting}
                      onChange={() => setSelectedOptionId(option.id)}
                      className={activeMode === 'protected' ? 'accent-origin-teal' : 'accent-origin-amber'}
                    />
                    <span className="text-base font-semibold">{option.label}</span>
                  </span>
                  {checked && <CheckCircleIcon size={17} className={activeMode === 'protected' ? 'text-origin-teal' : 'text-origin-amber'} />}
                </label>
              )
            })}
          </div>
        </fieldset>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
          {activeMode === 'unprotected' ? (
            <Button
              variant="primary"
              size="lg"
              disabled={!selectedOptionId || !round.demoEnabled}
              loading={submitting}
              onClick={() => void handleCastUnprotected()}
            >
              <VoteIcon size={18} />
              Cast demo vote
            </Button>
          ) : (
            <Button
              variant="teal"
              size="lg"
              disabled={!selectedOptionId}
              loading={submitting}
              onClick={() => void handleStartProtectedVote()}
            >
              <ShieldCheckIcon size={18} />
              Verify with ORIGIN
            </Button>
          )}

          {activeMode === 'protected' ? (
            <p className="text-xs text-origin-muted">
              Redirects to{' '}
              <a href={localOrigin('wallet')} className="inline-flex items-center gap-1 font-medium text-origin-cyan hover:underline">
                ORIGIN Wallet
                <ExternalLinkIcon size={12} />
              </a>{' '}
              for fresh passkey approval of your exact choice.
            </p>
          ) : (
            <p className="text-xs text-origin-muted">
              Anyone — or any automated script — can submit multiple votes in this baseline mode.
            </p>
          )}
        </div>
      </Card>

      {/* Live side-by-side results */}
      <PollComparison polls={round.polls} />

      {/* Recent controlled simulation summaries */}
      <RunObservations runs={runsPoll.data?.items ?? []} />
    </div>
  )
}
