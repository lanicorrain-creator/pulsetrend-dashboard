import { throwIfMarketCancelled } from './marketCancellation.js'

export const SYNTHETIC_INTERVALS = {
  '180': { base: '60', factor: 3, period: 3 * 60 * 60_000 },
  '480': { base: '240', factor: 2, period: 8 * 60 * 60_000 },
}

/** Align to UTC boundaries; never join unrelated or missing source candles. */
export function aggregateCandles(candles, period, basePeriod, now = Date.now()) {
  const buckets = new Map()
  for (const candle of candles) {
    const start = Math.floor(candle.time / period) * period
    if (!buckets.has(start)) buckets.set(start, [])
    buckets.get(start).push(candle)
  }
  const result = []
  for (const [time, rows] of buckets) {
    rows.sort((a, b) => a.time - b.time)
    if (rows[0].time !== time) continue
    if (rows.some((row, i) => row.time !== time + i * basePeriod)) continue
    if (rows.length !== period / basePeriod && time + period <= now) continue
    result.push({ time, open: rows[0].open, high: Math.max(...rows.map(r => r.high)),
      low: Math.min(...rows.map(r => r.low)), close: rows.at(-1).close,
      volume: rows.reduce((sum, r) => sum + r.volume, 0) })
  }
  return result.sort((a, b) => a.time - b.time)
}

/** Shared in-flight pages and incremental refresh; histories remain exchange-specific. */
export function createCandleLoader(fetchPage, pageSize, ttl = 20_000, options = {}) {
  // A market scan needs three histories per pair. Bound both entries and total
  // candles, but retain a full typical scan so refreshes only fetch new bars.
  const { maxEntries = 1200, maxCandles = 1_500_000 } = options
  const cache = new Map()
  function trimCache(protectedKey) {
    let candleCount = [...cache.values()].reduce((sum, entry) => sum + entry.rows.length, 0)
    if (cache.size <= maxEntries && candleCount <= maxCandles) return
    const candidates = [...cache].filter(([key, entry]) => key !== protectedKey && !entry.pending && !entry.consumers.size)
      .sort((a, b) => a[1].usedAt - b[1].usedAt)
    for (const [key, entry] of candidates) {
      if (cache.size <= maxEntries && candleCount <= maxCandles) break
      candleCount -= entry.rows.length
      cache.delete(key)
    }
  }
  return async function load(symbol, interval, limit, request = {}) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error('Candle limit must be a positive integer')
    throwIfMarketCancelled(request.isCancelled)
    const key = `${symbol}:${interval}`
    let entry = cache.get(key)
    if (!entry) {
      entry = { rows: [], updatedAt: 0, capacity: 0, complete: false, pending: null, consumers: new Set(), usedAt: Date.now() }
      cache.set(key, entry)
    }
    // A departing view must not cancel history still needed by another reader.
    const consumer = { isCancelled: request.isCancelled }
    entry.consumers.add(consumer)
    entry.usedAt = Date.now()
    const unused = () => [...entry.consumers].every(reader => reader.isCancelled?.())
    try {
      if (entry.pending) {
        try { await entry.pending } catch (error) {
          if (error.name !== 'AbortError') throw error
        }
        throwIfMarketCancelled(request.isCancelled)
        return await load(symbol, interval, limit, request)
      }
      if (Date.now() - entry.updatedAt < ttl && (entry.rows.length >= limit || entry.complete && entry.capacity >= limit)) {
        return entry.rows.slice(-limit)
      }
      const work = async () => {
        let rows = [...entry.rows]
        let complete = entry.complete
        const pageFor = async (requested, after) => {
          throwIfMarketCancelled(unused)
          const page = await fetchPage(symbol, interval, requested, after, { isCancelled: unused })
          throwIfMarketCancelled(unused)
          return page
        }
        if (!entry.updatedAt || Date.now() - entry.updatedAt >= ttl) {
          let after
          const newestCached = rows.at(-1)?.time
          const fresh = []
          const latestLimit = Math.min(pageSize, Math.max(limit, rows.length ? pageSize : 2))
          while (true) {
            const page = await pageFor(latestLimit, after)
            if (!page.length) {
              if (after == null) throw new Error('No current candles returned by the market provider')
              break
            }
            fresh.push(...page)
            const oldest = Math.min(...page.map(r => r.time))
            if (newestCached == null || oldest <= newestCached || page.length < latestLimit) break
            if (after != null && oldest >= after) throw new Error('Candle history pagination did not advance')
            after = oldest
          }
          rows = merge(rows, fresh)
          entry.rows = rows
        }
        while (rows.length < limit && !complete) {
          const after = rows[0]?.time
          const requested = Math.min(pageSize, limit - rows.length)
          const page = await pageFor(requested, after)
          if (!page.length) { complete = true; break }
          const merged = merge(rows, page)
          if (merged.length === rows.length) throw new Error('Candle history pagination did not advance')
          rows = merged
          // Keep already downloaded valid history even if a later page is paused.
          entry.rows = rows
          if (page.length < requested) complete = true
        }
        entry.capacity = Math.max(entry.capacity, limit)
        entry.rows = rows.slice(-entry.capacity)
        entry.complete = complete
        entry.updatedAt = Date.now()
      }
      entry.pending = work()
      try { await entry.pending } finally { entry.pending = null }
      throwIfMarketCancelled(request.isCancelled)
      return entry.rows.slice(-limit)
    } finally {
      entry.consumers.delete(consumer)
      trimCache(key)
    }
  }
}

function merge(older, newer) {
  const values = new Map(older.map(row => [row.time, row]))
  for (const row of newer) {
    if (![row.time, row.open, row.high, row.low, row.close, row.volume].every(Number.isFinite)) {
      throw new Error('The market provider returned invalid candle data')
    }
    values.set(row.time, row)
  }
  return [...values.values()].sort((a, b) => a.time - b.time)
}
