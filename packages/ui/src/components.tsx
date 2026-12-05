import { forwardRef, useEffect, useId, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  InfoIcon,
  LogOutIcon,
  OriginMark,
  RefreshIcon,
  XCircleIcon,
} from './icons.js'
import { useNow } from './hooks.js'
import { describeError, formatCountdown } from './utils.js'

export type ButtonVariant = 'primary' | 'teal' | 'secondary' | 'danger' | 'ghost'
export type ButtonSize = 'sm' | 'md' | 'lg'

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-origin-cyan text-origin-bg hover:bg-[#7ae7f7] active:bg-[#3ccce2] font-semibold shadow-sm shadow-origin-cyan/15',
  teal:
    'bg-origin-teal text-origin-bg hover:bg-[#6cf0d3] active:bg-[#2fd1ad] font-semibold shadow-sm shadow-origin-teal/15',
  secondary:
    'border border-origin-border-strong bg-origin-panel-alt text-origin-text hover:border-origin-cyan/70 hover:bg-[#1c334d] font-medium',
  danger:
    'border border-origin-pink/55 bg-origin-pink/15 text-origin-pink hover:bg-origin-pink/25 hover:border-origin-pink font-semibold',
  ghost:
    'text-origin-muted hover:text-origin-text hover:bg-origin-panel-alt font-medium',
}

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-sm rounded-lg gap-1.5',
  md: 'px-4 py-2.5 text-sm rounded-lg gap-2',
  lg: 'px-5 py-3 text-base rounded-xl gap-2.5',
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  type = 'button',
  ...props
}, ref) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...props}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </button>
  )
})

export type Tone = 'success' | 'pending' | 'danger' | 'info' | 'neutral'

const badgeClasses: Record<Tone, string> = {
  success: 'border-origin-green/40 bg-origin-green/12 text-origin-green',
  pending: 'border-origin-amber/40 bg-origin-amber/12 text-origin-amber',
  danger: 'border-origin-pink/45 bg-origin-pink/12 text-origin-pink',
  info: 'border-origin-cyan/40 bg-origin-cyan/12 text-origin-cyan',
  neutral: 'border-origin-border-strong bg-origin-panel-alt text-origin-muted',
}

export function StatusBadge({ tone, children, className = '' }: { tone: Tone; children: ReactNode; className?: string }) {
  const IconComp =
    tone === 'success'
      ? CheckCircleIcon
      : tone === 'danger'
        ? XCircleIcon
        : tone === 'pending'
          ? ClockIcon
          : InfoIcon
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-wide ${badgeClasses[tone]} ${className}`}
    >
      <IconComp size={13} />
      <span>{children}</span>
    </span>
  )
}

const bannerClasses: Record<'error' | 'warning' | 'success' | 'info', string> = {
  error: 'border-origin-pink/45 bg-origin-pink/10 text-origin-text',
  warning: 'border-origin-amber/45 bg-origin-amber/10 text-origin-text',
  success: 'border-origin-green/45 bg-origin-green/10 text-origin-text',
  info: 'border-origin-cyan/40 bg-origin-cyan/10 text-origin-text',
}

const bannerIconColors: Record<'error' | 'warning' | 'success' | 'info', string> = {
  error: 'text-origin-pink',
  warning: 'text-origin-amber',
  success: 'text-origin-green',
  info: 'text-origin-cyan',
}

export function AlertBanner({
  tone,
  title,
  children,
  action,
  className = '',
}: {
  tone: 'error' | 'warning' | 'success' | 'info'
  title?: string
  children: ReactNode
  action?: ReactNode
  className?: string
}) {
  const IconComp =
    tone === 'error'
      ? XCircleIcon
      : tone === 'warning'
        ? AlertTriangleIcon
        : tone === 'success'
          ? CheckCircleIcon
          : InfoIcon
  return (
    <div
      role={tone === 'error' || tone === 'warning' ? 'alert' : 'status'}
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
      className={`rounded-xl border p-4 ${bannerClasses[tone]} ${className}`}
    >
      <div className="flex items-start gap-3">
        <span className={`mt-0.5 ${bannerIconColors[tone]}`}>
          <IconComp size={19} />
        </span>
        <div className="min-w-0 flex-1">
          {title && <p className="font-semibold text-origin-text">{title}</p>}
          <div className={`text-sm text-origin-text/90 ${title ? 'mt-1' : ''}`}>{children}</div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    </div>
  )
}

export function ErrorDisplay({
  error,
  title = 'Action could not be completed',
  onRetry,
  className = '',
}: {
  error: unknown
  title?: string
  onRetry?: () => void
  className?: string
}) {
  const info = describeError(error)
  return (
    <AlertBanner
      tone="error"
      title={title}
      className={className}
      action={
        onRetry ? (
          <Button variant="secondary" size="sm" onClick={onRetry}>
            <RefreshIcon size={14} />
            Retry
          </Button>
        ) : undefined
      }
    >
      <p>{info.message}</p>
      {(info.code || info.requestId) && (
        <p className="mt-2 font-mono text-xs text-origin-muted">
          {info.code && <span>Code: {info.code}</span>}
          {info.code && info.requestId && <span> · </span>}
          {info.requestId && <span>Ref: {info.requestId}</span>}
        </p>
      )}
    </AlertBanner>
  )
}

export function Card({
  title,
  subtitle,
  badge,
  accent,
  children,
  className = '',
}: {
  title?: string
  subtitle?: string
  badge?: ReactNode
  accent?: 'cyan' | 'teal' | 'green' | 'amber' | 'pink'
  children: ReactNode
  className?: string
}) {
  const accentBorder =
    accent === 'cyan'
      ? 'border-t-2 border-t-origin-cyan'
      : accent === 'teal'
        ? 'border-t-2 border-t-origin-teal'
        : accent === 'green'
          ? 'border-t-2 border-t-origin-green'
          : accent === 'amber'
            ? 'border-t-2 border-t-origin-amber'
            : accent === 'pink'
              ? 'border-t-2 border-t-origin-pink'
              : ''
  return (
    <section
      className={`rounded-2xl border border-origin-border bg-origin-panel/95 p-5 sm:p-6 shadow-lg shadow-black/20 ${accentBorder} ${className}`}
    >
      {(title || subtitle || badge) && (
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <h2 className="text-lg font-semibold tracking-tight text-origin-text">{title}</h2>}
            {subtitle && <p className="mt-1 text-sm text-origin-muted">{subtitle}</p>}
          </div>
          {badge}
        </div>
      )}
      {children}
    </section>
  )
}

export function StatCard({
  label,
  value,
  tone = 'neutral',
  helper,
}: {
  label: string
  value: number | string
  tone?: Tone
  helper?: string
}) {
  const valueTone =
    tone === 'success'
      ? 'text-origin-green'
      : tone === 'pending'
        ? 'text-origin-amber'
        : tone === 'danger'
          ? 'text-origin-pink'
          : tone === 'info'
            ? 'text-origin-cyan'
            : 'text-origin-text'
  return (
    <div className="rounded-xl border border-origin-border bg-origin-surface/90 p-4">
      <p className="text-xs font-medium uppercase tracking-wider text-origin-muted">{label}</p>
      <p className={`mt-2 font-mono text-2xl font-bold tabular-nums ${valueTone}`}>{value}</p>
      {helper && <p className="mt-1 text-xs text-origin-muted">{helper}</p>}
    </div>
  )
}

export function Countdown({
  expiresAt,
  label = 'Expires in',
  className = '',
}: {
  expiresAt: number
  label?: string
  className?: string
}) {
  const now = useNow(true)
  const remaining = expiresAt - now
  const text = formatCountdown(expiresAt, now)
  const toneClass =
    remaining <= 0 ? 'text-origin-pink' : remaining <= 60 ? 'text-origin-amber' : 'text-origin-cyan'

  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-sm tabular-nums ${toneClass} ${className}`}>
      <ClockIcon size={14} />
      <span className="font-sans text-xs text-origin-muted">{label}</span>
      <span className="font-semibold">{text}</span>
    </span>
  )
}

export const PasswordInput = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
    label: string
    hint?: string
  }
>(function PasswordInput({ label, hint, id, className = '', ...props }, ref) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const [visible, setVisible] = useState(false)

  return (
    <div>
      <label htmlFor={inputId} className="block text-sm font-medium text-origin-text">
        {label}
      </label>
      <div className="relative mt-1.5">
        <input
          ref={ref}
          id={inputId}
          type={visible ? 'text' : 'password'}
          className={`w-full rounded-lg border border-origin-border-strong bg-origin-surface px-3.5 py-2.5 pr-11 text-sm text-origin-text placeholder:text-origin-muted/60 focus:border-origin-cyan ${className}`}
          {...props}
        />
        <button
          type="button"
          onClick={() => setVisible(v => !v)}
          aria-pressed={visible}
          aria-label={visible ? 'Hide password' : 'Show password'}
          className="absolute inset-y-0 right-0 flex items-center px-3 text-origin-muted hover:text-origin-text cursor-pointer"
        >
          {visible ? <EyeOffIcon size={17} /> : <EyeIcon size={17} />}
        </button>
      </div>
      {hint && <p className="mt-1.5 text-xs text-origin-muted">{hint}</p>}
    </div>
  )
})

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  variant = 'danger',
  loading = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  cancelLabel?: string
  variant?: ButtonVariant
  loading?: boolean
  confirmDisabled?: boolean
  onConfirm: () => void
  onCancel: () => void
  children?: ReactNode
}) {
  const titleId = useId()
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    cancelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !loading) onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, loading, onCancel])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={event => {
        if (event.target === event.currentTarget && !loading) onCancel()
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-origin-border-strong bg-origin-panel p-6 shadow-2xl">
        <h2 id={titleId} className="text-lg font-semibold text-origin-text">
          {title}
        </h2>
        <p className="mt-2 text-sm text-origin-muted">{description}</p>
        {children && <div className="mt-4">{children}</div>}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button ref={cancelRef} variant="secondary" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={variant} onClick={onConfirm} loading={loading} disabled={confirmDisabled}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 rounded-2xl border border-origin-border bg-origin-panel/80 px-6 py-12 text-origin-muted">
      <span aria-hidden="true" className="h-5 w-5 animate-spin rounded-full border-2 border-origin-cyan border-t-transparent" />
      <span className="text-sm font-medium">{label}</span>
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="rounded-xl border border-dashed border-origin-border-strong bg-origin-surface/60 px-6 py-10 text-center">
      <p className="text-base font-semibold text-origin-text">{title}</p>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-origin-muted">{description}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}

export type NavItem = {
  label: string
  href: string
  active?: boolean
  onClick?: () => void
}

export function AppChrome({
  appName,
  appSubtitle,
  accentLabel,
  principal,
  navItems = [],
  onLogout,
  loggingOut = false,
  mock = false,
  mockSlot,
  ecosystemLinks,
  children,
}: {
  appName: string
  appSubtitle: string
  accentLabel: string
  principal?: string | null
  navItems?: NavItem[]
  onLogout?: () => void
  loggingOut?: boolean
  mock?: boolean
  mockSlot?: ReactNode
  ecosystemLinks?: { label: string; href: string; current?: boolean }[]
  children: ReactNode
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-origin-cyan focus:px-4 focus:py-2 focus:font-semibold focus:text-origin-bg"
      >
        Skip to main content
      </a>

      {mock && (
        <div className="border-b border-origin-amber/35 bg-origin-amber/12 px-4 py-2 text-xs text-origin-amber">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangleIcon size={14} />
              <span>Mock fixture mode · Interactive frontend preview (not connected to live SQLite backend)</span>
            </div>
            {mockSlot}
          </div>
        </div>
      )}

      <header className="sticky top-0 z-30 border-b border-origin-border bg-origin-bg/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-origin-cyan/35 bg-origin-panel text-origin-cyan">
              <OriginMark size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold tracking-tight text-origin-text">{appName}</span>
                <span className="rounded-md border border-origin-teal/35 bg-origin-teal/10 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-origin-teal">
                  {accentLabel}
                </span>
              </div>
              <p className="text-xs text-origin-muted">{appSubtitle}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {navItems.length > 0 && (
              <nav aria-label={`${appName} navigation`} className="flex items-center gap-1">
                {navItems.map(item => (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={event => {
                      if (item.onClick) {
                        event.preventDefault()
                        item.onClick()
                      }
                    }}
                    aria-current={item.active ? 'page' : undefined}
                    className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      item.active
                        ? 'bg-origin-cyan/15 text-origin-cyan border border-origin-cyan/35'
                        : 'text-origin-muted hover:bg-origin-panel hover:text-origin-text border border-transparent'
                    }`}
                  >
                    {item.label}
                  </a>
                ))}
              </nav>
            )}

            {principal && principal !== 'anonymous' && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-origin-border-strong bg-origin-panel px-2.5 py-1 font-mono text-xs text-origin-text">
                <span className="h-2 w-2 rounded-full bg-origin-green" aria-hidden="true" />
                {principal}
              </span>
            )}

            {onLogout && (
              <Button variant="ghost" size="sm" onClick={onLogout} loading={loggingOut}>
                <LogOutIcon size={15} />
                <span>Log out</span>
              </Button>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        {children}
      </main>

      <footer className="mt-12 border-t border-origin-border bg-origin-surface/65">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 text-xs text-origin-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <p className="font-medium text-origin-text/90">
              ORIGIN 2080 — Proof of Human Origin
            </p>
            <p className="mt-0.5">
              Being human is no longer a behavior. It&apos;s an origin. Credentials rely on trusted in-person enrollment and user-verified authenticators.
            </p>
          </div>
          {ecosystemLinks && ecosystemLinks.length > 0 && (
            <nav aria-label="ORIGIN 2080 websites" className="flex flex-wrap items-center gap-2">
              {ecosystemLinks.map(link => (
                <a
                  key={link.href}
                  href={link.href}
                  aria-current={link.current ? 'true' : undefined}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-medium transition-colors ${
                    link.current
                      ? 'border-origin-teal/45 bg-origin-teal/10 text-origin-teal'
                      : 'border-origin-border bg-origin-panel text-origin-muted hover:border-origin-cyan/50 hover:text-origin-text'
                  }`}
                >
                  <span>{link.label}</span>
                  {!link.current && <ExternalLinkIcon size={12} />}
                </a>
              ))}
            </nav>
          )}
        </div>
      </footer>
    </div>
  )
}
