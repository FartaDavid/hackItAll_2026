import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { deviceLabel } from '@origin/shared'
import type { RouteInput, SessionView } from '@origin/shared'
import {
  AlertBanner,
  Button,
  Card,
  ErrorDisplay,
  FingerprintIcon,
  LoadingState,
  ShieldCheckIcon,
  SmartphoneIcon,
  usePageRestore,
  usePolling,
} from '@origin/ui'
import { api, isMock, knownCredentials, readPendingRequestId, rememberCredential } from '../api.js'
import { AddDevice } from '../components/AddDevice.js'
import { WalletCard } from '../components/WalletCard.js'
import {
  AlreadyRegisteredError, WebAuthnCancelledError, deviceCanVerifyUser, isDesktopLinux, isWebAuthnSupported, performAuthentication, performRegistration,
} from '../webauthn.js'

type Method = NonNullable<RouteInput<'registerOptions'>['body']['method']>

export function HomePage({
  session,
  onSessionChange,
}: {
  session: SessionView
  onSessionChange: (next: SessionView) => void
}) {
  const isSignedIn = session.principal === 'wallet'
  const navigate = useNavigate()
  const current = deviceLabel(typeof navigator === 'undefined' ? '' : navigator.userAgent)
  const [busyAction, setBusyAction] = useState<Method | 'login' | null>(null)
  const [authError, setAuthError] = useState<unknown>(null)
  const [cancelNotice, setCancelNotice] = useState<string | null>(null)
  const [deviceReady, setDeviceReady] = useState<boolean | null>(null)
  const [welcome, setWelcome] = useState<string | null>(null)
  // A browser that has made a wallet before leads with sign-in.
  const returning = knownCredentials().length > 0

  const supported = isMock || isWebAuthnSupported()
  const [linkOpen, setLinkOpen] = useState(false)
  const profilePoll = usePolling({
    fetcher: () => api.request('walletProfile', {}),
    enabled: isSignedIn,
    // Quick while a link is on screen, so the new device shows up as soon as it joins.
    intervalMs: linkOpen ? 2000 : 60_000,
  })
  const trackLink = useCallback((open: boolean) => setLinkOpen(open), [])
  usePageRestore(() => setBusyAction(null))

  // Someone who came from Democracy to vote, and had to make or open a wallet first, goes straight back to that vote.
  function signedIn(next: SessionView) {
    onSessionChange(next)
    if (readPendingRequestId()) navigate('/verify', { replace: true })
  }

  useEffect(() => {
    let cancelled = false
    void deviceCanVerifyUser().then(ready => {
      if (!cancelled) setDeviceReady(ready)
    })
    return () => {
      cancelled = true
    }
  }, [])

  async function signIn(): Promise<boolean> {
    const { challengeId, optionsJSON } = await api.request('loginOptions', { body: {} })
    const response = await performAuthentication(optionsJSON)
    const next = await api.request('loginVerify', { body: { challengeId, response } })
    rememberCredential(response.id)
    signedIn(next)
    return true
  }

  async function handleCreate(method: Method) {
    const stage: { now: 'create' | 'login' } = { now: 'create' }
    setAuthError(null)
    setCancelNotice(null)
    setBusyAction(method)
    try {
      const { challengeId, optionsJSON } = await api.request('registerOptions', { body: { method, known: knownCredentials() } })
      try {
        const response = await performRegistration(optionsJSON)
        const next = await api.request('registerVerify', { body: { challengeId, response } })
        rememberCredential(response.id)
        signedIn(next)
      } catch (err) {
        if (!(err instanceof AlreadyRegisteredError)) throw err
        // One passkey per person: the authenticator already holds a wallet, so use it instead of making another.
        setWelcome('You already have a wallet here, so we signed you in instead of creating a second one.')
        setBusyAction('login')
        stage.now = 'login'
        await signIn()
      }
    } catch (err) {
      setWelcome(null)
      if (err instanceof WebAuthnCancelledError) {
        setCancelNotice(stage.now === 'login'
          ? 'This device already has a wallet, but sign-in did not finish. Choose Sign in to try again.'
          : 'The passkey prompt closed before a wallet was made. Try again whenever you are ready.')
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
    setWelcome(null)
    setBusyAction('login')
    try {
      await signIn()
    } catch (err) {
      if (err instanceof WebAuthnCancelledError) {
        setCancelNotice('The passkey prompt closed before sign-in finished. Choose Sign in to try again.')
      } else {
        setAuthError(err)
      }
    } finally {
      setBusyAction(null)
    }
  }

  const createCard = (
    <Card title="New wallet" subtitle="One wallet per person. Each device has its own." accent="teal">
      <div className="space-y-3">
        <Button
          variant={returning ? 'secondary' : 'teal'}
          size="lg"
          className="w-full"
          loading={busyAction === 'device'}
          disabled={busyAction !== null || !supported || deviceReady === false}
          onClick={() => void handleCreate('device')}
        >
          <FingerprintIcon size={18} />
          Create on this device
        </Button>
        <Button
          variant="secondary"
          size="lg"
          className="w-full"
          loading={busyAction === 'phone'}
          disabled={busyAction !== null || !supported}
          onClick={() => void handleCreate('phone')}
        >
          <SmartphoneIcon size={18} />
          Use my phone
        </Button>
      </div>
    </Card>
  )
  const signInCard = (
    <Card title={returning ? 'Welcome back' : 'Returning wallet'} accent="cyan">
      <Button
        variant={returning ? 'teal' : 'secondary'}
        size="lg"
        className="w-full"
        loading={busyAction === 'login'}
        disabled={busyAction !== null || !supported}
        onClick={() => void handleSignIn()}
      >
        <ShieldCheckIcon size={18} />
        Sign in
      </Button>
    </Card>
  )

  if (!isSignedIn) {
    return (
      <div className="mx-auto max-w-2xl space-y-6 py-4">
        <h1 className="text-3xl font-bold tracking-tight text-origin-text sm:text-4xl">
          Vote with your fingerprint or face
        </h1>

        {!supported && (
          <AlertBanner tone="warning" title="Passkeys are not available here">
            Open ORIGIN Wallet over HTTPS (or <code className="font-mono">wallet.localhost</code>) in a browser that supports passkeys, such as current Chrome, Safari, Edge or Firefox.
          </AlertBanner>
        )}

        {supported && deviceReady === false && (
          <AlertBanner tone="info" title="No fingerprint, face or screen lock found on this device">
            Set one up in your device settings, or create the wallet with your phone instead.
          </AlertBanner>
        )}

        {supported && isDesktopLinux() && (
          <AlertBanner tone="info" title="This computer's fingerprint reader is not available to the browser">
            Browsers on Linux can't use the fingerprint reader for passkeys. Creating a wallet on this device asks for a PIN instead. To use a fingerprint or face, choose <strong>Use my phone</strong> and scan the code with your phone.
          </AlertBanner>
        )}

        {cancelNotice && (
          <AlertBanner tone="info" title="Nothing was changed">
            {cancelNotice}
          </AlertBanner>
        )}

        {authError ? <ErrorDisplay error={authError} title="Passkey action failed" /> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          {returning && signInCard}
          {createCard}
          {!returning && signInCard}
        </div>
      </div>
    )
  }

  const profile = profilePoll.data

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight text-origin-text sm:text-3xl">Your ORIGIN Wallet</h1>
      {welcome && <AlertBanner tone="success" title="Welcome back">{welcome}</AlertBanner>}
      {authError ? <ErrorDisplay error={authError} title="Wallet action failed" /> : null}
      {profilePoll.loading && !profile ? (
        <LoadingState label="Loading wallet…" />
      ) : profilePoll.error && !profile ? (
        <ErrorDisplay error={profilePoll.error} title="Could not load your wallet" onRetry={() => void profilePoll.refresh()} />
      ) : profile ? (
        <>
          <WalletCard profile={profile} current={current} />
          <AddDevice profile={profile} onLinkOpen={trackLink} />
        </>
      ) : null}
    </div>
  )
}
