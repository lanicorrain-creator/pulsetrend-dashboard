// MEXC USDT-M Futures API service
// Auth: HMAC-SHA256 hex, signature = apiKey + timestamp + queryString/bodyString
// Base: https://contract.mexc.com

import { hmacSha256Hex } from './hmac'

const BASE = 'https://contract.mexc.com'

// ── Interval map (Bybit/internal format → MEXC format) ────────────────────────
const INTERVAL_MAP = {
  '1':   'Min1',
  '3':   'Min5',   // no 3m — use 5m as closest
  '5':   'Min5',
  '15':  'Min15',
  '30':  'Min30',
  '60':  'Min60',
  '120': 'Hour4',  // no 2h — use 4h as closest
  '180': 'Hour4',  // no 3h
  '240': 'Hour4',
  '480': 'Hour8',
  '720': 'Hour8',  // no 12h
  'D':   'Day1',
  'W':   'Week1',
  'M':   'Month1',
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function hmacSign(message, secret) {
  return hmacSha256Hex(message, secret)
}

function getAuthKeys() {
  const apiKey = localStorage.getItem('mexc_key')
  const apiSecret = localStorage.getItem('mexc_secret')
  if (!apiKey || !apiSecret) throw new Error('MEXC API keys not configured')
  return { apiKey, apiSecret }
}

// MEXC symbol format: BTC_USDT (underscore)
function toMexcSymbol(symbol) {
  if (symbol.includes('_')) return symbol
  // BTCUSDT → BTC_USDT
  const base = symbol.replace('USDT', '')
  return `${base}_USDT`
}

// MEXC symbol → internal format: BTC_USDT → BTCUSDT
function fromMexcSymbol(sym) {
  return sym.replace('_USDT', 'USDT').replace('_', '')
}

// Signature: apiKey + timestamp + paramString
async function buildSignature(apiKey, apiSecret, timestamp, paramString = '') {
  const preSign = apiKey + timestamp + paramString
  return hmacSign(preSign, apiSecret)
}

const CORS_MSG = 'MEXC futures does not allow direct browser connections. Use the VPS bot tab to trade on MEXC.'

async function authGet(path, params = {}) {
  const { apiKey, apiSecret } = getAuthKeys()
  const timestamp = Date.now().toString()
  // Sort params alphabetically for GET
  const sorted = Object.keys(params).sort()
  const qs = sorted.map(k => `${k}=${params[k]}`).join('&')
  const signature = await buildSignature(apiKey, apiSecret, timestamp, qs)
  const url = BASE + path + (qs ? '?' + qs : '')
  let res
  try {
    res = await fetch(url, {
      headers: {
        'ApiKey': apiKey,
        'Request-Time': timestamp,
        'Signature': signature,
        'Content-Type': 'application/json',
      },
    })
  } catch {
    throw new Error(CORS_MSG)
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(`MEXC: ${body.message || body.msg || `API error ${res.status}`}`)
  }
  const json = await res.json()
  if (!json.success && json.code !== 0) throw new Error(`MEXC: ${json.message || json.msg || JSON.stringify(json)}`)
  return json
}

async function authPost(path, body = {}) {
  const { apiKey, apiSecret } = getAuthKeys()
  const timestamp = Date.now().toString()
  const bodyStr = JSON.stringify(body)
  const signature = await buildSignature(apiKey, apiSecret, timestamp, bodyStr)
  let res
  try {
    res = await fetch(BASE + path, {
      method: 'POST',
      headers: {
        'ApiKey': apiKey,
        'Request-Time': timestamp,
        'Signature': signature,
        'Content-Type': 'application/json',
      },
      body: bodyStr,
    })
  } catch {
    throw new Error(CORS_MSG)
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(`MEXC: ${err.message || err.msg || `API error ${res.status}`}`)
  }
  const json = await res.json()
  if (!json.success && json.code !== 0) throw new Error(`MEXC: ${json.message || json.msg || JSON.stringify(json)}`)
  return json
}

async function publicGet(path, params = {}) {
  const url = new URL(BASE + path)
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v))
  const res = await fetch(url.toString())
  if (!res.ok) throw new Error(`MEXC: API error ${res.status}`)
  return res.json()
}

// ── Instrument info cache ─────────────────────────────────────────────────────
let _contractCache = null
let _contractCacheTs = 0
const CONTRACT_CACHE_TTL = 60 * 60 * 1000 // 1 hour

async function getContractDetail(symbol) {
  const now = Date.now()
  if (!_contractCache || now - _contractCacheTs > CONTRACT_CACHE_TTL) {
    const json = await publicGet('/api/v1/contract/detail')
    _contractCache = {}
    for (const c of (json.data || [])) {
      _contractCache[c.symbol] = c
    }
    _contractCacheTs = now
  }
  const mexcSym = toMexcSymbol(symbol)
  return _contractCache[mexcSym] || null
}

// ── Public: Klines ────────────────────────────────────────────────────────────
export async function getKlines(symbol, interval = '60', limit = 200) {
  const mexcSym = toMexcSymbol(symbol)
  const bar = INTERVAL_MAP[String(interval)] || 'Min15'
  const allCandles = []
  const batchSize = 2000
  let endTs = undefined

  while (allCandles.length < limit) {
    const params = { interval: bar }
    if (endTs !== undefined) params.end = Math.floor(endTs / 1000)  // seconds
    const json = await publicGet(`/api/v1/contract/kline/${mexcSym}`, params)
    const d = json.data || {}
    const times  = d.time   || []
    const opens  = d.open   || []
    const highs  = d.high   || []
    const lows   = d.low    || []
    const closes = d.close  || []
    const vols   = d.vol    || []
    if (!times.length) break
    const batch = times.map((t, i) => ({
      time:   t * 1000,  // MEXC returns seconds → ms
      open:   parseFloat(opens[i]),
      high:   parseFloat(highs[i]),
      low:    parseFloat(lows[i]),
      close:  parseFloat(closes[i]),
      volume: parseFloat(vols[i]),
    }))
    allCandles.push(...batch)
    if (batch.length < batchSize) break
    const oldest = Math.min(...batch.map(c => c.time))
    endTs = oldest - 1
  }

  // Deduplicate and sort oldest-first
  const seen = new Set()
  const unique = allCandles.filter(c => {
    if (seen.has(c.time)) return false
    seen.add(c.time); return true
  })
  unique.sort((a, b) => a.time - b.time)
  return unique.slice(-limit)
}

// ── Public: Market data (proxied through Bybit for coin lists) ────────────────
// MEXC doesn't expose a nice market-cap ranked endpoint, so we use Bybit's
// public market data for the card display and signal computation.
// The trading functions below are what matter for MEXC.

export { getTopCoins, getTopCoinsByVolume, getBiggestGainers, getBiggestLosers, searchFutures, getTicker } from './bybit'

// ── Trading: Instrument Info ──────────────────────────────────────────────────
export async function getInstrumentInfo(symbol) {
  const detail = await getContractDetail(symbol)
  if (!detail) throw new Error(`MEXC: contract not found for ${symbol}`)
  // MEXC uses volUnit for min qty (usually 1 contract = 1 unit)
  // contractSize tells us how much of base asset per contract
  return {
    minQty:  parseFloat(detail.minVol ?? 1),
    qtyStep: parseFloat(detail.volUnit ?? 1),
    tickSize: Math.pow(10, -(detail.priceScale ?? 2)),
  }
}

// ── Trading: Wallet Balance ───────────────────────────────────────────────────
// Returns null from browser — MEXC private API blocked by CORS (ApiKey header not whitelisted)
export async function getWalletBalance() {
  return null
}

// ── Trading: Get Positions ────────────────────────────────────────────────────
export async function getPositions(symbol) {
  const mexcSym = toMexcSymbol(symbol)
  const json = await authGet('/api/v1/private/position/open_positions', { symbol: mexcSym })
  const positions = json.data || []
  // Normalize to Bybit-compatible shape
  return positions.map(p => ({
    symbol:     fromMexcSymbol(p.symbol),
    side:       p.positionType === 1 ? 'Buy' : 'Sell',  // 1=long, 2=short
    size:       String(p.holdVol ?? 0),
    avgPrice:   String(p.holdAvgPrice ?? 0),
    entryPrice: String(p.holdAvgPrice ?? 0),
    positionId: p.positionId,
    leverage:   p.leverage,
    unrealisedPnl: String(p.unrealised ?? 0),
  }))
}

// ── Trading: Set Leverage ─────────────────────────────────────────────────────
export async function setLeverage(symbol, leverage) {
  const mexcSym = toMexcSymbol(symbol)
  // Try to set leverage without a positionId (pre-position setup)
  // MEXC requires positionType + openType when no position exists
  try {
    await authPost('/api/v1/private/position/change_leverage', {
      symbol:       mexcSym,
      leverage:     Number(leverage),
      openType:     2,  // cross margin
      positionType: 1,  // long
    })
  } catch { /* ignore — leverage may already be set or no position yet */ }
  try {
    await authPost('/api/v1/private/position/change_leverage', {
      symbol:       mexcSym,
      leverage:     Number(leverage),
      openType:     2,
      positionType: 2,  // short
    })
  } catch { /* ignore */ }
}

// ── Trading: Place Order ──────────────────────────────────────────────────────
export async function placeOrder(symbol, side, qty) {
  // side: 'Buy' (open long) | 'Sell' (open short)
  // MEXC sides: 1=open long, 3=open short
  const mexcSym = toMexcSymbol(symbol)
  const mexcSide = side === 'Buy' ? 1 : 3
  await authPost('/api/v1/private/order/submit', {
    symbol:   mexcSym,
    price:    0,       // ignored for market orders
    vol:      Number(qty),
    side:     mexcSide,
    type:     5,       // market order
    openType: 2,       // cross margin
  })
}

// ── Trading: Close Position ───────────────────────────────────────────────────
export async function closePosition(symbol, side, qty) {
  // side: 'Buy' (close short — buy to close) | 'Sell' (close long — sell to close)
  // MEXC sides: 4=close long, 2=close short
  const mexcSym = toMexcSymbol(symbol)
  const mexcSide = side === 'Sell' ? 4 : 2  // Sell = close long (side 4), Buy = close short (side 2)
  await authPost('/api/v1/private/order/submit', {
    symbol:   mexcSym,
    price:    0,
    vol:      Number(qty),
    side:     mexcSide,
    type:     5,
    openType: 2,
  })
}

// ── Trading: Set TP/SL ────────────────────────────────────────────────────────
// MEXC has no "set TP/SL on position" endpoint — we place trigger (plan) orders instead.
// positionIdx: '1'=long (Bybit convention), '2'=short
export async function setTradingStop(symbol, { slPrice, tpPrice, positionIdx }) {
  const mexcSym = toMexcSymbol(symbol)
  const isLong = positionIdx !== '2'  // default to long if not explicitly short

  // Fetch current position size so trigger orders have a valid vol
  let vol = 1
  try {
    const positions = await getPositions(symbol)
    const pos = positions.find(p => p.side === (isLong ? 'Buy' : 'Sell'))
    if (pos) vol = Math.abs(parseFloat(pos.size)) || 1
  } catch { /* use default vol=1 if fetch fails */ }

  // For a LONG position:
  //   TP = close long (side 4) when price >= tpPrice (triggerType 1)
  //   SL = close long (side 4) when price <= slPrice (triggerType 2)
  // For a SHORT position:
  //   TP = close short (side 2) when price <= tpPrice (triggerType 2)
  //   SL = close short (side 2) when price >= slPrice (triggerType 1)
  const closeSide = isLong ? 4 : 2

  const base = {
    symbol:        mexcSym,
    side:          closeSide,
    openType:      2,         // cross margin
    orderType:     5,         // market execution when triggered
    executeCycle:  2,         // 7-day validity
    trend:         2,         // fair price trigger
    vol,
  }

  const promises = []

  if (tpPrice && parseFloat(tpPrice) > 0) {
    promises.push(
      authPost('/api/v1/private/planorder/place', {
        ...base,
        triggerPrice: String(tpPrice),
        triggerType:  isLong ? 1 : 2,  // long TP: price >= tp; short TP: price <= tp
      }).catch(() => {})
    )
  }

  if (slPrice && parseFloat(slPrice) > 0) {
    promises.push(
      authPost('/api/v1/private/planorder/place', {
        ...base,
        triggerPrice: String(slPrice),
        triggerType:  isLong ? 2 : 1,  // long SL: price <= sl; short SL: price >= sl
      }).catch(() => {})
    )
  }

  await Promise.all(promises)
}

// ── Auth: Verify API Keys ─────────────────────────────────────────────────────
// MEXC's CORS policy does not whitelist the ApiKey header, so private API calls
// cannot be made from a browser. Keys are saved locally and used by the VPS bot.
export async function verifyApiKeys() {
  getAuthKeys()  // throws if keys are missing/empty
  return { balance: 0 }
}
