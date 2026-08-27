// Public Solana DEX discovery + OHLCV adapter.
// Pair discovery: DEX Screener public API.
// Candles: GeckoTerminal public API, normalized to PulseTrend's candle shape.

const DEX_SCREENER_BASE = 'https://api.dexscreener.com'
const GECKO_TERMINAL_BASE = 'https://api.geckoterminal.com/api/v2'
const STABLE_OR_NATIVE = new Set(['SOL', 'WSOL', 'USDC', 'USDT'])
const candleCache = new Map()

function asNumber(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function pickTokenSide(pair, query) {
  const q = query.trim().toLowerCase()
  const base = pair.baseToken || {}
  const quote = pair.quoteToken || {}
  const matches = (token) =>
    token.address?.toLowerCase() === q ||
    token.symbol?.toLowerCase() === q ||
    token.name?.toLowerCase() === q ||
    token.symbol?.toLowerCase().includes(q) ||
    token.name?.toLowerCase().includes(q)

  if (matches(base)) return 'base'
  if (matches(quote) && !STABLE_OR_NATIVE.has((quote.symbol || '').toUpperCase())) return 'quote'
  return 'base'
}

export async function searchSolanaPairs(query) {
  const q = query.trim()
  if (!q) return []

  const url = new URL(`${DEX_SCREENER_BASE}/latest/dex/search`)
  url.searchParams.set('q', q)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`DEX Screener search failed (${response.status})`)

  const body = await response.json()
  if (!Array.isArray(body.pairs)) throw new Error('DEX Screener returned an invalid response')

  // DEX Screener may return many pools for one token. Keep the most actively
  // traded pool for each token address, using liquidity as a tie-breaker.
  const bestByToken = new Map()
  for (const pair of body.pairs) {
    if (pair.chainId !== 'solana' || !pair.pairAddress || !pair.priceUsd) continue
    const tokenSide = pickTokenSide(pair, q)
    const token = tokenSide === 'quote' ? pair.quoteToken : pair.baseToken
    if (!token?.address || STABLE_OR_NATIVE.has((token.symbol || '').toUpperCase())) continue

    const normalized = {
      pairAddress: pair.pairAddress,
      tokenSide,
      tokenAddress: token.address,
      name: token.name || token.symbol || 'Unknown token',
      symbol: token.symbol || '—',
      quoteSymbol: (tokenSide === 'quote' ? pair.baseToken : pair.quoteToken)?.symbol || '—',
      dexId: pair.dexId || 'unknown',
      url: pair.url,
      imageUrl: pair.info?.imageUrl || pair.info?.openGraph || null,
      priceUsd: asNumber(pair.priceUsd),
      liquidityUsd: asNumber(pair.liquidity?.usd),
      marketCap: asNumber(pair.marketCap || pair.fdv),
      fdv: asNumber(pair.fdv),
      volume: {
        m5: asNumber(pair.volume?.m5),
        h1: asNumber(pair.volume?.h1),
        h6: asNumber(pair.volume?.h6),
        h24: asNumber(pair.volume?.h24),
      },
      priceChange: {
        m5: asNumber(pair.priceChange?.m5),
        h1: asNumber(pair.priceChange?.h1),
        h6: asNumber(pair.priceChange?.h6),
        h24: asNumber(pair.priceChange?.h24),
      },
      txns: pair.txns || {},
      pairCreatedAt: asNumber(pair.pairCreatedAt, null),
    }

    const existing = bestByToken.get(token.address)
    if (!existing || normalized.liquidityUsd > existing.liquidityUsd) {
      bestByToken.set(token.address, normalized)
    }
  }

  const needle = q.toLowerCase()
  return [...bestByToken.values()]
    .sort((a, b) => {
      const aExact = a.tokenAddress.toLowerCase() === needle || a.symbol.toLowerCase() === needle ? 1 : 0
      const bExact = b.tokenAddress.toLowerCase() === needle || b.symbol.toLowerCase() === needle ? 1 : 0
      return bExact - aExact || b.liquidityUsd - a.liquidityUsd
    })
    .slice(0, 12)
}

function normalizeOhlcv(rows) {
  if (!Array.isArray(rows)) return []
  return rows
    .map(([timestamp, open, high, low, close, volume]) => ({
      time: asNumber(timestamp) * 1000,
      open: asNumber(open),
      high: asNumber(high),
      low: asNumber(low),
      close: asNumber(close),
      volume: asNumber(volume),
    }))
    .filter(c => c.time && c.open > 0 && c.high > 0 && c.low > 0 && c.close > 0)
    .sort((a, b) => a.time - b.time)
}

async function getPoolOhlcv(pairAddress, timeframe, aggregate, tokenSide) {
  const cacheKey = `${pairAddress}:${tokenSide}:${timeframe}:${aggregate}`
  const cached = candleCache.get(cacheKey)
  if (cached && Date.now() - cached.time < 60_000) return cached.candles

  const url = new URL(`${GECKO_TERMINAL_BASE}/networks/solana/pools/${encodeURIComponent(pairAddress)}/ohlcv/${timeframe}`)
  url.searchParams.set('aggregate', String(aggregate))
  url.searchParams.set('limit', '1000')
  url.searchParams.set('currency', 'usd')
  url.searchParams.set('token', tokenSide)
  url.searchParams.set('include_empty_intervals', 'true')

  const response = await fetch(url)
  if (response.status === 429) throw new Error('Candle provider rate limit reached. Wait a minute and try again.')
  if (!response.ok) throw new Error(`Historical candles unavailable for this pool (${response.status})`)

  const body = await response.json()
  const candles = normalizeOhlcv(body.data?.attributes?.ohlcv_list)
  if (!candles.length) throw new Error('No historical candles are available for this pool yet.')
  candleCache.set(cacheKey, { time: Date.now(), candles })
  return candles
}

export function aggregateCandles(candles, intervalMinutes) {
  if (!Array.isArray(candles) || !candles.length) return []
  const bucketMs = intervalMinutes * 60_000
  const buckets = new Map()

  for (const candle of candles) {
    const bucketTime = Math.floor(candle.time / bucketMs) * bucketMs
    const current = buckets.get(bucketTime)
    if (!current) {
      buckets.set(bucketTime, { ...candle, time: bucketTime })
    } else {
      current.high = Math.max(current.high, candle.high)
      current.low = Math.min(current.low, candle.low)
      current.close = candle.close
      current.volume += candle.volume
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time)
}

export async function getPulseTrendCandles(pair) {
  if (!pair?.pairAddress) throw new Error('Missing Solana pool address')

  // Three provider calls provide every timeframe the current PulseTrend engine
  // consumes. Larger timeframes are deterministically aggregated client-side.
  const [k1m, k5m, k1h] = await Promise.all([
    getPoolOhlcv(pair.pairAddress, 'minute', 1, pair.tokenSide),
    getPoolOhlcv(pair.pairAddress, 'minute', 5, pair.tokenSide),
    getPoolOhlcv(pair.pairAddress, 'hour', 1, pair.tokenSide),
  ])

  return {
    k1m,
    k3m: aggregateCandles(k1m, 3),
    k5m,
    k15m: aggregateCandles(k5m, 15),
    k30m: aggregateCandles(k5m, 30),
    k1h,
    k3h: aggregateCandles(k1h, 180),
    k4h: aggregateCandles(k1h, 240),
    k8h: aggregateCandles(k1h, 480),
    k1d: aggregateCandles(k1h, 1440),
  }
}
