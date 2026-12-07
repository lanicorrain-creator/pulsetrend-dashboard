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
export function createCandleLoader(fetchPage, pageSize, ttl = 20_000) {
  const cache = new Map()
  return async function load(symbol, interval, limit) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error('Candle limit must be a positive integer')
    const key = `${symbol}:${interval}`
    let entry = cache.get(key)
    if (!entry) {
      entry = { rows: [], updatedAt: 0, capacity: 0, complete: false, pending: null }
      cache.set(key, entry)
      // Bound memory; do not evict active downloads.
      if (cache.size > 160) {
        // Keep expensive long card histories when a market-wide scan adds short ones.
        const candidate = [...cache].filter(([oldKey, old]) => oldKey !== key && !old.pending)
          .sort((a, b) => a[1].capacity - b[1].capacity)[0]
        if (candidate) cache.delete(candidate[0])
      }
    }
    if (entry.pending) {
      await entry.pending
      return load(symbol, interval, limit)
    }
    if (Date.now() - entry.updatedAt < ttl && (entry.rows.length >= limit || entry.complete && entry.capacity >= limit)) {
      return entry.rows.slice(-limit)
    }
    const work = async () => {
      let rows = [...entry.rows]
      let complete = entry.complete
      if (!entry.updatedAt || Date.now() - entry.updatedAt >= ttl) {
        let after
        const newestCached = rows.at(-1)?.time
        const fresh = []
        const latestLimit = Math.min(pageSize, Math.max(limit, rows.length ? pageSize : 2))
        while (true) {
          const page = await fetchPage(symbol, interval, latestLimit, after)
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
      }
      while (rows.length < limit && !complete) {
        const after = rows[0]?.time
        const requested = Math.min(pageSize, limit - rows.length)
        const page = await fetchPage(symbol, interval, requested, after)
        if (!page.length) { complete = true; break }
        const merged = merge(rows, page)
        if (merged.length === rows.length) throw new Error('Candle history pagination did not advance')
        rows = merged
        if (page.length < requested) complete = true
      }
      entry.capacity = Math.max(entry.capacity, limit)
      entry.rows = rows.slice(-entry.capacity)
      entry.complete = complete
      entry.updatedAt = Date.now()
    }
    entry.pending = work()
    try { await entry.pending } finally { entry.pending = null }
    return entry.rows.slice(-limit)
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
