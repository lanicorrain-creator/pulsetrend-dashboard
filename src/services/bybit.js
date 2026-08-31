// Bybit API service
// All calls go through the public REST v5 API (no auth needed for market data).
// Authenticated endpoints (trading) use HMAC-SHA256 signing via the user's API key.

import { hmacSha256Hex } from './hmac.js'
import { getCryptoLinearSymbols } from './bybitUniverse.js'

const BASE = 'https://api.bybit.com'

// ── Helpers ──────────────────────────────────────────────────────────────────

async function get(path, params = {}) {
  const url = new URL(BASE + path)
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v))
  const res = await fetch(url.toString())
  if (!res.ok) throw new Error(`Bybit API error: ${res.status}`)
  const data = await res.json()
  if (data.retCode !== 0) throw new Error(`Bybit error: ${data.retMsg}`)
  return data.result
}

// ── HMAC-SHA256 signing for authenticated endpoints ──────────────────────────

function hmacSign(message, secret) {
  return hmacSha256Hex(message, secret)
}

function getAuthKeys() {
  const apiKey = localStorage.getItem('bybit_key')
  const apiSecret = localStorage.getItem('bybit_secret')
  if (!apiKey || !apiSecret) throw new Error('API keys not configured')
  return { apiKey, apiSecret }
}

// Fetch Bybit server time and return it as a string timestamp.
// Falls back to Date.now() if the request fails.
let _serverTimeOffset = null  // ms offset: bybitTime - localTime

async function getBybitTimestamp() {
  if (_serverTimeOffset === null) {
    try {
      const res = await fetch('https://api.bybit.com/v5/market/time')
      const data = await res.json()
      const bybitMs = parseInt(data.result?.timeNano ? data.result.timeNano / 1e6 : data.result?.timeSecond * 1000)
      _serverTimeOffset = bybitMs - Date.now()
    } catch {
      _serverTimeOffset = 0
    }
  }
  return (Date.now() + _serverTimeOffset).toString()
}

async function authPost(path, body = {}) {
  const { apiKey, apiSecret } = getAuthKeys()
  const timestamp = await getBybitTimestamp()
  const recvWindow = '20000'
  const bodyStr = JSON.stringify(body)
  const preSign = timestamp + apiKey + recvWindow + bodyStr
  const signature = await hmacSign(preSign, apiSecret)
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-BAPI-API-KEY': apiKey,
      'X-BAPI-TIMESTAMP': timestamp,
      'X-BAPI-SIGN': signature,
      'X-BAPI-RECV-WINDOW': recvWindow,
    },
    body: bodyStr,
  })
  if (!res.ok) throw new Error(`Bybit API error: ${res.status}`)
  const data = await res.json()
  if (data.retCode !== 0) throw new Error(`Bybit: ${data.retMsg}`)
  return data.result
}

async function authGet(path, params = {}) {
  const { apiKey, apiSecret } = getAuthKeys()
  const timestamp = await getBybitTimestamp()
  const recvWindow = '20000'
  const qs = Object.entries(params).map(([k, v]) => `${k}=${v}`).join('&')
  const preSign = timestamp + apiKey + recvWindow + qs
  const signature = await hmacSign(preSign, apiSecret)
  const url = new URL(BASE + path)
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v))
  const res = await fetch(url.toString(), {
    headers: {
      'X-BAPI-API-KEY': apiKey,
      'X-BAPI-TIMESTAMP': timestamp,
      'X-BAPI-SIGN': signature,
      'X-BAPI-RECV-WINDOW': recvWindow,
    },
  })
  if (!res.ok) throw new Error(`Bybit API error: ${res.status}`)
  const data = await res.json()
  if (data.retCode !== 0) throw new Error(`Bybit: ${data.retMsg}`)
  return data.result
}

// ── Trading API ──────────────────────────────────────────────────────────────

/** Set leverage for a symbol (must be set before placing orders) */
export async function setLeverage(symbol, leverage) {
  try {
    return await authPost('/v5/position/set-leverage', {
      category: 'linear', symbol,
      buyLeverage: String(leverage),
      sellLeverage: String(leverage),
    })
  } catch (e) {
    // Ignore "leverage not modified" errors
    if (e.message.includes('110043') || e.message.includes('not modified')) return null
    throw e
  }
}

/** Place a market order — One-Way mode (positionIdx 0) */
export async function placeOrder(symbol, side, qty) {
  return authPost('/v5/order/create', {
    category: 'linear', symbol, side, orderType: 'Market', qty: String(qty), timeInForce: 'GTC', positionIdx: '0',
  })
}

/** Close a position via market order (reduce-only, One-Way mode) */
export async function closePosition(symbol, side, qty) {
  return authPost('/v5/order/create', {
    category: 'linear', symbol, side, orderType: 'Market', qty: String(qty), timeInForce: 'GTC', reduceOnly: true, positionIdx: '0',
  })
}

/**
 * Set stop-loss and/or take-profit on an open position (One-Way mode).
 * slPrice / tpPrice: absolute price strings (e.g. "42500.00"). Pass '' to clear.
 */
export async function setTradingStop(symbol, { slPrice = '', tpPrice = '' } = {}) {
  const body = { category: 'linear', symbol, positionIdx: '0' }
  if (slPrice) body.stopLoss = String(slPrice)
  if (tpPrice) body.takeProfit = String(tpPrice)
  return authPost('/v5/position/trading-stop', body)
}

/** Get current positions (pass symbol or null/'' for all USDT positions) */
export async function getPositions(symbol) {
  const params = symbol ? { category: 'linear', symbol } : { category: 'linear', settleCoin: 'USDT' }
  const result = await authGet('/v5/position/list', params)
  return (result.list || []).map(p => ({
    symbol: p.symbol,
    side: p.side,
    size: parseFloat(p.size),
    avgPrice: parseFloat(p.avgPrice),
    unrealisedPnl: parseFloat(p.unrealisedPnl),
    leverage: parseFloat(p.leverage),
  })).filter(p => p.size > 0)
}

/** Get wallet balance (USDT) */
export async function getWalletBalance() {
  const result = await authGet('/v5/account/wallet-balance', { accountType: 'UNIFIED' })
  const coins = result.list?.[0]?.coin || []
  const usdt = coins.find(c => c.coin === 'USDT')
  return {
    totalBalance: parseFloat(usdt?.walletBalance || 0),
    availableBalance: parseFloat(usdt?.availableBalance || usdt?.availableToWithdraw || 0),
    unrealisedPnl: parseFloat(usdt?.unrealisedPnl || 0),
  }
}

/** Get instrument info for min order qty, tick size, etc. */
export async function getInstrumentInfo(symbol) {
  const result = await get('/v5/market/instruments-info', { category: 'linear', symbol })
  const inst = result.list?.[0]
  if (!inst) throw new Error(`Instrument ${symbol} not found`)
  return {
    symbol: inst.symbol,
    minQty: parseFloat(inst.lotSizeFilter?.minOrderQty || 0),
    qtyStep: parseFloat(inst.lotSizeFilter?.qtyStep || 0),
    tickSize: parseFloat(inst.priceFilter?.tickSize || 0),
    maxLeverage: parseFloat(inst.leverageFilter?.maxLeverage || 1),
  }
}

/** Verify API credentials are valid by checking wallet balance */
export async function verifyApiKeys() {
  await getWalletBalance()
  return true
}

// ── Market data ───────────────────────────────────────────────────────────────

// Top coins by market cap (Feb 2026) — Bybit doesn't expose market cap,
// so we use a curated priority list to ensure correct ordering.
const MARKET_CAP_ORDER = [
  'BTCUSDT', 'ETHUSDT', 'XRPUSDT', 'BNBUSDT', 'SOLUSDT',
  'DOGEUSDT', 'ADAUSDT', 'TRXUSDT', 'AVAXUSDT', 'LINKUSDT',
  'SUIUSDT', 'DOTUSDT', 'XLMUSDT', 'SHIBUSDT', 'LTCUSDT',
  'HBARUSDT', 'TONUSDT', 'BCHUSDT', 'UNIUSDT', 'NEARUSDT',
]

const INSTRUMENT_CACHE_MS = 10 * 60 * 1000
let cryptoSymbolsCache = null
let cryptoSymbolsCachedAt = 0
let cryptoSymbolsRequest = null

async function fetchCryptoLinearSymbols() {
  const instruments = []
  let cursor = ''

  do {
    const result = await get('/v5/market/instruments-info', {
      category: 'linear',
      status: 'Trading',
      limit: 1000,
      ...(cursor ? { cursor } : {}),
    })
    instruments.push(...(result.list || []))
    cursor = result.nextPageCursor || ''
  } while (cursor)

  return getCryptoLinearSymbols(instruments)
}

async function getCachedCryptoLinearSymbols() {
  if (cryptoSymbolsCache && Date.now() - cryptoSymbolsCachedAt < INSTRUMENT_CACHE_MS) {
    return cryptoSymbolsCache
  }

  if (!cryptoSymbolsRequest) {
    cryptoSymbolsRequest = fetchCryptoLinearSymbols()
      .then(symbols => {
        cryptoSymbolsCache = symbols
        cryptoSymbolsCachedAt = Date.now()
        return symbols
      })
      .finally(() => { cryptoSymbolsRequest = null })
  }

  return cryptoSymbolsRequest
}

async function getCryptoLinearTickerList() {
  const [result, cryptoSymbols] = await Promise.all([
    get('/v5/market/tickers', { category: 'linear' }),
    getCachedCryptoLinearSymbols(),
  ])

  return (result.list || []).filter(ticker => (
    cryptoSymbols.has(ticker.symbol) && parseFloat(ticker.lastPrice) > 0
  ))
}

async function requireCryptoLinearSymbol(symbol) {
  const normalizedSymbol = String(symbol || '').trim().toUpperCase()
  const cryptoSymbols = await getCachedCryptoLinearSymbols()

  if (!cryptoSymbols.has(normalizedSymbol)) {
    throw new Error(`${normalizedSymbol || 'Symbol'} is not an active Bybit crypto USDT perpetual`)
  }

  return normalizedSymbol
}

function normalizeLinearTicker(ticker) {
  return {
    symbol:       ticker.symbol,
    price:        parseFloat(ticker.lastPrice),
    change24h:    parseFloat(ticker.price24hPcnt) * 100,
    volume24h:    parseFloat(ticker.turnover24h),
    high24h:      parseFloat(ticker.highPrice24h),
    low24h:       parseFloat(ticker.lowPrice24h),
    openInterest: parseFloat(ticker.openInterest || 0),
    fundingRate:  parseFloat(ticker.fundingRate || 0) * 100,
    markPrice:    parseFloat(ticker.markPrice || ticker.lastPrice),
  }
}

/**
 * Get active crypto-only USDT linear perpetuals. Bybit TradFi products such as
 * stocks, commodities, gold, forex, and ETFs are excluded using instrument metadata.
 */
export async function getAllLinearTickers() {
  const tickers = await getCryptoLinearTickerList()
  return tickers
    .sort((a, b) => parseFloat(b.turnover24h || 0) - parseFloat(a.turnover24h || 0))
    .map(normalizeLinearTicker)
}

/** Get top crypto linear perpetual tickers sorted by market cap */
export async function getTopCoins(limit = 10) {
  const tickers = await getCryptoLinearTickerList()
  const tickerMap = new Map(tickers.map(t => [t.symbol, t]))

  // Pick coins in market cap order, then fill remaining slots by open interest
  const sorted = []
  for (const sym of MARKET_CAP_ORDER) {
    if (sorted.length >= limit) break
    const t = tickerMap.get(sym)
    if (t) { sorted.push(t); tickerMap.delete(sym) }
  }
  // Fill any remaining slots with highest OI coins not already included
  if (sorted.length < limit) {
    const remaining = [...tickerMap.values()]
      .sort((a, b) => parseFloat(b.openInterestValue || 0) - parseFloat(a.openInterestValue || 0))
    for (const t of remaining) {
      if (sorted.length >= limit) break
      sorted.push(t)
    }
  }

  return sorted.map(t => ({
    symbol:       t.symbol,
    price:        parseFloat(t.lastPrice),
    change24h:    parseFloat(t.price24hPcnt) * 100,
    volume24h:    parseFloat(t.turnover24h),
    high24h:      parseFloat(t.highPrice24h),
    low24h:       parseFloat(t.lowPrice24h),
    openInterest: parseFloat(t.openInterest || 0),
    fundingRate:  parseFloat(t.fundingRate || 0) * 100,
    markPrice:    parseFloat(t.markPrice || t.lastPrice),
  }))
}

/** Get top crypto linear perpetual tickers sorted by 24h volume */
export async function getTopCoinsByVolume(limit = 10) {
  const tickers = await getCryptoLinearTickerList()

  const sorted = tickers
    .sort((a, b) => parseFloat(b.turnover24h || 0) - parseFloat(a.turnover24h || 0))
    .slice(0, limit)

  return sorted.map(t => ({
    symbol:       t.symbol,
    price:        parseFloat(t.lastPrice),
    change24h:    parseFloat(t.price24hPcnt) * 100,
    volume24h:    parseFloat(t.turnover24h),
    high24h:      parseFloat(t.highPrice24h),
    low24h:       parseFloat(t.lowPrice24h),
    openInterest: parseFloat(t.openInterest || 0),
    fundingRate:  parseFloat(t.fundingRate || 0) * 100,
    markPrice:    parseFloat(t.markPrice || t.lastPrice),
  }))
}

/** Get crypto linear perpetual tickers with the biggest 24h gains */
export async function getBiggestGainers(limit = 10) {
  const tickers = await getCryptoLinearTickerList()

  const sorted = tickers
    .sort((a, b) => parseFloat(b.price24hPcnt || 0) - parseFloat(a.price24hPcnt || 0))
    .slice(0, limit)

  return sorted.map(t => ({
    symbol:       t.symbol,
    price:        parseFloat(t.lastPrice),
    change24h:    parseFloat(t.price24hPcnt) * 100,
    volume24h:    parseFloat(t.turnover24h),
    high24h:      parseFloat(t.highPrice24h),
    low24h:       parseFloat(t.lowPrice24h),
    openInterest: parseFloat(t.openInterest || 0),
    fundingRate:  parseFloat(t.fundingRate || 0) * 100,
    markPrice:    parseFloat(t.markPrice || t.lastPrice),
  }))
}

/** Get crypto linear perpetual tickers with the biggest 24h losses */
export async function getBiggestLosers(limit = 10) {
  const tickers = await getCryptoLinearTickerList()

  const sorted = tickers
    .sort((a, b) => parseFloat(a.price24hPcnt || 0) - parseFloat(b.price24hPcnt || 0))
    .slice(0, limit)

  return sorted.map(t => ({
    symbol:       t.symbol,
    price:        parseFloat(t.lastPrice),
    change24h:    parseFloat(t.price24hPcnt) * 100,
    volume24h:    parseFloat(t.turnover24h),
    high24h:      parseFloat(t.highPrice24h),
    low24h:       parseFloat(t.lowPrice24h),
    openInterest: parseFloat(t.openInterest || 0),
    fundingRate:  parseFloat(t.fundingRate || 0) * 100,
    markPrice:    parseFloat(t.markPrice || t.lastPrice),
  }))
}

/** Get top N crypto futures tickers sorted by open interest. */
export async function getTopFuturesByOI(limit = 50) {
  const tickers = await getCryptoLinearTickerList()
  return tickers
    .sort((a, b) => parseFloat(b.openInterestValue || 0) - parseFloat(a.openInterestValue || 0))
    .slice(0, limit)
    .map(t => ({
      symbol:       t.symbol,
      price:        parseFloat(t.lastPrice),
      change24h:    parseFloat(t.price24hPcnt) * 100,
      volume24h:    parseFloat(t.turnover24h),
      high24h:      parseFloat(t.highPrice24h),
      low24h:       parseFloat(t.lowPrice24h),
      openInterest: parseFloat(t.openInterest || 0),
      fundingRate:  parseFloat(t.fundingRate || 0) * 100,
      markPrice:    parseFloat(t.markPrice || t.lastPrice),
    }))
}

/** Search crypto futures/derivatives pairs. */
export async function searchFutures(query = '') {
  const tickers = await getCryptoLinearTickerList()
  const q = query.toUpperCase()
  return tickers
    .filter(t => t.symbol.includes(q))
    .slice(0, 50)
    .map(t => ({
      symbol:    t.symbol,
      price:     parseFloat(t.lastPrice),
      change24h: parseFloat(t.price24hPcnt) * 100,
      volume24h: parseFloat(t.turnover24h),
    }))
}

/** Get OHLCV klines for a symbol. For limit > 1000, paginates automatically. */
export async function getKlines(symbol, interval = '60', limit = 200) {
  const cryptoSymbol = await requireCryptoLinearSymbol(symbol)

  if (limit <= 1000) {
    const result = await get('/v5/market/kline', { category: 'linear', symbol: cryptoSymbol, interval, limit })
    const raw = (result.list || []).reverse()
    return raw.map(k => ({
      time:   parseInt(k[0]),
      open:   parseFloat(k[1]),
      high:   parseFloat(k[2]),
      low:    parseFloat(k[3]),
      close:  parseFloat(k[4]),
      volume: parseFloat(k[5]),
    }))
  }

  // Paginate: fetch 1000 at a time, walking backward via `end` param
  let allCandles = []
  let end = undefined  // undefined = latest
  let remaining = limit

  while (remaining > 0) {
    const batch = Math.min(remaining, 1000)
    const params = { category: 'linear', symbol: cryptoSymbol, interval, limit: batch }
    if (end) params.end = end
    const result = await get('/v5/market/kline', params)
    const raw = result.list || []
    if (raw.length === 0) break

    const parsed = raw.map(k => ({
      time:   parseInt(k[0]),
      open:   parseFloat(k[1]),
      high:   parseFloat(k[2]),
      low:    parseFloat(k[3]),
      close:  parseFloat(k[4]),
      volume: parseFloat(k[5]),
    }))

    // raw is newest-first from Bybit; prepend older data
    allCandles = [...parsed, ...allCandles]
    remaining -= raw.length

    if (raw.length < batch) break  // no more data available

    // Next page: end = oldest candle time in this batch - 1ms
    const oldestTime = parseInt(raw[raw.length - 1][0])
    end = oldestTime - 1
  }

  // Deduplicate by time and sort oldest-first
  const seen = new Set()
  const deduped = []
  for (const c of allCandles) {
    if (!seen.has(c.time)) { seen.add(c.time); deduped.push(c) }
  }
  deduped.sort((a, b) => a.time - b.time)
  return deduped
}

/** Get ticker details for a single crypto-only symbol. */
export async function getTicker(symbol) {
  const cryptoSymbol = await requireCryptoLinearSymbol(symbol)
  const result = await get('/v5/market/tickers', { category: 'linear', symbol: cryptoSymbol })
  const t = result.list?.[0]
  if (!t) throw new Error(`Symbol ${cryptoSymbol} not found`)
  return {
    symbol:       t.symbol,
    price:        parseFloat(t.lastPrice),
    change24h:    parseFloat(t.price24hPcnt) * 100,
    volume24h:    parseFloat(t.turnover24h),
    high24h:      parseFloat(t.highPrice24h),
    low24h:       parseFloat(t.lowPrice24h),
    openInterest: parseFloat(t.openInterest || 0),
    fundingRate:  parseFloat(t.fundingRate || 0) * 100,
    markPrice:    parseFloat(t.markPrice || t.lastPrice),
  }
}
