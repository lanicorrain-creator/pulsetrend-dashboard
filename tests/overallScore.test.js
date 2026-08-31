import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateOverallScore } from '../src/services/overallScore.js'
import { calcCurrentTrendEmas, calcEma200, calcSignals } from '../src/services/signals.js'

const MINUTE = 60_000

function signal(overrides = {}) {
  return {
    candleGreen: true,
    htfCandleGreen: true,
    rsiMod: 30,
    priceAction: { above: true, durationMs: 20 * MINUTE },
    ...overrides,
  }
}

function candles(values) {
  return values.map((close, index) => ({
    time: index * MINUTE,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 1,
  }))
}

function ramp(from, to, count) {
  return Array.from({ length: count }, (_, index) => from + ((to - from) * index) / (count - 1))
}

test('uses a neutral RSI zone instead of treating every non-overbought value as bullish', () => {
  const oversold = calculateOverallScore(signal({ rsiMod: 30 }))
  const neutral = calculateOverallScore(signal({ rsiMod: 50 }))
  const overbought = calculateOverallScore(signal({ rsiMod: 70 }))

  assert.equal(oversold.status, 'oversold')
  assert.equal(oversold.score, 10)
  assert.equal(neutral.status, 'neutral')
  assert.equal(neutral.score, 8.8)
  assert.equal(overbought.status, 'overbought')
  assert.equal(overbought.score, 7.5)
})

test('directional score classifications always agree with Current Trend', () => {
  const trends = [true, false, null]
  const sentiments = [true, false, null]
  const rsiValues = [30, 50, 70]
  const priceActions = [
    { above: true, durationMs: 20 * MINUTE },
    { above: false, durationMs: 20 * MINUTE },
    { above: true, durationMs: 5 * MINUTE },
    null,
  ]

  for (const candleGreen of trends) {
    for (const htfCandleGreen of sentiments) {
      for (const rsiMod of rsiValues) {
        for (const priceAction of priceActions) {
          const result = calculateOverallScore({ candleGreen, htfCandleGreen, rsiMod, priceAction })
          if (result.classification === 'bullish') assert.equal(candleGreen, true)
          if (result.classification === 'bearish') assert.equal(candleGreen, false)
        }
      }
    }
  }
})

test('a 1,000-candle EMA warm-up matches the coin card where 260 candles can disagree', () => {
  const oneMinute = candles([...Array(2620).fill(20), ...ramp(90, 100, 260)])
  const fiveMinute = candles([...Array(2620).fill(200), ...ramp(80, 95, 260)])

  function currentTrend(limit) {
    const k1m = oneMinute.slice(-limit)
    const k5m = fiveMinute.slice(-limit)
    return calcSignals(k5m, '5', null, {
      ema200_1m: calcEma200(k1m),
      ema200_5m: calcEma200(k5m),
    }).candleGreen
  }

  assert.equal(currentTrend(260), true, 'short warm-up reproduces the incorrect mismatch')
  assert.equal(currentTrend(1000), false, 'scanner warm-up resolves the mismatch')

  const cardTrend = calcSignals(
    fiveMinute,
    '5',
    null,
    calcCurrentTrendEmas(oneMinute, fiveMinute),
  ).candleGreen
  assert.equal(cardTrend, false, 'the shared coin-card calculation uses the same warm-up')
})
