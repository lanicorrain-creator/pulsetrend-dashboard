import { getAllLinearTickers, getKlines } from './bybit'
import {
  calcCurrentTrendEmas,
  calcPriceActionDuration,
  calcRocketRegime,
  calcSignals,
  calcTrendDuration,
  calcVwap,
} from './signals'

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

async function mapWithConcurrency(items, concurrency, worker, onSettled) {
  const results = new Array(items.length)
  let nextIndex = 0

  async function runWorker() {
    while (true) {
      const index = nextIndex++
      if (index >= items.length) return

      try {
        results[index] = await worker(items[index], index)
      } catch (error) {
        results[index] = { error }
      } finally {
        onSettled?.(results[index], index)
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker()),
  )
  return results
}

function synthesizeEightHour(klines4h) {
  const candles = []
  for (let index = 0; index + 1 < klines4h.length; index += 2) {
    const first = klines4h[index]
    const second = klines4h[index + 1]
    candles.push({
      time: first.time,
      open: first.open,
      high: Math.max(first.high, second.high),
      low: Math.min(first.low, second.low),
      close: second.close,
      volume: first.volume + second.volume,
    })
  }
  return candles
}

async function inspectTicker(ticker) {
  const [k1m, k5m] = await Promise.all([
    getScanKlines(ticker.symbol, '1', SCAN_CANDLE_LIMIT),
    getScanKlines(ticker.symbol, '5', SCAN_CANDLE_LIMIT),
  ])
  const trendDurationMs = calcTrendDuration(k1m, k5m)
  return { ticker, k1m, k5m, trendDurationMs }
}

async function buildCoinCardData(candidate) {
  const { ticker } = candidate
  const [k1m, k5m, k3m, k15m, k30m, k1h, k3h, k4h, k1d] = await Promise.all([
    getScanKlines(ticker.symbol, '1', 1000),
    getScanKlines(ticker.symbol, '5', 1000),
    getScanKlines(ticker.symbol, '3', 260),
    getScanKlines(ticker.symbol, '15', 500),
    getScanKlines(ticker.symbol, '30', 260),
    getScanKlines(ticker.symbol, '60', 1000),
    getScanKlines(ticker.symbol, '180', 200),
    getScanKlines(ticker.symbol, '240', 200),
    getScanKlines(ticker.symbol, 'D', 200),
  ])

  const trendDurationMs = calcTrendDuration(k1m, k5m)

  // Bybit does not expose an 8-hour interval, so derive it from documented 4h candles.
  const k8h = synthesizeEightHour(k4h)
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
 * Scan every eligible Bybit crypto USDT perpetual and fully hydrate only sub-15-minute matches.
 * Failed symbols are counted and excluded; they are never interpreted as matches.
 */
export async function scanFreshTrends(onProgress) {
  const tickers = await getAllLinearTickers()
  let scanned = 0
  let scanFailures = 0
  let matches = 0

  onProgress?.({ phase: 'scanning', scanned, total: tickers.length, matches, failures: scanFailures })

  const inspected = await mapWithConcurrency(
    tickers,
    SCAN_CONCURRENCY,
    inspectTicker,
    (result) => {
      scanned += 1
      if (result?.error) scanFailures += 1
      else if (result?.trendDurationMs != null && result.trendDurationMs < FRESH_TREND_MAX_MS) matches += 1
      onProgress?.({ phase: 'scanning', scanned, total: tickers.length, matches, failures: scanFailures })
    },
  )

  const candidates = inspected
    .filter(result => !result?.error && result?.trendDurationMs != null && result.trendDurationMs < FRESH_TREND_MAX_MS)
    .sort((a, b) => a.trendDurationMs - b.trendDurationMs)

  let loaded = 0
  let cardFailures = 0
  onProgress?.({
    phase: 'loading', scanned, total: tickers.length, matches: candidates.length,
    loaded, failures: scanFailures, cardFailures,
  })

  const hydrated = await mapWithConcurrency(
    candidates,
    CARD_CONCURRENCY,
    buildCoinCardData,
    (result) => {
      loaded += 1
      if (result?.error) cardFailures += 1
      onProgress?.({
        phase: 'loading', scanned, total: tickers.length, matches: candidates.length,
        loaded, failures: scanFailures, cardFailures,
      })
    },
  )

  const cards = hydrated
    .filter(result => !result?.error)
    .sort((a, b) => a.signal.trendDurationMs - b.signal.trendDurationMs)

  onProgress?.({
    phase: 'complete', scanned, total: tickers.length, matches: cards.length,
    loaded, failures: scanFailures, cardFailures,
  })
  return cards
}
