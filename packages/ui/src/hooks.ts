import { useCallback, useEffect, useRef, useState } from 'react'

export function useNow(active = true): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    if (!active) return
    setNow(Math.floor(Date.now() / 1000))
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  return now
}

// Calls `reset` when the browser restores this page from its back/forward cache, for example after the person
// swipes back from the other site. Busy flags that were set before navigating away would otherwise stay on.
export function usePageRestore(reset: () => void) {
  const latest = useRef(reset)
  latest.current = reset
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) latest.current()
    }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [])
}

type PollingOptions<T> = {
  fetcher: () => Promise<T>
  enabled?: boolean
  intervalMs?: number
  errorBackoffMs?: number
  onData?: (data: T) => void
}

// Fetches now and then on an interval, pauses while the tab is hidden, and backs off after an error.
// Only the newest request may change state, a refresh during a request runs again once it ends, and turning the
// poll off (for example on sign-out) stops it and forgets the data it had.
export function usePolling<T>({
  fetcher,
  enabled = true,
  intervalMs = 2000,
  errorBackoffMs = 5000,
  onData,
}: PollingOptions<T>) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(enabled)
  const [error, setError] = useState<unknown>(null)
  const [stale, setStale] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)

  const fetcherRef = useRef(fetcher)
  const onDataRef = useRef(onData)
  fetcherRef.current = fetcher
  onDataRef.current = onData
  const settings = useRef({ enabled, intervalMs, errorBackoffMs })
  settings.current = { enabled, intervalMs, errorBackoffMs }

  const mounted = useRef(true)
  const timerRef = useRef<number | undefined>(undefined)
  const sequence = useRef(0)
  const inFlight = useRef<Promise<void> | null>(null)
  // A refresh asked for while a request runs. It starts when that request ends, and its promise is handed out now.
  const again = useRef<{ promise: Promise<void>; resolve: () => void } | null>(null)

  const schedule = useCallback((delay: number) => {
    window.clearTimeout(timerRef.current)
    if (!mounted.current || !settings.current.enabled || document.hidden) return
    timerRef.current = window.setTimeout(() => void runRef.current(), delay)
  }, [])

  const run = useCallback(async (): Promise<void> => {
    if (!mounted.current || !settings.current.enabled) return
    if (inFlight.current) {
      if (!again.current) {
        let resolve!: () => void
        const promise = new Promise<void>(done => { resolve = done })
        again.current = { promise, resolve }
      }
      return again.current.promise
    }
    const ticket = ++sequence.current
    const work = (async () => {
      let failed = false
      try {
        const value = await fetcherRef.current()
        if (!mounted.current || ticket !== sequence.current || !settings.current.enabled) return
        setData(value)
        setError(null)
        setStale(false)
        setLastUpdated(Math.floor(Date.now() / 1000))
        onDataRef.current?.(value)
      } catch (err) {
        if (!mounted.current || ticket !== sequence.current || !settings.current.enabled) return
        setError(err)
        setStale(true)
        failed = true
      } finally {
        if (mounted.current && ticket === sequence.current) setLoading(false)
        inFlight.current = null
        const queued = again.current
        again.current = null
        if (queued) {
          void runRef.current().finally(queued.resolve)
        } else if (ticket === sequence.current) {
          // Read the settings now: the interval may have changed while the request ran.
          schedule(failed ? settings.current.errorBackoffMs : settings.current.intervalMs)
        }
      }
    })()
    inFlight.current = work
    return work
  }, [schedule])
  const runRef = useRef(run)
  runRef.current = run

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      window.clearTimeout(timerRef.current)
    }
  }, [])

  useEffect(() => {
    window.clearTimeout(timerRef.current)
    if (!enabled) {
      // Stop, and drop anything an in-flight request might still deliver.
      sequence.current++
      again.current?.resolve()
      again.current = null
      setData(null)
      setError(null)
      setStale(false)
      setLoading(false)
      return
    }
    setLoading(true)
    if (!document.hidden) void run()
    const handleVisibility = () => {
      window.clearTimeout(timerRef.current)
      if (!document.hidden) void run()
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.clearTimeout(timerRef.current)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [enabled, run])

  // A new interval takes effect on the next tick instead of waiting for the old one.
  useEffect(() => {
    if (enabled && !inFlight.current) schedule(intervalMs)
  }, [enabled, intervalMs, schedule])

  const refresh = useCallback(async () => {
    window.clearTimeout(timerRef.current)
    await run()
  }, [run])

  return { data, loading, error, stale, lastUpdated, refresh, setData }
}
