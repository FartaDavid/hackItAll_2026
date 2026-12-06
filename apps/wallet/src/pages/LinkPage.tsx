import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { linkToken } from '@origin/shared'
import type { RouteOutput, SessionView } from '@origin/shared'
import { OriginApiError } from '@origin/api-client'
import {
  AlertBanner, Button, Card, ErrorDisplay, FingerprintIcon, LoadingState, ShieldCheckIcon, SmartphoneIcon, formatUnixTime, usePageRestore,
} from '@origin/ui'
import { api, isMock, rememberCredential } from '../api.js'
import {
  AlreadyRegisteredError, WebAuthnCancelledError, deviceCanVerifyUser, forgetPasskey, isWebAuthnSupported, performAuthentication,
  performRegistration,
} from '../webauthn.js'

const CODE_KEY = 'origin_wallet_link_v1'
type Busy = 'device' | 'phone' | 'existing' | 'signout' | null

// Where a new device lands after scanning the QR code. The one-time code is read from the address, removed from it
// right away, and kept in this tab only.
export function LinkPage({ session, onSessionChange }: { session: SessionView; onSessionChange: (next: SessionView) => void }) {
  const navigate = useNavigate()
  const [code, setCode] = useState<string | null | undefined>(undefined)
  const [preview, setPreview] = useState<RouteOutput<'linkPreview'> | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<unknown>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [deviceReady, setDeviceReady] = useState<boolean | null>(null)
  const supported = isMock || isWebAuthnSupported()
  usePageRestore(() => setBusy(null))

  useEffect(() => {
    const fromHash = new URLSearchParams(window.location.hash.slice(1)).get('code')
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname)
    let found: string | null = null
    if (fromHash && linkToken.safeParse(fromHash).success) {
      found = fromHash
      try { window.sessionStorage.setItem(CODE_KEY, fromHash) } catch { /* the code stays in memory */ }
    } else {
      try { found = window.sessionStorage.getItem(CODE_KEY) } catch { found = null }
    }
    setCode(found)
    void deviceCanVerifyUser().then(setDeviceReady)
  }, [])

  // Show whose wallet this is before anything is created, so a link from someone else is easy to spot.
  useEffect(() => {
    if (!code || session.principal === 'wallet') return
    let stale = false
    api.request('linkPreview', { body: { code } })
      .then(value => { if (!stale) setPreview(value) })
      .catch(err => { if (!stale) failed(err) })
    return () => { stale = true }
  }, [code, session.principal])

  function forget() {
    try { window.sessionStorage.removeItem(CODE_KEY) } catch { /* nothing to clear */ }
  }

  function failed(err: unknown) {
    if (err instanceof OriginApiError && (err.code === 'LINK_INVALID' || err.code === 'LINK_EXPIRED')) forget()
    setError(err)
  }

  function joined(next: SessionView, credentialId: string) {
    rememberCredential(credentialId)
    forget()
    onSessionChange(next)
    navigate('/', { replace: true })
  }

  // The passkey provider already put this wallet's passkey on this device, so the device confirms with it. Only this
  // wallet's passkeys are offered, so another ORIGIN passkey on the device cannot be picked by mistake.
  async function joinWithExisting() {
    const { challengeId, optionsJSON } = await api.request('joinExistingOptions', { body: { code: code! } })
    const response = await performAuthentication(optionsJSON)
    joined(await api.request('joinWithExisting', { body: { code: code!, challengeId, response } }), response.id)
  }

  async function join(method: 'device' | 'phone') {
    if (!code) return
    setError(null)
    setNotice(null)
    setBusy(method)
    try {
      const { challengeId, optionsJSON } = await api.request('joinOptions', { body: { code, method } })
      try {
        const response = await performRegistration(optionsJSON)
        try {
          joined(await api.request('joinVerify', { body: { code, challengeId, response } }), response.id)
        } catch (err) {
          void forgetPasskey(response.id, optionsJSON.rp.id ?? window.location.hostname)
          throw err
        }
      } catch (err) {
        if (!(err instanceof AlreadyRegisteredError)) throw err
        // The browser refused a second passkey because this device already holds one of this wallet's passkeys.
        setNotice('This device already has your wallet\'s passkey (your Apple or Google account synced it). Confirm with it to add this device.')
        setBusy('existing')
        await joinWithExisting()
      }
    } catch (err) {
      if (err instanceof WebAuthnCancelledError) setNotice('The passkey prompt closed before this device was added. Try again whenever you are ready.')
      else failed(err)
    } finally {
      setBusy(null)
    }
  }

  async function useExisting() {
    setError(null)
    setNotice(null)
    setBusy('existing')
    try {
      await joinWithExisting()
    } catch (err) {
      if (err instanceof WebAuthnCancelledError) setNotice('The passkey prompt closed before this device was added. Try again whenever you are ready.')
      else failed(err)
    } finally {
      setBusy(null)
    }
  }

  async function signOut() {
    setBusy('signout')
    try {
      await api.logout()
      onSessionChange(await api.getSession())
    } finally {
      setBusy(null)
    }
  }

  const linkGone = error instanceof OriginApiError && (error.code === 'LINK_INVALID' || error.code === 'LINK_EXPIRED')

  if (session.principal === 'wallet') {
    return (
      <div className="mx-auto max-w-xl py-6">
        <Card title="You are already signed in" accent="amber">
          <p className="text-sm text-origin-muted">
            This browser is signed in to a wallet. If it is the wallet you want to add this device to, the device is already part of it.
            To add this device to a different wallet, sign out first.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button variant="secondary" loading={busy === 'signout'} onClick={() => void signOut()}>Sign out and continue</Button>
            <Button variant="ghost" onClick={() => navigate('/')}>Back to my wallet</Button>
          </div>
        </Card>
      </div>
    )
  }

  if (code === undefined) return <div className="mx-auto max-w-xl py-6"><LoadingState label="Opening the link…" /></div>

  if (!code || linkGone) {
    return (
      <div className="mx-auto max-w-xl space-y-4 py-6">
        <Card title={linkGone ? 'This link no longer works' : 'No link found'} accent="amber">
          <p className="text-sm text-origin-muted">
            A link works once and for five minutes. On the device that already has the wallet, choose <strong>Add a device</strong> to make a new one.
          </p>
          {error ? <div className="mt-4"><ErrorDisplay error={error} title="Link problem" /></div> : null}
          <div className="mt-5"><Button variant="secondary" onClick={() => navigate('/')}>Go to Wallet</Button></div>
        </Card>
      </div>
    )
  }

  const mismatch = error instanceof OriginApiError && error.code === 'WALLET_MISMATCH'

  return (
    <div className="mx-auto max-w-xl space-y-4 py-6">
      <h1 className="text-2xl font-bold tracking-tight text-origin-text sm:text-3xl">Add this device to your wallet</h1>
      {preview && (
        <AlertBanner tone="info" title="Check that this is your wallet">
          Made on {formatUnixTime(preview.createdAt)}
          {preview.devices.length ? <>, used on <strong>{preview.devices.join(', ')}</strong></> : null}.
          If you did not just ask for this link on one of your own devices, close this page.
        </AlertBanner>
      )}
      {!supported && (
        <AlertBanner tone="warning" title="Passkeys are not available here">
          Open this link in a current Chrome, Safari, Edge or Firefox over HTTPS.
        </AlertBanner>
      )}
      {supported && deviceReady === false && (
        <AlertBanner tone="info" title="No fingerprint, face or screen lock found on this device">
          Set one up in your device settings, or use your phone instead.
        </AlertBanner>
      )}
      {notice && <AlertBanner tone="info" title="Note">{notice}</AlertBanner>}
      {mismatch ? (
        <AlertBanner tone="error" title="This device has a different wallet">
          The passkey on this device belongs to another ORIGIN wallet, so it cannot join this one. A person has one wallet:
          sign in to the one this device already has.
          <div className="mt-3"><Button variant="secondary" size="sm" onClick={() => navigate('/')}>Go to sign in</Button></div>
        </AlertBanner>
      ) : error ? <ErrorDisplay error={error} title="Could not add this device" /> : null}
      <Card accent="teal">
        <p className="mb-4 text-sm text-origin-muted">
          This device confirms with its own fingerprint or face and joins the same wallet, so you still have one vote.
        </p>
        <div className="space-y-3">
          <Button
            variant="teal" size="lg" className="w-full" loading={busy === 'device'}
            disabled={busy !== null || !supported || deviceReady === false} onClick={() => void join('device')}
          >
            <FingerprintIcon size={18} />
            Add this device
          </Button>
          <Button variant="secondary" size="lg" className="w-full" loading={busy === 'existing'} disabled={busy !== null || !supported} onClick={() => void useExisting()}>
            <ShieldCheckIcon size={18} />
            This device already has the passkey
          </Button>
          <Button variant="ghost" size="lg" className="w-full" loading={busy === 'phone'} disabled={busy !== null || !supported} onClick={() => void join('phone')}>
            <SmartphoneIcon size={18} />
            Use my phone instead
          </Button>
        </div>
      </Card>
    </div>
  )
}
