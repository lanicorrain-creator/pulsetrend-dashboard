// MetaApi.cloud REST service for MetaTrader (MT4/MT5)
// Same interface pattern as bybit.js / binance.js / okx.js

const BASE = 'https://mt-client-api-v1.agiliumtrade.agiliumtrade.ai'
const PROV = 'https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai'

// ── Interval map (Bybit-style → MetaApi format) ─────────────────────────────
const INTERVAL_MAP = {
  '1':   '1m',
  '5':   '5m',
  '15':  '15m',
  '30':  '30m',
  '60':  '1h',
  '120': '2h',
  '180': '3h',
  '240': '4h',
  '480': '8h',
  'D':   '1d',
  'W':   '1w',
  'M':   '1mn',
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function getAuth() {
  const token = localStorage.getItem('metaapi_token')
  const accountId = localStorage.getItem('metaapi_account')
  if (!token || !accountId) throw new Error('MetaApi credentials not configured')
  return { token, accountId }
}

async function apiGet(url, token) {
  const res = await fetch(url, {
    headers: { 'auth-token': token, 'Accept': 'application/json' },
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`MetaApi ${res.status}: ${body || res.statusText}`)
  }
  return res.json()
}

async function apiPost(url, token, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'auth-token': token, 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`MetaApi ${res.status}: ${text || res.statusText}`)
  }
  // Some endpoints return empty body on success
  const ct = res.headers.get('content-type') || ''
  if (ct.includes('json')) return res.json()
  return { ok: true }
}

// ── Trading API ──────────────────────────────────────────────────────────────

/** Verify credentials by fetching account information */
export async function verifyApiKeys() {
  const { token, accountId } = getAuth()
  await apiGet(`${PROV}/users/current/accounts/${accountId}`, token)
  return true
}

/** Get wallet/account balance */
export async function getWalletBalance() {
  const { token, accountId } = getAuth()
  const info = await apiGet(`${BASE}/users/current/accounts/${accountId}/account-information`, token)
  return {
    totalBalance: parseFloat(info.balance || 0),
    availableBalance: parseFloat(info.freeMargin || info.balance || 0),
    unrealisedPnl: parseFloat(info.equity || 0) - parseFloat(info.balance || 0),
  }
}

/** Get open positions, optionally filtered by symbol */
export async function getPositions(symbol) {
  const { token, accountId } = getAuth()
  const positions = await apiGet(`${BASE}/users/current/accounts/${accountId}/positions`, token)
  const filtered = symbol ? positions.filter(p => p.symbol === symbol) : positions
  return filtered.map(p => ({
    symbol: p.symbol,
    side: p.type === 'POSITION_TYPE_BUY' ? 'Buy' : 'Sell',
    size: parseFloat(p.volume || 0),
    avgPrice: parseFloat(p.openPrice || 0),
    unrealisedPnl: parseFloat(p.profit || 0),
  }))
}

/** Place a market order */
export async function placeOrder(symbol, side, volume) {
  const { token, accountId } = getAuth()
  const actionType = side.toUpperCase() === 'BUY' ? 'ORDER_TYPE_BUY' : 'ORDER_TYPE_SELL'
  return apiPost(`${BASE}/users/current/accounts/${accountId}/trade`, token, {
    actionType,
    symbol,
    volume: parseFloat(volume),
  })
}

/** Close a position by symbol */
export async function closePosition(symbol, side, qty) {
  const { token, accountId } = getAuth()
  // Find the position to close
  const positions = await apiGet(`${BASE}/users/current/accounts/${accountId}/positions`, token)
  const posType = side.toUpperCase() === 'BUY' ? 'POSITION_TYPE_SELL' : 'POSITION_TYPE_BUY'
  const pos = positions.find(p => p.symbol === symbol && p.type === posType)
  if (pos) {
    return apiPost(`${BASE}/users/current/accounts/${accountId}/trade`, token, {
      actionType: 'POSITION_CLOSE_ID',
      positionId: pos.id,
    })
  }
  // Fallback: close by symbol
  return apiPost(`${BASE}/users/current/accounts/${accountId}/trade`, token, {
    actionType: 'POSITION_CLOSE_SYMBOL',
    symbol,
  })
}

/** No-op — MetaTrader handles leverage at the account level */
export async function setLeverage() {
  return null
}

/** Get symbol specification (min lot, step, tick size) */
export async function getInstrumentInfo(symbol) {
  const { token, accountId } = getAuth()
  const spec = await apiGet(`${BASE}/users/current/accounts/${accountId}/symbols/${symbol}/specification`, token)
  return {
    symbol: spec.symbol,
    minQty: parseFloat(spec.minVolume || 0.01),
    qtyStep: parseFloat(spec.volumeStep || 0.01),
    tickSize: parseFloat(spec.tickSize || spec.point || 0.00001),
    contractSize: parseFloat(spec.contractSize || 100000),
  }
}

// ── Market data ──────────────────────────────────────────────────────────────

/** Get historical candles */
export async function getKlines(symbol, interval = '60', limit = 200) {
  const { token, accountId } = getAuth()
  const tf = INTERVAL_MAP[interval] || interval

  // MetaApi expects startTime — compute based on timeframe and limit
  const tfMinutes = {
    '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '2h': 120,
    '3h': 180, '4h': 240, '8h': 480, '1d': 1440, '1w': 10080, '1mn': 43200,
  }
  const mins = tfMinutes[tf] || 60
  const startTime = new Date(Date.now() - mins * limit * 60 * 1000).toISOString()

  const url = `${BASE}/users/current/accounts/${accountId}/historical-market-data/symbols/${symbol}/timeframes/${tf}/candles?startTime=${startTime}`
  const candles = await apiGet(url, token)

  if (!Array.isArray(candles)) return []

  return candles.slice(-limit).map(c => ({
    time: new Date(c.time).getTime(),
    open: parseFloat(c.open || 0),
    high: parseFloat(c.high || 0),
    low: parseFloat(c.low || 0),
    close: parseFloat(c.close || 0),
    volume: parseFloat(c.tickVolume || c.volume || 0),
  }))
}
