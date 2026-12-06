import { isIPv6 } from 'node:net'
import type { Request, RequestHandler } from 'express'
import type { Clock } from './database.js'
import { ApiError } from './errors.js'

const maxBuckets = 8192

// One person usually holds a whole IPv6 /64, so treat it as one address. IPv4 and IPv4-mapped addresses stay as is.
export function clientKey(address: string | undefined) {
  if (!address) return 'unknown'
  const plain = address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '')
  if (!isIPv6(plain)) return plain
  const [head, tail = ''] = plain.split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  return `${groups.slice(0, 4).map(group => (group || '0').toLowerCase()).join(':')}::/64`
}

export function rateLimit(keyFor: (request: Request) => string, now: Clock, limit: number, windowSeconds: number): RequestHandler {
  // Insertion order is age order, so the first key is always the oldest window.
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
      if (bucket) buckets.delete(key)
      // Full: drop the oldest window instead of refusing every new visitor.
      if (buckets.size >= maxBuckets) buckets.delete(buckets.keys().next().value!)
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
