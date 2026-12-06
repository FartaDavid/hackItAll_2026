import { useEffect, useState } from 'react'
import { Route, Routes, useLocation, useNavigate } from 'react-router'
import type { SessionView } from '@origin/shared'
import { AppChrome, Button, ErrorDisplay, LoadingState } from '@origin/ui'
import {
  api,
  clearAllWalletTabStorage,
  ecosystemLinks,
  isMock,
  resetWalletMock,
} from './api.js'
import { HomePage } from './pages/HomePage.js'
import { LinkPage } from './pages/LinkPage.js'
import { VerifyPage } from './pages/VerifyPage.js'

export function App() {
  const [session, setSession] = useState<SessionView | null>(null)
  const [bootError, setBootError] = useState<unknown>(null)
  const [loggingOut, setLoggingOut] = useState(false)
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
    // When the server stops accepting this session (it expired, or was signed out elsewhere), show the real state.
    return api.onSessionLost(() => void loadSession())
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
      await loadSession()
    } finally {
      setLoggingOut(false)
    }
  }

  const isSignedIn = session?.principal === 'wallet'
  const navItems = isSignedIn
    ? [{ label: 'Wallet', href: '/', active: location.pathname === '/', onClick: () => navigate('/') }]
    : []

  return (
    <AppChrome
      appName="ORIGIN Wallet"
      accentLabel="Wallet"
      principal={isSignedIn ? 'wallet' : null}
      navItems={navItems}
      onLogout={isSignedIn ? () => void handleLogout() : undefined}
      loggingOut={loggingOut}
      mock={isMock}
      mockSlot={
        isMock ? (
          <div className="flex flex-wrap items-center gap-1.5">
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
        <Routes>
          <Route path="/" element={<HomePage session={session} onSessionChange={setSession} />} />
          <Route path="/verify" element={<VerifyPage session={session} onSessionChange={setSession} />} />
          <Route path="/link" element={<LinkPage session={session} onSessionChange={setSession} />} />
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
