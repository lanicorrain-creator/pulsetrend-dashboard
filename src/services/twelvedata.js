// Twelve Data REST service — free public forex / metals / indices OHLCV data
// Free tier: 800 API calls/day, 8 calls/minute
// Matches the Bybit service interface (TickerObject, Kline, SearchResult shapes)

const BASE = 'https://api.twelvedata.com'

// ── Symbol lists by category ────────────────────────────────────────────────

export const CATEGORIES = {
  forex: [
    'EUR/USD','GBP/USD','USD/JPY','USD/CHF','AUD/USD','NZD/USD','USD/CAD',
    'EUR/GBP','EUR/JPY','EUR/CHF','EUR/AUD','EUR/CAD','EUR/NZD',
    'GBP/JPY','GBP/CHF','GBP/AUD','GBP/CAD','GBP/NZD',
    'AUD/JPY','AUD/CHF','AUD/CAD','AUD/NZD',
    'CAD/JPY','CAD/CHF','NZD/JPY','NZD/CHF','CHF/JPY',
  ],
  metals: [
    'XAU/USD','XAG/USD','XPT/USD','XPD/USD',
    'XAU/EUR','XAU/GBP','XAU/JPY',
  ],
  exotics: [
    'USD/TRY','USD/ZAR','USD/MXN','USD/SGD','USD/HKD','USD/THB',
    'USD/NOK','USD/SEK','USD/DKK','USD/PLN','USD/HUF','USD/CZK',
    'EUR/TRY','EUR/NOK','EUR/SEK','EUR/PLN',
    'GBP/NOK','GBP/SEK',
  ],
  indices: [
    'SPX','IXIC','DJI','FTSE','DAX','NI225',
    'CAC40','AEX','IBEX35','SMI','ASX200','HSI',
    'VIX',
  ],
}

const ALL_SYMBOLS = Object.values(CATEGORIES).flat()

// ── Interval map (Bybit-style → Twelve Data format) ────────────────────────

const INTERVAL_MAP = {
  '1':   '1min',
  '3':   '1min',   // Twelve Data has no 3min — we'll synthesize from 1min
  '5':   '5min',
  '15':  '15min',
  '30':  '30min',
  '60':  '1h',
  '180': '1h',     // No 3h — synthesize from 1h
  '240': '4h',
  '480': '4h',     // No 8h — synthesize from 4h
  'D':   '1day',
}

// ── Sequential rate-limit queue (free tier: 8 req/min) ─────────────────────
// Each enqueued function runs one at a time with RATE_LIMIT_MS gap between.

const RATE_LIMIT_MS = 1000 // Grow plan: 60 req/min = 1s gap
let _queue = Promise.resolve()

function enqueue(fn) {
  const p = _queue.then(() => fn())
  _queue = p.then(
    () => new Promise(r => setTimeout(r, RATE_LIMIT_MS)),
    () => new Promise(r => setTimeout(r, RATE_LIMIT_MS)),
  )
  return p
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function getApiKey() {
  return localStorage.getItem('twelvedata_key') || ''
}

export function hasApiKey() {
  return !!getApiKey()
}

export function setApiKey(key) {
  localStorage.setItem('twelvedata_key', key)
}

async function apiFetch(endpoint, params = {}) {
  const key = getApiKey()
  if (!key) throw new Error('Twelve Data API key not set')
  const url = new URL(`${BASE}${endpoint}`)
  url.searchParams.set('apikey', key)
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v)
  }
  const res = await fetch(url.toString())
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`TwelveData ${res.status}: ${body || res.statusText}`)
  }
  const data = await res.json()
  if (data.status === 'error') throw new Error(`TwelveData: ${data.message || 'Unknown error'}`)
  return data
}

// ── Candle helpers ───────────────────────────────────────────────────────────

// Synthesize higher TF candles from lower TF
function synthesize(candles, factor) {
  const result = []
  for (let i = 0; i + factor - 1 < candles.length; i += factor) {
    const group = candles.slice(i, i + factor)
    result.push({
      time: group[0].time,
      open: group[0].open,
      close: group[group.length - 1].close,
      high: Math.max(...group.map(c => c.high)),
      low: Math.min(...group.map(c => c.low)),
      volume: group.reduce((s, c) => s + c.volume, 0),
    })
  }
  return result
}

function parseTDCandles(values, interval, limit) {
  if (!values || !Array.isArray(values)) return []
  let candles = values.slice().reverse().map(c => ({
    time: new Date(c.datetime).getTime(),
    open: parseFloat(c.open),
    high: parseFloat(c.high),
    low: parseFloat(c.low),
    close: parseFloat(c.close),
    volume: parseFloat(c.volume || 0),
  }))
  if (interval === '3' || interval === '180') candles = synthesize(candles, 3)
  else if (interval === '480') candles = synthesize(candles, 2)
  return candles.slice(-limit)
}

// ── Market Data API ─────────────────────────────────────────────────────────

/** Get OHLCV klines — returns same shape as Bybit's getKlines */
export async function getKlines(symbol, interval = '60', limit = 200) {
  const tdInterval = INTERVAL_MAP[interval] || interval
  const needSynth = interval === '3' || interval === '180'
  const needSynth8 = interval === '480'
  const fetchLimit = needSynth ? limit * 3 : needSynth8 ? limit * 2 : limit

  const data = await enqueue(() => apiFetch('/time_series', {
    symbol,
    interval: tdInterval,
    outputsize: String(Math.min(fetchLimit, 5000)),
    format: 'JSON',
  }))

  return parseTDCandles(data.values, interval, limit)
}

/**
 * Batch fetch klines for multiple symbols & one interval in a single API call.
 * Returns a map: { [symbol]: candles[] }
 * Twelve Data returns { [symbol]: { values: [...] } } for batch requests.
 */
export async function getBatchKlines(symbols, interval = '60', limit = 200) {
  if (!symbols || symbols.length === 0) return {}
  const tdInterval = INTERVAL_MAP[interval] || interval
  const needSynth = interval === '3' || interval === '180'
  const needSynth8 = interval === '480'
  const fetchLimit = needSynth ? limit * 3 : needSynth8 ? limit * 2 : limit

  const data = await enqueue(() => apiFetch('/time_series', {
    symbol: symbols.join(','),
    interval: tdInterval,
    outputsize: String(Math.min(fetchLimit, 5000)),
    format: 'JSON',
  }))

  const result = {}
  if (symbols.length === 1) {
    // Single symbol → data is the response directly (not keyed)
    result[symbols[0]] = parseTDCandles(data.values, interval, limit)
  } else {
    for (const sym of symbols) {
      const entry = data[sym]
      if (entry && entry.values) {
        result[sym] = parseTDCandles(entry.values, interval, limit)
      } else {
        result[sym] = []
      }
    }
  }
  return result
}

/** Get ticker data for a single symbol */
export async function getTicker(symbol) {
  const data = await enqueue(() => apiFetch('/quote', { symbol }))
  return tickerFromQuote(symbol, data)
}

function tickerFromQuote(symbol, d) {
  return {
    symbol,
    price: parseFloat(d.close || d.previous_close || 0),
    change24h: parseFloat(d.percent_change || 0),
    volume24h: parseFloat(d.volume || 0),
    high24h: parseFloat(d.high || 0),
    low24h: parseFloat(d.low || 0),
    openInterest: 0,
    fundingRate: 0,
    markPrice: parseFloat(d.close || 0),
  }
}

/**
 * Get tickers for all symbols in a category — uses batch endpoint (1 API call).
 * Returns same shape as Bybit's getTopCoins.
 */
export async function getByCategory(category, limit = 50) {
  const symbols = CATEGORIES[category]
  if (!symbols) return []
  const batch = symbols.slice(0, limit)

  // Twelve Data batch: comma-separated symbols → one API call
  const data = await enqueue(() => apiFetch('/quote', {
    symbol: batch.join(','),
  }))

  const results = []
  if (batch.length === 1) {
    if (data && data.status !== 'error') results.push(tickerFromQuote(batch[0], data))
  } else {
    for (const sym of batch) {
      const d = data[sym]
      if (d && d.status !== 'error') results.push(tickerFromQuote(sym, d))
    }
  }
  return results
}

/** Search symbols across all categories (local, no API call) */
export async function searchSymbols(query) {
  const q = query.toUpperCase().replace(/\//g, '')
  return ALL_SYMBOLS
    .filter(s => s.replace(/\//g, '').includes(q) || s.includes(q))
    .slice(0, 8)
    .map(s => ({ symbol: s, price: 0, change24h: 0, volume24h: 0 }))
}

/** Get category names */
export function getAllCategories() {
  return Object.keys(CATEGORIES)
}

/** Get symbols for a given category */
export function getSymbolsForCategory(category) {
  return CATEGORIES[category] || []
}
