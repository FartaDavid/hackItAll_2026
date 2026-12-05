import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { passwordSchema, usernameSchema } from '@origin/shared'
import type { SessionView } from '@origin/shared'
import { OriginApiError } from '@origin/api-client'
import {
  ActivityIcon,
  AlertBanner,
  Button,
  Card,
  ConfirmDialog,
  ErrorDisplay,
  LockIcon,
  PasswordInput,
  RefreshIcon,
  ShieldCheckIcon,
  StatusBadge,
  describeError,
  formatNumber,
  usePolling,
} from '@origin/ui'
import { api, isMock } from '../api.js'
import { RunObservations } from '../components/RunObservations.js'

type BatchSize = 100 | 1000 | 10000
type OptionKey = 'yes' | 'no' | 'abstain'

export function OperatorPage({
  session,
  onSessionChange,
}: {
  session: SessionView
  onSessionChange: (next: SessionView) => void
}) {
  const navigate = useNavigate()
  const isOperator = session.principal === 'admin' || session.principal === 'operator'

  // Login form state
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loginBusy, setLoginBusy] = useState(false)
  const [loginError, setLoginError] = useState<string | null>(null)
  const usernameRef = useRef<HTMLInputElement>(null)

  // Simulator & reset controls state
  const [batchSize, setBatchSize] = useState<BatchSize>(100)
  const [optionKey, setOptionKey] = useState<OptionKey>('yes')
  const [startingRun, setStartingRun] = useState<'bulk' | 'checks' | null>(null)
  const [controlError, setControlError] = useState<unknown>(null)
  const [resetOpen, setResetOpen] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [resetSuccess, setResetSuccess] = useState<string | null>(null)

  const pollsPoll = usePolling({
    fetcher: () => api.request('polls', {}),
    enabled: isOperator,
    intervalMs: 2000,
    errorBackoffMs: 5000,
  })

  const runsPoll = usePolling({
    fetcher: () => api.request('runs', {}),
    enabled: isOperator,
    intervalMs: 2000,
    errorBackoffMs: 5000,
  })

  async function handleLogin(event: FormEvent) {
    event.preventDefault()
    setLoginError(null)
    const parsedUser = usernameSchema.safeParse(username)
    const parsedPass = passwordSchema.safeParse(password)
    if (!parsedUser.success || !parsedPass.success) {
      setLoginError('Invalid username or password.')
      usernameRef.current?.focus()
      return
    }
    setLoginBusy(true)
    try {
      const next = await api.request('adminLogin', {
        body: { username: parsedUser.data, password: parsedPass.data },
      })
      onSessionChange(next)
    } catch (err) {
      if (err instanceof OriginApiError && err.code === 'BAD_LOGIN') {
        setLoginError('Invalid username or password.')
      } else {
        setLoginError(describeError(err).message)
      }
      usernameRef.current?.focus()
    } finally {
      setLoginBusy(false)
    }
  }

  async function handleStartBulkRun() {
    setControlError(null)
    setResetSuccess(null)
    setStartingRun('bulk')
    try {
      await api.request('startRun', {
        body: { scenario: 'bulk_votes', count: batchSize, optionKey },
      })
      await Promise.all([runsPoll.refresh(), pollsPoll.refresh()])
    } catch (err) {
      setControlError(err)
    } finally {
      setStartingRun(null)
    }
  }

  async function handleStartCredentialChecks() {
    setControlError(null)
    setResetSuccess(null)
    setStartingRun('checks')
    try {
      await api.request('startRun', {
        body: { scenario: 'credential_checks' },
      })
      await runsPoll.refresh()
    } catch (err) {
      setControlError(err)
    } finally {
      setStartingRun(null)
    }
  }

  async function handleConfirmReset() {
    const roundId = pollsPoll.data?.id
    if (!roundId) return
    setControlError(null)
    setResetting(true)
    try {
      const { roundId: nextRoundId } = await api.request('reset', {
        body: { roundId, confirm: true },
      })
      setResetOpen(false)
      setResetSuccess(`Demo reset complete. Active round is now ${nextRoundId}. Roster and approved Human Passes were preserved.`)
      await Promise.all([pollsPoll.refresh(), runsPoll.refresh()])
    } catch (err) {
      setControlError(err)
      setResetOpen(false)
    } finally {
      setResetting(false)
    }
  }

  if (!isOperator) {
    return (
      <div className="mx-auto max-w-md py-6 sm:py-10">
        <Card
          title="Democracy operator sign-in"
          subtitle="Sign in with an operator or administrator account scoped to ORIGIN Democracy to run synthetic attack simulations or reset a voting round."
          accent="cyan"
        >
          <form onSubmit={handleLogin} className="space-y-4" noValidate>
            {loginError && (
              <AlertBanner tone="error" title="Sign-in failed">
                {loginError}
              </AlertBanner>
            )}

            <div>
              <label htmlFor="operator-username" className="block text-sm font-medium text-origin-text">
                Operator or admin username
              </label>
              <input
                ref={usernameRef}
                id="operator-username"
                name="username"
                type="text"
                autoComplete="username"
                required
                disabled={loginBusy}
                value={username}
                onChange={event => setUsername(event.target.value)}
                placeholder="demo-operator"
                className="mt-1.5 w-full rounded-lg border border-origin-border-strong bg-origin-surface px-3.5 py-2.5 text-sm text-origin-text placeholder:text-origin-muted/60 focus:border-origin-cyan"
              />
            </div>

            <PasswordInput
              id="operator-password"
              name="password"
              label="Password"
              autoComplete="current-password"
              required
              disabled={loginBusy}
              value={password}
              onChange={event => setPassword(event.target.value)}
              placeholder="Enter operator password"
            />

            <Button type="submit" variant="primary" size="lg" loading={loginBusy} className="w-full">
              <LockIcon size={17} />
              {loginBusy ? 'Signing in…' : 'Sign in to Operator console'}
            </Button>
          </form>

          {isMock && (
            <div className="mt-5 rounded-xl border border-origin-amber/30 bg-origin-amber/8 p-3.5 text-xs text-origin-amber">
              <p className="font-semibold">Mock preview credentials</p>
              <p className="mt-1 text-origin-text/85">
                Use <code className="font-mono text-origin-cyan">demo-operator</code> or{' '}
                <code className="font-mono text-origin-cyan">demo-admin</code> with any 12+ character password (e.g.{' '}
                <code className="font-mono text-origin-cyan">origin-demo-2080</code>).
              </p>
            </div>
          )}
        </Card>
      </div>
    )
  }

  const round = pollsPoll.data
  const runs = runsPoll.data?.items ?? []
  const activeRun = runs.find(r => r.status === 'queued' || r.status === 'running')
  const controlsDisabled = !round?.demoEnabled || Boolean(activeRun) || startingRun !== null || resetting

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="info">Controlled simulation console</StatusBadge>
            {round && (
              <span className="rounded-full border border-origin-border-strong bg-origin-panel px-2.5 py-0.5 font-mono text-xs text-origin-muted">
                Active round: {round.id}
              </span>
            )}
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-origin-text sm:text-3xl">
            AI Attack Simulator &amp; Round Controls
          </h1>
          <p className="mt-1 text-sm text-origin-muted">
            Execute bounded synthetic workloads, run fixed defensive credential verification checks, or rotate the voting round.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => navigate('/')}>
          View live public dashboard
        </Button>
      </div>

      {round && !round.demoEnabled && (
        <AlertBanner tone="warning" title="Demo mutations disabled">
          <code>DEMO_ENABLED</code> is false on this deployment. Synthetic simulations and round reset are locked.
        </AlertBanner>
      )}

      {activeRun && (
        <AlertBanner tone="info" title={`Simulation ${activeRun.status}…`}>
          Run <code className="font-mono">{activeRun.id}</code> ({activeRun.scenario}) is currently executing. Controls are disabled until completion to serialize SQLite writes cleanly.
        </AlertBanner>
      )}

      {resetSuccess && (
        <AlertBanner tone="success" title="Round reset">
          {resetSuccess}
        </AlertBanner>
      )}

      {controlError ? <ErrorDisplay error={controlError} title="Operator action failed" /> : null}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Bulk synthetic votes */}
        <Card
          title="Bulk synthetic vote attack"
          subtitle="Runs N disposable un-enrolled actors against the live unprotected writer and the isolated protected verifier."
          accent="pink"
          badge={<StatusBadge tone="info">Controlled simulation</StatusBadge>}
        >
          <div className="space-y-5">
            <fieldset>
              <legend className="text-xs font-semibold uppercase tracking-wider text-origin-muted">
                Batch size
              </legend>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {([100, 1000, 10000] as const).map(size => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={batchSize === size}
                    disabled={controlsDisabled}
                    onClick={() => setBatchSize(size)}
                    className={`rounded-xl border py-2.5 font-mono text-sm font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                      batchSize === size
                        ? 'border-origin-pink bg-origin-pink/18 text-origin-text'
                        : 'border-origin-border-strong bg-origin-surface text-origin-muted hover:text-origin-text'
                    }`}
                  >
                    {formatNumber(size)}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend className="text-xs font-semibold uppercase tracking-wider text-origin-muted">
                Target option for synthetic votes
              </legend>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {([
                  { key: 'yes', label: 'Yes' },
                  { key: 'no', label: 'No' },
                  { key: 'abstain', label: 'Abstain' },
                ] as const).map(opt => (
                  <button
                    key={opt.key}
                    type="button"
                    aria-pressed={optionKey === opt.key}
                    disabled={controlsDisabled}
                    onClick={() => setOptionKey(opt.key)}
                    className={`rounded-xl border py-2 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                      optionKey === opt.key
                        ? 'border-origin-cyan bg-origin-cyan/18 text-origin-cyan'
                        : 'border-origin-border-strong bg-origin-surface text-origin-muted hover:text-origin-text'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </fieldset>

            <Button
              variant="danger"
              size="lg"
              className="w-full"
              disabled={controlsDisabled}
              loading={startingRun === 'bulk'}
              onClick={() => void handleStartBulkRun()}
            >
              <ActivityIcon size={18} />
              Run {formatNumber(batchSize)} synthetic votes
            </Button>
          </div>
        </Card>

        {/* Credential checks & Reset */}
        <div className="space-y-6">
          <Card
            title="Defensive credential checks"
            subtitle="Tests forged passes, modified claims, copied passes without WebAuthn, challenge/code replays, duplicate ballots, expired/revoked passes, and a valid control."
            accent="cyan"
            badge={<StatusBadge tone="info">Controlled simulation</StatusBadge>}
          >
            <Button
              variant="primary"
              size="lg"
              className="w-full"
              disabled={controlsDisabled}
              loading={startingRun === 'checks'}
              onClick={() => void handleStartCredentialChecks()}
            >
              <ShieldCheckIcon size={18} />
              Run credential checks
            </Button>
          </Card>

          <Card
            title="Reset demo voting round"
            subtitle="Closes the current round, rotates both poll IDs, and cancels pending requests while keeping the roster, active Human Passes, and live sessions intact."
            accent="amber"
          >
            <Button
              variant="secondary"
              disabled={controlsDisabled || !round}
              onClick={() => setResetOpen(true)}
            >
              <RefreshIcon size={16} />
              Reset demo
            </Button>
          </Card>
        </div>
      </div>

      {/* Live run results */}
      <RunObservations
        runs={runs}
        emptyHint="Trigger a bulk synthetic vote batch or defensive credential checks above to inspect live measured output."
      />

      <ConfirmDialog
        open={resetOpen}
        title={`Reset round ${round?.id ?? ''}?`}
        description="This closes both active polls, invalidates outstanding verification requests, and opens a fresh poll pair with zero votes. Enrolled participants keep their valid Human Passes."
        confirmLabel="Confirm round reset"
        variant="danger"
        loading={resetting}
        onConfirm={() => void handleConfirmReset()}
        onCancel={() => setResetOpen(false)}
      />
    </div>
  )
}
