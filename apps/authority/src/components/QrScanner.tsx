import { useEffect, useRef, useState } from 'react'
import type { IScannerControls } from '@zxing/browser'
import { AlertBanner, Button, CameraIcon, XCircleIcon } from '@origin/ui'

export function QrScanner({
  onDetected,
  onClose,
  onSwitchManual,
}: {
  onDetected: (rawText: string) => void
  onClose: () => void
  onSwitchManual: () => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const controlsRef = useRef<IScannerControls | null>(null)
  const detectedRef = useRef(false)
  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'error'>('starting')
  const [cameraError, setCameraError] = useState<string>('')

  useEffect(() => {
    let cancelled = false
    const videoEl = videoRef.current

    function stopTracks() {
      try {
        controlsRef.current?.stop()
      } catch {
        // Ignore cleanup errors
      }
      controlsRef.current = null
      if (videoEl?.srcObject instanceof MediaStream) {
        for (const track of videoEl.srcObject.getTracks()) track.stop()
        videoEl.srcObject = null
      }
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraState('error')
        setCameraError('Camera access is unavailable in this browser context. Use manual code entry instead.')
        return
      }
      if (!videoEl) return
      try {
        const { BrowserQRCodeReader } = await import('@zxing/browser')
        if (cancelled) return
        const reader = new BrowserQRCodeReader()
        const controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' } } },
          videoEl,
          result => {
            if (cancelled || detectedRef.current || !result) return
            const text = result.getText()
            if (text) {
              detectedRef.current = true
              stopTracks()
              onDetected(text)
            }
          },
        )
        if (cancelled) {
          controls.stop()
          stopTracks()
          return
        }
        controlsRef.current = controls
        setCameraState('active')
      } catch (error) {
        if (cancelled) return
        stopTracks()
        setCameraState('error')
        const name = error instanceof Error ? error.name : ''
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError('Camera permission was denied. Allow camera access or enter the participant code manually.')
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError('No camera device was detected on this machine. Enter the participant code manually.')
        } else {
          setCameraError('Could not start the camera scanner. Enter the participant enrollment code manually.')
        }
      }
    }

    void start()
    return () => {
      cancelled = true
      stopTracks()
    }
  }, [onDetected])

  return (
    <div className="rounded-xl border border-origin-cyan/40 bg-origin-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CameraIcon size={18} className="text-origin-cyan" />
          <h3 className="text-base font-semibold text-origin-text">Local QR camera scanner</h3>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <XCircleIcon size={15} />
          Close scanner
        </Button>
      </div>
      <p className="mt-1 text-xs text-origin-muted">
        Decoded locally in your browser. Only the enrollment token is sent to ORIGIN Authority.
      </p>

      {cameraState === 'error' ? (
        <div className="mt-4">
          <AlertBanner
            tone="warning"
            title="Camera unavailable"
            action={
              <Button variant="primary" size="sm" onClick={onSwitchManual}>
                Enter code manually
              </Button>
            }
          >
            {cameraError}
          </AlertBanner>
        </div>
      ) : (
        <div className="mt-4">
          <div className="relative mx-auto aspect-video max-w-md overflow-hidden rounded-xl border border-origin-border-strong bg-black">
            <video
              ref={videoRef}
              muted
              playsInline
              aria-label="Live camera preview for QR enrollment code"
              className="h-full w-full object-cover"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <div className="h-44 w-44 rounded-2xl border-2 border-origin-cyan/80 shadow-[0_0_0_9999px_rgba(8,17,31,0.45)]" />
            </div>
            {cameraState === 'starting' && (
              <div
                role="status"
                className="absolute inset-0 flex items-center justify-center bg-origin-bg/80 text-sm text-origin-text"
              >
                Starting camera…
              </div>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-origin-muted">
            <span>Hold the participant&apos;s Wallet QR code inside the frame.</span>
            <button
              type="button"
              onClick={onSwitchManual}
              className="font-medium text-origin-cyan hover:underline cursor-pointer"
            >
              Switch to manual entry
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
