import { throwIfMarketCancelled } from './marketCancellation.js'
import { aggregateCandles, createCandleLoader, SYNTHETIC_INTERVALS } from './candleHistory.js'

// Official public v5 contract: https://www.okx.com/docs-v5/en/#market-data
const BASE = 'https://www.okx.com'
const BARS = { '1': '1m', '3': '3m', '5': '5m', '15': '15m', '30': '30m',
  '60': '1H', '120': '2H', '240': '4H', '360': '6Hutc', '720': '12Hutc',
  D: '1Dutc', W: '1Wutc', M: '1Mutc' }
let nextRequestAt = 0
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

async function publicGet(path, params, options = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    throwIfMarketCancelled(options.isCancelled)
    // History: 20 requests / 2s. A shared 125ms spacing leaves headroom.
    const scheduled = Math.max(Date.now(), nextRequestAt)
    nextRequestAt = scheduled + 125
    if (scheduled > Date.now()) await wait(scheduled - Date.now())
    throwIfMarketCancelled(options.isCancelled)
    const url = new URL(BASE + path)
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value))
    const response = await fetch(url.toString(), { signal: AbortSignal.timeout(20_000) })
    const body = await response.json().catch(() => null)
    if ((response.status === 429 || body?.code === '50011') && attempt < 2) {
      await wait(1000 * (attempt + 1))
      continue
    }
    if (!response.ok || body?.code !== '0' || !Array.isArray(body.data)) {
      const limited = response.status === 429 || body?.code === '50011'
      const retryAfter = Number(response.headers.get('Retry-After')) || 0
      throw Object.assign(new Error(`OKX market data unavailable: ${body?.msg || response.status}`), {
        code: body?.code || response.status,
        retryable: limited || response.status >= 500,
        ...(limited ? { retryAt: Date.now() + Math.max(30_000, retryAfter * 1000) } : {}),
      })
    }
    return body.data
  }
}

/** Fail closed: instCategory 1 is crypto; exclude stocks, commodities, forex and unknown classes. */
export function isOkxCryptoInstrument(instrument) {
  return instrument?.instType === 'SWAP' && instrument.state === 'live'
    && instrument.ctType === 'linear' && instrument.settleCcy === 'USDT'
    && instrument.instCategory === '1' && /^[A-Z0-9]+-USDT-SWAP$/.test(instrument.instId)
}
export function okxSymbol(instId) { return instId.replace('-USDT-SWAP', 'USDT') }
let instruments
let instrumentsAt = 0
let instrumentsPending
async function getInstruments() {
  if (instruments && Date.now() - instrumentsAt < 600_000) return instruments
  if (!instrumentsPending) {
    instrumentsPending = publicGet('/api/v5/public/instruments', { instType: 'SWAP' })
      .then(rows => {
        instruments = new Map(rows.filter(isOkxCryptoInstrument).map(i => [okxSymbol(i.instId), i]))
        if (!instruments.size) throw new Error('No active OKX crypto USDT perpetuals available')
        instrumentsAt = Date.now()
        return instruments
      }).finally(() => { instrumentsPending = null })
  }
  return instrumentsPending
}

export function normalizeOkxTicker(ticker, interest) {
  const price = Number(ticker.last)
  const open = Number(ticker.open24h)
  return {
    symbol: okxSymbol(ticker.instId), source: 'OKX', instrumentId: ticker.instId,
    price, change24h: open > 0 ? (price / open - 1) * 100 : 0,
    // OKX supplies base-currency 24h volume, not quote turnover. Label this estimate.
    volume24h: Number(ticker.volCcy24h) * price, volumeEstimated: true,
    high24h: Number(ticker.high24h), low24h: Number(ticker.low24h),
    openInterest: interest ? Number(interest.oiCcy) : null,
    openInterestValue: interest ? Number(interest.oiUsd) : null,
    fundingRate: null, markPrice: null,
  }
}
let tickerCache
let tickerAt = 0
let tickerPending
export async function getAllLinearTickers() {
  if (tickerCache && Date.now() - tickerAt < 10_000) return tickerCache.map(t => ({ ...t }))
  if (!tickerPending) {
    tickerPending = Promise.all([
      getInstruments(), publicGet('/api/v5/market/tickers', { instType: 'SWAP' }),
      publicGet('/api/v5/public/open-interest', { instType: 'SWAP' }).catch(() => []),
    ]).then(([eligible, tickers, interest]) => {
      const oi = new Map(interest.map(i => [i.instId, i]))
      tickerCache = tickers.filter(t => eligible.has(okxSymbol(t.instId)) && Number(t.last) > 0)
        .map(t => normalizeOkxTicker(t, oi.get(t.instId)))
        .sort((a, b) => b.volume24h - a.volume24h)
      if (!tickerCache.length) throw new Error('No live OKX crypto prices available')
      tickerAt = Date.now()
      return tickerCache
    }).finally(() => { tickerPending = null })
  }
  return (await tickerPending).map(t => ({ ...t }))
}
export async function getTicker(symbol) {
  const normalized = String(symbol).trim().toUpperCase()
  const instrument = (await getInstruments()).get(normalized)
  if (!instrument) throw new Error(`${normalized} is not an active OKX crypto USDT perpetual`)
  const [rows, funding, marks, interest] = await Promise.all([
    publicGet('/api/v5/market/ticker', { instId: instrument.instId }),
    publicGet('/api/v5/public/funding-rate', { instId: instrument.instId }).catch(() => []),
    publicGet('/api/v5/public/mark-price', { instType: 'SWAP', instId: instrument.instId }).catch(() => []),
    publicGet('/api/v5/public/open-interest', { instType: 'SWAP', instId: instrument.instId }).catch(() => []),
  ])
  if (!rows[0] || Number(rows[0].last) <= 0) throw new Error(`No live price for ${normalized}`)
  return { ...normalizeOkxTicker(rows[0], interest[0]),
    fundingRate: funding[0]?.fundingRate ? Number(funding[0].fundingRate) * 100 : null,
    markPrice: marks[0]?.markPx ? Number(marks[0].markPx) : null }
}

const load = createCandleLoader(async (symbol, interval, limit, after, options) => {
  const instrument = (await getInstruments()).get(symbol)
  if (!instrument) throw new Error(`${symbol} is not an active OKX crypto USDT perpetual`)
  const bar = BARS[interval]
  if (!bar) throw new Error(`Unsupported candle interval: ${interval}`)
  const rows = await publicGet(after == null ? '/api/v5/market/candles' : '/api/v5/market/history-candles', {
    instId: instrument.instId, bar, limit, ...(after == null ? {} : { after }),
  }, options)
  return rows.map(k => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]),
    low: Number(k[3]), close: Number(k[4]), volume: Number(k[6]) }))
}, 300)

export async function getKlines(symbol, interval = '60', limit = 200, options = {}) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('Candle limit must be a positive integer')
  const normalized = String(symbol).trim().toUpperCase()
  const synthetic = SYNTHETIC_INTERVALS[interval]
  if (synthetic) {
    const rows = await getKlines(normalized, synthetic.base, limit * synthetic.factor + synthetic.factor, options)
    return aggregateCandles(rows, synthetic.period, synthetic.period / synthetic.factor).slice(-limit)
  }
  return load(normalized, interval, limit, options)
}
