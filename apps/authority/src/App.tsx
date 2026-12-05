import { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import type { SessionView } from '@origin/shared'
import { AppChrome, Button, ErrorDisplay, LoadingState } from '@origin/ui'
import { api, ecosystemLinks, isMock, resetAuthorityMock } from './api.js'
import { AuditPage } from './pages/AuditPage.js'
import { DashboardPage } from './pages/DashboardPage.js'
import { LoginPage } from './pages/LoginPage.js'
import { PassesPage } from './pages/PassesPage.js'

export function App() {
  const [session, setSession] = useState<SessionView | null>(null)
  const [bootError, setBootError] = useState<unknown>(null)
  const [loggingOut, setLoggingOut] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()

  async function loadSession() {
    setBootError(null)
    try {
      const next = await api.getSession()
      setSession(next)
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
      const fresh = await api.getSession()
      setSession(fresh)
      navigate('/login', { replace: true })
    } catch {
      setSession(null)
      navigate('/login', { replace: true })
    } finally {
      setLoggingOut(false)
    }
  }

  const isAdmin = session?.principal === 'admin'
  const navItems = isAdmin
    ? [
        { label: 'Dashboard', href: '/', active: location.pathname === '/', onClick: () => navigate('/') },
        { label: 'Passes', href: '/passes', active: location.pathname === '/passes', onClick: () => navigate('/passes') },
        { label: 'Audit', href: '/audit', active: location.pathname === '/audit', onClick: () => navigate('/audit') },
      ]
    : []

  return (
    <AppChrome
      appName="ORIGIN Authority"
      appSubtitle="In-person enrollment verification and Human Pass issuance"
      accentLabel="Authority"
      principal={isAdmin ? session.principal : null}
      navItems={navItems}
      onLogout={isAdmin ? () => void handleLogout() : undefined}
      loggingOut={loggingOut}
      mock={isMock}
      mockSlot={
        isMock ? (
          <button
            type="button"
            onClick={() => {
              resetAuthorityMock()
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
        <ErrorDisplay error={bootError} title="Could not connect to ORIGIN Authority" onRetry={() => void loadSession()} />
      ) : !session ? (
        <LoadingState label="Opening Authority session…" />
      ) : (
        <Routes>
          <Route
            path="/login"
            element={
              isAdmin ? (
                <Navigate to="/" replace />
              ) : (
                <LoginPage
                  onSuccess={next => {
                    setSession(next)
                    navigate('/', { replace: true })
                  }}
                />
              )
            }
          />
          <Route path="/" element={isAdmin ? <DashboardPage /> : <Navigate to="/login" replace />} />
          <Route path="/passes" element={isAdmin ? <PassesPage /> : <Navigate to="/login" replace />} />
          <Route path="/audit" element={isAdmin ? <AuditPage /> : <Navigate to="/login" replace />} />
          <Route
            path="*"
            element={
              <div className="py-12 text-center">
                <h1 className="text-2xl font-bold text-origin-text">Page not found</h1>
                <p className="mt-2 text-sm text-origin-muted">This route does not exist on ORIGIN Authority.</p>
                <div className="mt-5">
                  <Button onClick={() => navigate(isAdmin ? '/' : '/login')}>Return to Authority</Button>
                </div>
              </div>
            }
          />
        </Routes>
      )}
    </AppChrome>
  )
}
