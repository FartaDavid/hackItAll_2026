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

type PollingOptions<T> = {
  fetcher: () => Promise<T>
  enabled?: boolean
  intervalMs?: number
  errorBackoffMs?: number
  onData?: (data: T) => void
}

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

  const inFlight = useRef(false)
  const mounted = useRef(true)
  const timerRef = useRef<number | undefined>(undefined)

  const run = useCallback(async (scheduleNext: boolean) => {
    if (!mounted.current || inFlight.current) return
    inFlight.current = true
    let nextDelay = intervalMs
    try {
      const value = await fetcherRef.current()
      if (!mounted.current) return
      setData(value)
      setError(null)
      setStale(false)
      setLoading(false)
      setLastUpdated(Math.floor(Date.now() / 1000))
      onDataRef.current?.(value)
    } catch (err) {
      if (!mounted.current) return
      setError(err)
      setStale(true)
      setLoading(false)
      nextDelay = errorBackoffMs
    } finally {
      inFlight.current = false
      if (scheduleNext && mounted.current && enabled && !document.hidden) {
        window.clearTimeout(timerRef.current)
        timerRef.current = window.setTimeout(() => {
          void run(true)
        }, nextDelay)
      }
    }
  }, [enabled, errorBackoffMs, intervalMs])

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
      setLoading(false)
      return
    }
    if (!document.hidden) {
      void run(true)
    }
    const handleVisibility = () => {
      window.clearTimeout(timerRef.current)
      if (!document.hidden && enabled) {
        void run(true)
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.clearTimeout(timerRef.current)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [enabled, run])

  const refresh = useCallback(async () => {
    window.clearTimeout(timerRef.current)
    await run(enabled)
  }, [enabled, run])

  return { data, loading, error, stale, lastUpdated, refresh, setData }
}
