import { useState } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

type Status = { mode: 'idle' | 'pending' | 'active' | 'error'; text: string }

export function Button(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className="rounded-lg bg-origin-cyan px-4 py-2.5 font-semibold text-origin-bg outline-offset-4 focus-visible:outline-2 focus-visible:outline-origin-cyan disabled:opacity-50" {...props} />
}

export function AppShell({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-5 py-14 sm:px-8 sm:py-24">
      <header className="border-l-4 border-origin-teal pl-5">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-3 text-origin-muted">{description}</p>
      </header>
      {children}
    </main>
  )
}

export function SessionPanel({ mock, open, close }: {
  mock: boolean
  open: () => Promise<{ principal: string }>
  close: () => Promise<void>
}) {
  const [status, setStatus] = useState<Status>({ mode: 'idle', text: 'Ready to open a session' })
  const [hasSession, setHasSession] = useState(false)

  async function changeSession() {
    setStatus({ mode: 'pending', text: hasSession ? 'Closing session…' : 'Opening session…' })
    try {
      if (hasSession) {
        await close()
        setHasSession(false)
        setStatus({ mode: 'idle', text: 'Session closed' })
      } else {
        const { principal } = await open()
        setHasSession(true)
        setStatus({ mode: 'active', text: `Session active (${principal})` })
      }
    } catch (error) {
      setStatus({ mode: 'error', text: error instanceof Error ? error.message : 'The session could not be updated.' })
    }
  }

  return (
    <section className="mt-10 rounded-xl border border-origin-border bg-origin-panel p-6">
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div>
          <h2 className="text-xl font-semibold">Browser session</h2>
          {mock && <p className="mt-1 text-sm text-origin-amber">Development fixtures</p>}
          <p role={status.mode === 'error' ? 'alert' : 'status'} className={
            `mt-3 ${status.mode === 'error' ? 'text-origin-pink' : status.mode === 'active' ? 'text-origin-green' : 'text-origin-muted'}`
          }>{status.text}</p>
        </div>
        <Button onClick={changeSession} disabled={status.mode === 'pending'}>
          {hasSession ? 'Close session' : 'Open session'}
        </Button>
      </div>
    </section>
  )
}

export function FixturePreview({ load, children }: { load: () => Promise<string>; children: ReactNode }) {
  const [preview, setPreview] = useState('')
  const [loading, setLoading] = useState(false)

  async function showFixture() {
    setLoading(true)
    try {
      setPreview(await load())
    } catch (error) {
      setPreview(error instanceof Error ? error.message : 'Fixture unavailable.')
    } finally {
      setLoading(false)
    }
  }

  return <section className="mt-4 rounded-xl border border-origin-border bg-origin-panel p-6">
    <Button onClick={showFixture} disabled={loading}>{children}</Button>
    <p role="status" className="mt-3 text-origin-muted">{preview}</p>
  </section>
}
