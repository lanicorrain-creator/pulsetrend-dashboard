// OKX API service — USDT perpetual swap trading
// Public endpoints for market data, authenticated endpoints for trading.
// OKX uses HMAC-SHA256 with timestamp + method + path + body.

import { hmacSha256Base64 } from './hmac'

const BASE = 'https://www.okx.com'

// ── HMAC-SHA256 signing ───────────────────────────────────────────────────────

function hmacSign(message, secret) {
  // OKX wants Base64
  return hmacSha256Base64(message, secret)
}

function getOkxKeys() {
  const apiKey    = localStorage.getItem('okx_key')
  const apiSecret = localStorage.getItem('okx_secret')
  const passphrase = localStorage.getItem('okx_passphrase')
  if (!apiKey || !apiSecret || !passphrase) throw new Error('OKX API keys not configured')
  return { apiKey, apiSecret, passphrase }
}

function isoTimestamp() {
  return new Date().toISOString()
}

// ── Authenticated GET ─────────────────────────────────────────────────────────

async function authGet(path, params = {}) {
  const { apiKey, apiSecret, passphrase } = getOkxKeys()
  const qs = Object.keys(params).length
    ? '?' + Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
    : ''
  const ts = isoTimestamp()
  const preSign = ts + 'GET' + path + qs
  const sign = await hmacSign(preSign, apiSecret)
  const res = await fetch(BASE + path + qs, {
    headers: {
      'OK-ACCESS-KEY':        apiKey,
      'OK-ACCESS-SIGN':       sign,
      'OK-ACCESS-TIMESTAMP':  ts,
      'OK-ACCESS-PASSPHRASE': passphrase,
      'x-simulated-trading':  localStorage.getItem('okx_demo') === '1' ? '1' : '0',
    },
  })
  if (!res.ok) throw new Error(`OKX API error: ${res.status}`)
  const data = await res.json()
  if (data.code !== '0') throw new Error(`OKX: ${data.msg}`)
  return data.data
}

// ── Authenticated POST ────────────────────────────────────────────────────────

async function authPost(path, body = {}) {
  const { apiKey, apiSecret, passphrase } = getOkxKeys()
  const bodyStr = JSON.stringify(body)
  const ts = isoTimestamp()
  const preSign = ts + 'POST' + path + bodyStr
  const sign = await hmacSign(preSign, apiSecret)
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: {
      'Content-Type':         'application/json',
      'OK-ACCESS-KEY':        apiKey,
      'OK-ACCESS-SIGN':       sign,
      'OK-ACCESS-TIMESTAMP':  ts,
      'OK-ACCESS-PASSPHRASE': passphrase,
      'x-simulated-trading':  localStorage.getItem('okx_demo') === '1' ? '1' : '0',
    },
    body: bodyStr,
  })
  if (!res.ok) throw new Error(`OKX API error: ${res.status}`)
  const data = await res.json()
  if (data.code !== '0') throw new Error(`OKX: ${data.msg || data.data?.[0]?.sMsg}`)
  return data.data
}

// ── Public GET ────────────────────────────────────────────────────────────────

async function pub(path, params = {}) {
  const url = new URL(BASE + path)
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v))
  const res = await fetch(url.toString())
  if (!res.ok) throw new Error(`OKX API error: ${res.status}`)
  const data = await res.json()
  if (data.code !== '0') throw new Error(`OKX error: ${data.msg}`)
  return data.data
}

// ── Symbol helpers ────────────────────────────────────────────────────────────
// OKX perpetuals use instId format: BTC-USDT-SWAP
// We accept both "BTCUSDT" (Bybit-style) and "BTC-USDT-SWAP" (OKX-style)

function toOkxInst(symbol) {
  if (symbol.endsWith('-SWAP')) return symbol
  // BTCUSDT → BTC-USDT-SWAP
  const base = symbol.replace('USDT', '')
  return `${base}-USDT-SWAP`
}

function fromOkxInst(instId) {
  // BTC-USDT-SWAP → BTCUSDT
  return instId.replace('-USDT-SWAP', '').replace('-', '') + 'USDT'
}

// ── Interval mapping: Bybit interval → OKX bar param ─────────────────────────
const INTERVAL_MAP = {
  '1': '1m', '3': '3m', '5': '5m', '15': '15m', '30': '30m',
  '60': '1H', '120': '2H', '180': '3H', '240': '4H', '480': '8H',
  '720': '12H', 'D': '1D', '1440': '1D', 'W': '1W',
}

// ── Trading API (mirrors bybit.js exports exactly) ────────────────────────────

/** Set leverage for a symbol */
export async function setLeverage(symbol, leverage) {
  try {
    await authPost('/api/v5/account/set-leverage', {
      instId:  toOkxInst(symbol),
      lever:   String(leverage),
      mgnMode: 'cross',
    })
  } catch (e) {
    // Ignore "already set" errors
    if (!e.message.includes('already')) throw e
  }
}

/** Place a market order (side: 'Buy' | 'Sell') */
export async function placeOrder(symbol, side, qty) {
  const okxSide = side === 'Buy' ? 'buy' : 'sell'
  // posSide: 'long' when buying, 'short' when selling
  const posSide = side === 'Buy' ? 'long' : 'short'
  return authPost('/api/v5/trade/order', {
    instId:  toOkxInst(symbol),
    tdMode:  'cross',
    side:    okxSide,
    posSide,
    ordType: 'market',
    sz:      String(qty),
  })
}

/** Close a position (reduce-only) */
export async function closePosition(symbol, side, qty) {
  const okxSide = side === 'Buy' ? 'buy' : 'sell'
  // Closing a short = buy; closing a long = sell
  const posSide = side === 'Buy' ? 'short' : 'long'
  return authPost('/api/v5/trade/order', {
    instId:  toOkxInst(symbol),
    tdMode:  'cross',
    side:    okxSide,
    posSide,
    ordType: 'market',
    sz:      String(qty),
    reduceOnly: true,
  })
}

/** Get current positions for a symbol */
export async function getPositions(symbol) {
  const data = await authGet('/api/v5/account/positions', { instId: toOkxInst(symbol) })
  return (data || []).map(p => ({
    symbol:       fromOkxInst(p.instId),
    side:         p.posSide === 'long' ? 'Buy' : 'Sell',
    size:         Math.abs(parseFloat(p.pos || 0)),
    avgPrice:     parseFloat(p.avgPx || 0),
    unrealisedPnl: parseFloat(p.upl || 0),
    leverage:     parseFloat(p.lever || 0),
  })).filter(p => p.size > 0)
}

/** Get wallet balance (USDT) */
export async function getWalletBalance() {
  const data = await authGet('/api/v5/account/balance', { ccy: 'USDT' })
  const detail = data?.[0]?.details?.find(d => d.ccy === 'USDT') || data?.[0]
  const total = parseFloat(detail?.cashBal || detail?.eq || 0)
  const avail = parseFloat(detail?.availBal || detail?.availEq || total)
  return {
    totalBalance:     total,
    availableBalance: avail,
    unrealisedPnl:    parseFloat(detail?.upl || 0),
  }
}

/** Get instrument info for min order size, lot size, etc. */
export async function getInstrumentInfo(symbol) {
  const data = await pub('/api/v5/public/instruments', { instType: 'SWAP', instId: toOkxInst(symbol) })
  const inst = data?.[0]
  if (!inst) throw new Error(`OKX instrument ${symbol} not found`)
  return {
    symbol:      fromOkxInst(inst.instId),
    minQty:      parseFloat(inst.minSz || inst.lotSz || 1),
    qtyStep:     parseFloat(inst.lotSz || 1),
    tickSize:    parseFloat(inst.tickSz || 0.01),
    maxLeverage: parseFloat(inst.lever || 20),
  }
}

/** Set TP/SL on an open position via OKX algo orders */
export async function setTradingStop(symbol, { slPrice, tpPrice, positionIdx }) {
  const instId = toOkxInst(symbol)
  const isLong = positionIdx !== '2'
  // To close a long: side=sell, posSide=long. To close a short: side=buy, posSide=short.
  const side    = isLong ? 'sell' : 'buy'
  const posSide = isLong ? 'long' : 'short'

  const promises = []

  if (tpPrice && parseFloat(tpPrice) > 0) {
    promises.push(
      authPost('/api/v5/trade/order-algo', {
        instId,
        tdMode:    'cross',
        side,
        posSide,
        ordType:   'conditional',
        sz:        '0',          // 0 = close entire position (OKX supports this for algo orders)
        tpTriggerPx:   String(tpPrice),
        tpOrdPx:       '-1',     // -1 = market order on trigger
        tpTriggerPxType: 'last',
      }).catch(() => {})
    )
  }

  if (slPrice && parseFloat(slPrice) > 0) {
    promises.push(
      authPost('/api/v5/trade/order-algo', {
        instId,
        tdMode:    'cross',
        side,
        posSide,
        ordType:   'conditional',
        sz:        '0',
        slTriggerPx:   String(slPrice),
        slOrdPx:       '-1',     // -1 = market order on trigger
        slTriggerPxType: 'last',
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

// ── Market data (mirrors bybit.js exactly) ────────────────────────────────────

const MARKET_CAP_ORDER = [
  'BTCUSDT', 'ETHUSDT', 'XRPUSDT', 'BNBUSDT', 'SOLUSDT',
  'DOGEUSDT', 'ADAUSDT', 'TRXUSDT', 'AVAXUSDT', 'LINKUSDT',
  'SUIUSDT', 'DOTUSDT', 'XLMUSDT', 'SHIBUSDT', 'LTCUSDT',
  'HBARUSDT', 'TONUSDT', 'BCHUSDT', 'UNIUSDT', 'NEARUSDT',
]

async function getAllTickers() {
  const data = await pub('/api/v5/market/tickers', { instType: 'SWAP' })
  return (data || []).filter(t => t.instId.endsWith('-USDT-SWAP'))
}

function mapTicker(t) {
  return {
    symbol:       fromOkxInst(t.instId),
    price:        parseFloat(t.last),
    change24h:    parseFloat(t.sodUtc8) ? ((parseFloat(t.last) - parseFloat(t.sodUtc8)) / parseFloat(t.sodUtc8)) * 100 : parseFloat(t.open24h) ? ((parseFloat(t.last) - parseFloat(t.open24h)) / parseFloat(t.open24h)) * 100 : 0,
    volume24h:    parseFloat(t.volCcy24h || t.vol24h || 0),
    high24h:      parseFloat(t.high24h || t.last),
    low24h:       parseFloat(t.low24h || t.last),
    openInterest: parseFloat(t.oi || 0),
    fundingRate:  0,
    markPrice:    parseFloat(t.last),
  }
}

export async function getTopCoins(limit = 10) {
  const tickers = await getAllTickers()
  const tickerMap = new Map(tickers.map(t => [fromOkxInst(t.instId), t]))
  const sorted = []
  for (const sym of MARKET_CAP_ORDER) {
    if (sorted.length >= limit) break
    const t = tickerMap.get(sym)
    if (t) { sorted.push(t); tickerMap.delete(sym) }
  }
  if (sorted.length < limit) {
    const remaining = [...tickerMap.values()]
      .sort((a, b) => parseFloat(b.volCcy24h || b.vol24h || 0) - parseFloat(a.volCcy24h || a.vol24h || 0))
    for (const t of remaining) {
      if (sorted.length >= limit) break
      sorted.push(t)
    }
  }
  return sorted.map(mapTicker)
}

export async function getTopCoinsByVolume(limit = 10) {
  const tickers = await getAllTickers()
  return tickers
    .sort((a, b) => parseFloat(b.volCcy24h || b.vol24h || 0) - parseFloat(a.volCcy24h || a.vol24h || 0))
    .slice(0, limit)
    .map(mapTicker)
}

export async function getBiggestGainers(limit = 10) {
  const tickers = await getAllTickers()
  return tickers
    .map(t => ({ ...t, _chg: parseFloat(t.open24h) ? ((parseFloat(t.last) - parseFloat(t.open24h)) / parseFloat(t.open24h)) * 100 : 0 }))
    .sort((a, b) => b._chg - a._chg)
    .slice(0, limit)
    .map(mapTicker)
}

export async function getBiggestLosers(limit = 10) {
  const tickers = await getAllTickers()
  return tickers
    .map(t => ({ ...t, _chg: parseFloat(t.open24h) ? ((parseFloat(t.last) - parseFloat(t.open24h)) / parseFloat(t.open24h)) * 100 : 0 }))
    .sort((a, b) => a._chg - b._chg)
    .slice(0, limit)
    .map(mapTicker)
}

export async function searchFutures(query = '') {
  const tickers = await getAllTickers()
  const q = query.toUpperCase()
  return tickers
    .filter(t => fromOkxInst(t.instId).includes(q))
    .slice(0, 50)
    .map(t => ({
      symbol:    fromOkxInst(t.instId),
      price:     parseFloat(t.last),
      change24h: parseFloat(t.open24h) ? ((parseFloat(t.last) - parseFloat(t.open24h)) / parseFloat(t.open24h)) * 100 : 0,
      volume24h: parseFloat(t.volCcy24h || t.vol24h || 0),
    }))
}

/** Get OHLCV klines. Paginates automatically for large limits. */
export async function getKlines(symbol, interval = '60', limit = 200) {
  const bar = INTERVAL_MAP[String(interval)] || '1m'
  const instId = toOkxInst(symbol)

  if (limit <= 300) {
    const data = await pub('/api/v5/market/candles', { instId, bar, limit: String(Math.min(limit, 300)) })
    return parseCandles(data).slice(-limit)
  }

  // Paginate: OKX returns max 300 per call, walk backward with `before` param
  let allCandles = []
  let before = undefined
  let remaining = limit

  while (remaining > 0) {
    const batch = Math.min(remaining, 300)
    const params = { instId, bar, limit: String(batch) }
    if (before) params.before = before
    const data = await pub('/api/v5/market/candles', params)
    if (!data || data.length === 0) break
    const parsed = parseCandles(data)
    allCandles = [...parsed, ...allCandles]
    remaining -= data.length
    if (data.length < batch) break
    // OKX candles: [ts, o, h, l, c, vol, ...] newest first
    before = data[data.length - 1][0]  // oldest ts in this batch
  }

  const seen = new Set()
  const deduped = []
  for (const c of allCandles) {
    if (!seen.has(c.time)) { seen.add(c.time); deduped.push(c) }
  }
  deduped.sort((a, b) => a.time - b.time)
  return deduped.slice(-limit)
}

function parseCandles(data) {
  // OKX returns newest-first: [[ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm], ...]
  const parsed = (data || []).map(k => ({
    time:   parseInt(k[0]),
    open:   parseFloat(k[1]),
    high:   parseFloat(k[2]),
    low:    parseFloat(k[3]),
    close:  parseFloat(k[4]),
    volume: parseFloat(k[5]),
  }))
  return parsed.reverse() // oldest-first
}

export async function getTicker(symbol) {
  const data = await pub('/api/v5/market/ticker', { instId: toOkxInst(symbol) })
  const t = data?.[0]
  if (!t) throw new Error(`OKX symbol ${symbol} not found`)
  return mapTicker(t)
}
