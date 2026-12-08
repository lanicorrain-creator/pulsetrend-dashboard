import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createBybitPublicGet } from '../src/services/bybitPublic.js'
import { getMarketRetryAt, isRetryableMarketError } from '../src/services/marketRetry.js'
import { createMarketData } from '../src/services/marketData.js'

const response = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers })

test('exact Bybit 10006 pauses queued public calls and recovers after cooldown', async () => {
  let now = 100000, calls = 0, online = false
  const get = createBybitPublicGet({ now: () => now, spacing: 0,
    fetchFn: async (url, options) => {
      calls++
      assert.equal(options.headers, undefined)
      assert.match(url, /^https:\/\/api.bybit.com\/v5\/market\/kline\?/)
      return response(online ? { retCode: 0, result: { list: ['recovered'] } } : {
        retCode: 10006, retMsg: 'Too many visits. Exceeded the API Rate Limit.',
      }, 200, { 'X-Bapi-Limit-Reset-Timestamp': String(now + 45000) })
    } })
  let error
  try { await get('/v5/market/kline', { symbol: 'BTCUSDT' }) } catch (e) { error = e }
  assert.match(error.message, /Too many visits/)
  assert.equal(error.code, 10006)
  assert.equal(error.retryAt, 146000)
  await Promise.all(Array.from({ length: 20 }, () => assert.rejects(get('/v5/market/kline', { symbol: 'BTCUSDT' }), e => e === error)))
  assert.equal(calls, 1, 'a countdown must not hammer a limited provider')
  now = 146000; online = true
  assert.deepEqual(await get('/v5/market/kline', { symbol: 'BTCUSDT' }), { list: ['recovered'] })
  assert.equal(calls, 2)
})

test('429 honors Retry-After; genuine access-too-frequent ban waits ten minutes, regional 403 does not', async () => {
  for (const [status, text, headers, expected] of [
    [429, '{}', { 'Retry-After': '180' }, 180000],
    [403, '403 access too frequent', {}, 600000],
    [403, 'Access denied from your country', {}, null],
  ]) {
    const get = createBybitPublicGet({ now: () => 1000, spacing: 0,
      fetchFn: async () => new Response(text, { status, headers }) })
    await assert.rejects(get('/v5/market/tickers'), e => expected == null
      ? e.retryable === false && e.retryAt == null : e.retryAt === expected + 1000)
  }
})

test('public starts are paced; a queued request stops when another sees the limit', async () => {
  let now = 0, calls = 0, release
  const waits = []
  const get = createBybitPublicGet({ now: () => now, spacing: 125,
    wait: ms => new Promise(resolve => { waits.push(ms); release = () => { now += ms; resolve() } }),
    fetchFn: async () => { calls++; return response({ retCode: 10006, retMsg: 'Too many visits.' }) } })
  const a = assert.rejects(get('/v5/market/tickers'), /Too many/)
  const b = assert.rejects(get('/v5/market/tickers'), /Too many/)
  await a
  assert.deepEqual(waits, [125])
  release(); await b
  assert.equal(calls, 1)
})

test('automatic refresh backs off and never shortens the provider cooldown', () => {
  const error = { message: 'Bybit error: Too many visits. Exceeded the API Rate Limit.' }
  assert.equal(isRetryableMarketError(error), true)
  assert.equal(isRetryableMarketError({ retryable: false, message: 'Invalid symbol' }), false)
  assert.equal(getMarketRetryAt(error, 1, 100), 30100)
  assert.equal(getMarketRetryAt(error, 2, 100), 60100)
  assert.equal(getMarketRetryAt(error, 9, 100), 120100)
  assert.equal(getMarketRetryAt({ retryAt: 600100 }, 1, 100), 600100)
})

test('selection preserves a rate-limit deadline when both public feeds fail', async () => {
  const market = createMarketData([{ name: 'Bybit', api: { getAllLinearTickers: async () => {
    throw Object.assign(new Error('Too many visits'), { retryAt: 600000, retryable: true })
  } } }, { name: 'OKX', api: { getAllLinearTickers: async () => { throw new Error('Network failed') } } }])
  await assert.rejects(market.getTopCoins(), e => e.retryAt === 600000 && e.retryable === true)
})

test('rate handling is public-only and neither authenticated orders nor account requests are replayed', () => {
  const service = fs.readFileSync('src/services/bybit.js', 'utf8')
  const signed = service.slice(service.indexOf('async function authPost'), service.indexOf('// ── Trading API'))
  assert.doesNotMatch(signed, /retry|createBybitPublicGet|setTimeout/)
  assert.match(service, /const get = createBybitPublicGet\(\)/)
})

test('a paced public request from a departed view never reaches the exchange', async () => {
  let now = 0, cancelled = false, calls = 0
  const get = createBybitPublicGet({ now: () => now, spacing: 125,
    wait: async ms => { now += ms; cancelled = true },
    fetchFn: async () => { calls++; return response({ retCode: 0, result: { list: [] } }) },
  })
  await get('/v5/market/kline')
  await assert.rejects(get('/v5/market/kline', {}, { isCancelled: () => cancelled }), { name: 'AbortError' })
  assert.equal(calls, 1)
})
