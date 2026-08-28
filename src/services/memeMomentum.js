import { calcEma200, calcSignals, calcVwap } from './signals'

const MIN_FAST_CANDLES = 50
const PULSE_MINIMUM_HISTORY = {
  k1m: 200,
  k5m: 200,
  k30m: 12,
  k1h: 200,
  k3h: 12,
  k4h: 12,
  k8h: 12,
  k1d: 10,
}
const INTERVAL_MS = {
  k1m: 60_000,
  k3m: 3 * 60_000,
  k5m: 5 * 60_000,
  k15m: 15 * 60_000,
  k30m: 30 * 60_000,
  k1h: 60 * 60_000,
  k3h: 3 * 60 * 60_000,
  k4h: 4 * 60 * 60_000,
  k8h: 8 * 60 * 60_000,
  k1d: 24 * 60 * 60_000,
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value))
}

function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function emaLast(candles, length) {
  if (!candles || candles.length < length) return null
  const multiplier = 2 / (length + 1)
  let value = candles[0].close
  for (let index = 1; index < candles.length; index++) {
    value = candles[index].close * multiplier + value * (1 - multiplier)
  }
  return value
}

function removeOpenCandle(candles, intervalMs, now) {
  if (!Array.isArray(candles)) return []
  return candles.filter(candle => candle.time + intervalMs <= now)
}

function percentChange(candles, barsBack) {
  if (!candles || candles.length < 2) return 0
  const latest = candles.at(-1)?.close
  const previous = candles[Math.max(0, candles.length - 1 - barsBack)]?.close
  if (!(latest > 0) || !(previous > 0)) return 0
  return ((latest - previous) / previous) * 100
}

function average(values) {
  if (!values.length) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function fastTrend(candles) {
  const ema20 = emaLast(candles, 20)
  const ema50 = emaLast(candles, 50)
  const price = candles.at(-1)?.close
  if (ema20 == null || ema50 == null || !Number.isFinite(price)) {
    return { direction: 'unavailable', ema20, ema50, price }
  }
  if (ema20 > ema50 && price >= ema20) return { direction: 'bullish', ema20, ema50, price }
  if (ema20 < ema50 && price <= ema20) return { direction: 'bearish', ema20, ema50, price }
  return { direction: 'mixed', ema20, ema50, price }
}

function selectTransactionWindow(txns = {}) {
  for (const period of ['m5', 'h1', 'h6', 'h24']) {
    const buys = finite(txns[period]?.buys)
    const sells = finite(txns[period]?.sells)
    if (buys + sells >= 10 || period === 'h24') {
      const total = buys + sells
      return { period, buys, sells, total, buyPressure: total > 0 ? buys / total : null }
    }
  }
  return { period: 'h24', buys: 0, sells: 0, total: 0, buyPressure: null }
}

function liquidityQuality(liquidityUsd) {
  if (liquidityUsd >= 100_000) return { label: 'STRONG', points: 10 }
  if (liquidityUsd >= 30_000) return { label: 'FAIR', points: 4 }
  if (liquidityUsd >= 10_000) return { label: 'THIN', points: -8 }
  return { label: 'DANGEROUS', points: -25 }
}

function buildPulseTrendConfirmation(closedKlines, ageHours) {
  const missing = Object.entries(PULSE_MINIMUM_HISTORY)
    .filter(([key, minimum]) => (closedKlines[key]?.length || 0) < minimum)
    .map(([key, minimum]) => `${key.slice(1)} ${closedKlines[key]?.length || 0}/${minimum}`)

  if (ageHours == null) missing.unshift('pool age unavailable')
  else if (ageHours < 9 * 24) missing.unshift(`pool age ${Math.floor(ageHours / 24)}d/9d`)
  if (missing.length) {
    return { compatible: false, missing }
  }

  const htfVwaps = {
    v30: calcVwap(closedKlines.k30m),
    v60: calcVwap(closedKlines.k1h),
    v180: calcVwap(closedKlines.k3h),
    v240: calcVwap(closedKlines.k4h),
    v480: calcVwap(closedKlines.k8h),
    v1440: calcVwap(closedKlines.k1d),
  }
  const crossEmas = {
    ema200_1m: calcEma200(closedKlines.k1m),
    ema200_5m: calcEma200(closedKlines.k5m),
  }
  const signal1h = calcSignals(closedKlines.k1h, '60', htfVwaps)
  const signal = calcSignals(closedKlines.k5m, '5', htfVwaps, crossEmas, {
    k30m: closedKlines.k30m,
    k1h: closedKlines.k1h,
    k3h: closedKlines.k3h,
    k4h: closedKlines.k4h,
  })

  if (!signal) return { compatible: false, missing: ['signal history unavailable'] }
  return {
    compatible: true,
    trend: signal.candleGreen === true ? 'GREEN' : signal.candleGreen === false ? 'RED' : 'NEUTRAL',
    sentiment: signal1h?.candleGreen === true ? 'BULLISH' : signal1h?.candleGreen === false ? 'BEARISH' : 'NEUTRAL',
    structure: signal.bullishStructure ? 'BULLISH' : signal.bearishStructure ? 'BEARISH' : 'MIXED',
  }
}

/**
 * DEX-native momentum model. It evaluates one pool rather than pretending the
 * pool is an exchange-wide perpetual market. The latest still-forming candle is
 * removed from every timeframe before calculations are performed.
 */
export function buildMemeMomentumAnalysis(pair, klines, now = Date.now()) {
  const closedKlines = Object.fromEntries(
    Object.entries(klines).map(([key, candles]) => [
      key,
      removeOpenCandle(candles, INTERVAL_MS[key] || 60_000, now),
    ]),
  )
  const k1m = closedKlines.k1m || []
  const k5m = closedKlines.k5m || []
  const ageHours = pair.pairCreatedAt ? Math.max(0, (now - pair.pairCreatedAt) / 3_600_000) : null
  const trend1m = fastTrend(k1m)
  const trend5m = fastTrend(k5m)
  const ready = k1m.length >= MIN_FAST_CANDLES && k5m.length >= MIN_FAST_CANDLES
  const missing = []
  if (k1m.length < MIN_FAST_CANDLES) missing.push(`1m ${k1m.length}/${MIN_FAST_CANDLES}`)
  if (k5m.length < MIN_FAST_CANDLES) missing.push(`5m ${k5m.length}/${MIN_FAST_CANDLES}`)

  const change5m = percentChange(k1m, 5)
  const change1h = percentChange(k5m, 12)
  const recentVolumes = k1m.slice(-5).map(candle => finite(candle.volume))
  const baselineVolumes = k1m.slice(-25, -5).map(candle => finite(candle.volume))
  const baselineVolume = average(baselineVolumes)
  const volumeImpulse = baselineVolume > 0 ? average(recentVolumes) / baselineVolume : null
  const recentRanges = k1m.slice(-15).map(candle => candle.open > 0
    ? ((candle.high - candle.low) / candle.open) * 100
    : 0)
  const maxCandleRange = recentRanges.length ? Math.max(...recentRanges) : 0

  const transactions = selectTransactionWindow(pair.txns)
  const liquidityUsd = finite(pair.liquidityUsd)
  const liquidity = liquidityQuality(liquidityUsd)
  const hourlyTurnover = liquidityUsd > 0 ? finite(pair.volume?.h1) / liquidityUsd : null

  let score = 50 + liquidity.points
  score += trend1m.direction === 'bullish' ? 12 : trend1m.direction === 'bearish' ? -12 : 0
  score += trend5m.direction === 'bullish' ? 18 : trend5m.direction === 'bearish' ? -18 : 0
  if (transactions.buyPressure != null) score += clamp((transactions.buyPressure - 0.5) * 50, -15, 15)
  if (volumeImpulse != null) score += clamp((volumeImpulse - 1) * 8, -8, 12)
  score += clamp(change5m * 0.5, -8, 8)
  score += clamp(change1h * 0.12, -8, 8)
  score = Math.round(clamp(score, 0, 100))

  const risks = []
  if (liquidityUsd < 10_000) risks.push({ severity: 'critical', label: 'Dangerously low liquidity' })
  else if (liquidityUsd < 30_000) risks.push({ severity: 'warning', label: 'Thin liquidity' })
  if (ageHours != null && ageHours < 1) risks.push({ severity: 'critical', label: 'Pool is less than one hour old' })
  else if (ageHours != null && ageHours < 24) risks.push({ severity: 'warning', label: 'Pool is less than one day old' })
  if (transactions.total < 10) risks.push({ severity: 'warning', label: 'Very low transaction sample' })
  if (transactions.buyPressure != null && transactions.buyPressure < 0.35) risks.push({ severity: 'warning', label: 'Sell pressure dominates' })
  if (maxCandleRange >= 20) risks.push({ severity: 'critical', label: 'Extreme one-minute candle volatility' })
  else if (maxCandleRange >= 10) risks.push({ severity: 'warning', label: 'High one-minute candle volatility' })
  if (Math.abs(change1h) >= 50) risks.push({ severity: 'warning', label: 'Extreme one-hour price movement' })
  if (hourlyTurnover != null && hourlyTurnover >= 3) risks.push({ severity: 'warning', label: 'Abnormally high volume versus liquidity' })

  const criticalRisk = risks.some(risk => risk.severity === 'critical')
  const overextended = Math.abs(change5m) >= 15 || Math.abs(change1h) >= 40 || maxCandleRange >= 20
  const losingMomentum = trend1m.direction === 'bearish' ||
    (change1h > 0 && change5m < 0) ||
    (transactions.buyPressure != null && transactions.buyPressure < 0.45)

  let status = { key: 'watch', label: 'WATCH / NEUTRAL', color: '#f59e0b' }
  if (criticalRisk) status = { key: 'risk', label: 'HIGH RISK / AVOID', color: '#ff4444' }
  else if (!ready) status = { key: 'warming', label: 'MOMENTUM WARMING UP', color: '#777' }
  else if (overextended) status = { key: 'overextended', label: 'OVEREXTENDED', color: '#f59e0b' }
  else if (losingMomentum) status = { key: 'losing', label: 'LOSING MOMENTUM', color: '#ff6666' }
  else if (ageHours != null && ageHours < 24 && score >= 60 && trend1m.direction === 'bullish') status = { key: 'early', label: 'EARLY MOMENTUM', color: '#c084fc' }
  else if (score >= 60 && (trend1m.direction === 'bullish' || trend5m.direction === 'bullish')) status = { key: 'trending', label: 'TRENDING', color: '#05a70a' }

  return {
    pair,
    ready,
    missing,
    status,
    score,
    ageHours,
    trend1m,
    trend5m,
    change5m,
    change1h,
    volumeImpulse,
    maxCandleRange,
    transactions,
    liquidity: { ...liquidity, usd: liquidityUsd, hourlyTurnover },
    risks,
    pulseTrend: buildPulseTrendConfirmation(closedKlines, ageHours),
    coverage: Object.fromEntries(Object.entries(closedKlines).map(([key, rows]) => [key, rows.length])),
  }
}
