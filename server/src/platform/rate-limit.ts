import type { Request, RequestHandler } from 'express'
import type { Clock } from './database.js'
import { ApiError } from './errors.js'

export function rateLimit(keyFor: (request: Request) => string, now: Clock, limit: number, windowSeconds: number): RequestHandler {
  const buckets = new Map<string, { count: number; reset: number }>()
  let cleanupAt = 0
  return (req, res, next) => {
    const time = now()
    if (time >= cleanupAt) {
      for (const [key, bucket] of buckets) if (bucket.reset <= time) buckets.delete(key)
      cleanupAt = time + windowSeconds
    }
    const key = keyFor(req)
    let bucket = buckets.get(key)
    if (!bucket || bucket.reset <= time) {
      if (!bucket && buckets.size >= 4096) {
        res.setHeader('Retry-After', String(Math.max(1, cleanupAt - time)))
        throw new ApiError('RATE_LIMITED', 'Too many requests. Try again shortly.')
      }
      bucket = { count: 0, reset: time + windowSeconds }
      buckets.set(key, bucket)
    }
    if (bucket.count >= limit) {
      res.setHeader('Retry-After', String(bucket.reset - time))
      throw new ApiError('RATE_LIMITED', 'Too many requests. Try again shortly.')
    }
    bucket.count++
    next()
  }
}
