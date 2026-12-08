import { getAllLinearTickers, getKlines } from './marketData.js'
import { calcCurrentTrendEmas, calcPriceActionDuration, calcSignals, calcTrendDuration } from './signals.js'
import { calculateOverallScore, isDirectionalOverallScore } from './overallScore.js'

import { firstScanFailure, mapScanQueue } from './scanQueue.js'

// EMA-200 needs substantially more than 260 bars to converge. A 1000-bar
// page closely matches the longer coin-card histories without adding requests.
const SCAN_CANDLE_LIMIT = 1000
const SCAN_CONCURRENCY = 6
const FRESH_TREND_MAX_MS = 15 * 60 * 1000
const SNAPSHOT_CACHE_MS = 90 * 1000
// Keep public market requests comfortably below Bybit's documented IP window.
const REQUEST_SPACING_MS = 25
let nextRequestAt = 0
let cachedSnapshot = null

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

async function scoreTicker(ticker, options) {
  const [k1m, k5m, k1h] = await Promise.all([
    getScanKlines(ticker.symbol, '1', SCAN_CANDLE_LIMIT, options),
    getScanKlines(ticker.symbol, '5', SCAN_CANDLE_LIMIT, options),
    getScanKlines(ticker.symbol, '60', SCAN_CANDLE_LIMIT, options),
  ])

  const crossEmas = calcCurrentTrendEmas(k1m, k5m)
  const signal = calcSignals(k5m, '5', null, crossEmas)
  const hourlySignal = calcSignals(k1h, '60')
  if (!signal || !hourlySignal) throw Object.assign(new Error(`Not enough candle history to calculate score for ${ticker.symbol}`), { retryable: false })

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
    scoreStatus: overall.status,
    scoreOverbought: overall.overbought,
    trendDurationMs: calcTrendDuration(k1m, k5m),
  }
}

function sortDirectionalRows(rows) {
  return [...rows].sort((a, b) => {
    if (a.scoreClassification !== b.scoreClassification) {
      return a.scoreClassification === 'bullish' ? -1 : 1
    }
    return a.scoreClassification === 'bullish'
      ? b.overallScore - a.overallScore
      : a.overallScore - b.overallScore
  })
}

function buildSnapshot(rows, totalPairs, failures) {
  const bullishRows = rows
    .filter(row => row.scoreClassification === 'bullish')
    .sort((a, b) => b.overallScore - a.overallScore || b.ticker.volume24h - a.ticker.volume24h)
  const bearishRows = rows
    .filter(row => row.scoreClassification === 'bearish')
    .sort((a, b) => a.overallScore - b.overallScore || b.ticker.volume24h - a.ticker.volume24h)
  const neutralRows = rows.filter(row => row.scoreClassification === 'neutral')
  const freshRows = rows
    .filter(row => Number.isFinite(row.trendDurationMs) && row.trendDurationMs < FRESH_TREND_MAX_MS)
    .sort((a, b) => a.trendDurationMs - b.trendDurationMs)

  const advancingRows = rows.filter(row => row.ticker.change24h > 0)
  const decliningRows = rows.filter(row => row.ticker.change24h < 0)
  const advancingTurnover = advancingRows.reduce((sum, row) => sum + (row.ticker.volume24h || 0), 0)
  const decliningTurnover = decliningRows.reduce((sum, row) => sum + (row.ticker.volume24h || 0), 0)
  const totalDirectionalTurnover = advancingTurnover + decliningTurnover
  const advancingShare = rows.length ? advancingRows.length / rows.length : 0.5
  const advancingTurnoverShare = totalDirectionalTurnover
    ? advancingTurnover / totalDirectionalTurnover
    : 0.5
  const averageScore = rows.length
    ? rows.reduce((sum, row) => sum + row.overallScore, 0) / rows.length
    : 5

  // Transparent 0–100 market-flow blend: 50% average Overall Score,
  // 25% advancing breadth, and 25% turnover concentrated in advancers.
  const sentimentScore = Math.round(
    Math.max(0, Math.min(100, averageScore * 5 + advancingShare * 25 + advancingTurnoverShare * 25)),
  )
  const bias = sentimentScore >= 56
    ? 'bullish'
    : sentimentScore <= 44
      ? 'bearish'
      : 'mixed'

  return {
    generatedAt: Date.now(),
    source: rows[0]?.ticker.source || null,
    volumeEstimated: rows.some(row => row.ticker.volumeEstimated),
    totalPairs,
    successfulPairs: rows.length,
    failures,
    rows,
    directionalRows: sortDirectionalRows([...bullishRows, ...bearishRows]),
    bullishRows,
    bearishRows,
    neutralRows,
    freshRows,
    freshBullish: freshRows.filter(row => row.signal.candleGreen === true),
    freshBearish: freshRows.filter(row => row.signal.candleGreen === false),
    advancingRows,
    decliningRows,
    advancingTurnover,
    decliningTurnover,
    advancingTurnoverShare,
    averageScore: Math.round(averageScore * 10) / 10,
    sentimentScore,
    bias,
    btc: rows.find(row => row.ticker.symbol === 'BTCUSDT') || null,
    topGainers: [...rows].sort((a, b) => b.ticker.change24h - a.ticker.change24h).slice(0, 5),
    topLosers: [...rows].sort((a, b) => a.ticker.change24h - b.ticker.change24h).slice(0, 5),
  }
}

/**
 * Build one compact market-wide snapshot used by both the score list and the
 * news-style Market Pulse. A short cache prevents repeated all-pairs scans.
 */
export async function scanMarketSnapshot(onProgress, isCancelled, options = {}) {
  const { force = false, onResults } = options
  if (!force && cachedSnapshot && Date.now() - cachedSnapshot.generatedAt < SNAPSHOT_CACHE_MS) {
    onProgress?.({
      phase: 'complete',
      scanned: cachedSnapshot.totalPairs,
      total: cachedSnapshot.totalPairs,
      matches: cachedSnapshot.directionalRows.length,
      bullish: cachedSnapshot.bullishRows.length,
      bearish: cachedSnapshot.bearishRows.length,
      failures: cachedSnapshot.failures,
      cached: true,
    })
    onResults?.(cachedSnapshot.directionalRows)
    return cachedSnapshot
  }

  const tickers = await getAllLinearTickers()
  if (isCancelled?.()) return null

  let scanned = 0
  let failures = 0
  let bullish = 0
  let bearish = 0
  let failureReason
  let retryState = {}
  const directionalRows = []

  const report = phase => onProgress?.({
    phase,
    scanned,
    total: tickers.length,
    matches: bullish + bearish,
    bullish,
    bearish,
    failures,
    failureReason,
    ...retryState,
  })

  report('scanning')
  const inspected = await mapScanQueue(
    tickers,
    SCAN_CONCURRENCY,
    ticker => scoreTicker(ticker, { isCancelled }),
    result => {
      scanned += 1
      if (result?.error) { failures += 1; failureReason ||= result.error.message }
      else if (result?.scoreClassification === 'bullish') bullish += 1
      else if (result?.scoreClassification === 'bearish') bearish += 1
      if (result && !result.error && isDirectionalOverallScore({ classification: result.scoreClassification })) {
        directionalRows.push(result)
        onResults?.(sortDirectionalRows(directionalRows))
      }
      report('scanning')
    },
    isCancelled,
    waiting => { retryState = waiting; report('scanning') },
  )

  if (isCancelled?.()) return null

  const rows = inspected.filter(result => result && !result.error)
  if (!rows.length) throw firstScanFailure(inspected) || new Error('No market signals could be calculated. Please retry the public feed.')
  const snapshot = buildSnapshot(rows, tickers.length, failures)
  // Never cache a partial scan as if the missing symbols had been covered.
  if (!failures) cachedSnapshot = snapshot
  report('complete')
  return snapshot
}

/**
 * Scan every eligible crypto USDT perpetual and return only bullish/bearish overall
 * scores. Neutral pairs and all candle arrays are discarded.
 */
export async function scanOverallScores(onProgress, isCancelled, options = {}) {
  const snapshot = await scanMarketSnapshot(onProgress, isCancelled, options)
  if (!snapshot) return []
  return snapshot.directionalRows.filter(row => isDirectionalOverallScore({ classification: row.scoreClassification }))
}
