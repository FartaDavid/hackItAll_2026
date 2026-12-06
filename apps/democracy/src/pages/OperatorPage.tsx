import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { passwordSchema, usernameSchema } from '@origin/shared'
import type { SessionView } from '@origin/shared'
import { OriginApiError } from '@origin/api-client'
import {
  AlertBanner,
  Button,
  Card,
  ConfirmDialog,
  ErrorDisplay,
  LockIcon,
  PasswordInput,
  RefreshIcon,
  StatusBadge,
  describeError,
  formatNumber,
  usePolling,
} from '@origin/ui'
import { api, isMock } from '../api.js'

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

  // Reset controls state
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
      setResetSuccess(`Demo reset complete. Active round is now ${nextRoundId}. Wallets were preserved.`)
      await pollsPoll.refresh()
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
          subtitle="Sign in with an operator or administrator account to reset the voting round."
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
  const protectedPoll = round?.polls[1]
  const votes = protectedPoll ? protectedPoll.options.reduce((sum, option) => sum + option.votes, 0) : 0
  const controlsDisabled = !round?.demoEnabled || resetting

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="info">Operator console</StatusBadge>
            {round && (
              <span className="rounded-full border border-origin-border-strong bg-origin-panel px-2.5 py-0.5 font-mono text-xs text-origin-muted">
                Active round: {round.id}
              </span>
            )}
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-origin-text sm:text-3xl">
            Round controls
          </h1>
          <p className="mt-1 text-sm text-origin-muted">
            {formatNumber(votes)} wallet {votes === 1 ? 'vote' : 'votes'} in this round
            {protectedPoll ? ` · ${formatNumber(protectedPoll.rejected)} rejected` : ''}.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => navigate('/')}>
          View live public dashboard
        </Button>
      </div>

      {round && !round.demoEnabled && (
        <AlertBanner tone="warning" title="Demo mutations disabled">
          <code>DEMO_ENABLED</code> is false on this deployment. Round reset is locked.
        </AlertBanner>
      )}

      {resetSuccess && (
        <AlertBanner tone="success" title="Round reset">
          {resetSuccess}
        </AlertBanner>
      )}

      {controlError ? <ErrorDisplay error={controlError} title="Operator action failed" /> : null}

      {pollsPoll.error && !round ? (
        <ErrorDisplay error={pollsPoll.error} title="Could not load the voting round" onRetry={() => void pollsPoll.refresh()} />
      ) : null}

      <div className="max-w-xl">
        <Card
          title="Reset demo voting round"
          subtitle="Closes the current round, rotates both poll IDs, and cancels pending requests while keeping wallets and live sessions intact."
          accent="amber"
        >
          <Button variant="secondary" disabled={controlsDisabled || !round} onClick={() => setResetOpen(true)}>
            <RefreshIcon size={16} />
            Reset demo
          </Button>
        </Card>
      </div>

      <ConfirmDialog
        open={resetOpen}
        title={`Reset round ${round?.id ?? ''}?`}
        description="This closes both active polls, invalidates outstanding verification requests, and opens a fresh poll pair with zero votes. Existing wallets keep working."
        confirmLabel="Confirm round reset"
        variant="danger"
        loading={resetting}
        onConfirm={() => void handleConfirmReset()}
        onCancel={() => setResetOpen(false)}
      />
    </div>
  )
}
