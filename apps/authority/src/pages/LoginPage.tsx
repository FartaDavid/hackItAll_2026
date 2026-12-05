import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { SessionView } from '@origin/shared'
import { passwordSchema, usernameSchema } from '@origin/shared'
import { OriginApiError } from '@origin/api-client'
import { AlertBanner, Button, Card, LockIcon, PasswordInput, describeError } from '@origin/ui'
import { api, isMock } from '../api.js'

export function LoginPage({ onSuccess }: { onSuccess: (session: SessionView) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const usernameRef = useRef<HTMLInputElement>(null)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setErrorMessage(null)

    const parsedUser = usernameSchema.safeParse(username)
    const parsedPass = passwordSchema.safeParse(password)
    if (!parsedUser.success || !parsedPass.success) {
      setErrorMessage('Invalid username or password.')
      usernameRef.current?.focus()
      return
    }

    setSubmitting(true)
    try {
      const session = await api.request('adminLogin', {
        body: { username: parsedUser.data, password: parsedPass.data },
      })
      onSuccess(session)
    } catch (err) {
      if (err instanceof OriginApiError && err.code === 'BAD_LOGIN') {
        setErrorMessage('Invalid username or password.')
      } else {
        setErrorMessage(describeError(err).message)
      }
      usernameRef.current?.focus()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-md py-6 sm:py-10">
      <Card
        title="Authority verifier sign-in"
        subtitle="Authenticate with an administrator account to review physical enrollments, issue Human Passes, and inspect the audit log."
        accent="teal"
      >
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {errorMessage && (
            <AlertBanner tone="error" title="Sign-in failed">
              {errorMessage}
            </AlertBanner>
          )}

          <div>
            <label htmlFor="authority-username" className="block text-sm font-medium text-origin-text">
              Administrator username
            </label>
            <input
              ref={usernameRef}
              id="authority-username"
              name="username"
              type="text"
              autoComplete="username"
              required
              disabled={submitting}
              value={username}
              onChange={event => setUsername(event.target.value)}
              placeholder="demo-admin"
              className="mt-1.5 w-full rounded-lg border border-origin-border-strong bg-origin-surface px-3.5 py-2.5 text-sm text-origin-text placeholder:text-origin-muted/60 focus:border-origin-cyan"
            />
          </div>

          <PasswordInput
            id="authority-password"
            name="password"
            label="Password"
            autoComplete="current-password"
            required
            disabled={submitting}
            value={password}
            onChange={event => setPassword(event.target.value)}
            placeholder="Enter administrator password"
            hint="Provisioned via CLI (12–128 characters)."
          />

          <Button type="submit" variant="primary" size="lg" loading={submitting} className="w-full">
            <LockIcon size={17} />
            {submitting ? 'Verifying credentials…' : 'Sign in to Authority'}
          </Button>
        </form>

        {isMock && (
          <div className="mt-5 rounded-xl border border-origin-amber/30 bg-origin-amber/8 p-3.5 text-xs text-origin-amber">
            <p className="font-semibold">Mock preview credentials</p>
            <p className="mt-1 text-origin-text/85">
              Use <code className="font-mono text-origin-cyan">demo-admin</code> with any password of 12+ characters (e.g.{' '}
              <code className="font-mono text-origin-cyan">origin-demo-2080</code>). Use{' '}
              <code className="font-mono text-origin-pink">bad-user</code> to preview invalid credentials.
            </p>
          </div>
        )}
      </Card>
    </div>
  )
}
