import { getAllLinearTickers, getKlines } from './marketData.js'
import {
  calcCurrentTrendEmas,
  calcPriceActionDuration,
  calcRocketRegime,
  calcSignals,
  calcTrendDuration,
  calcVwap,
} from './signals.js'

import { firstScanFailure, mapScanQueue } from './scanQueue.js'

export const FRESH_TREND_MAX_MS = 15 * 60 * 1000

const SCAN_CANDLE_LIMIT = 260
const SCAN_CONCURRENCY = 6
const CARD_CONCURRENCY = 3
// Bybit documents a default 600-request / 5-second IP window. Keeping scan
// requests at or below 50/second leaves headroom for the rest of the dashboard.
const REQUEST_SPACING_MS = 20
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

async function inspectTicker(ticker, options) {
  const [k1m, k5m] = await Promise.all([
    getScanKlines(ticker.symbol, '1', SCAN_CANDLE_LIMIT, options),
    getScanKlines(ticker.symbol, '5', SCAN_CANDLE_LIMIT, options),
  ])
  const trendDurationMs = calcTrendDuration(k1m, k5m)
  if (trendDurationMs == null) throw Object.assign(new Error(`Not enough candle history to calculate trend for ${ticker.symbol}`), { retryable: false })
  return { ticker, k1m, k5m, trendDurationMs }
}

async function buildCoinCardData(candidate, options) {
  const { ticker } = candidate
  const [k1m, k5m, k3m, k15m, k30m, k1h, k3h, k4h, k8h, k1d] = await Promise.all([
    getScanKlines(ticker.symbol, '1', 1000, options),
    getScanKlines(ticker.symbol, '5', 1000, options),
    getScanKlines(ticker.symbol, '3', 260, options),
    getScanKlines(ticker.symbol, '15', 500, options),
    getScanKlines(ticker.symbol, '30', 260, options),
    getScanKlines(ticker.symbol, '60', 1000, options),
    getScanKlines(ticker.symbol, '180', 200, options),
    getScanKlines(ticker.symbol, '240', 200, options),
    getScanKlines(ticker.symbol, '480', 200, options),
    getScanKlines(ticker.symbol, 'D', 200, options),
  ])

  const trendDurationMs = calcTrendDuration(k1m, k5m)

  const htfVwaps = {
    v30: calcVwap(k30m),
    v60: calcVwap(k1h),
    v180: calcVwap(k3h),
    v240: calcVwap(k4h),
    v480: calcVwap(k8h),
    v1440: calcVwap(k1d),
  }
  const crossEmas = calcCurrentTrendEmas(k1m, k5m)
  const signal1h = calcSignals(k1h, '60', htfVwaps)
  const signal = calcSignals(
    k5m,
    '5',
    htfVwaps,
    crossEmas,
    { k30m, k1h, k3h, k4h },
  )

  if (!signal) throw new Error(`Unable to calculate signals for ${ticker.symbol}`)

  signal.symbol = ticker.symbol
  signal.htfBullishStructure = signal1h?.bullishStructure ?? false
  signal.htfBearishStructure = signal1h?.bearishStructure ?? false
  signal.htfTrendLabel = signal1h?.trendLabel ?? 'NEUTRAL'
  signal.htfCandleGreen = signal1h?.candleGreen ?? null
  signal.htfAboveEma200 = signal1h?.bullTrend ?? null
  signal.htfRsiMod = signal1h?.rsiMod ?? null
  signal.rocketRegime = calcRocketRegime({ k1m, k5m, k30m, k1h, k3h, k4h, k8h, k1d })
  signal.trendDurationMs = trendDurationMs
  signal.priceAction = calcPriceActionDuration(k1m)

  return {
    ticker,
    signal,
    klines: { k1m, k3m, k5m, k15m, k30m, k1h, k3h, k4h, k8h, k1d },
    htfVwaps,
    crossEmas,
  }
}

/**
 * Scan every eligible crypto USDT perpetual and fully hydrate only sub-15-minute matches.
 * Transient failures pause and retry; genuinely unavailable symbols are never interpreted as matches.
 */
export async function scanFreshTrends(onProgress, isCancelled, options = {}) {
  const tickers = await getAllLinearTickers()
  if (isCancelled?.()) return []
  let scanned = 0
  let scanFailures = 0
  let matches = 0

  onProgress?.({ phase: 'scanning', scanned, total: tickers.length, matches, failures: scanFailures })

  const inspected = await mapScanQueue(
    tickers,
    SCAN_CONCURRENCY,
    ticker => inspectTicker(ticker, { isCancelled }),
    (result) => {
      scanned += 1
      if (result?.error) scanFailures += 1
      else if (result?.trendDurationMs != null && result.trendDurationMs < FRESH_TREND_MAX_MS) matches += 1
      onProgress?.({ phase: 'scanning', scanned, total: tickers.length, matches, failures: scanFailures })
    },
    isCancelled,
    waiting => onProgress?.({ phase: 'scanning', scanned, total: tickers.length, matches, failures: scanFailures, ...waiting }),
  )
  if (isCancelled?.()) return []

  const candidates = inspected
    .filter(result => !result?.error && result?.trendDurationMs != null && result.trendDurationMs < FRESH_TREND_MAX_MS)
    .sort((a, b) => a.trendDurationMs - b.trendDurationMs)

  let loaded = 0
  let cardFailures = 0
  const readyCards = []
  onProgress?.({
    phase: 'loading', scanned, total: tickers.length, matches: candidates.length,
    loaded, failures: scanFailures, cardFailures,
  })

  const hydrated = await mapScanQueue(
    candidates,
    CARD_CONCURRENCY,
    candidate => buildCoinCardData(candidate, { isCancelled }),
    (result) => {
      loaded += 1
      if (result?.error) cardFailures += 1
      else {
        readyCards.push(result)
        options.onResults?.([...readyCards].sort((a, b) => a.signal.trendDurationMs - b.signal.trendDurationMs))
      }
      onProgress?.({
        phase: 'loading', scanned, total: tickers.length, matches: candidates.length,
        loaded, failures: scanFailures, cardFailures,
      })
    },
    isCancelled,
    waiting => onProgress?.({ phase: 'loading', scanned, total: tickers.length, matches: candidates.length, loaded, failures: scanFailures, cardFailures, ...waiting }),
  )

  if (isCancelled?.()) return []
  const cards = hydrated
    .filter(result => !result?.error)
    .sort((a, b) => a.signal.trendDurationMs - b.signal.trendDurationMs)

  onProgress?.({
    phase: 'complete', scanned, total: tickers.length, matches: cards.length,
    loaded, failures: scanFailures, cardFailures,
    failureReason: firstScanFailure(inspected)?.message || firstScanFailure(hydrated)?.message,
  })
  return cards
}
