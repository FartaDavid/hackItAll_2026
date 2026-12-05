import { useEffect, useState } from 'react'
import type { SessionView } from '@origin/shared'
import {
  AlertBanner,
  Button,
  Card,
  ErrorDisplay,
  KeyIcon,
  LoadingState,
  QrCodeIcon,
  RefreshIcon,
  ShieldCheckIcon,
  StatusBadge,
  describeRejectionReason,
  usePolling,
} from '@origin/ui'
import {
  api,
  clearEnrollmentToken,
  isMock,
  readEnrollmentToken,
  saveEnrollmentToken,
} from '../api.js'
import { EnrollmentQrCard } from '../components/EnrollmentQrCard.js'
import { HumanPassCard } from '../components/HumanPassCard.js'
import { WebAuthnCancelledError, isWebAuthnSupported, performAuthentication, performRegistration } from '../webauthn.js'

export function HomePage({
  session,
  onSessionChange,
}: {
  session: SessionView
  onSessionChange: (next: SessionView) => void
}) {
  const isSignedIn = session.principal === 'wallet'
  const [busyAction, setBusyAction] = useState<'register' | 'login' | 'enroll' | null>(null)
  const [authError, setAuthError] = useState<unknown>(null)
  const [cancelNotice, setCancelNotice] = useState<string | null>(null)
  const [enrollmentToken, setEnrollmentToken] = useState<string | null>(null)
  const [shouldPoll, setShouldPoll] = useState(true)

  const statusPoll = usePolling({
    fetcher: () => api.request('walletStatus', {}),
    enabled: isSignedIn && shouldPoll,
    intervalMs: 2000,
    errorBackoffMs: 5000,
    onData: wallet => {
      if (wallet.status === 'pending' && wallet.enrollment) {
        setEnrollmentToken(readEnrollmentToken(wallet.enrollment.id))
        setShouldPoll(true)
      } else {
        clearEnrollmentToken()
        setEnrollmentToken(null)
        setShouldPoll(false)
      }
    },
  })

  useEffect(() => {
    if (isSignedIn) {
      setShouldPoll(true)
      void statusPoll.refresh()
    } else {
      setEnrollmentToken(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSignedIn])

  async function requestEnrollment(replaceEnrollmentId?: string) {
    setBusyAction('enroll')
    setAuthError(null)
    try {
      const created = await api.request('createEnrollment', {
        body: replaceEnrollmentId ? { replaceEnrollmentId } : {},
      })
      saveEnrollmentToken(created.enrollment.id, created.token)
      setEnrollmentToken(created.token)
      setShouldPoll(true)
      await statusPoll.refresh()
    } catch (err) {
      setAuthError(err)
    } finally {
      setBusyAction(null)
    }
  }

  async function handleCreatePasskey() {
    setAuthError(null)
    setCancelNotice(null)
    setBusyAction('register')
    try {
      const { challengeId, optionsJSON } = await api.request('registerOptions', { body: {} })
      const response = await performRegistration(optionsJSON)
      const nextSession = await api.request('registerVerify', { body: { challengeId, response } })
      onSessionChange(nextSession)

      // Immediately request enrollment QR after passkey registration
      try {
        const created = await api.request('createEnrollment', { body: {} })
        saveEnrollmentToken(created.enrollment.id, created.token)
        setEnrollmentToken(created.token)
        setShouldPoll(true)
      } catch (enrollErr) {
        setAuthError(enrollErr)
      }
    } catch (err) {
      if (err instanceof WebAuthnCancelledError) {
        setCancelNotice('Passkey creation was cancelled. Try again whenever you are ready.')
      } else {
        setAuthError(err)
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSignIn() {
    setAuthError(null)
    setCancelNotice(null)
    setBusyAction('login')
    try {
      const { challengeId, optionsJSON } = await api.request('loginOptions', { body: {} })
      const response = await performAuthentication(optionsJSON)
      const nextSession = await api.request('loginVerify', { body: { challengeId, response } })
      onSessionChange(nextSession)
      setShouldPoll(true)
    } catch (err) {
      if (err instanceof WebAuthnCancelledError) {
        setCancelNotice('Passkey sign-in was cancelled. Select Sign in to try again.')
      } else {
        setAuthError(err)
      }
    } finally {
      setBusyAction(null)
    }
  }

  if (!isSignedIn) {
    const supported = isMock || isWebAuthnSupported()
    return (
      <div className="mx-auto max-w-2xl space-y-6 py-4">
        <div className="space-y-3">
          <StatusBadge tone="info">Personal Passkey &amp; Credential Wallet</StatusBadge>
          <h1 className="text-3xl font-bold tracking-tight text-origin-text sm:text-4xl">
            Prove your human origin with a hardware-backed passkey
          </h1>
          <p className="text-base text-origin-muted">
            Create a discoverable passkey on this device, complete a one-time in-person check at ORIGIN Authority, and receive a signed Human Pass to authorize protected actions.
          </p>
        </div>

        {!supported && (
          <AlertBanner tone="warning" title="Compatible passkey environment required">
            Open ORIGIN Wallet on <code className="font-mono">http://wallet.localhost:5174</code> or HTTPS with a browser supporting WebAuthn user verification (biometrics, device PIN, or security key). If this device cannot create passkeys, use a prepared compatible device.
          </AlertBanner>
        )}

        {cancelNotice && (
          <AlertBanner tone="info" title="Prompt cancelled">
            {cancelNotice}
          </AlertBanner>
        )}

        {authError ? <ErrorDisplay error={authError} title="Passkey action failed" /> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Card
            title="New participant"
            subtitle="Create a discoverable passkey and immediately generate your single-use enrollment QR code."
            accent="teal"
          >
            <Button
              variant="teal"
              size="lg"
              className="w-full"
              loading={busyAction === 'register'}
              disabled={busyAction !== null || !supported}
              onClick={() => void handleCreatePasskey()}
            >
              <KeyIcon size={18} />
              Create passkey
            </Button>
          </Card>

          <Card
            title="Returning participant"
            subtitle="Already created a passkey on this device? Sign in to check enrollment status or inspect your Human Pass."
            accent="cyan"
          >
            <Button
              variant="secondary"
              size="lg"
              className="w-full"
              loading={busyAction === 'login'}
              disabled={busyAction !== null || !supported}
              onClick={() => void handleSignIn()}
            >
              <ShieldCheckIcon size={18} />
              Sign in with passkey
            </Button>
          </Card>
        </div>

        <Card title="How ORIGIN protects your privacy" subtitle="Designed around strict credential minimization">
          <ol className="grid gap-3 text-sm text-origin-muted sm:grid-cols-3">
            <li className="rounded-xl border border-origin-border bg-origin-surface p-3.5">
              <p className="font-mono text-xs font-semibold text-origin-cyan">01 · PASSKEY</p>
              <p className="mt-1 text-origin-text/90">Your private key stays inside your authenticator and never leaves your device.</p>
            </li>
            <li className="rounded-xl border border-origin-border bg-origin-surface p-3.5">
              <p className="font-mono text-xs font-semibold text-origin-teal">02 · ENROLLMENT</p>
              <p className="mt-1 text-origin-text/90">Authority confirms physical presence and signs a pseudonymous Human Pass.</p>
            </li>
            <li className="rounded-xl border border-origin-border bg-origin-surface p-3.5">
              <p className="font-mono text-xs font-semibold text-origin-green">03 · CONSENT</p>
              <p className="mt-1 text-origin-text/90">Voting sites receive a one-time opaque grant — never your pass or identity.</p>
            </li>
          </ol>
        </Card>
      </div>
    )
  }

  const wallet = statusPoll.data

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-origin-text sm:text-3xl">Your ORIGIN Wallet</h1>
          <p className="mt-1 text-sm text-origin-muted">
            Manage your enrollment code and inspect your signed Human Pass.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {statusPoll.stale && <StatusBadge tone="pending">Reconnecting…</StatusBadge>}
          <Button variant="secondary" size="sm" onClick={() => void statusPoll.refresh()}>
            <RefreshIcon size={14} />
            Check status
          </Button>
        </div>
      </div>

      {authError ? <ErrorDisplay error={authError} title="Enrollment request failed" /> : null}

      {statusPoll.loading && !wallet ? (
        <LoadingState label="Loading Wallet status…" />
      ) : statusPoll.error && !wallet ? (
        <ErrorDisplay error={statusPoll.error} title="Could not load Wallet status" onRetry={() => void statusPoll.refresh()} />
      ) : !wallet ? null : wallet.status === 'registered' ? (
        <Card
          title="Ready for in-person enrollment"
          subtitle="Your passkey is registered. Generate an enrollment QR code and present it to ORIGIN Authority."
          accent="cyan"
          badge={<StatusBadge tone="info">Passkey registered</StatusBadge>}
        >
          <Button variant="teal" size="lg" loading={busyAction === 'enroll'} onClick={() => void requestEnrollment()}>
            <QrCodeIcon size={18} />
            Generate enrollment QR
          </Button>
        </Card>
      ) : wallet.status === 'pending' && wallet.enrollment ? (
        <EnrollmentQrCard
          enrollment={wallet.enrollment}
          token={enrollmentToken}
          replacing={busyAction === 'enroll'}
          onReplace={() => void requestEnrollment(wallet.enrollment!.id)}
        />
      ) : wallet.status === 'rejected' ? (
        <Card
          title="Enrollment rejected"
          subtitle="ORIGIN Authority could not approve your previous enrollment request."
          accent="pink"
          badge={<StatusBadge tone="danger">Rejected</StatusBadge>}
        >
          <AlertBanner tone="error" title="Recorded reason">
            {describeRejectionReason(wallet.enrollment?.decisionReason ?? null)}
          </AlertBanner>
          <div className="mt-5">
            <Button variant="primary" loading={busyAction === 'enroll'} onClick={() => void requestEnrollment()}>
              <QrCodeIcon size={16} />
              Request new enrollment QR
            </Button>
          </div>
        </Card>
      ) : wallet.status === 'expired' && !wallet.pass ? (
        <Card
          title="Enrollment code expired"
          subtitle="Enrollment codes expire after 10 minutes for security. Generate a fresh code when you are at the verification desk."
          accent="amber"
          badge={<StatusBadge tone="pending">Expired</StatusBadge>}
        >
          <Button variant="primary" loading={busyAction === 'enroll'} onClick={() => void requestEnrollment()}>
            <QrCodeIcon size={16} />
            Create new enrollment code
          </Button>
        </Card>
      ) : wallet.pass ? (
        <HumanPassCard pass={wallet.pass} />
      ) : null}
    </div>
  )
}
