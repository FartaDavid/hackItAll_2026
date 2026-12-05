import { useCallback, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { enrollmentToken } from '@origin/shared'
import type { RouteOutput } from '@origin/shared'
import {
  AlertBanner,
  Button,
  CameraIcon,
  Card,
  Countdown,
  EmptyState,
  ErrorDisplay,
  LoadingState,
  QrCodeIcon,
  RefreshIcon,
  StatCard,
  StatusBadge,
  describeRejectionReason,
  extractEnrollmentToken,
  formatUnixTime,
  usePolling,
} from '@origin/ui'
import { api, isMock } from '../api.js'
import { EnrollmentDecisionPanel } from '../components/EnrollmentDecisionPanel.js'
import { QrScanner } from '../components/QrScanner.js'

type QueueStatus = 'pending' | 'approved' | 'rejected' | 'expired'
type Enrollment = RouteOutput<'resolveEnrollment'>

export function DashboardPage() {
  const [queueTab, setQueueTab] = useState<QueueStatus>('pending')
  const [intakeMode, setIntakeMode] = useState<'none' | 'scan' | 'manual'>('none')
  const [codeInput, setCodeInput] = useState('')
  const [resolving, setResolving] = useState(false)
  const [resolveError, setResolveError] = useState<unknown>(null)
  const [resolved, setResolved] = useState<{ enrollment: Enrollment; token: string } | null>(null)
  const [decisionBanner, setDecisionBanner] = useState<{
    decision: 'approve' | 'reject'
    enrollmentId: string
    passId: string | null
    seatCode?: string
  } | null>(null)
  const codeInputRef = useRef<HTMLInputElement>(null)

  const statsPoll = usePolling({
    fetcher: () => api.request('stats', {}),
    intervalMs: 2000,
    errorBackoffMs: 5000,
  })

  const queuePoll = usePolling({
    fetcher: () => api.request('enrollments', { query: { status: queueTab } }),
    intervalMs: 2000,
    errorBackoffMs: 5000,
  })

  const rosterPoll = usePolling({
    fetcher: () => api.request('roster', {}),
    intervalMs: 10000,
    errorBackoffMs: 10000,
  })

  const refreshAll = useCallback(async () => {
    await Promise.all([statsPoll.refresh(), queuePoll.refresh(), rosterPoll.refresh()])
  }, [queuePoll, rosterPoll, statsPoll])

  const resolveRawCode = useCallback(async (raw: string) => {
    setResolveError(null)
    setDecisionBanner(null)
    const clean = extractEnrollmentToken(raw)
    if (!enrollmentToken.safeParse(clean).success) {
      setResolveError(new Error('Enter a valid 22-character enrollment code or ORIGIN-ENROLL-1:<token> QR payload.'))
      return
    }
    setResolving(true)
    try {
      const enrollment = await api.request('resolveEnrollment', { body: { token: clean } })
      setResolved({ enrollment, token: clean })
      setIntakeMode('none')
      void rosterPoll.refresh()
    } catch (err) {
      setResolveError(err)
    } finally {
      setResolving(false)
    }
  }, [rosterPoll])

  function handleManualSubmit(event: FormEvent) {
    event.preventDefault()
    void resolveRawCode(codeInput)
  }

  const handleScanDetected = useCallback((rawText: string) => {
    setCodeInput(rawText)
    void resolveRawCode(rawText)
  }, [resolveRawCode])

  function openManualEntry() {
    setResolved(null)
    setResolveError(null)
    setIntakeMode('manual')
    setTimeout(() => codeInputRef.current?.focus(), 0)
  }

  function handleTabChange(next: QueueStatus) {
    setQueueTab(next)
    setTimeout(() => void queuePoll.refresh(), 0)
  }

  const stats = statsPoll.data
  const items = queuePoll.data?.items ?? []

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-origin-text sm:text-3xl">
            Physical enrollment desk
          </h1>
          <p className="mt-1 text-sm text-origin-muted">
            Verify participants in person, assign an unused demo roster seat, and issue signed Ed25519 Human Passes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(statsPoll.stale || queuePoll.stale) && (
            <StatusBadge tone="pending">Reconnecting…</StatusBadge>
          )}
          <Button variant="secondary" size="sm" onClick={() => void refreshAll()}>
            <RefreshIcon size={14} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Summary statistics */}
      <section aria-label="Enrollment and pass statistics">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <StatCard label="Pending" value={stats?.pending ?? '—'} tone="pending" />
          <StatCard label="Approved" value={stats?.approved ?? '—'} tone="success" />
          <StatCard label="Rejected" value={stats?.rejected ?? '—'} tone="danger" />
          <StatCard label="Expired" value={stats?.expired ?? '—'} tone="neutral" />
          <StatCard label="Valid passes" value={stats?.validPasses ?? '—'} tone="info" />
          <StatCard label="Revoked" value={stats?.revokedPasses ?? '—'} tone="danger" />
        </div>
      </section>

      {decisionBanner && (
        <AlertBanner
          tone={decisionBanner.decision === 'approve' ? 'success' : 'info'}
          title={decisionBanner.decision === 'approve' ? 'Human Pass issued' : 'Enrollment rejected'}
        >
          {decisionBanner.decision === 'approve' ? (
            <p>
              Enrollment <code className="font-mono">{decisionBanner.enrollmentId}</code> approved for seat{' '}
              <strong className="font-mono text-origin-green">{decisionBanner.seatCode}</strong>. Pass{' '}
              <code className="font-mono">{decisionBanner.passId}</code> is now visible in the participant&apos;s Wallet.
            </p>
          ) : (
            <p>
              Enrollment <code className="font-mono">{decisionBanner.enrollmentId}</code> was marked rejected and logged in the audit trail.
            </p>
          )}
        </AlertBanner>
      )}

      {/* Verify participant intake */}
      <Card
        title="Verify a participant"
        subtitle="Scan the participant's Wallet enrollment QR code with this device's camera, or paste/enter their 22-character code manually."
        accent="cyan"
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={intakeMode === 'scan' ? 'teal' : 'primary'}
              onClick={() => {
                setResolved(null)
                setResolveError(null)
                setIntakeMode(m => (m === 'scan' ? 'none' : 'scan'))
              }}
            >
              <CameraIcon size={16} />
              Scan QR
            </Button>
            <Button
              variant={intakeMode === 'manual' ? 'teal' : 'secondary'}
              onClick={() => {
                if (intakeMode === 'manual') setIntakeMode('none')
                else openManualEntry()
              }}
            >
              <QrCodeIcon size={16} />
              Enter code
            </Button>
          </div>
        }
      >
        {resolveError ? (
          <div className="mb-4">
            <ErrorDisplay error={resolveError} title="Could not resolve enrollment code" />
          </div>
        ) : null}

        {intakeMode === 'scan' && (
          <QrScanner
            onDetected={handleScanDetected}
            onClose={() => setIntakeMode('none')}
            onSwitchManual={openManualEntry}
          />
        )}

        {intakeMode === 'manual' && (
          <form onSubmit={handleManualSubmit} className="rounded-xl border border-origin-border-strong bg-origin-surface p-4 sm:p-5">
            <label htmlFor="authority-manual-code" className="block text-sm font-medium text-origin-text">
              Enrollment QR payload or manual code
            </label>
            <p className="mt-1 text-xs text-origin-muted">
              Accepts <code className="font-mono text-origin-cyan">ORIGIN-ENROLL-1:&lt;22-char-token&gt;</code> or the bare 22-character token.
            </p>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row">
              <input
                ref={codeInputRef}
                id="authority-manual-code"
                type="text"
                value={codeInput}
                disabled={resolving}
                onChange={event => setCodeInput(event.target.value)}
                placeholder="ORIGIN-ENROLL-1:AAAAAAAAAAAAAAAAAAAAAA"
                className="flex-1 rounded-lg border border-origin-border-strong bg-origin-panel px-3.5 py-2.5 font-mono text-sm text-origin-text placeholder:text-origin-muted/50 focus:border-origin-cyan"
              />
              <Button type="submit" variant="primary" loading={resolving}>
                Resolve code
              </Button>
            </div>
            {isMock && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-origin-amber">
                <span>Quick test code:</span>
                <button
                  type="button"
                  onClick={() => setCodeInput(`ORIGIN-ENROLL-1:${'A'.repeat(22)}`)}
                  className="rounded border border-origin-amber/40 bg-origin-amber/10 px-2 py-0.5 font-mono hover:bg-origin-amber/20 cursor-pointer"
                >
                  ORIGIN-ENROLL-1:{'A'.repeat(22)}
                </button>
              </div>
            )}
          </form>
        )}

        {resolved && (
          <div className="mt-4">
            <EnrollmentDecisionPanel
              enrollment={resolved.enrollment}
              token={resolved.token}
              roster={rosterPoll.data?.items ?? []}
              rosterLoading={rosterPoll.loading}
              onCompleted={outcome => {
                setDecisionBanner(outcome)
                setResolved(null)
                setCodeInput('')
                void refreshAll()
              }}
              onEnterFreshCode={() => {
                setCodeInput('')
                openManualEntry()
              }}
              onCancel={() => setResolved(null)}
            />
          </div>
        )}

        {intakeMode === 'none' && !resolved && (
          <p className="text-sm text-origin-muted">
            Select <strong className="text-origin-text">Scan QR</strong> or <strong className="text-origin-text">Enter code</strong> above when a participant presents their Wallet enrollment code. Resolving a code does not consume it until you confirm a decision.
          </p>
        )}
      </Card>

      {/* Enrollment queue */}
      <Card
        title="Enrollment requests"
        subtitle="Up to 50 most recent requests. Tokens, JWTs, and authenticator metadata are never displayed in this queue."
        badge={
          <div role="tablist" aria-label="Filter enrollment requests by status" className="flex flex-wrap gap-1.5">
            {(['pending', 'approved', 'rejected', 'expired'] as const).map(status => (
              <button
                key={status}
                type="button"
                role="tab"
                aria-selected={queueTab === status}
                onClick={() => handleTabChange(status)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition-colors cursor-pointer ${
                  queueTab === status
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
        {queuePoll.loading && !queuePoll.data ? (
          <LoadingState label="Loading enrollment queue…" />
        ) : queuePoll.error && !queuePoll.data ? (
          <ErrorDisplay error={queuePoll.error} title="Could not load enrollment requests" onRetry={() => void queuePoll.refresh()} />
        ) : items.length === 0 ? (
          <EmptyState
            title={`No ${queueTab} enrollments`}
            description={
              queueTab === 'pending'
                ? 'When participants register a passkey in ORIGIN Wallet, their pending enrollment requests appear here.'
                : `No enrollment requests are currently in the ${queueTab} state.`
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-origin-border text-xs uppercase tracking-wider text-origin-muted">
                  <th className="py-2.5 pr-4 font-semibold">Enrollment ID</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">Created</th>
                  <th className="px-4 py-2.5 font-semibold">{queueTab === 'pending' ? 'QR countdown' : 'QR expiry'}</th>
                  {queueTab === 'rejected' && <th className="pl-4 py-2.5 font-semibold">Reason</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-origin-border/60">
                {items.map(item => (
                  <tr key={item.id} className="hover:bg-origin-surface/60">
                    <td className="py-3 pr-4 font-mono text-xs text-origin-text">{item.id}</td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        tone={
                          item.status === 'approved'
                            ? 'success'
                            : item.status === 'pending'
                              ? 'pending'
                              : item.status === 'rejected'
                                ? 'danger'
                                : 'neutral'
                        }
                      >
                        {item.status}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-origin-muted">{formatUnixTime(item.createdAt)}</td>
                    <td className="px-4 py-3">
                      {item.status === 'pending' ? (
                        <Countdown expiresAt={item.expiresAt} label="" />
                      ) : (
                        <span className="font-mono text-xs text-origin-muted">{formatUnixTime(item.expiresAt)}</span>
                      )}
                    </td>
                    {queueTab === 'rejected' && (
                      <td className="pl-4 py-3 text-xs text-origin-pink">
                        {describeRejectionReason(item.decisionReason)}
                      </td>
                    )}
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
