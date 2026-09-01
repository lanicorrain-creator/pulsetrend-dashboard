import test from 'node:test'
import assert from 'node:assert/strict'
import {
  comparePulseSnapshots,
  getHeatmapRows,
  getMarketBreadth,
  getPulseWatchReasonKeys,
  hasFearGreedConflict,
  normalizePulseBias,
  summarizePulseSnapshot,
} from '../src/services/pulseNewsInsights.js'

function row(symbol, classification, change24h, volume24h, overrides = {}) {
  return {
    ticker: { symbol, change24h, volume24h },
    signal: { candleGreen: classification === 'bullish', htfCandleGreen: true, rsiMod: 50 },
    scoreClassification: classification,
    scorePriceAction: classification,
    trendDurationMs: 10 * 60_000,
    ...overrides,
  }
}

function snapshot(overrides = {}) {
  const rows = [
    row('BTCUSDT', 'bullish', 1, 100),
    row('ETHUSDT', 'bearish', -1, 300),
    row('SOLUSDT', 'neutral', 0, 200),
  ]
  return {
    generatedAt: 2,
    bias: 'bullish',
    successfulPairs: rows.length,
    rows,
    bullishRows: [rows[0]],
    bearishRows: [rows[1]],
    neutralRows: [rows[2]],
    advancingRows: [rows[0]],
    decliningRows: [rows[1]],
    freshRows: [rows[0]],
    advancingTurnoverShare: 0.4,
    fearGreed: { classificationKey: 'fear' },
    ...overrides,
  }
}

test('calculates market breadth as transparent counts and percentages', () => {
  assert.deepEqual(getMarketBreadth(snapshot()), {
    total: 3,
    advancing: 1,
    declining: 1,
    flat: 1,
    bullish: 1,
    bearish: 1,
    neutral: 1,
    advancingPct: 33,
    decliningPct: 33,
    flatPct: 33,
    bullishPct: 33,
    bearishPct: 33,
    neutralPct: 33,
  })
})

test('normalizes legacy strong market labels to bullish or bearish', () => {
  assert.equal(normalizePulseBias('strongBullish'), 'bullish')
  assert.equal(normalizePulseBias('strongBearish'), 'bearish')
  assert.equal(normalizePulseBias('mixed'), 'mixed')
  assert.equal(summarizePulseSnapshot(snapshot({ bias: 'strongBullish' })).bias, 'bullish')
})

test('detects only opposing directional market and Fear & Greed readings', () => {
  assert.equal(hasFearGreedConflict(snapshot()), true)
  assert.equal(hasFearGreedConflict(snapshot({ bias: 'strongBullish' })), true)
  assert.equal(hasFearGreedConflict(snapshot({ bias: 'bearish', fearGreed: { classificationKey: 'greed' } })), true)
  assert.equal(hasFearGreedConflict(snapshot({ bias: 'bullish', fearGreed: { classificationKey: 'greed' } })), false)
  assert.equal(hasFearGreedConflict(snapshot({ bias: 'mixed' })), false)
})

test('compares the current snapshot with a compact stored summary', () => {
  const previousSnapshot = snapshot({ generatedAt: 1, bias: 'mixed', freshRows: [] })
  const previous = summarizePulseSnapshot(previousSnapshot)
  const comparison = comparePulseSnapshots(snapshot(), previous)

  assert.equal(comparison.biasChanged, true)
  assert.equal(comparison.previousBias, 'mixed')
  assert.equal(comparison.currentBias, 'bullish')
  assert.equal(comparison.advancingDelta, undefined)
  assert.equal(comparison.turnoverShareDelta, undefined)
  assert.deepEqual(comparison.newFreshSymbols, ['BTCUSDT'])
})

test('builds evidence-based watch reasons and volume-ranked heatmap rows', () => {
  const reasons = getPulseWatchReasonKeys(snapshot().rows[0])
  assert.deepEqual(reasons, ['freshTrend', 'greenTrend', 'bullishSentiment'])
  assert.deepEqual(getHeatmapRows(snapshot()).map(item => item.ticker.symbol), ['ETHUSDT', 'SOLUSDT', 'BTCUSDT'])
})
