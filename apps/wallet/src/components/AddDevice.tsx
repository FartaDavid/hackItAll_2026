import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import type { RouteOutput } from '@origin/shared'
import { AlertBanner, Button, Card, CheckCircleIcon, CopyIcon, Countdown, ErrorDisplay, QrCodeIcon, XCircleIcon } from '@origin/ui'
import { api } from '../api.js'
import { WebAuthnCancelledError, performAuthentication } from '../webauthn.js'

type Profile = RouteOutput<'walletProfile'>
type Link = { url: string; expiresAt: number }
const maxPasskeys = 8

// Adds another device (a phone, a second computer) to this wallet, so that it is one wallet and one vote.
// The server says when the link is gone: a device used it, it expired, or it was cancelled.
export function AddDevice({ profile, onLinkOpen }: { profile: Profile; onLinkOpen: (open: boolean) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [cancelled, setCancelled] = useState(false)
  const [link, setLink] = useState<Link | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [joined, setJoined] = useState<string | null>(null)
  useEffect(() => {
    onLinkOpen(link !== null)
    return () => onLinkOpen(false)
  }, [link, onLinkOpen])

  // The server reports what happened to this session's newest link, so this card never has to guess.
  useEffect(() => {
    if (!link || !profile.link || profile.link.expiresAt !== link.expiresAt) return
    const outcome = profile.link.status
    if (outcome === 'open') return
    setLink(null)
    if (outcome === 'joined') setJoined(profile.link.joinedDevice ?? 'A new device')
    else if (outcome === 'expired') setError(new Error('The link expired before a device used it. Make a new one when the other device is ready.'))
    else setError(new Error('The link was closed before a device used it, for example because another device made a newer one.'))
  }, [profile, link])

  useEffect(() => {
    if (!link) {
      setQr(null)
      return
    }
    let stale = false
    void QRCode.toDataURL(link.url, { width: 264, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#08111F', light: '#EDF6FF' } })
      .then(url => { if (!stale) setQr(url) })
    return () => { stale = true }
  }, [link])

  async function start() {
    setError(null)
    setCancelled(false)
    setJoined(null)
    setBusy(true)
    try {
      // A fresh fingerprint or face check proves the person is here before a link that adds a device is made.
      const { challengeId, optionsJSON } = await api.request('linkOptions', { body: {} })
      const response = await performAuthentication(optionsJSON)
      setLink(await api.request('linkCreate', { body: { challengeId, response } }))
    } catch (err) {
      if (err instanceof WebAuthnCancelledError) setCancelled(true)
      else setError(err)
    } finally {
      setBusy(false)
    }
  }

  async function cancel() {
    setLink(null)
    try {
      await api.request('linkCancel', { body: {} })
    } catch {
      // The link expires in minutes anyway.
    }
  }

  async function copy() {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link.url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      // The link is also shown in full below, so it can be selected by hand.
    }
  }

  const full = profile.passkeys.length >= maxPasskeys

  return (
    <Card title="Add another device" accent="cyan">
      {!link ? (
        <div className="space-y-4">
          {joined && (
            <AlertBanner tone="success" title="Device added">
              {joined === 'A new device' ? 'The new device' : joined} is part of this wallet. It can sign in and confirm votes.
            </AlertBanner>
          )}
          <p className="text-sm text-origin-muted">
            Use your phone or another computer with this same wallet. If they share an Apple or Google account the passkey may
            already be there, and the device only needs to confirm. Either way the wallet keeps one vote.
            {full ? ' This wallet already has the most passkeys it can hold.' : ''}
          </p>
          {cancelled && <AlertBanner tone="info" title="Not confirmed">Confirm with your fingerprint or face to add a device.</AlertBanner>}
          {error ? <ErrorDisplay error={error} title="No device was added" /> : null}
          <Button variant="secondary" loading={busy} disabled={full} onClick={() => void start()}>
            <QrCodeIcon size={16} />
            Add a device
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
            {qr ? <img src={qr} alt="QR code that adds a device to this wallet" width={264} height={264} className="rounded-xl" /> : null}
            <div className="min-w-0 flex-1 space-y-3 text-sm">
              <p className="text-origin-text">
                On the other device, scan this code with the camera, or open the link. It asks for that device&apos;s fingerprint or face.
                This page updates when the device joins.
              </p>
              <Countdown expiresAt={link.expiresAt} label="Link works for" />
              <p className="break-all rounded-lg border border-origin-border bg-origin-surface p-2.5 font-mono text-[11px] text-origin-muted">{link.url}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => void copy()}>
                  {copied ? <CheckCircleIcon size={14} /> : <CopyIcon size={14} />}
                  {copied ? 'Copied' : 'Copy link'}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void cancel()}>
                  <XCircleIcon size={14} />
                  Cancel link
                </Button>
              </div>
            </div>
          </div>
          <AlertBanner tone="warning" title="Keep this link private">
            Anyone who opens it within the next few minutes can add their device to your wallet. It works once.
          </AlertBanner>
        </div>
      )}
    </Card>
  )
}
