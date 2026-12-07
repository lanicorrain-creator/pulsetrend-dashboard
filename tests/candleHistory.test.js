import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregateCandles, createCandleLoader } from '../src/services/candleHistory.js'
const hour = 3600000
const candle = time => ({ time, open: 10, high: 12, low: 9, close: 11, volume: 2 })

test('3h and 8h aggregation uses UTC boundaries and excludes gaps or incomplete old buckets', () => {
  const rows = [1, 2, 3, 4, 5, 6, 7].map(n => candle(n * hour))
  const aggregate = aggregateCandles(rows, 3 * hour, hour, 7.5 * hour)
  assert.deepEqual(aggregate.map(r => r.time), [3 * hour, 6 * hour])
  assert.equal(aggregate[0].volume, 6)
  assert.equal(aggregate[1].volume, 4, 'current incomplete candle is valid')
  assert.deepEqual(aggregateCandles([0, 2, 3].map(n => candle(n * hour)), 3 * hour, hour, 10 * hour), [])
  assert.deepEqual(aggregateCandles([4, 8, 12, 16].map(n => candle(n * hour)), 8 * hour, 4 * hour, 17 * hour).map(c => c.time), [8 * hour, 16 * hour])
})

test('pagination is ascending, reuses in-flight history and extends small cached probes', async () => {
  const source = Array.from({ length: 30 }, (_, i) => candle(i * hour))
  const calls = []
  const load = createCandleLoader(async (symbol, interval, limit, after) => {
    calls.push({ symbol, interval, limit, after })
    await new Promise(r => setTimeout(r, 2))
    return source.filter(c => after == null || c.time < after).slice(-limit).reverse()
  }, 10)
  assert.equal((await load('BTC', '60', 2)).length, 2)
  const [large, shared] = await Promise.all([load('BTC', '60', 25), load('BTC', '60', 25)])
  assert.deepEqual(large, shared)
  assert.deepEqual(large.map(c => c.time), source.slice(-25).map(c => c.time))
  const requestCount = calls.length
  await load('BTC', '60', 25)
  assert.equal(calls.length, requestCount)
  assert.ok(calls.every(c => c.limit <= 10))
})

test('short histories are valid and repeated or invalid pages fail explicitly', async () => {
  const load = createCandleLoader(async (_, __, limit, after) =>
    [candle(0), candle(hour)].filter(c => after == null || c.time < after).slice(-limit), 10)
  assert.equal((await load('NEW', '60', 100)).length, 2)
  const repeated = createCandleLoader(async () => [candle(0), candle(hour)], 2)
  await assert.rejects(repeated('BTC', '60', 5), /did not advance/)
  const invalid = createCandleLoader(async () => [{ ...candle(0), close: NaN }], 2)
  await assert.rejects(invalid('BTC', '60', 1), /invalid candle/)
  const empty = createCandleLoader(async () => [], 2)
  await assert.rejects(empty('BTC', '60', 1), /No current candles/)
})

test('incremental refresh replaces live candles and bridges a gap without duplicates', async () => {
  let source = [0, 1, 2, 3, 4].map(n => candle(n * hour))
  const load = createCandleLoader(async (_, __, limit, after) => source
    .filter(c => after == null || c.time < after).slice(-limit), 3, 0)
  await load('BTC', '60', 5)
  source = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => candle(n * hour))
  source.at(-1).close = 15
  const result = await load('BTC', '60', 5)
  assert.deepEqual(result.map(c => c.time), [5, 6, 7, 8, 9].map(n => n * hour))
  assert.equal(result.at(-1).close, 15)
})
