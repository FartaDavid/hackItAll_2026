import { useEffect, useState } from 'react'
import { Route, Routes, useLocation, useNavigate } from 'react-router'
import type { SessionView } from '@origin/shared'
import { AppChrome, Button, ErrorDisplay, LoadingState } from '@origin/ui'
import { api, clearPendingVote, ecosystemLinks, isMock, resetDemocracyMock } from './api.js'
import { CallbackPage } from './pages/CallbackPage.js'
import { DashboardPage } from './pages/DashboardPage.js'
import { OperatorPage } from './pages/OperatorPage.js'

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
  }, [])

  async function handleLogout() {
    setLoggingOut(true)
    try {
      await api.logout()
      clearPendingVote()
      setSession(await api.getSession())
    } catch {
      clearPendingVote()
      setSession(null)
    } finally {
      setLoggingOut(false)
    }
  }

  const isPrivileged = session?.principal === 'admin' || session?.principal === 'operator'
  const navItems = [
    { label: 'Live Polls', href: '/', active: location.pathname === '/', onClick: () => navigate('/') },
    { label: 'Operator', href: '/operator', active: location.pathname === '/operator', onClick: () => navigate('/operator') },
  ]

  return (
    <AppChrome
      appName="ORIGIN Democracy"
      appSubtitle="Public voting comparison and per-action Human Origin verification"
      accentLabel="Democracy"
      principal={isPrivileged ? session.principal : null}
      navItems={navItems}
      onLogout={isPrivileged ? () => void handleLogout() : undefined}
      loggingOut={loggingOut}
      mock={isMock}
      mockSlot={
        isMock ? (
          <button
            type="button"
            onClick={() => {
              resetDemocracyMock()
              clearPendingVote()
              window.location.reload()
            }}
            className="rounded border border-origin-amber/40 px-2 py-0.5 text-xs font-medium hover:bg-origin-amber/20 cursor-pointer"
          >
            Reset mock state
          </button>
        ) : undefined
      }
      ecosystemLinks={ecosystemLinks}
    >
      {bootError ? (
        <ErrorDisplay error={bootError} title="Could not connect to ORIGIN Democracy" onRetry={() => void loadSession()} />
      ) : !session ? (
        <LoadingState label="Opening Democracy session…" />
      ) : (
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/verify/callback" element={<CallbackPage />} />
          <Route path="/operator" element={<OperatorPage session={session} onSessionChange={setSession} />} />
          <Route
            path="*"
            element={
              <div className="py-12 text-center">
                <h1 className="text-2xl font-bold text-origin-text">Page not found</h1>
                <p className="mt-2 text-sm text-origin-muted">This route does not exist on ORIGIN Democracy.</p>
                <div className="mt-5">
                  <Button onClick={() => navigate('/')}>Return to live polls</Button>
                </div>
              </div>
            }
          />
        </Routes>
      )}
    </AppChrome>
  )
}
