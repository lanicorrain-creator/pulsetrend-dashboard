// Binance USDT-M Futures API service
// All authenticated calls use HMAC-SHA256 hex signing via query param.

import { hmacSha256Hex } from './hmac'

const BASE = 'https://fapi.binance.com'

// ── Interval map (Bybit format → Binance format) ─────────────────────────────
const INTERVAL_MAP = {
  '1':   '1m',
  '3':   '3m',
  '5':   '5m',
  '15':  '15m',
  '30':  '30m',
  '60':  '1h',
  '120': '2h',
  '180': '2h',  // Binance has no 3h — use 2h as closest
  '240': '4h',
  '360': '6h',
  '480': '8h',
  '720': '12h',
  'D':   '1d',
  'W':   '1w',
  'M':   '1M',
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function hmacSign(message, secret) {
  return hmacSha256Hex(message, secret)
}

function getAuthKeys() {
  const apiKey = localStorage.getItem('bnb_key')
  const apiSecret = localStorage.getItem('bnb_secret')
  if (!apiKey || !apiSecret) throw new Error('Binance API keys not configured')
  return { apiKey, apiSecret }
}

async function publicGet(path, params = {}) {
  const url = new URL(BASE + path)
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v))
  const res = await fetch(url.toString())
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(`Binance: ${body.msg || `API error ${res.status}`}`)
  }
  return res.json()
}

async function authGet(path, params = {}) {
  const { apiKey, apiSecret } = getAuthKeys()
  const timestamp = Date.now().toString()
  const allParams = { ...params, timestamp }
  const qs = Object.entries(allParams).map(([k, v]) => `${k}=${v}`).join('&')
  const signature = await hmacSign(qs, apiSecret)
  const url = new URL(BASE + path)
  Object.entries(allParams).forEach(([k, v]) => url.searchParams.set(k, v))
  url.searchParams.set('signature', signature)
  const res = await fetch(url.toString(), { headers: { 'X-MBX-APIKEY': apiKey } })
  const data = await res.json()
  if (!res.ok) throw new Error(`Binance: ${data.msg || res.status}`)
  return data
}

async function authPost(path, params = {}) {
  const { apiKey, apiSecret } = getAuthKeys()
  const timestamp = Date.now().toString()
  const allParams = { ...params, timestamp }
  const qs = Object.entries(allParams).map(([k, v]) => `${k}=${v}`).join('&')
  const signature = await hmacSign(qs, apiSecret)
  const url = new URL(BASE + path)
  Object.entries(allParams).forEach(([k, v]) => url.searchParams.set(k, v))
  url.searchParams.set('signature', signature)
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: { 'X-MBX-APIKEY': apiKey },
  })
  const data = await res.json()
  if (!res.ok) throw new Error(`Binance: ${data.msg || res.status}`)
  return data
}

// ── Trading API ───────────────────────────────────────────────────────────────

/** Set leverage for a symbol */
export async function setLeverage(symbol, leverage) {
  try {
    await authPost('/fapi/v1/leverage', { symbol, leverage: String(leverage) })
  } catch (e) {
    // Ignore "no need to change leverage" type errors
    if (e.message.includes('4028') || e.message.includes('No need')) return null
    throw e
  }
}

/** Place a market order (one-way mode, positionSide: BOTH) */
export async function placeOrder(symbol, side, qty) {
  return authPost('/fapi/v1/order', {
    symbol,
    side: side.toUpperCase(),   // Binance requires BUY/SELL uppercase
    positionSide: 'BOTH',
    type: 'MARKET',
    quantity: String(qty),
  })
}

/** Close a position via market reduce-only order */
export async function closePosition(symbol, side, qty) {
  return authPost('/fapi/v1/order', {
    symbol,
    side: side.toUpperCase(),   // Binance requires BUY/SELL uppercase
    positionSide: 'BOTH',
    type: 'MARKET',
    quantity: String(qty),
    reduceOnly: 'true',
  })
}

/** Get current positions for a symbol */
export async function getPositions(symbol) {
  const data = await authGet('/fapi/v2/positionRisk', { symbol })
  return data
    .filter(p => parseFloat(p.positionAmt) !== 0)
    .map(p => {
      const amt = parseFloat(p.positionAmt)
      return {
        symbol: p.symbol,
        side: amt > 0 ? 'Buy' : 'Sell',
        size: Math.abs(amt),
        avgPrice: parseFloat(p.entryPrice),
        unrealisedPnl: parseFloat(p.unRealizedProfit),
        leverage: parseFloat(p.leverage),
      }
    })
}

/** Get wallet balance — always returns USDT-equivalent values */
export async function getWalletBalance() {
  // /fapi/v2/account returns totalMarginBalance in USDT regardless of margin mode (USDT, BNFCR, multi-asset)
  const acc = await authGet('/fapi/v2/account')
  return {
    totalBalance: parseFloat(acc.totalMarginBalance || acc.totalWalletBalance || 0),
    availableBalance: parseFloat(acc.availableBalance || 0),
    unrealisedPnl: parseFloat(acc.totalUnrealizedProfit || 0),
  }
}

// Cache exchangeInfo for 1 hour — it's a 40-weight call and rarely changes
let _exchInfoCache = null
let _exchInfoFetchedAt = 0
async function getExchangeInfo() {
  if (_exchInfoCache && (Date.now() - _exchInfoFetchedAt) < 60 * 60 * 1000) return _exchInfoCache
  _exchInfoCache = await publicGet('/fapi/v1/exchangeInfo')
  _exchInfoFetchedAt = Date.now()
  return _exchInfoCache
}

/** Get instrument info (min qty, step) */
export async function getInstrumentInfo(symbol) {
  const data = await getExchangeInfo()
  const sym = data.symbols?.find(s => s.symbol === symbol)
  if (!sym) throw new Error(`Instrument ${symbol} not found`)
  const lotFilter = sym.filters?.find(f => f.filterType === 'LOT_SIZE')
  return {
    symbol: sym.symbol,
    minQty: parseFloat(lotFilter?.minQty || 0),
    qtyStep: parseFloat(lotFilter?.stepSize || 0),
    tickSize: parseFloat(sym.filters?.find(f => f.filterType === 'PRICE_FILTER')?.tickSize || 0),
    maxLeverage: parseFloat(sym.leverageBracket?.[0]?.initialLeverage || 125),
  }
}

/** Set TP/SL on an open position via Binance STOP_MARKET / TAKE_PROFIT_MARKET orders */
export async function setTradingStop(symbol, { slPrice, tpPrice, positionIdx }) {
  const isLong = positionIdx !== '2'
  // To close a long: side=SELL. To close a short: side=BUY.
  const side = isLong ? 'SELL' : 'BUY'

  const promises = []

  if (tpPrice && parseFloat(tpPrice) > 0) {
    promises.push(
      authPost('/fapi/v1/order', {
        symbol,
        side,
        positionSide: 'BOTH',
        type:         'TAKE_PROFIT_MARKET',
        stopPrice:    String(tpPrice),
        closePosition: 'true',
        workingType:  'MARK_PRICE',
      }).catch(() => {})
    )
  }

  if (slPrice && parseFloat(slPrice) > 0) {
    promises.push(
      authPost('/fapi/v1/order', {
        symbol,
        side,
        positionSide: 'BOTH',
        type:         'STOP_MARKET',
        stopPrice:    String(slPrice),
        closePosition: 'true',
        workingType:  'MARK_PRICE',
      }).catch(() => {})
    )
  }

  await Promise.all(promises)
}

/** Verify API credentials */
export async function verifyApiKeys() {
  await getWalletBalance()
  return true
}

// ── Market data ───────────────────────────────────────────────────────────────

const MARKET_CAP_ORDER = [
  'BTCUSDT', 'ETHUSDT', 'XRPUSDT', 'BNBUSDT', 'SOLUSDT',
  'DOGEUSDT', 'ADAUSDT', 'TRXUSDT', 'AVAXUSDT', 'LINKUSDT',
  'SUIUSDT', 'DOTUSDT', 'XLMUSDT', 'SHIBUSDT', 'LTCUSDT',
  'HBARUSDT', 'TONUSDT', 'BCHUSDT', 'UNIUSDT', 'NEARUSDT',
]

function mapTicker(t) {
  return {
    symbol:       t.symbol,
    price:        parseFloat(t.lastPrice),
    change24h:    parseFloat(t.priceChangePercent),
    volume24h:    parseFloat(t.quoteVolume),
    high24h:      parseFloat(t.highPrice),
    low24h:       parseFloat(t.lowPrice),
    openInterest: 0,
    fundingRate:  0,
    markPrice:    parseFloat(t.lastPrice),
  }
}

export async function getTopCoins(limit = 10) {
  const data = await publicGet('/fapi/v1/ticker/24hr')
  const tickers = data.filter(t => t.symbol.endsWith('USDT'))
  const tickerMap = new Map(tickers.map(t => [t.symbol, t]))
  const sorted = []
  for (const sym of MARKET_CAP_ORDER) {
    if (sorted.length >= limit) break
    const t = tickerMap.get(sym)
    if (t) { sorted.push(t); tickerMap.delete(sym) }
  }
  if (sorted.length < limit) {
    const remaining = [...tickerMap.values()]
      .sort((a, b) => parseFloat(b.quoteVolume || 0) - parseFloat(a.quoteVolume || 0))
    for (const t of remaining) {
      if (sorted.length >= limit) break
      sorted.push(t)
    }
  }
  return sorted.map(mapTicker)
}

export async function getTopCoinsByVolume(limit = 10) {
  const data = await publicGet('/fapi/v1/ticker/24hr')
  return data
    .filter(t => t.symbol.endsWith('USDT'))
    .sort((a, b) => parseFloat(b.quoteVolume || 0) - parseFloat(a.quoteVolume || 0))
    .slice(0, limit)
    .map(mapTicker)
}

export async function getBiggestGainers(limit = 10) {
  const data = await publicGet('/fapi/v1/ticker/24hr')
  return data
    .filter(t => t.symbol.endsWith('USDT'))
    .sort((a, b) => parseFloat(b.priceChangePercent || 0) - parseFloat(a.priceChangePercent || 0))
    .slice(0, limit)
    .map(mapTicker)
}

export async function getBiggestLosers(limit = 10) {
  const data = await publicGet('/fapi/v1/ticker/24hr')
  return data
    .filter(t => t.symbol.endsWith('USDT'))
    .sort((a, b) => parseFloat(a.priceChangePercent || 0) - parseFloat(b.priceChangePercent || 0))
    .slice(0, limit)
    .map(mapTicker)
}

export async function searchFutures(query = '') {
  const data = await publicGet('/fapi/v1/ticker/24hr')
  const q = query.toUpperCase()
  return data
    .filter(t => t.symbol.includes(q))
    .slice(0, 50)
    .map(t => ({
      symbol:    t.symbol,
      price:     parseFloat(t.lastPrice),
      change24h: parseFloat(t.priceChangePercent),
      volume24h: parseFloat(t.quoteVolume),
    }))
}

export async function getTicker(symbol) {
  const data = await publicGet('/fapi/v1/ticker/24hr', { symbol })
  return mapTicker(data)
}

/** Get OHLCV klines. Paginates automatically for limit > 1500. */
export async function getKlines(symbol, interval = '60', limit = 200) {
  const bnbInterval = INTERVAL_MAP[interval] || interval
  const MAX_PER_REQ = 1500

  if (limit <= MAX_PER_REQ) {
    const data = await publicGet('/fapi/v1/klines', { symbol, interval: bnbInterval, limit })
    return data.map(k => ({
      time:   k[0],
      open:   parseFloat(k[1]),
      high:   parseFloat(k[2]),
      low:    parseFloat(k[3]),
      close:  parseFloat(k[4]),
      volume: parseFloat(k[5]),
    }))
  }

  // Paginate backward
  let allCandles = []
  let endTime = undefined
  let remaining = limit

  while (remaining > 0) {
    const batch = Math.min(remaining, MAX_PER_REQ)
    const params = { symbol, interval: bnbInterval, limit: batch }
    if (endTime) params.endTime = endTime
    const data = await publicGet('/fapi/v1/klines', params)
    if (!data.length) break

    const parsed = data.map(k => ({
      time:   k[0],
      open:   parseFloat(k[1]),
      high:   parseFloat(k[2]),
      low:    parseFloat(k[3]),
      close:  parseFloat(k[4]),
      volume: parseFloat(k[5]),
    }))

    allCandles = [...parsed, ...allCandles]
    remaining -= data.length
    if (data.length < batch) break
    endTime = data[0][0] - 1  // oldest candle open time - 1ms
  }

  // Deduplicate and sort oldest-first
  const seen = new Set()
  const deduped = []
  for (const c of allCandles) {
    if (!seen.has(c.time)) { seen.add(c.time); deduped.push(c) }
  }
  deduped.sort((a, b) => a.time - b.time)
  return deduped
}
