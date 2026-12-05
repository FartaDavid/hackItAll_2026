import { useEffect, useState } from 'react'
import { Route, Routes, useLocation, useNavigate } from 'react-router'
import type { SessionView } from '@origin/shared'
import type { MockScenario } from '@origin/api-client/mock'
import { AppChrome, Button, ErrorDisplay, LoadingState } from '@origin/ui'
import {
  api,
  clearAllWalletTabStorage,
  ecosystemLinks,
  isMock,
  resetWalletMock,
  saveEnrollmentToken,
  setWalletMockScenario,
} from './api.js'
import { HomePage } from './pages/HomePage.js'
import { VerifyPage } from './pages/VerifyPage.js'

const mockScenarios: { id: MockScenario; label: string }[] = [
  { id: 'pending', label: 'Pending QR' },
  { id: 'approved', label: 'Valid Pass' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'expired', label: 'Expired' },
  { id: 'revoked', label: 'Revoked' },
]

export function App() {
  const [session, setSession] = useState<SessionView | null>(null)
  const [bootError, setBootError] = useState<unknown>(null)
  const [loggingOut, setLoggingOut] = useState(false)
  const [viewKey, setViewKey] = useState(0)
  const location = useLocation()
  const navigate = useNavigate()

  async function loadSession() {
    setBootError(null)
    try {
      setSession(await api.getSession())
    } catch (err) {
      setBootError(err)
    }
  }

  useEffect(() => {
    void loadSession()
  }, [])

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await api.logout()
      clearAllWalletTabStorage()
      setSession(await api.getSession())
      navigate('/', { replace: true })
    } catch {
      clearAllWalletTabStorage()
      setSession(null)
    } finally {
      setLoggingOut(false)
    }
  }

  async function switchMockScenario(scenario: MockScenario) {
    setWalletMockScenario(scenario)
    if (scenario === 'pending') {
      saveEnrollmentToken('en_live_1', 'A'.repeat(22))
    }
    setSession(await api.getSession())
    setViewKey(k => k + 1)
  }

  const isSignedIn = session?.principal === 'wallet'
  const navItems = isSignedIn
    ? [{ label: 'Wallet', href: '/', active: location.pathname === '/', onClick: () => navigate('/') }]
    : []

  return (
    <AppChrome
      appName="ORIGIN Wallet"
      appSubtitle="Passkey identity, enrollment QR, and per-action consent"
      accentLabel="Wallet"
      principal={isSignedIn ? 'wallet' : null}
      navItems={navItems}
      onLogout={isSignedIn ? () => void handleLogout() : undefined}
      loggingOut={loggingOut}
      mock={isMock}
      mockSlot={
        isMock ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-origin-amber/90">Preview state:</span>
            {mockScenarios.map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => void switchMockScenario(item.id)}
                className="rounded border border-origin-amber/40 px-2 py-0.5 text-[11px] font-medium hover:bg-origin-amber/20 cursor-pointer"
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                resetWalletMock()
                clearAllWalletTabStorage()
                window.location.reload()
              }}
              className="rounded border border-origin-border-strong px-2 py-0.5 text-[11px] text-origin-muted hover:text-origin-text cursor-pointer"
            >
              Reset
            </button>
          </div>
        ) : undefined
      }
      ecosystemLinks={ecosystemLinks}
    >
      {bootError ? (
        <ErrorDisplay error={bootError} title="Could not connect to ORIGIN Wallet" onRetry={() => void loadSession()} />
      ) : !session ? (
        <LoadingState label="Opening Wallet session…" />
      ) : (
        <Routes key={viewKey}>
          <Route path="/" element={<HomePage session={session} onSessionChange={setSession} />} />
          <Route path="/verify" element={<VerifyPage session={session} onSessionChange={setSession} />} />
          <Route
            path="*"
            element={
              <div className="py-12 text-center">
                <h1 className="text-2xl font-bold text-origin-text">Page not found</h1>
                <p className="mt-2 text-sm text-origin-muted">This route does not exist on ORIGIN Wallet.</p>
                <div className="mt-5">
                  <Button onClick={() => navigate('/')}>Return to Wallet</Button>
                </div>
              </div>
            }
          />
        </Routes>
      )}
    </AppChrome>
  )
}
