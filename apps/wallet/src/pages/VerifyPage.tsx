import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { idSchema, localOrigin } from '@origin/shared'
import type { RouteOutput, SessionView } from '@origin/shared'
import { OriginApiError } from '@origin/api-client'
import {
  AlertBanner,
  Button,
  Card,
  Countdown,
  ErrorDisplay,
  KeyIcon,
  LoadingState,
  ShieldCheckIcon,
  StatusBadge,
  VoteIcon,
  XCircleIcon,
  validateRedirectUrl,
} from '@origin/ui'
import {
  api,
  clearPendingRequestId,
  readPendingRequestId,
  savePendingRequestId,
} from '../api.js'
import { WebAuthnCancelledError, performAuthentication } from '../webauthn.js'

type VerificationRequest = RouteOutput<'verificationRequest'>

function extractRequestIdFromHash(): string | null {
  const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash
  if (!hash) return null
  const params = new URLSearchParams(hash)
  const requestId = params.get('request')
  if (requestId && idSchema.safeParse(requestId).success) {
    return requestId
  }
  return null
}

export function VerifyPage({
  session,
  onSessionChange,
}: {
  session: SessionView
  onSessionChange: (next: SessionView) => void
}) {
  const navigate = useNavigate()
  const [requestId, setRequestId] = useState<string | null>(null)
  const [requestData, setRequestData] = useState<VerificationRequest | null>(null)
  const [loadingRequest, setLoadingRequest] = useState(true)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [actionBusy, setActionBusy] = useState<'login' | 'approve' | 'decline' | null>(null)
  const [actionError, setActionError] = useState<unknown>(null)
  const [cancelNotice, setCancelNotice] = useState<string | null>(null)

  const isSignedIn = session.principal === 'wallet'

  useEffect(() => {
    const fromHash = extractRequestIdFromHash()
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname)
    }
    if (fromHash) {
      savePendingRequestId(fromHash)
      setRequestId(fromHash)
    } else {
      setRequestId(readPendingRequestId())
    }
  }, [])

  useEffect(() => {
    if (!isSignedIn || !requestId) {
      setLoadingRequest(false)
      return
    }
    let cancelled = false
    setLoadingRequest(true)
    setLoadError(null)
    api
      .request('verificationRequest', { params: { requestId } })
      .then(data => {
        if (!cancelled) {
          setRequestData(data)
          setLoadingRequest(false)
        }
      })
      .catch(err => {
        if (!cancelled) {
          setLoadError(err)
          setLoadingRequest(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [isSignedIn, requestId])

  async function handleSignIn() {
    setActionError(null)
    setCancelNotice(null)
    setActionBusy('login')
    try {
      const { challengeId, optionsJSON } = await api.request('loginOptions', { body: {} })
      const response = await performAuthentication(optionsJSON)
      const nextSession = await api.request('loginVerify', { body: { challengeId, response } })
      onSessionChange(nextSession)
    } catch (err) {
      if (err instanceof WebAuthnCancelledError) {
        setCancelNotice('Passkey sign-in was cancelled. Sign in when you are ready to review the vote.')
      } else {
        setActionError(err)
      }
    } finally {
      setActionBusy(null)
    }
  }

  async function handleApprove() {
    if (!requestId) return
    setActionError(null)
    setCancelNotice(null)
    setActionBusy('approve')
    try {
      const { challengeId, optionsJSON } = await api.request('verificationOptions', {
        params: { requestId },
        body: {},
      })
      const response = await performAuthentication(optionsJSON)
      const { redirectUrl } = await api.request('authorizeVerification', {
        params: { requestId },
        body: { challengeId, response },
      })
      const expectedOrigin = requestData?.siteOrigin ?? localOrigin('democracy')
      const safeUrl = validateRedirectUrl(redirectUrl, expectedOrigin, '/verify/callback')
      clearPendingRequestId()
      window.location.assign(safeUrl)
    } catch (err) {
      if (err instanceof WebAuthnCancelledError) {
        setCancelNotice('Passkey confirmation was cancelled. This request is still pending — you can retry approval or decline below.')
      } else {
        setActionError(err)
      }
      setActionBusy(null)
    }
  }

  async function handleDecline() {
    if (!requestId) return
    setActionError(null)
    setCancelNotice(null)
    setActionBusy('decline')
    try {
      const { redirectUrl } = await api.request('declineVerification', {
        params: { requestId },
        body: {},
      })
      const expectedOrigin = requestData?.siteOrigin ?? localOrigin('democracy')
      const safeUrl = validateRedirectUrl(redirectUrl, expectedOrigin, '/verify/callback')
      clearPendingRequestId()
      window.location.assign(safeUrl)
    } catch (err) {
      setActionError(err)
      setActionBusy(null)
    }
  }

  const needsEnrollment =
    actionError instanceof OriginApiError && actionError.code === 'PASS_REQUIRED'
  const passBlocked =
    actionError instanceof OriginApiError &&
    (actionError.code === 'PASS_REVOKED' || actionError.code === 'PASS_EXPIRED' || actionError.code === 'PASS_INVALID')
  const terminalRequest =
    (loadError instanceof OriginApiError &&
      (loadError.code === 'REQUEST_EXPIRED' || loadError.code === 'REQUEST_CLOSED' || loadError.code === 'NOT_FOUND')) ||
    (actionError instanceof OriginApiError &&
      (actionError.code === 'REQUEST_EXPIRED' || actionError.code === 'REQUEST_CLOSED' || actionError.code === 'POLL_CLOSED'))

  if (!requestId) {
    return (
      <div className="mx-auto max-w-xl py-6">
        <Card title="No verification request found" accent="amber">
          <p className="text-sm text-origin-muted">
            Start a protected vote from ORIGIN Democracy to open an action consent screen here.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <a
              href={localOrigin('democracy')}
              className="inline-flex items-center rounded-lg bg-origin-cyan px-4 py-2 text-sm font-semibold text-origin-bg hover:bg-[#7ae7f7]"
            >
              Open ORIGIN Democracy
            </a>
            <Button variant="secondary" onClick={() => navigate('/')}>
              Return to Wallet home
            </Button>
          </div>
        </Card>
      </div>
    )
  }

  if (!isSignedIn) {
    return (
      <div className="mx-auto max-w-xl py-6">
        <Card
          title="Sign in to review verification request"
          subtitle="ORIGIN Democracy asked you to authorize a protected ballot. Sign in with your passkey to inspect the exact action before deciding."
          accent="cyan"
        >
          {cancelNotice && (
            <div className="mb-4">
              <AlertBanner tone="info">{cancelNotice}</AlertBanner>
            </div>
          )}
          {actionError ? (
            <div className="mb-4">
              <ErrorDisplay error={actionError} title="Sign-in failed" />
            </div>
          ) : null}

          <div className="flex flex-wrap gap-3">
            <Button variant="teal" size="lg" loading={actionBusy === 'login'} onClick={() => void handleSignIn()}>
              <KeyIcon size={18} />
              Sign in with passkey
            </Button>
            <Button variant="secondary" size="lg" onClick={() => navigate('/')}>
              Create passkey / enroll
            </Button>
          </div>
          <p className="mt-4 text-xs text-origin-muted">
            Signing in only lets you inspect the request — a separate fresh passkey approval is required to authorize the ballot.
          </p>
        </Card>
      </div>
    )
  }

  if (loadingRequest) {
    return (
      <div className="mx-auto max-w-xl py-6">
        <LoadingState label="Loading verification request details…" />
      </div>
    )
  }

  if (loadError || !requestData) {
    return (
      <div className="mx-auto max-w-xl space-y-4 py-6">
        <ErrorDisplay error={loadError} title="Verification request unavailable" />
        <div className="flex flex-wrap gap-3">
          <a
            href={localOrigin('democracy')}
            className="inline-flex items-center rounded-lg bg-origin-cyan px-4 py-2 text-sm font-semibold text-origin-bg hover:bg-[#7ae7f7]"
          >
            Return to ORIGIN Democracy
          </a>
          <Button variant="secondary" onClick={() => navigate('/')}>
            Return to Wallet home
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <StatusBadge tone="info">Action consent · Fresh passkey proof required</StatusBadge>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-origin-text sm:text-3xl">
            Approve protected vote?
          </h1>
        </div>
        <Countdown expiresAt={requestData.expiresAt} label="Request expires in" />
      </div>

      {cancelNotice && (
        <AlertBanner tone="info" title="Authenticator prompt cancelled">
          {cancelNotice}
        </AlertBanner>
      )}

      {actionError ? (
        <div className="space-y-3">
          <ErrorDisplay error={actionError} title="Authorization could not be completed" />
          {(needsEnrollment || passBlocked) && (
            <Button variant="primary" onClick={() => navigate('/')}>
              Return to Wallet home to check enrollment
            </Button>
          )}
          {terminalRequest && (
            <a
              href={localOrigin('democracy')}
              className="inline-flex items-center rounded-lg bg-origin-cyan px-4 py-2 text-sm font-semibold text-origin-bg hover:bg-[#7ae7f7]"
            >
              Start a fresh vote on ORIGIN Democracy
            </a>
          )}
        </div>
      ) : null}

      <Card accent="teal">
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-origin-border pb-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-origin-muted">Requesting site</p>
              <p className="mt-1 text-lg font-semibold text-origin-text">{requestData.site}</p>
              <p className="font-mono text-xs text-origin-cyan">{requestData.siteOrigin}</p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-origin-border bg-origin-surface px-3 py-1.5 font-mono text-xs text-origin-muted">
              <VoteIcon size={14} className="text-origin-teal" />
              {requestData.requestId}
            </span>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-origin-muted">Poll question</p>
            <p className="mt-1.5 text-base font-medium leading-relaxed text-origin-text">{requestData.question}</p>
          </div>

          <div className="rounded-xl border border-origin-teal/45 bg-origin-teal/10 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-origin-teal">
              Exact choice you are authorizing
            </p>
            <p className="mt-1 text-2xl font-bold text-origin-text">{requestData.optionLabel}</p>
            <p className="mt-1 text-xs text-origin-muted">
              This ballot choice is locked on the server. ORIGIN Democracy receives only a single-use authorization code for this specific vote — never your Human Pass or authenticator metadata.
            </p>
          </div>

          <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center">
            <Button
              variant="teal"
              size="lg"
              className="flex-1"
              loading={actionBusy === 'approve'}
              disabled={actionBusy !== null || terminalRequest}
              onClick={() => void handleApprove()}
            >
              <ShieldCheckIcon size={18} />
              Approve with passkey
            </Button>
            <Button
              variant="danger"
              size="lg"
              loading={actionBusy === 'decline'}
              disabled={actionBusy !== null || terminalRequest}
              onClick={() => void handleDecline()}
            >
              <XCircleIcon size={18} />
              Decline
            </Button>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="text-xs font-medium text-origin-muted hover:text-origin-cyan cursor-pointer"
            >
              Return to Wallet home
            </button>
          </div>
        </div>
      </Card>
    </div>
  )
}
