import { getAllLinearTickers, getKlines } from './bybit'
import { calcEma200, calcPriceActionDuration, calcSignals } from './signals'
import { calculateOverallScore, isDirectionalOverallScore } from './overallScore'

const SCAN_CANDLE_LIMIT = 220
const SCAN_CONCURRENCY = 6
// Keep public market requests comfortably below Bybit's documented IP window.
const REQUEST_SPACING_MS = 25
let nextRequestAt = 0

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function getScanKlines(...args) {
  const scheduledAt = Math.max(Date.now(), nextRequestAt)
  nextRequestAt = scheduledAt + REQUEST_SPACING_MS
  const delay = scheduledAt - Date.now()
  if (delay > 0) await wait(delay)
  return getKlines(...args)
}

async function mapWithConcurrency(items, concurrency, worker, onSettled, isCancelled) {
  const results = new Array(items.length)
  let nextIndex = 0

  async function runWorker() {
    while (!isCancelled?.()) {
      const index = nextIndex++
      if (index >= items.length) return

      try {
        results[index] = await worker(items[index])
      } catch (error) {
        results[index] = { error }
      } finally {
        onSettled?.(results[index])
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker()),
  )
  return results
}

async function scoreTicker(ticker) {
  const [k1m, k5m, k1h] = await Promise.all([
    getScanKlines(ticker.symbol, '1', SCAN_CANDLE_LIMIT),
    getScanKlines(ticker.symbol, '5', SCAN_CANDLE_LIMIT),
    getScanKlines(ticker.symbol, '60', SCAN_CANDLE_LIMIT),
  ])

  const crossEmas = {
    ema200_1m: calcEma200(k1m),
    ema200_5m: calcEma200(k5m),
  }
  const signal = calcSignals(k5m, '5', null, crossEmas)
  const hourlySignal = calcSignals(k1h, '60')
  if (!signal || !hourlySignal) throw new Error(`Unable to calculate score for ${ticker.symbol}`)

  const scoreSignal = {
    symbol: ticker.symbol,
    candleGreen: signal.candleGreen,
    htfCandleGreen: hourlySignal.candleGreen,
    rsiMod: signal.rsiMod,
    priceAction: calcPriceActionDuration(k1m),
  }
  const overall = calculateOverallScore(scoreSignal)

  // Keep only compact row data. Candle arrays and full strategy output are released here.
  return {
    ticker,
    signal: scoreSignal,
    overallScore: overall.score,
    scoreClassification: overall.classification,
    scorePriceAction: overall.priceAction,
    scoreOverbought: overall.overbought,
  }
}

/**
 * Scan every Bybit USDT linear ticker and return only bullish/bearish overall
 * scores. Neutral pairs and all candle arrays are discarded.
 */
export async function scanOverallScores(onProgress, isCancelled) {
  const tickers = await getAllLinearTickers()
  if (isCancelled?.()) return []

  let scanned = 0
  let failures = 0
  let bullish = 0
  let bearish = 0

  const report = (phase) => onProgress?.({
    phase,
    scanned,
    total: tickers.length,
    matches: bullish + bearish,
    bullish,
    bearish,
    failures,
  })

  report('scanning')
  const inspected = await mapWithConcurrency(
    tickers,
    SCAN_CONCURRENCY,
    scoreTicker,
    (result) => {
      scanned += 1
      if (result?.error) failures += 1
      else if (result?.scoreClassification === 'bullish') bullish += 1
      else if (result?.scoreClassification === 'bearish') bearish += 1
      report('scanning')
    },
    isCancelled,
  )

  if (isCancelled?.()) return []

  const rows = inspected
    .filter(result => result && !result.error && isDirectionalOverallScore({ classification: result.scoreClassification }))
    .sort((a, b) => {
      if (a.scoreClassification !== b.scoreClassification) {
        return a.scoreClassification === 'bullish' ? -1 : 1
      }
      return a.scoreClassification === 'bullish'
        ? b.overallScore - a.overallScore
        : a.overallScore - b.overallScore
    })

  bullish = rows.filter(row => row.scoreClassification === 'bullish').length
  bearish = rows.length - bullish
  report('complete')
  return rows
}
