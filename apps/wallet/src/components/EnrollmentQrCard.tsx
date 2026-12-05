import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import type { RouteOutput } from '@origin/shared'
import {
  AlertBanner,
  Button,
  Card,
  CheckCircleIcon,
  ConfirmDialog,
  CopyIcon,
  Countdown,
  QrCodeIcon,
  RefreshIcon,
  StatusBadge,
  formatEnrollmentQr,
} from '@origin/ui'

type Enrollment = NonNullable<RouteOutput<'walletStatus'>['enrollment']>

export function EnrollmentQrCard({
  enrollment,
  token,
  replacing,
  onReplace,
}: {
  enrollment: Enrollment
  token: string | null
  replacing: boolean
  onReplace: () => void
}) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const qrPayload = token ? formatEnrollmentQr(token) : null

  useEffect(() => {
    if (!qrPayload) {
      setQrDataUrl(null)
      return
    }
    let cancelled = false
    QRCode.toDataURL(qrPayload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 260,
      color: { dark: '#08111f', light: '#ffffff' },
    })
      .then(url => {
        if (!cancelled) setQrDataUrl(url)
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null)
      })
    return () => {
      cancelled = true
    }
  }, [qrPayload])

  async function copyCode() {
    if (!qrPayload) return
    try {
      await navigator.clipboard.writeText(qrPayload)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      // Fallback: user can select from code block
    }
  }

  return (
    <Card
      title="Present for in-person verification"
      subtitle="Show this QR code or share the manual code with the ORIGIN Authority verifier. This page checks for approval automatically every 2 seconds."
      accent="amber"
      badge={<StatusBadge tone="pending">Pending verification</StatusBadge>}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-origin-border bg-origin-surface px-4 py-3">
        <div className="font-mono text-xs text-origin-muted">
          Request <span className="text-origin-text">{enrollment.id}</span>
        </div>
        <Countdown expiresAt={enrollment.expiresAt} label="Code expires in" />
      </div>

      {token && qrPayload ? (
        <div className="mt-6 grid gap-6 md:grid-cols-[260px_1fr] md:items-center">
          <div className="mx-auto flex flex-col items-center rounded-2xl border-2 border-origin-cyan/35 bg-white p-3.5 shadow-lg">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`Enrollment QR code ${qrPayload}`}
                width={232}
                height={232}
                className="h-56 w-56 rounded-lg"
              />
            ) : (
              <div className="flex h-56 w-56 items-center justify-center text-sm text-slate-600">
                Generating QR…
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-origin-muted">
                Manual entry code
              </p>
              <div className="mt-2 rounded-xl border border-origin-border-strong bg-origin-surface p-3.5">
                <p className="break-all font-mono text-sm font-semibold text-origin-cyan select-all">
                  {qrPayload}
                </p>
                <p className="mt-1.5 font-mono text-xs text-origin-muted">
                  Bare token: <span className="text-origin-text select-all">{token}</span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button variant="primary" onClick={() => void copyCode()}>
                {copied ? <CheckCircleIcon size={16} /> : <CopyIcon size={16} />}
                {copied ? 'Code copied' : 'Copy code'}
              </Button>
              <Button variant="secondary" onClick={() => setConfirmOpen(true)} disabled={replacing}>
                <RefreshIcon size={15} />
                Replace code
              </Button>
            </div>

            <p role="status" className="sr-only">
              {copied ? 'Enrollment code copied to clipboard.' : ''}
            </p>

            <p className="text-xs text-origin-muted">
              This code is single-use and kept only in this browser tab until approval or expiry. It carries no passkey or personal data.
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-5 space-y-4">
          <AlertBanner tone="warning" title="Enrollment code is not available in this tab">
            For security, ORIGIN does not store plaintext enrollment codes on the server. If you opened a new tab or lost your previous code, generate a replacement code below. Replacing it immediately expires the previous code.
          </AlertBanner>
          <Button variant="primary" onClick={() => setConfirmOpen(true)} loading={replacing}>
            <QrCodeIcon size={16} />
            Replace enrollment code
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title="Replace pending enrollment code?"
        description="Generating a fresh enrollment code will immediately expire your previous pending code. The old QR code will stop working at Authority."
        confirmLabel="Generate new code"
        variant="primary"
        loading={replacing}
        onConfirm={() => {
          setConfirmOpen(false)
          onReplace()
        }}
        onCancel={() => setConfirmOpen(false)}
      />
    </Card>
  )
}
