import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { secret32 } from '@origin/shared'
import { OriginApiError } from '@origin/api-client'
import {
  AlertBanner,
  Button,
  Card,
  CheckCircleIcon,
  LoadingState,
  ShieldAlertIcon,
  ShieldCheckIcon,
  StatusBadge,
  XCircleIcon,
  describeError,
} from '@origin/ui'
import { api, clearPendingVote, readPendingVote } from '../api.js'

type CallbackState =
  | { kind: 'submitting'; optionLabel?: string }
  | { kind: 'accepted'; optionLabel?: string }
  | { kind: 'declined'; optionLabel?: string }
  | { kind: 'rejected'; code?: string; message: string; requestId?: string }
  | { kind: 'expired'; code?: string; message: string }
  | { kind: 'error'; code?: string; message: string; requestId?: string }

function parseCallbackFragment(hash: string):
  | { kind: 'code'; code: string; state: string }
  | { kind: 'declined'; state: string }
  | { kind: 'invalid'; message: string } {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash
  if (!raw) return { kind: 'invalid', message: 'No verification response was returned in the callback.' }
  const params = new URLSearchParams(raw)
  const keys = Array.from(params.keys())
  const allowedKeys = new Set(['code', 'state', 'outcome'])
  if (keys.some(k => !allowedKeys.has(k))) {
    return { kind: 'invalid', message: 'Unexpected callback parameters were rejected for security.' }
  }
  const state = params.get('state')
  const code = params.get('code')
  const outcome = params.get('outcome')

  if (!state || !secret32.safeParse(state).success) {
    return { kind: 'invalid', message: 'Missing or malformed verification state.' }
  }
  if (outcome === 'declined' && !code) {
    return { kind: 'declined', state }
  }
  if (code && !outcome && secret32.safeParse(code).success) {
    return { kind: 'code', code, state }
  }
  return { kind: 'invalid', message: 'Invalid combination of callback parameters.' }
}

export function CallbackPage() {
  const navigate = useNavigate()
  const startedRef = useRef(false)
  const [state, setState] = useState<CallbackState>({ kind: 'submitting' })

  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true

    const parsed = parseCallbackFragment(window.location.hash)
    // Immediately clear the sensitive URL fragment on load
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname)
    }

    const pending = readPendingVote()

    async function processCallback() {
      if (parsed.kind === 'invalid') {
        setState({ kind: 'error', message: parsed.message })
        return
      }

      if (!pending || pending.state !== parsed.state) {
        setState({
          kind: 'rejected',
          code: 'STATE_MISMATCH',
          message:
            'The returned verification state did not match this browser tab. Your session was protected against replay or cross-tab injection.',
        })
        return
      }

      setState({ kind: 'submitting', optionLabel: pending.optionLabel })

      if (parsed.kind === 'declined') {
        try {
          await api.request('verificationResult', { params: { requestId: pending.requestId } })
        } catch {
          // Still display declined outcome cleanly
        } finally {
          clearPendingVote()
        }
        setState({ kind: 'declined', optionLabel: pending.optionLabel })
        return
      }

      try {
        const receipt = await api.request('completeVote', {
          body: { code: parsed.code, state: parsed.state },
        })
        clearPendingVote()
        if (receipt.status === 'accepted') {
          setState({ kind: 'accepted', optionLabel: pending.optionLabel })
        } else if (receipt.status === 'declined') {
          setState({ kind: 'declined', optionLabel: pending.optionLabel })
        } else if (receipt.status === 'expired') {
          setState({ kind: 'expired', message: 'The authorization grant expired before it could be redeemed.' })
        } else if (receipt.status === 'rejected') {
          const info = describeError({ code: receipt.reason })
          setState({ kind: 'rejected', code: receipt.reason, message: info.message })
        } else {
          setState({ kind: 'error', message: `Unexpected ballot status: ${receipt.status}.` })
        }
      } catch (err) {
        if (err instanceof OriginApiError) {
          clearPendingVote()
          const info = describeError(err)
          if (err.code === 'CODE_EXPIRED' || err.code === 'REQUEST_EXPIRED') {
            setState({ kind: 'expired', code: err.code, message: info.message })
          } else {
            setState({ kind: 'rejected', code: err.code, message: info.message, requestId: info.requestId })
          }
          return
        }

        // Ambiguous network failure: resolve through the session-bound receipt endpoint
        try {
          const recovered = await api.request('verificationResult', { params: { requestId: pending.requestId } })
          if (recovered.status === 'accepted') {
            clearPendingVote()
            setState({ kind: 'accepted', optionLabel: pending.optionLabel })
          } else if (recovered.status === 'rejected') {
            clearPendingVote()
            const info = describeError({ code: recovered.reason })
            setState({ kind: 'rejected', code: recovered.reason, message: info.message })
          } else if (recovered.status === 'expired') {
            clearPendingVote()
            setState({ kind: 'expired', message: 'The verification request expired before completion.' })
          } else if (recovered.status === 'declined') {
            clearPendingVote()
            setState({ kind: 'declined', optionLabel: pending.optionLabel })
          } else {
            setState({
              kind: 'error',
              message: 'The network connection was interrupted before your ballot completed. Return to the poll to start a fresh vote.',
            })
          }
        } catch {
          setState({
            kind: 'error',
            message: 'ORIGIN Democracy could not confirm the receipt due to a network interruption. Return to the poll and check live counts.',
          })
        }
      }
    }

    void processCallback()
  }, [])

  return (
    <div className="mx-auto max-w-xl py-6">
      {state.kind === 'submitting' && (
        <LoadingState label="Redeeming one-time ORIGIN authorization code and committing ballot…" />
      )}

      {state.kind === 'accepted' && (
        <Card
          accent="green"
          title="Verified human vote counted"
          subtitle="Your protected ballot was committed atomically in the ORIGIN Democracy ledger."
          badge={<StatusBadge tone="success">Accepted</StatusBadge>}
        >
          <div className="flex items-start gap-3.5 rounded-xl border border-origin-green/40 bg-origin-green/10 p-4">
            <CheckCircleIcon size={24} className="mt-0.5 text-origin-green" />
            <div className="text-sm">
              <p className="font-semibold text-origin-text">
                Recorded choice:{' '}
                <span className="text-origin-green">{state.optionLabel ?? 'Your selected option'}</span>
              </p>
              <p className="mt-1 text-origin-muted">
                The single-use authorization code has been consumed. ORIGIN Democracy did not receive your Human Pass, name, or authenticator metadata.
              </p>
            </div>
          </div>

          <div className="mt-6">
            <Button variant="teal" size="lg" onClick={() => navigate('/')}>
              <ShieldCheckIcon size={18} />
              Return to live poll
            </Button>
          </div>
        </Card>
      )}

      {state.kind === 'declined' && (
        <Card
          accent="amber"
          title="Authorization declined"
          subtitle="You cancelled this vote in ORIGIN Wallet. No ballot was submitted."
          badge={<StatusBadge tone="pending">Declined</StatusBadge>}
        >
          <AlertBanner tone="info">
            Your selection ({state.optionLabel ?? 'protected ballot'}) was not counted. You can return to the poll whenever you want to cast a vote.
          </AlertBanner>
          <div className="mt-6">
            <Button variant="primary" onClick={() => navigate('/')}>
              Return to poll
            </Button>
          </div>
        </Card>
      )}

      {state.kind === 'expired' && (
        <Card
          accent="amber"
          title="Authorization expired"
          subtitle="No ballot was recorded because the verification window elapsed."
          badge={<StatusBadge tone="pending">Expired</StatusBadge>}
        >
          <AlertBanner tone="warning" title={state.code ?? 'Expired'}>
            {state.message}
          </AlertBanner>
          <div className="mt-6">
            <Button variant="primary" onClick={() => navigate('/')}>
              Return to poll
            </Button>
          </div>
        </Card>
      )}

      {(state.kind === 'rejected' || state.kind === 'error') && (
        <Card
          accent="pink"
          title={state.code === 'DUPLICATE_VOTE' ? 'Repeat vote rejected' : 'Ballot rejected'}
          subtitle="ORIGIN Democracy enforced its cryptographic and uniqueness invariants and did not record a vote."
          badge={<StatusBadge tone="danger">{state.code ?? 'Rejected'}</StatusBadge>}
        >
          <div className="flex items-start gap-3.5 rounded-xl border border-origin-pink/45 bg-origin-pink/10 p-4">
            {state.code === 'DUPLICATE_VOTE' ? (
              <ShieldAlertIcon size={24} className="mt-0.5 text-origin-pink" />
            ) : (
              <XCircleIcon size={24} className="mt-0.5 text-origin-pink" />
            )}
            <div className="text-sm">
              <p className="font-semibold text-origin-text">{state.message}</p>
              {state.code && (
                <p className="mt-2 font-mono text-xs text-origin-muted">
                  Reason code: <span className="text-origin-pink">{state.code}</span>
                  {state.requestId ? ` · Ref: ${state.requestId}` : ''}
                </p>
              )}
            </div>
          </div>

          <div className="mt-6">
            <Button variant="secondary" onClick={() => navigate('/')}>
              Return to poll
            </Button>
          </div>
        </Card>
      )}
    </div>
  )
}
