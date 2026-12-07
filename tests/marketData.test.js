import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createMarketData } from '../src/services/marketData.js'
import { comparePulseSnapshots } from '../src/services/pulseNewsInsights.js'
const rows = [{ symbol: 'BTCUSDT', price: 100, volume24h: 1000, change24h: 1 },
  { symbol: 'ETHUSDT', price: 10, volume24h: 2000, change24h: -2 }]
const api = () => ({ getAllLinearTickers: async () => rows.map(t => ({ ...t })),
  getKlines: async symbol => [{ time: 1, close: symbol === 'BTCUSDT' ? 100 : 10 }],
  getTicker: async symbol => rows.find(t => t.symbol === symbol) })

test('Bybit remains primary when both public discovery and candles work', async () => {
  const market = createMarketData([{ name: 'Bybit', api: api() }, { name: 'OKX', api: {
    getAllLinearTickers: () => { throw new Error('Must not call fallback') },
  } }])
  let updates = 0
  const unsubscribe = market.subscribeMarketSource(() => updates++)
  const [coins, candles] = await Promise.all([market.getTopCoins(), market.getKlines('BTCUSDT')])
  assert.equal(market.getMarketSource(), 'Bybit')
  assert.equal(updates, 1)
  assert.deepEqual(coins.map(t => t.symbol), ['BTCUSDT', 'ETHUSDT'])
  assert.ok(coins.every(t => t.source === 'Bybit'))
  assert.equal(candles[0].close, 100)
  unsubscribe()
})

test('fallback requires working candle history, pins OKX and labels every ticker', async () => {
  let primaryCalls = 0
  const primary = api()
  primary.getKlines = async () => { primaryCalls++; throw new Error('Country restriction') }
  const market = createMarketData([{ name: 'Bybit', api: primary }, { name: 'OKX', api: api() }])
  assert.equal((await market.getTicker('BTCUSDT')).source, 'OKX')
  assert.equal((await market.getTopCoinsByVolume())[0].symbol, 'ETHUSDT')
  assert.equal((await market.getBiggestLosers())[0].symbol, 'ETHUSDT')
  assert.equal((await market.searchFutures('btc'))[0].source, 'OKX')
  await market.getKlines('BTCUSDT')
  assert.equal(primaryCalls, 1, 'must not blend candles from exchanges during a session')
  assert.equal(market.placeOrder, undefined)
  assert.equal(market.getWalletBalance, undefined)
})

test('failed public selection can retry; it never invents a working feed', async () => {
  let online = false
  const provider = api()
  provider.getAllLinearTickers = async () => { if (!online) throw new Error('Offline'); return rows }
  const market = createMarketData([{ name: 'OKX', api: provider }])
  await assert.rejects(market.getTopCoins(), /Public market data unavailable.*Offline/)
  assert.equal(market.getMarketSource(), null)
  online = true
  assert.equal((await market.getTopCoins())[0].source, 'OKX')
})

test('automated trading stays on its exchange-specific service, never the dashboard fallback', () => {
  const bot = fs.readFileSync('src/components/HitRunBot.jsx', 'utf8')
  assert.match(bot, /import \* as BybitAPI from '..\/services\/bybit'/)
  assert.match(bot, /import \* as BinanceAPI from '..\/services\/binance'/)
  assert.doesNotMatch(bot, /services\/marketData/)
})

test('PulseNews does not compare markets from different exchanges as changes', () => {
  assert.equal(comparePulseSnapshots({ generatedAt: 2, source: 'OKX' }, { generatedAt: 1, source: 'Bybit' }), null)
})
