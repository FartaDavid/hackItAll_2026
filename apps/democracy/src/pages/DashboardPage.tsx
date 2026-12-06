import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { OriginApiError } from '@origin/api-client'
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
  usePageRestore,
  usePolling,
  siteOrigin,
} from '@origin/ui'
import { api, clearPendingVote, forgetLocalVotes, hasVotedLocally, markVotedLocally, savePendingVote } from '../api.js'
import { PollResults } from '../components/PollResults.js'

export function DashboardPage() {
  const navigate = useNavigate()
  const [selectedOptionId, setSelectedOptionId] = useState<string>('')
  const [submitting, setSubmitting] = useState(false)
  const [voteError, setVoteError] = useState<unknown>(null)
  const [roundResetNotice, setRoundResetNotice] = useState(false)
  const lastRoundIdRef = useRef<string | null>(null)
  const [startingOver, setStartingOver] = useState(false)
  // Coming back from Wallet with the browser's Back button restores this page with the button still spinning.
  usePageRestore(() => setSubmitting(false))

  const pollsPoll = usePolling({
    fetcher: () => api.request('polls', {}),
    intervalMs: 2000,
    errorBackoffMs: 5000,
    onData: nextRound => {
      if (lastRoundIdRef.current && lastRoundIdRef.current !== nextRound.id) {
        setSelectedOptionId('')
        setVoteError(null)
        setRoundResetNotice(true)
      }
      lastRoundIdRef.current = nextRound.id
    },
  })

  const round = pollsPoll.data
  const activePoll = round ? round.polls[1] : null
  // The server knows this session voted. The local marker keeps the button off if the session has since expired.
  const alreadyVoted = Boolean(activePoll && (activePoll.voted || hasVotedLocally(activePoll.id)))

  async function handleStartProtectedVote() {
    if (!activePoll || !selectedOptionId || alreadyVoted) return
    setVoteError(null)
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
      // This browser already voted. Remember it, so the button turns off instead of failing again.
      if (err instanceof OriginApiError && err.code === 'DUPLICATE_VOTE') {
        markVotedLocally(activePoll.id)
        void pollsPoll.refresh()
      }
      setVoteError(err)
      setSubmitting(false)
    }
  }

  // On a shared computer, the next person starts a fresh Democracy session. Their own wallet still decides: a wallet
  // that already voted is stopped in Wallet, before any fingerprint prompt.
  async function startOver() {
    setStartingOver(true)
    try {
      await api.logout().catch(() => undefined)
      forgetLocalVotes()
      clearPendingVote()
      window.location.reload()
    } finally {
      setStartingOver(false)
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
      <section className="rounded-2xl border border-origin-cyan/35 bg-gradient-to-br from-[#10243a] via-origin-panel to-origin-surface p-6 sm:p-8 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {pollsPoll.stale && <StatusBadge tone="pending">Stale · Reconnecting</StatusBadge>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => navigate('/operator')}>
              <TerminalIcon size={14} />
              Operator controls
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void pollsPoll.refresh()}>
              <RefreshIcon size={14} />
              Refresh
            </Button>
          </div>
        </div>

        <h1 className="mt-2 text-2xl font-bold leading-snug tracking-tight text-origin-text sm:text-3xl">
          {activePoll.question}
        </h1>
      </section>

      {roundResetNotice && (
        <AlertBanner tone="info" title="New voting round started">
          An operator reset the round. Your selection was cleared and the tallies now start from zero.
        </AlertBanner>
      )}

      <Card title="Cast your vote" accent="teal">
        {alreadyVoted && (
          <div className="mb-4">
            <AlertBanner tone="success" title="You already voted">
              Your vote in this poll is counted. Each wallet can vote once.
              <div className="mt-2">
                <button
                  type="button"
                  disabled={startingOver}
                  onClick={() => void startOver()}
                  className="text-xs font-medium text-origin-cyan underline underline-offset-2 hover:text-origin-text disabled:opacity-50"
                >
                  Someone else wants to vote on this computer
                </button>
              </div>
            </AlertBanner>
          </div>
        )}

        {voteError && !(alreadyVoted && voteError instanceof OriginApiError && voteError.code === 'DUPLICATE_VOTE') ? (
          <div className="mb-4">
            <ErrorDisplay error={voteError} title="Could not submit vote" />
          </div>
        ) : null}

        <fieldset>
          <legend className="sr-only">Choose your response</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {activePoll.options.map(option => {
              const checked = selectedOptionId === option.id
              return (
                <label
                  key={option.id}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3.5 transition-colors ${
                    checked
                      ? 'border-origin-teal bg-origin-teal/15 text-origin-text'
                      : 'border-origin-border-strong bg-origin-surface text-origin-muted hover:border-origin-cyan/50 hover:text-origin-text'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="poll-choice"
                      value={option.id}
                      checked={checked}
                      disabled={submitting || alreadyVoted}
                      onChange={() => setSelectedOptionId(option.id)}
                      className="accent-origin-teal"
                    />
                    <span className="text-base font-semibold">{option.label}</span>
                  </span>
                  {checked && <CheckCircleIcon size={17} className="text-origin-teal" />}
                </label>
              )
            })}
          </div>
        </fieldset>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
          <Button
            variant="teal"
            size="lg"
            disabled={!selectedOptionId || alreadyVoted}
            loading={submitting}
            onClick={() => void handleStartProtectedVote()}
          >
            <ShieldCheckIcon size={18} />
            {alreadyVoted ? 'Already voted' : 'Vote with ORIGIN Wallet'}
          </Button>
          <p className="text-xs text-origin-muted">
            You will confirm your choice with your fingerprint, face or screen lock in{' '}
            <a href={siteOrigin('wallet')} className="inline-flex items-center gap-1 font-medium text-origin-cyan hover:underline">
              ORIGIN Wallet
              <ExternalLinkIcon size={12} />
            </a>
            .
          </p>
        </div>
      </Card>

      <PollResults poll={activePoll} />
    </div>
  )
}
