import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import { createApiClient } from '@origin/api-client'
import { localApps } from '@origin/shared'
import { AppShell, FixturePreview, SessionPanel } from '@origin/ui'
import './styles.css'

const app = 'authority'
const mock = import.meta.env.DEV && import.meta.env.VITE_API_MODE === 'mock'
const api = createApiClient(app, mock ? (await import('@origin/api-client/mock')).createMockTransport() : undefined)
const { title, description } = localApps[app]

function Home() {
  return (
    <AppShell title={title} description={description}>
      <SessionPanel open={api.getSession} close={api.logout} mock={mock} />
      {mock && (
        <FixturePreview load={async () => {
          const { items } = await api.request('enrollments', {})
          return `${items.length} pending enrollment${items.length === 1 ? '' : 's'}`
        }}>Show enrollment fixture</FixturePreview>
      )}
    </AppShell>
  )
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="*" element={<AppShell title="Page unavailable" description={title}><a href="/">Return home</a></AppShell>} />
    </Routes>
  </BrowserRouter>,
)
