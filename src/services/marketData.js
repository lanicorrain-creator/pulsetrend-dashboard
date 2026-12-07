import * as bybit from './bybit.js'
import * as okx from './okx.js'
import { isRetryableMarketError } from './marketRetry.js'

const PRIORITY = ['BTCUSDT', 'ETHUSDT', 'XRPUSDT', 'BNBUSDT', 'SOLUSDT',
  'DOGEUSDT', 'ADAUSDT', 'TRXUSDT', 'AVAXUSDT', 'LINKUSDT', 'SUIUSDT',
  'DOTUSDT', 'XLMUSDT', 'SHIBUSDT', 'LTCUSDT', 'HBARUSDT', 'TONUSDT',
  'BCHUSDT', 'UNIUSDT', 'NEARUSDT']

/** Public dashboard only: never forwards keys or exposes order methods.
 * Pin one exchange for the session so tickers, history and signals cannot mix.
 * Both price discovery AND candle history must succeed before selecting it.
 */
export function createMarketData(providers = [{ name: 'Bybit', api: bybit }, { name: 'OKX', api: okx }]) {
  let selected
  let pending
  const listeners = new Set()
  const getMarketSource = () => selected?.name || null
  const subscribeMarketSource = listener => { listeners.add(listener); return () => listeners.delete(listener) }
  async function choose() {
    if (selected) return selected
    if (!pending) {
      pending = (async () => {
        const failures = []
        for (const provider of providers) {
          try {
            const tickers = await provider.api.getAllLinearTickers()
            if (!tickers.length) throw new Error('No live crypto perpetuals')
            const probe = tickers.find(t => t.symbol === 'BTCUSDT') || tickers[0]
            const candles = await provider.api.getKlines(probe.symbol, '5', 2)
            if (!candles?.length) throw new Error('No current candle history')
            selected = provider
            listeners.forEach(listener => listener())
            return provider
          } catch (error) { failures.push({ name: provider.name, error }) }
        }
        throw Object.assign(new Error(`Public market data unavailable. ${failures.map(f => `${f.name}: ${f.error.message}`).join(' • ')}`), {
          retryAt: Math.max(0, ...failures.map(f => f.error.retryAt || 0)),
          retryable: failures.some(f => isRetryableMarketError(f.error)),
        })
      })().finally(() => { pending = null })
    }
    return pending
  }
  async function getAllLinearTickers() {
    const { name, api } = await choose()
    return (await api.getAllLinearTickers()).map(t => ({ ...t, source: name }))
  }
  async function getTicker(symbol) {
    const { name, api } = await choose()
    return { ...await api.getTicker(symbol), source: name }
  }
  async function getKlines(...args) { return (await choose()).api.getKlines(...args) }
  async function getTopCoins(limit = 10) {
    const remaining = new Map((await getAllLinearTickers()).map(t => [t.symbol, t]))
    const rows = []
    for (const symbol of PRIORITY) {
      if (rows.length >= limit) break
      if (remaining.has(symbol)) { rows.push(remaining.get(symbol)); remaining.delete(symbol) }
    }
    return rows.concat([...remaining.values()].sort((a, b) =>
      (b.openInterestValue ?? b.volume24h) - (a.openInterestValue ?? a.volume24h))).slice(0, limit)
  }
  const sorted = async (limit, compare) => (await getAllLinearTickers()).sort(compare).slice(0, limit)
  return { getMarketSource, subscribeMarketSource, getAllLinearTickers, getTicker, getKlines, getTopCoins,
    getTopCoinsByVolume: (limit = 10) => sorted(limit, (a, b) => b.volume24h - a.volume24h),
    getBiggestGainers: (limit = 10) => sorted(limit, (a, b) => b.change24h - a.change24h),
    getBiggestLosers: (limit = 10) => sorted(limit, (a, b) => a.change24h - b.change24h),
    getTopFuturesByOI: (limit = 50) => sorted(limit, (a, b) =>
      (b.openInterestValue ?? b.volume24h) - (a.openInterestValue ?? a.volume24h)),
    searchFutures: async (query = '') => (await getAllLinearTickers())
      .filter(t => t.symbol.includes(String(query).trim().toUpperCase())).slice(0, 50),
  }
}
export const { getMarketSource, subscribeMarketSource, getAllLinearTickers, getTicker, getKlines,
  getTopCoins, getTopCoinsByVolume, getBiggestGainers, getBiggestLosers, getTopFuturesByOI, searchFutures } = createMarketData()
