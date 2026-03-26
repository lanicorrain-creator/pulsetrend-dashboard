// PulseTrend signal logic — JavaScript port of the Pine Script indicator.
// Operates on an array of OHLCV candles (oldest → newest).

// ── Math helpers ──────────────────────────────────────────────────────────────

function ema(values, length) {
  const k = 2 / (length + 1)
  const out = []
  for (let i = 0; i < values.length; i++) {
    if (i === 0) { out.push(values[0]); continue }
    out.push(values[i] * k + out[i - 1] * (1 - k))
  }
  return out
}

function sma(values, length) {
  return values.map((_, i) => {
    if (i < length - 1) return null
    const slice = values.slice(i - length + 1, i + 1)
    return slice.reduce((a, b) => a + b, 0) / length
  })
}

function abs(values) {
  return values.map(v => Math.abs(v))
}

// ── BlueWaves VWAP ────────────────────────────────────────────────────────────

function blueWavesVwap(src, chlLen, avgLen) {
  const esaArr = ema(src, chlLen)
  const dArr   = ema(abs(src.map((v, i) => v - esaArr[i])), chlLen)
  const ci     = src.map((v, i) => dArr[i] !== 0 ? (v - esaArr[i]) / (0.015 * dArr[i]) : 0)
  const bw1Arr = ema(ci, avgLen)
  const bw2Arr = sma(bw1Arr, 3)
  const vwapArr = bw1Arr.map((v, i) => bw2Arr[i] !== null ? v - bw2Arr[i] : 0)
  return { bw1: bw1Arr, bw2: bw2Arr, vwap: vwapArr }
}

// ── Kite BlueWaves — exact match to Pine's blueWaves_kite(src, vwap1, vwap2) ─
// Difference from blueWavesVwap: `d` uses vwap2 (not vwap1) matching Pine exactly.
function blueWavesKite(src, vwap1, vwap2) {
  const esaArr  = ema(src, vwap1)
  const dArr    = ema(abs(src.map((v, i) => v - esaArr[i])), vwap2)  // Pine uses vwap2 here
  const ci      = src.map((v, i) => dArr[i] !== 0 ? (v - esaArr[i]) / (0.015 * dArr[i]) : 0)
  const bw1Arr  = ema(ci, vwap2)
  const bw2Arr  = sma(bw1Arr, 3)
  const vwapArr = bw1Arr.map((v, i) => bw2Arr[i] !== null ? v - bw2Arr[i] : 0)
  return { bw1: bw1Arr, bw2: bw2Arr, vwap: vwapArr }
}

// ── Stochastic RSI helper ─────────────────────────────────────────────────────

function stoch(closes, highs, lows, length) {
  return closes.map((c, i) => {
    if (i < length - 1) return 50
    const sl = closes.slice(i - length + 1, i + 1)
    const hl = highs.slice(i - length + 1, i + 1)
    const ll = lows.slice(i - length + 1, i + 1)
    const hi = Math.max(...hl)
    const lo = Math.min(...ll)
    return hi === lo ? 50 : ((c - lo) / (hi - lo)) * 100
  })
}

// ── Main signal calculator ────────────────────────────────────────────────────

/**
 * Compute the last BlueWaves VWAP value from a candle array.
 * Used externally to pass multi-TF vwap values into calcSignals.
 */
export function calcVwap(candles) {
  if (!candles || candles.length < 10) return 0
  const closes = candles.map(c => c.close)
  return blueWavesVwap(closes, 10, 11).vwap[closes.length - 1] ?? 0
}

/**
 * Compute the last EMA200 value from a candle array.
 * Used to pass cross-timeframe EMA values into calcSignals.
 */
export function calcEma200(candles) {
  if (!candles || candles.length < 10) return null
  const closes = candles.map(c => c.close)
  const arr = ema(closes, 200)
  return arr[arr.length - 1]
}

/**
 * Compute full VWAP array from candle array (not just last value).
 * Returns array of vwap values aligned to each candle bar.
 */
export function calcVwapArray(candles) {
  if (!candles || candles.length < 10) return []
  const closes = candles.map(c => c.close)
  return blueWavesVwap(closes, 10, 11).vwap
}

/**
 * Compute full EMA200 array from candle array.
 */
export function calcEma200Array(candles) {
  if (!candles || candles.length < 10) return []
  const closes = candles.map(c => c.close)
  return ema(closes, 200)
}

/**
 * Align a source-TF VWAP array to target-TF bars using only FULLY CLOSED source bars.
 *
 * Call signature: alignToHTF(srcCandles, srcValues, targetCandles)
 * - srcCandles:    the candles the VWAP was computed on (e.g. k30m)
 * - srcValues:     the VWAP array for those candles
 * - targetCandles: the bars to align to (e.g. k1h or 5m candles)
 *
 * NO-REPAINT FIX: a source bar is only "confirmed closed" once its NEXT bar
 * has opened. We only advance confirmedIdx when srcCandles[j+1].time <= targetTime,
 * meaning bar j has a successor — it is fully closed.
 *
 * Old code used srcCandles[j+1].time <= targetTime on the NEXT bar check but
 * with the wrong variable name ordering, causing the currently-forming source
 * bar's VWAP to leak into the target bars immediately on open.
 */
function alignToHTF(srcCandles, srcValues, targetCandles) {
  if (!srcCandles || !srcCandles.length) return targetCandles.map(() => null)
  const aligned = []
  // confirmedIdx: index of the last fully closed src bar (-1 = none yet)
  let confirmedIdx = -1
  for (let i = 0; i < targetCandles.length; i++) {
    const targetTime = targetCandles[i].time
    // Advance confirmedIdx while the bar AFTER confirmedIdx+1 has already opened
    // i.e. srcCandles[confirmedIdx+1] is closed because srcCandles[confirmedIdx+2] exists and has opened
    while (
      confirmedIdx + 1 < srcCandles.length - 1 &&
      srcCandles[confirmedIdx + 2].time <= targetTime
    ) {
      confirmedIdx++
    }
    // Special case: confirm bar 0 once bar 1 has opened
    if (confirmedIdx === -1 && srcCandles.length >= 2 && srcCandles[1].time <= targetTime) {
      confirmedIdx = 0
    }
    aligned.push(confirmedIdx >= 0 ? (srcValues[confirmedIdx] ?? null) : null)
  }
  return aligned
}

/**
 * Compute the rocket regime by scanning 1H bars with per-bar HTF VWAP
 * and cross-TF EMA values — mirrors Pine Script's persistent `var int regime`.
 *
 * @param {Object} allKlines - { k1m, k5m, k30m, k1h, k3h, k4h, k8h, k1d }
 * @returns {number} 0 = none, 1 = bull, -1 = bear
 */
export function calcRocketRegime(allKlines) {
  const { k1m, k5m, k30m, k1h, k3h, k4h, k8h, k1d } = allKlines
  if (!k1h || k1h.length < 50) return 0

  // Build synthetic 8H candles from 4H if Bybit didn't return 8H data
  let k8hData = k8h
  if ((!k8h || k8h.length === 0) && k4h && k4h.length >= 2) {
    k8hData = []
    for (let i = 0; i + 1 < k4h.length; i += 2) {
      const a = k4h[i], b = k4h[i + 1]
      k8hData.push({
        time: a.time, open: a.open, close: b.close,
        high: Math.max(a.high, b.high), low: Math.min(a.low, b.low),
        volume: a.volume + b.volume,
      })
    }
  }

  // Compute full VWAP arrays for each timeframe
  const vwap30Arr   = calcVwapArray(k30m)
  const vwap60Arr   = calcVwapArray(k1h)
  const vwap180Arr  = calcVwapArray(k3h)
  const vwap240Arr  = calcVwapArray(k4h)
  const vwap480Arr  = calcVwapArray(k8hData)
  const vwap1440Arr = calcVwapArray(k1d)

  // Align VWAP arrays to 1H bars
  const v30   = alignToHTF(k30m, vwap30Arr, k1h)
  const v60   = vwap60Arr  // already on 1H timeframe
  const v180  = alignToHTF(k3h, vwap180Arr, k1h)
  const v240  = alignToHTF(k4h, vwap240Arr, k1h)
  const v480  = alignToHTF(k8h, vwap480Arr, k1h)
  const v1440 = alignToHTF(k1d, vwap1440Arr, k1h)

  // EMA200 for 1m and 5m — Pine uses request.security which gives
  // the current 1m/5m EMA200 at each chart bar. We only have ~16h of 1m
  // and ~83h of 5m data, so we can't align to all 200 1H bars.
  // Instead: use the latest available values for ALL bars. The regime is
  // persistent (flips and sticks), so the VWAP oscillators determine
  // historical flips, and the EMA trend filter catches the recent ones.
  const ema1mArr = calcEma200Array(k1m)
  const ema5mArr = calcEma200Array(k5m)
  const em1 = ema1mArr.length > 0 ? ema1mArr[ema1mArr.length - 1] : 0
  const em5 = ema5mArr.length > 0 ? ema5mArr[ema5mArr.length - 1] : 0

  // Also compute 1H EMA200 for a bar-by-bar trend proxy on older bars
  const closes1h = k1h.map(c => c.close)
  const ema200_1h = ema(closes1h, 200)

  // Scan 1H bars to build persistent regime state
  // v30/v60/etc are BlueWaves oscillator values: > 0 = bullish, < 0 = bearish
  let regime = 0
  for (let i = 0; i < k1h.length; i++) {
    if (v30[i] == null || v1440[i] == null) continue
    const c = k1h[i].close
    const bullSwings = v180[i] > 0 && v240[i] > 0 && (v480[i] != null ? v480[i] > 0 : true) && v1440[i] > 0
    const bullScalps = v30[i] > 0 && v60[i] > 0 && v180[i] > 0 && v240[i] > 0
    const bullTrends = em1 > em5 ? c >= ema200_1h[i] : false
    const bearSwings = v180[i] < 0 && v240[i] < 0 && (v480[i] != null ? v480[i] < 0 : true) && v1440[i] < 0
    const bearScalps = v30[i] < 0 && v60[i] < 0 && v180[i] < 0 && v240[i] < 0
    const bearTrends = em1 < em5 ? c <= ema200_1h[i] : false
    const lfgBull = bullSwings && bullTrends && bullScalps
    const lfgBear = bearSwings && bearTrends && bearScalps
    if (lfgBull && regime !== 1)  regime = 1
    if (lfgBear && regime !== -1) regime = -1
  }
  return regime
}

/**
 * @param {Array}  candles   - [{time, open, high, low, close, volume}] oldest→newest
 * @param {string} tfLabel   - e.g. "5" for 5m, "60" for 1h
 * @param {Object} [htfVwaps] - { v30, v60, v180, v240, v480, v1440 } pre-computed vwap values
 * @param {Object} [crossEmas] - { ema200_1m, ema200_5m } pre-computed cross-TF EMA200 values
 * @param {Object} [htfKlines] - { k30m, k1h, k3h, k4h } raw candle arrays for per-bar confluence
 * @returns {Object} latest signal state
 */
export function calcSignals(candles, tfLabel = '60', htfVwaps = null, crossEmas = null, htfKlines = null) {
  if (!candles || candles.length < 50) return null

  const closes  = candles.map(c => c.close)
  const highs   = candles.map(c => c.high)
  const lows    = candles.map(c => c.low)
  const hlc3    = candles.map(c => (c.high + c.low + c.close) / 3)

  const n = closes.length
  const last = n - 1

  // EMA 200
  const ema200 = ema(closes, 200)

  // BlueWaves on current TF
  const { bw1: bw1Arr, bw2: bw2Arr } = blueWavesVwap(hlc3, 9, 12)

  // RSI-Mod (smoothed stochastic)
  const stochRaw  = stoch(closes, highs, lows, 40)
  const rsiModArr = sma(stochRaw, 2)

  const bw1      = bw1Arr[last]
  const bw2      = bw2Arr[last]
  const bw1Prev  = bw1Arr[last - 1]
  const bw2Prev  = bw2Arr[last - 1]
  const rsiMod   = rsiModArr[last] ?? 50
  const e200     = ema200[last]

  // Crossover / crossunder on last two bars
  const bw1Cross  = bw1Prev < bw2Prev && bw1 >= bw2   // crossover (buy)
  const bw1Cross_ = bw1Prev > bw2Prev && bw1 <= bw2   // crossunder (sell)

  const tf = parseInt(tfLabel)
  const isScalp        = tf < 60
  const isIntermediate = tf >= 60 && tf < 240
  const isSwing        = tf >= 240 && tf <= 791

  // Money Flow — Pine Script: mf = moneyflow(hlc3_custom(), 60)
  // hlc3_custom() = (hlc3 - sma(hlc3,5)) / (0.015 * sma(abs(hlc3 - sma(hlc3,5)), 5))
  // moneyflow(src, 60) = sma(src, 60)  ← plain 60-bar SMA of the normalised hlc3
  // FIX: was using BlueWaves VWAP on HA candles — now uses correct 60-bar SMA per Pine.
  const hlc3m     = sma(hlc3, 5)
  const hlc3f     = sma(hlc3.map((v, i) => hlc3m[i] != null ? Math.abs(v - hlc3m[i]) : 0), 5)
  const hlc3norm  = hlc3.map((v, i) => hlc3f[i] != null && hlc3f[i] !== 0 ? (v - hlc3m[i]) / (0.015 * hlc3f[i]) : 0)
  const mfArr     = sma(hlc3norm, 60)  // moneyflow(hlc3_custom(), 60)
  const mfRatio   = mfArr[last] ?? 0
  const mfPos     = mfRatio > 0
  const mfNeg     = mfRatio < 0

  // Full per-bar money flow array for use in the scan loop
  // (avoids the 5-bar approximation we used before)
  const mfPosArr  = mfArr.map(v => v != null && v > 0)
  const mfNegArr  = mfArr.map(v => v != null && v < 0)

  // Cross-TF EMA values for scalp conditions (Pine lines 229-232)
  // Scalp strong: ema200_1m > ema200_5m AND close > ema200_1m AND close > ema200_5m
  // Scalp weak:   ema200_1m > ema200_5m AND close < ema200_1m AND close > ema200_5m
  const e1m = crossEmas?.ema200_1m ?? null
  const e5m = crossEmas?.ema200_5m ?? null

  // Trend filter — scalp uses cross-TF EMAs, others use single-TF EMA200
  const bullTrend = e1m != null ? (e1m > (e5m ?? e1m) && closes[last] > e1m && closes[last] > (e5m ?? e1m))
                                : closes[last] > e200
  const bearTrend = e1m != null ? (e1m < (e5m ?? e1m) && closes[last] < e1m && closes[last] < (e5m ?? e1m))
                                : closes[last] < e200
  // Weak scalp trend: price between the two EMAs (pulled back but trend still intact)
  const bullTrendWeak = e1m != null ? (e1m > (e5m ?? e1m) && closes[last] < e1m && closes[last] > (e5m ?? e1m))
                                    : closes[last] > e200
  const bearTrendWeak = e1m != null ? (e1m < (e5m ?? e1m) && closes[last] > e1m && closes[last] < (e5m ?? e1m))
                                    : closes[last] < e200

  // Buy / sell raw — mirrors Pine lines 229-250 exactly
  let rawBuy      = false
  let rawSell     = false
  let rawWeakBuy  = false
  let rawWeakSell = false

  if (isScalp) {
    // Pine 229: close > ema200_1m AND close > ema200_5m AND bw1 <= 0
    // Pine 230: close < ema200_1m AND close > ema200_5m AND bw1 <= 0  (weak)
    rawBuy      = rsiMod < 60 && bw1Cross  && bullTrend     && bw1 <= 0
    rawSell     = rsiMod > 60 && bw1Cross_ && bearTrend     && bw1 >= 0
    rawWeakBuy  = rsiMod < 60 && bw1Cross  && bullTrendWeak && bw1 <= 0
    rawWeakSell = rsiMod > 60 && bw1Cross_ && bearTrendWeak && bw1 >= 0
  } else if (isIntermediate) {
    rawBuy      = rsiMod < 60 && bw1Cross  && (closes[last] > e200) && mfPos
    rawSell     = rsiMod > 60 && bw1Cross_ && (closes[last] < e200) && mfNeg
    rawWeakBuy  = rsiMod < 60 && bw1Cross  && (closes[last] > e200) && !mfPos
    rawWeakSell = rsiMod > 60 && bw1Cross_ && (closes[last] < e200) && !mfNeg
  } else if (isSwing) {
    rawBuy      = rsiMod < 60 && bw1Cross  && (closes[last] > e200) && mfPos
    rawSell     = rsiMod > 60 && bw1Cross_ && (closes[last] < e200) && mfNeg
    rawWeakBuy  = rsiMod < 60 && bw1Cross  && (closes[last] > e200) && !mfPos
    rawWeakSell = rsiMod > 60 && bw1Cross_ && (closes[last] < e200) && !mfNeg
  } else {
    rawBuy      = rsiMod < 60 && bw1Cross  && (closes[last] > e200) && mfPos
    rawSell     = rsiMod > 60 && bw1Cross_ && (closes[last] < e200) && mfNeg
    rawWeakBuy  = rsiMod < 60 && bw1Cross  && (closes[last] > e200) && !mfPos
    rawWeakSell = rsiMod > 60 && bw1Cross_ && (closes[last] < e200) && !mfNeg
  }

  // For scalp: weak signals use bullTrendWeak (price between the EMAs)
  const allBuy      = rawBuy
  const allSell     = rawSell
  const allWeakBuy  = rawWeakBuy
  const allWeakSell = rawWeakSell

  // Exit signals
  const sellExit = bw1Cross  && rsiMod <= 50
  const buyExit  = bw1Cross_ && rsiMod >= 50

  // Trend structure — multi-TF VWAP confluence (mirrors Pine Script)
  // Scalp (tf < 60): vwap30 + vwap60 + vwap180 + vwap240 all positive/negative
  // Swing (tf >= 60): vwap180 + vwap240 + vwap480 + vwap1440
  // Falls back to single-TF approximation if htfVwaps not provided
  let bullishStructure = false
  let bearishStructure = false
  if (htfVwaps) {
    const { v30 = 0, v60 = 0, v180 = 0, v240 = 0, v480 = 0, v1440 = 0 } = htfVwaps
    if (isScalp) {
      bullishStructure = v30 > 0 && v60 > 0 && v180 > 0 && v240 > 0
      bearishStructure = v30 < 0 && v60 < 0 && v180 < 0 && v240 < 0
    } else {
      bullishStructure = v180 > 0 && v240 > 0 && v480 > 0 && v1440 > 0
      bearishStructure = v180 < 0 && v240 < 0 && v480 < 0 && v1440 < 0
    }
  } else {
    // Fallback: approximate with single TF vwap
    const vwapVal = blueWavesVwap(closes, 10, 11).vwap[last]
    bullishStructure = vwapVal > 0 && bullTrend
    bearishStructure = vwapVal < 0 && bearTrend
  }
  const vwapVal = htfVwaps?.v60 ?? blueWavesVwap(closes, 10, 11).vwap[last]

  // Sentiment score (−100 to +100)
  let score = 0
  if (bullTrend) score += 30; else score -= 30
  if (bw1 > 0)  score += 20; else score -= 20
  if (mfPos)    score += 20; else score -= 20
  if (rsiMod > 50) score += 15; else score -= 15
  if (vwapVal > 0) score += 15; else score -= 15

  const priceChange = n >= 2
    ? ((closes[last] - closes[last - 1]) / closes[last - 1]) * 100
    : 0

  // ── Last signal: scan FORWARD (oldest → newest) to track position state ────
  // Mirrors the Pine Script's take-profit state machine: a TAKE PROFIT can only
  // fire if there is an active LONG/SHORT position open. This prevents crossovers
  // that meet the exit rsi threshold from being labelled TAKE PROFIT when no
  // position was ever opened.
  let lastSignalLabel = 'NONE'
  let lastDirectional = 'NONE'   // tracks last LONG/SHORT/NEUTRAL LONG/NEUTRAL SHORT (not cleared by TAKE PROFIT)
  let hasActiveLong  = false
  let hasActiveShort = false
  let hasActiveWeakLong  = false
  let hasActiveWeakShort = false
  const recentSignals = []  // last 100 signals with time + label

  const isS = tf < 60
  const isI = tf >= 60 && tf < 240

  // Build per-bar EMA cross arrays for scan loop scalp conditions
  // We only have scalar e1m/e5m (latest values), so for historical bars
  // we approximate the cross direction using the per-bar EMA200 trend.
  // For the latest bars (where e1m/e5m are accurate) this is exact.
  // For older bars we fall back to single-TF EMA200 — same as before.
  // This is the best we can do without storing full 1m/5m history per bar.

  // ── Per-bar scalp confluence arrays (v30/v60/v180/v240 aligned to this TF) ───
  // If htfKlines provided, compute full VWAP arrays and align per bar.
  // Falls back to scalar htfVwaps (same value every bar) if not available.
  let perBarHtfBull = null  // null = no per-bar data, use scalar fallback
  let perBarHtfBear = null
  if (htfKlines && isScalp) {
    const { k30m, k1h, k3h, k4h } = htfKlines
    const vwap30Full  = calcVwapArray(k30m)
    const vwap60Full  = calcVwapArray(k1h)
    const vwap180Full = calcVwapArray(k3h)
    const vwap240Full = calcVwapArray(k4h)
    // Align each HTF VWAP to the current TF bars
    const a30  = alignToHTF(k30m,  vwap30Full,  candles)
    const a60  = alignToHTF(k1h,   vwap60Full,  candles)
    const a180 = alignToHTF(k3h,   vwap180Full, candles)
    const a240 = alignToHTF(k4h,   vwap240Full, candles)
    perBarHtfBull = candles.map((_, i) =>
      a30[i] != null && a60[i] != null && a180[i] != null && a240[i] != null &&
      a30[i] > 0 && a60[i] > 0 && a180[i] > 0 && a240[i] > 0
    )
    perBarHtfBear = candles.map((_, i) =>
      a30[i] != null && a60[i] != null && a180[i] != null && a240[i] != null &&
      a30[i] < 0 && a60[i] < 0 && a180[i] < 0 && a240[i] < 0
    )
  }

  // Start as far back as possible for maximum signal history
  // Need i >= 1 so we can reference i-1 for crossover detection
  const scanStart = Math.max(1, 60)  // need 60 bars for MF to stabilise
  for (let i = scanStart; i <= last; i++) {
    const b1 = bw1Arr[i],   b2 = bw2Arr[i]
    const b1p = bw1Arr[i-1], b2p = bw2Arr[i-1]
    const rsi = rsiModArr[i] ?? 50
    const cross  = b1p < b2p && b1 >= b2   // crossover  (potential buy / sell exit)
    const cross_ = b1p > b2p && b1 <= b2   // crossunder (potential sell / buy exit)

    // ── EMA cross check — Pine lines 138-139 ──────────────────────────────
    // bullCross = crossover(ema200_1m, ema200_5m) — cancels all active positions
    // We detect this by watching the per-bar EMA200 trend direction flip.
    // (We use ema200[i] vs ema200[i-1] as a single-TF proxy for the cross)
    // For the most-recent bar we use the real e1m/e5m cross if available.
    const isLastBar   = i === last
    const emaBullNow  = isLastBar && e1m != null ? (e1m > (e5m ?? e1m)) : (closes[i]   > ema200[i])
    const emaBullPrev = isLastBar && e1m != null ? (e1m > (e5m ?? e1m)) : (closes[i-1] > ema200[i-1])
    const emaCrossUp   = !emaBullPrev && emaBullNow   // bullCross
    const emaCrossDown =  emaBullPrev && !emaBullNow  // bearCross

    // Pine line 421-425: bullCross or bearCross cancels ALL active positions
    if (emaCrossUp || emaCrossDown) {
      hasActiveLong = false; hasActiveShort = false
      hasActiveWeakLong = false; hasActiveWeakShort = false
    }

    if (!cross && !cross_) continue

    // Per-bar money flow from the real 60-bar SMA array (fix #3)
    const mfP = mfPosArr[i]
    const mfN = mfNegArr[i]

    // Per-bar scalp trend conditions using the single-TF EMA200 as proxy
    // (for the last bar we use real cross-TF values computed above)
    const barClose = closes[i]
    const barE200  = ema200[i]
    let barBull, barBear, barBullWeak, barBearWeak
    if (isLastBar && e1m != null && e5m != null) {
      barBull     = e1m > e5m && barClose > e1m && barClose > e5m
      barBear     = e1m < e5m && barClose < e1m && barClose < e5m
      barBullWeak = e1m > e5m && barClose < e1m && barClose > e5m
      barBearWeak = e1m < e5m && barClose > e1m && barClose < e5m
    } else {
      // Historical bars: use single-TF EMA200 (best available approximation)
      barBull     = barClose > barE200
      barBear     = barClose < barE200
      barBullWeak = false  // can't determine "between two EMAs" without historical cross-TF data
      barBearWeak = false
    }

    // Strong signals — mirrors Pine lines 229-244 exactly for the last bar,
    // and uses single-TF approximation for historical bars
    let bRaw, sRaw, bWeak, sWeak
    if (isS) {
      bRaw  = rsi < 60 && cross  && barBull     && b1 <= 0
      sRaw  = rsi > 60 && cross_ && barBear     && b1 >= 0
      bWeak = rsi < 60 && cross  && barBullWeak && b1 <= 0
      sWeak = rsi > 60 && cross_ && barBearWeak && b1 >= 0
    } else if (isI) {
      bRaw  = rsi < 60 && cross  && barBull && mfP
      sRaw  = rsi > 60 && cross_ && barBear && mfN
      bWeak = rsi < 60 && cross  && barBull && !mfP
      sWeak = rsi > 60 && cross_ && barBear && !mfN
    } else {
      bRaw  = rsi < 60 && cross  && barBull && mfP
      sRaw  = rsi > 60 && cross_ && barBear && mfN
      bWeak = rsi < 60 && cross  && barBull && !mfP
      sWeak = rsi > 60 && cross_ && barBear && !mfN
    }

    let sigLabel = null
    let sigStrength = null  // 'strong' or 'weak'
    if (bRaw) {
      sigLabel = 'LONG'; sigStrength = 'strong'
      lastSignalLabel = 'LONG'
      lastDirectional = 'LONG'
      hasActiveLong = true;  hasActiveShort = false
      hasActiveWeakLong = false; hasActiveWeakShort = false
    } else if (sRaw) {
      sigLabel = 'SHORT'; sigStrength = 'strong'
      lastSignalLabel = 'SHORT'
      lastDirectional = 'SHORT'
      hasActiveShort = true; hasActiveLong = false
      hasActiveWeakLong = false; hasActiveWeakShort = false
    } else if (bWeak) {
      sigLabel = 'LONG'; sigStrength = 'weak'
      lastSignalLabel = 'LONG'
      lastDirectional = 'LONG'
      hasActiveWeakLong = true; hasActiveWeakShort = false
      hasActiveLong = false; hasActiveShort = false
    } else if (sWeak) {
      sigLabel = 'SHORT'; sigStrength = 'weak'
      lastSignalLabel = 'SHORT'
      lastDirectional = 'SHORT'
      hasActiveWeakShort = true; hasActiveWeakLong = false
      hasActiveLong = false; hasActiveShort = false
    } else if (cross && rsi <= 50 && (hasActiveShort || hasActiveWeakShort)) {
      sigLabel = 'TAKE PROFIT'
      lastSignalLabel = 'TAKE PROFIT'
      hasActiveShort = false; hasActiveWeakShort = false
    } else if (cross_ && rsi >= 50 && (hasActiveLong || hasActiveWeakLong)) {
      sigLabel = 'TAKE PROFIT'
      lastSignalLabel = 'TAKE PROFIT'
      hasActiveLong = false; hasActiveWeakLong = false
    }

    if (sigLabel) {
      // Per-bar confluence: true when all 4 HTF VWAPs agree
      let htfBull, htfBear
      if (perBarHtfBull !== null) {
        htfBull = perBarHtfBull[i]
        htfBear = perBarHtfBear[i]
      } else if (htfVwaps) {
        const { v30 = 0, v60 = 0, v180 = 0, v240 = 0 } = htfVwaps
        htfBull = v30 > 0 && v60 > 0 && v180 > 0 && v240 > 0
        htfBear = v30 < 0 && v60 < 0 && v180 < 0 && v240 < 0
      } else {
        htfBull = false; htfBear = false
      }
      // trendGreen/trendRed = per-bar candle color proxy (barBull/barBear)
      recentSignals.push({ label: sigLabel, time: candles[i].time, price: closes[i], high: highs[i], low: lows[i], bull: barBull, bear: barBear, strength: sigStrength, htfBull, htfBear, trendGreen: barBull, trendRed: barBear })
    }
  }

  // Keep only the last 500 signals, newest first
  recentSignals.splice(0, Math.max(0, recentSignals.length - 500))
  recentSignals.reverse()

  // Rocket regime — mirrors Pine Script's persistent `var int regime`.
  // Scans bar-by-bar: lfgBull flips regime to 1, lfgBear flips to -1.
  // Regime persists until the opposite condition fires (just like Pine).
  // Uses per-bar BlueWaves VWAP + EMA200 cross from crossEmas.
  let rocketRegime = 0  // 0 = none, 1 = bull, -1 = bear
  if (htfVwaps && crossEmas && crossEmas.ema200_1m != null && crossEmas.ema200_5m != null) {
    const { v30 = 0, v60 = 0, v180 = 0, v240 = 0, v480 = 0, v1440 = 0 } = htfVwaps
    const e1m = crossEmas.ema200_1m
    const e5m = crossEmas.ema200_5m

    // Scan the last N bars to build persistent regime state
    const regimeStart = Math.max(0, last - 199)
    for (let i = regimeStart; i <= last; i++) {
      const c = closes[i]
      const bullTrends_ = e1m > e5m && c >= e1m
      const bearTrends_ = e1m < e5m && c <= e1m
      const bullSwings = v180 > 0 && v240 > 0 && v480 > 0 && v1440 > 0
      const bullScalps = v30 > 0 && v60 > 0 && v180 > 0 && v240 > 0
      const bearSwings = v180 < 0 && v240 < 0 && v480 < 0 && v1440 < 0
      const bearScalps = v30 < 0 && v60 < 0 && v180 < 0 && v240 < 0
      const lfgBull = bullSwings && bullTrends_ && bullScalps
      const lfgBear = bearSwings && bearTrends_ && bearScalps
      if (lfgBull && rocketRegime !== 1) rocketRegime = 1
      else if (lfgBear && rocketRegime !== -1) rocketRegime = -1
    }
  }

  // Current Trend — mirrors Pine Script's bgcolor(trendColor):
  // bullishCond = (trendState == 1 and trendConfirmed)  → green bg
  // bearishCond = (trendState == -1 and trendConfirmed) → red bg
  const trendBullish = bullishStructure
  const trendBearish = bearishStructure

  // Candle color — mirrors Pine Script's barcolor(candleColor):
  // Pine uses `var color candleColor` which persists across bars.
  // Strict: green when ema200_1m > ema200_5m AND close >= ema200_1m
  //         red  when ema200_1m < ema200_5m AND close <= ema200_1m
  // When neither strict condition is met, Pine keeps the previous bar's color.
  // We approximate persistence by falling back to the EMA cross direction.
  let candleGreen = null
  if (crossEmas && crossEmas.ema200_1m != null && crossEmas.ema200_5m != null) {
    const e1m = crossEmas.ema200_1m
    const e5m = crossEmas.ema200_5m
    const c   = closes[last]
    if (e1m > e5m && c >= e1m) candleGreen = true
    else if (e1m < e5m && c <= e1m) candleGreen = false
    else candleGreen = e1m > e5m  // fallback: use EMA cross direction
  } else {
    candleGreen = closes[last] > e200
  }

  return {
    symbol:    '',
    price:     closes[last],
    ema200:    e200,
    bw1, bw2,
    rsiMod,
    mfPos,
    mfRatio,
    vwapVal,
    bullTrend, bearTrend,
    allBuy, allSell, allWeakBuy, allWeakSell,
    sellExit, buyExit,
    bullishStructure, bearishStructure,
    trendBullish, trendBearish,
    candleGreen,
    rocketRegime,
    lastSignalLabel,
    lastDirectional,
    recentSignals,
    score,
    priceChange,
    htfVwaps: htfVwaps ?? null,
    trendLabel: bullTrend ? 'BULLISH' : bearTrend ? 'BEARISH' : 'NEUTRAL',
    signal:     allBuy ? 'LONG' : allSell ? 'SHORT' : bullishStructure ? 'BULL STRUCTURE' : bearishStructure ? 'BEAR STRUCTURE' : 'NEUTRAL',
    sparkline:  closes.slice(-30),
  }
}

/**
 * Compute how long the current trend (candleGreen) has been in its current state.
 * Scans 1m candles backward from the latest bar to find where the EMA-based
 * candle color last flipped. Returns duration in milliseconds.
 *
 * @param {Array} klines1m - 1-minute candles (oldest→newest)
 * @param {Array} klines5m - 5-minute candles (oldest→newest)
 * @returns {number|null} duration in ms, or null if not computable
 */
export function calcTrendDuration(klines1m, klines5m) {
  if (!klines1m || klines1m.length < 210 || !klines5m || klines5m.length < 210) return null

  const closes1m = klines1m.map(c => c.close)
  const closes5m = klines5m.map(c => c.close)
  const ema1mArr = ema(closes1m, 200)
  const ema5mArr = ema(closes5m, 200)

  // Build aligned ema5m values for each 1m bar
  // For each 1m bar, find the last 5m EMA value at or before that time
  const aligned5m = []
  let idx5 = 0
  for (let i = 0; i < klines1m.length; i++) {
    const t = klines1m[i].time
    while (idx5 < klines5m.length - 1 && klines5m[idx5 + 1].time <= t) idx5++
    aligned5m.push(ema5mArr[idx5] ?? ema5mArr[0])
  }

  // Determine candle color for each 1m bar
  const n = klines1m.length
  const colors = []
  for (let i = 0; i < n; i++) {
    const e1 = ema1mArr[i]
    const e5 = aligned5m[i]
    const c  = closes1m[i]
    if (e1 > e5 && c >= e1) colors.push(true)       // green
    else if (e1 < e5 && c <= e1) colors.push(false)  // red
    else colors.push(e1 > e5)                         // fallback
  }

  const currentColor = colors[n - 1]
  // Scan backward to find where color changed
  let changeIdx = 0
  for (let i = n - 2; i >= 0; i--) {
    if (colors[i] !== currentColor) {
      changeIdx = i + 1
      break
    }
  }

  // Duration = time from changeIdx bar to last bar
  const startTime = klines1m[changeIdx].time
  const endTime   = klines1m[n - 1].time
  return endTime - startTime
}

/**
 * Compute how long price has been above or below the 1m EMA200.
 * Returns { above: boolean, durationMs: number } or null.
 */
export function calcPriceActionDuration(klines1m) {
  if (!klines1m || klines1m.length < 210) return null

  const closes = klines1m.map(c => c.close)
  const ema200Arr = ema(closes, 200)
  const n = closes.length

  const currentAbove = closes[n - 1] > ema200Arr[n - 1]

  let changeIdx = 0
  for (let i = n - 2; i >= 0; i--) {
    const above = closes[i] > ema200Arr[i]
    if (above !== currentAbove) {
      changeIdx = i + 1
      break
    }
  }

  const startTime = klines1m[changeIdx].time
  const endTime   = klines1m[n - 1].time
  return { above: currentAbove, durationMs: endTime - startTime }
}

/**
 * Trend-Gated Signal Strategy — combines the best of both:
 *
 *  The trend strategy (EMA color flip) gives great win rates but holds through
 *  the entire trend — no intra-trend profit taking.
 *  The signal strategy takes BW1 crossover entries but can chop in sideways markets.
 *
 *  This hybrid:
 *  - Uses the EMA candle color (same as trend tab) as a hard directional GATE
 *    → only take LONGs while trend is green, only take SHORTs while trend is red
 *  - Enters on BW1 crossover signals within the active trend (better timing than flip entry)
 *  - Exits on BW1 crossunder TP — OR on trend color flip (whichever comes first)
 *    → trend flip is a hard stop: if trend flips against you, close immediately
 *  - DCA: up to MAX_DCAS additional entries (avg down for LONG, avg up for SHORT)
 *  - Capital split into SIM_SLICES equal portions
 *
 * @param {Array} klines5m - 5m candles oldest→newest
 * @param {Array} klines1m - 1m candles oldest→newest (for candle color)
 * @returns {Object} stats compatible with calcSignalStats output
 */
export function calcTrendGatedSignals(klines5m, klines1m) {
  if (!klines5m || klines5m.length < 210) {
    return { trades: [], wins: 0, losses: 0, open: 0, winRate: null, total: 0, longWins: 0, longLosses: 0, shortWins: 0, shortLosses: 0, avgWin: null, avgLoss: null }
  }

  const candles  = klines5m
  const closes   = candles.map(c => c.close)
  const highs    = candles.map(c => c.high)
  const lows     = candles.map(c => c.low)
  const hlc3     = candles.map(c => (c.high + c.low + c.close) / 3)
  const n        = candles.length
  const ema5mArr = ema(closes, 200)

  // ── Candle color array (same logic as calcTrendChangeTrades) ─────────────────
  let colors
  if (klines1m && klines1m.length >= 210) {
    const closes1m = klines1m.map(c => c.close)
    const ema1mArr = ema(closes1m, 200)
    const aligned1m = []
    let idx1 = 0
    for (let i = 0; i < candles.length; i++) {
      const t = candles[i].time
      while (idx1 < klines1m.length - 1 && klines1m[idx1 + 1].time <= t) idx1++
      aligned1m.push(ema1mArr[idx1] ?? ema1mArr[0])
    }
    colors = candles.map((c, i) => {
      const e1 = aligned1m[i], e5 = ema5mArr[i], cl = c.close
      if (e1 > e5 && cl >= e1) return true
      if (e1 < e5 && cl <= e1) return false
      return e1 > e5
    })
  } else {
    colors = candles.map((c, i) => c.close >= ema5mArr[i])
  }

  // ── BW1/BW2 and RSI-Mod (same as calcSignals scan loop) ──────────────────────
  const { bw1: bw1Arr, bw2: bw2Arr } = blueWavesVwap(hlc3, 9, 12)
  const stochRaw  = stoch(closes, highs, lows, 40)
  const rsiModArr = sma(stochRaw, 2)

  // ── Scan bar by bar ───────────────────────────────────────────────────────────
  const MAX_DCAS_TG = 2
  const trades   = []
  let openTrade  = null  // { type, entry, time, adds }

  function closeTrade(exitPrice, exitTime, exitReason) {
    if (!openTrade) return
    const pctChange = openTrade.type === 'LONG'
      ? ((exitPrice - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - exitPrice) / openTrade.entry) * 100
    const result = pctChange > 0 ? 'win' : 'loss'
    trades.push({ ...openTrade, exit: exitPrice, exitTime, pctChange, result, exitReason })
    openTrade = null
  }

  const scanStart = Math.max(1, 60)
  for (let i = scanStart; i < n; i++) {
    const trendGreen = colors[i]
    const trendPrev  = colors[i - 1]
    const price      = closes[i]
    const time       = candles[i].time

    const b1 = bw1Arr[i], b2 = bw2Arr[i]
    const b1p = bw1Arr[i-1], b2p = bw2Arr[i-1]
    const rsi = rsiModArr[i] ?? 50

    const crossover  = b1p < b2p && b1 >= b2   // BW1 crossed above BW2 (buy signal)
    const crossunder = b1p > b2p && b1 <= b2   // BW1 crossed below BW2 (sell/tp signal)

    const flippedRed   = trendPrev === true  && trendGreen === false
    const flippedGreen = trendPrev === false && trendGreen === true

    // ── Step 1: Trend flip — hard stop on open trade ──────────────────────────
    if (openTrade) {
      if (openTrade.type === 'LONG' && flippedRed) {
        closeTrade(price, time, 'trend_flip')
      } else if (openTrade.type === 'SHORT' && flippedGreen) {
        closeTrade(price, time, 'trend_flip')
      }
    }

    // ── Step 2: TP exit on BW1 crossunder/crossover ───────────────────────────
    if (openTrade) {
      if (openTrade.type === 'LONG'  && crossunder && rsi >= 50) {
        closeTrade(price, time, 'tp')
      } else if (openTrade.type === 'SHORT' && crossover && rsi <= 50) {
        closeTrade(price, time, 'tp')
      }
    }

    // ── Step 3: New entry or DCA ──────────────────────────────────────────────
    // LONG: only when trend is green AND BW1 crossover AND rsi < 60 AND b1 <= 0
    if (trendGreen && crossover && rsi < 60 && b1 <= 0) {
      if (!openTrade) {
        openTrade = { type: 'LONG', entry: price, time, adds: 1 }
      } else if (openTrade.type === 'LONG') {
        // DCA: average down if price is lower
        if (price < openTrade.entry && openTrade.adds < 1 + MAX_DCAS_TG) {
          const newAdds = openTrade.adds + 1
          openTrade.entry = (openTrade.entry * openTrade.adds + price) / newAdds
          openTrade.adds = newAdds
        }
      }
    }
    // SHORT: only when trend is red AND BW1 crossunder AND rsi > 60 AND b1 >= 0
    if (!trendGreen && crossunder && rsi > 60 && b1 >= 0) {
      if (!openTrade) {
        openTrade = { type: 'SHORT', entry: price, time, adds: 1 }
      } else if (openTrade.type === 'SHORT') {
        // DCA: average up if price is higher
        if (price > openTrade.entry && openTrade.adds < 1 + MAX_DCAS_TG) {
          const newAdds = openTrade.adds + 1
          openTrade.entry = (openTrade.entry * openTrade.adds + price) / newAdds
          openTrade.adds = newAdds
        }
      }
    }
  }

  // Mark any still-open trade at last bar
  if (openTrade) {
    const lastBar = candles[n - 1]
    const exitPrice = lastBar.close
    const pctChange = openTrade.type === 'LONG'
      ? ((exitPrice - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - exitPrice) / openTrade.entry) * 100
    trades.push({ ...openTrade, exit: exitPrice, exitTime: lastBar.time, pctChange, result: 'open', exitReason: 'open' })
  }

  // ── Stats ─────────────────────────────────────────────────────────────────────
  const closed    = trades.filter(t => t.result !== 'open')
  const wins      = closed.filter(t => t.result === 'win').length
  const losses    = closed.filter(t => t.result === 'loss').length
  const openCt    = trades.filter(t => t.result === 'open').length
  const longT     = closed.filter(t => t.type === 'LONG')
  const shortT    = closed.filter(t => t.type === 'SHORT')
  const longWins  = longT.filter(t => t.result === 'win').length
  const longLosses = longT.filter(t => t.result === 'loss').length
  const shortWins  = shortT.filter(t => t.result === 'win').length
  const shortLosses = shortT.filter(t => t.result === 'loss').length
  const winRate   = closed.length > 0 ? Math.round((wins / closed.length) * 100) : null
  const avgWin    = wins   > 0 ? closed.filter(t => t.result === 'win').reduce((a, b)  => a + Math.abs(b.pctChange ?? 0), 0) / wins   : null
  const avgLoss   = losses > 0 ? closed.filter(t => t.result === 'loss').reduce((a, b) => a + Math.abs(b.pctChange ?? 0), 0) / losses : null

  return {
    wins, losses, open: openCt, winRate, total: closed.length,
    longWins, longLosses, shortWins, shortLosses, avgWin, avgLoss,
    trades: [...trades].reverse(),  // newest first for display
  }
}

/**
 * Pair LONG/SHORT entries with their exits and determine win/loss.
 *
 * Mirrors the Pine Script's signal + trade management logic:
 *
 *  ENTRY:
 *  - LONG on strong `allBuy` signal (already includes trend green filter via `isBullishTrend`)
 *  - SHORT on strong `allSell` signal (already includes trend red filter via `isBearishTrend`)
 *  - The signal's `bull`/`trendGreen` flag already encodes trend direction —
 *    no separate HTF confluence gate is applied to entries.
 *  - Weak signals are used for DCA only (lower price for LONG, higher for SHORT)
 *
 *  EXIT:
 *  - TAKE PROFIT signal (`buyExit`/`sellExit`) closes the trade
 *  - A reversal signal (LONG while SHORT open, or SHORT while LONG open) closes + reverses
 *  - No force-close on HTF flip alone (Pine doesn't do this — only bullCross/bearCross cancels)
 *
 *  DCA:
 *  - Max MAX_DCAS additional entries per trade (3 total = initial + 2 DCAs)
 *  - LONG DCA: adds at LOWER price (averaging down)
 *  - SHORT DCA: adds at HIGHER price (averaging up)
 *
 * @param {Array} recentSignals - newest-first array of { label, price, time, bull, bear, strength }
 * @returns {Object} stats object
 */
const MAX_DCAS = 2  // Max DCA additions per trade (adds caps at 1 + MAX_DCAS = 3)
const SIGNAL_LEVERAGE = 10
const SIGNAL_LIQ_PCT  = (1 / SIGNAL_LEVERAGE) * 0.9  // ~9% adverse move = liquidation at 10x

export function calcSignalStats(recentSignals, { slPct = null, tpPct = null, leverage = 10, candles = null } = {}) {
  if (!recentSignals || recentSignals.length === 0) {
    return { wins: 0, losses: 0, open: 0, winRate: null, trades: [], longWins: 0, longLosses: 0, shortWins: 0, shortLosses: 0 }
  }

  // Reverse to chronological order (oldest first) for sequential pairing
  const ordered = [...recentSignals].reverse()

  // Build a sorted candle lookup for between-signal SL/TP scanning.
  // candlesSorted: all candles oldest→newest, used to check SL/TP on every bar between signals.
  const candlesSorted = candles && candles.length > 0
    ? [...candles].sort((a, b) => a.time - b.time)
    : null

  // Check SL/TP on every candle between prevTime (exclusive) and upToTime (inclusive).
  // Returns { hit: true, price, time, reason } or null if nothing hit.
  function scanBetween(trade, prevTime, upToTime) {
    if (!candlesSorted || !trade) return null
    const entry = trade.entry
    const slRaw = (slPct != null && slPct > 0) ? slPct / leverage : null
    const tpRaw = (tpPct != null && tpPct > 0) ? tpPct / leverage : null
    const slPrice = slRaw != null ? (trade.type === 'LONG' ? entry * (1 - slRaw / 100) : entry * (1 + slRaw / 100)) : null
    const tpPrice = tpRaw != null ? (trade.type === 'LONG' ? entry * (1 + tpRaw / 100) : entry * (1 - tpRaw / 100)) : null
    const liqPrice = trade.type === 'LONG' ? entry * (1 - SIGNAL_LIQ_PCT) : entry * (1 + SIGNAL_LIQ_PCT)

    for (const c of candlesSorted) {
      if (c.time <= prevTime) continue
      if (c.time > upToTime) break
      if (c.high == null || c.low == null) continue

      // SL check
      if (slPrice != null) {
        const hit = trade.type === 'LONG' ? c.low <= slPrice : c.high >= slPrice
        if (hit) {
          const pct = trade.type === 'LONG' ? ((slPrice - entry) / entry) * 100 : ((entry - slPrice) / entry) * 100
          return { price: slPrice, time: c.time, pct, reason: 'sl', slHit: true }
        }
      }
      // TP check
      if (tpPrice != null) {
        const hit = trade.type === 'LONG' ? c.high >= tpPrice : c.low <= tpPrice
        if (hit) {
          const pct = trade.type === 'LONG' ? ((tpPrice - entry) / entry) * 100 : ((entry - tpPrice) / entry) * 100
          return { price: tpPrice, time: c.time, pct, reason: 'tp', tpHit: true }
        }
      }
      // Liquidation check
      const liqHit = trade.type === 'LONG' ? c.low <= liqPrice : c.high >= liqPrice
      if (liqHit) {
        return { price: liqPrice, time: c.time, pct: -100, reason: 'liquidated', liquidated: true }
      }
    }
    return null
  }

  const trades = []
  let openTrade = null  // { type, entry (avg), time, adds }
  let lastSigTime = -Infinity  // tracks previous signal time for between-signal scanning

  function closeTrade(exitPrice, exitTime, exitReason) {
    if (!openTrade) return
    const result = openTrade.type === 'LONG'
      ? (exitPrice > openTrade.entry ? 'win' : 'loss')
      : (exitPrice < openTrade.entry ? 'win' : 'loss')
    const pctChange = openTrade.type === 'LONG'
      ? ((exitPrice - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - exitPrice) / openTrade.entry) * 100
    trades.push({ ...openTrade, exit: exitPrice, exitTime, result, pctChange, exitReason })
    openTrade = null
  }

  for (const sig of ordered) {
    // ── Scan candles BETWEEN previous signal and this one for SL/TP hits ─────
    if (openTrade) {
      const hit = scanBetween(openTrade, lastSigTime, sig.time - 1)
      if (hit) {
        const result = hit.reason === 'tp' ? 'win' : 'loss'
        trades.push({ ...openTrade, exit: hit.price, exitTime: hit.time, result, pctChange: hit.pct, exitReason: hit.reason, slHit: hit.slHit, tpHit: hit.tpHit, liquidated: hit.liquidated })
        openTrade = null
      }
    }

    // ── Intra-bar SL / TP / liquidation check on the signal bar itself ────────
    if (openTrade && sig.high != null && sig.low != null) {
      const entry = openTrade.entry

      // SL check — SL% is account loss %. Raw price move = slPct / leverage.
      if (slPct != null && slPct > 0) {
        const slRaw = slPct / leverage
        const slPrice = openTrade.type === 'LONG'
          ? entry * (1 - slRaw / 100)
          : entry * (1 + slRaw / 100)
        const slHit = openTrade.type === 'LONG'
          ? sig.low <= slPrice
          : sig.high >= slPrice
        if (slHit) {
          const pctChange = openTrade.type === 'LONG'
            ? ((slPrice - entry) / entry) * 100
            : ((entry - slPrice) / entry) * 100
          trades.push({ ...openTrade, exit: slPrice, exitTime: sig.time, result: 'loss', pctChange, exitReason: 'sl', slHit: true })
          openTrade = null
          lastSigTime = sig.time
          continue
        }
      }

      // TP check — tpPct is account gain %, raw move = tpPct / leverage
      if (tpPct != null && tpPct > 0) {
        const tpRaw = tpPct / leverage
        const tpPrice = openTrade.type === 'LONG'
          ? entry * (1 + tpRaw / 100)
          : entry * (1 - tpRaw / 100)
        const tpHit = openTrade.type === 'LONG'
          ? sig.high >= tpPrice
          : sig.low <= tpPrice
        if (tpHit) {
          const pctChange = openTrade.type === 'LONG'
            ? ((tpPrice - entry) / entry) * 100
            : ((entry - tpPrice) / entry) * 100
          trades.push({ ...openTrade, exit: tpPrice, exitTime: sig.time, result: 'win', pctChange, exitReason: 'tp', tpHit: true })
          openTrade = null
          lastSigTime = sig.time
          continue
        }
      }

      // Liquidation check (fallback if no SL set)
      const liqPrice = openTrade.type === 'LONG'
        ? entry * (1 - SIGNAL_LIQ_PCT)
        : entry * (1 + SIGNAL_LIQ_PCT)
      const liquidated = openTrade.type === 'LONG'
        ? sig.low <= liqPrice
        : sig.high >= liqPrice
      if (liquidated) {
        trades.push({ ...openTrade, exit: liqPrice, exitTime: sig.time, result: 'loss', pctChange: -100, exitReason: 'liquidated', liquidated: true })
        openTrade = null
        // Fall through — the signal on this bar can still open a new trade below
      }
    }

    lastSigTime = sig.time
    const isStrong = sig.strength === 'strong'
    const isWeak   = sig.strength === 'weak'

    // The signal already encodes whether trend is aligned:
    //   sig.bull (trendGreen) = ema200_1m > ema200_5m AND close > ema200_1m (from Pine's isBullishTrend)
    //   sig.bear (trendRed)   = ema200_1m < ema200_5m AND close < ema200_1m
    // `allBuy` in Pine = scalpBuy AND isBullishTrend — trend filter is baked in.
    // We trust the signal labels: LONG only fires when trend is green, SHORT when red.
    // No additional dual-condition gate needed here.

    if (sig.label === 'LONG') {
      // Only enter if trend is green (already encoded in signal, but double-check bull flag)
      const trendOk = sig.bull ?? sig.trendGreen ?? true  // true = no flag = trust signal
      if (!trendOk) continue

      if (openTrade && openTrade.type === 'LONG') {
        // DCA: average down on lower price (max 2 DCAs = 3 total entries)
        if (sig.price < openTrade.entry && openTrade.adds < 1 + MAX_DCAS) {
          const newAdds = openTrade.adds + 1
          openTrade.entry = (openTrade.entry * openTrade.adds + sig.price) / newAdds
          openTrade.adds = newAdds
        }
        // Weak signals also DCA even if strong already open
        continue
      }

      if (openTrade && openTrade.type === 'SHORT') {
        // Reversal: strong LONG signal closes SHORT and opens LONG
        if (isWeak) continue  // weak signal doesn't reverse
        closeTrade(sig.price, sig.time, 'reversal')
      }

      // Only open new position on strong signal
      if (isStrong && !openTrade) {
        openTrade = { type: 'LONG', entry: sig.price, time: sig.time, adds: 1 }
      }
    } else if (sig.label === 'SHORT') {
      // Only enter if trend is red (already encoded in signal, but double-check bear flag)
      const trendOk = sig.bear ?? sig.trendRed ?? true  // true = no flag = trust signal
      if (!trendOk) continue

      if (openTrade && openTrade.type === 'SHORT') {
        // DCA: average up on higher price (max 2 DCAs = 3 total entries)
        if (sig.price > openTrade.entry && openTrade.adds < 1 + MAX_DCAS) {
          const newAdds = openTrade.adds + 1
          openTrade.entry = (openTrade.entry * openTrade.adds + sig.price) / newAdds
          openTrade.adds = newAdds
        }
        continue
      }

      if (openTrade && openTrade.type === 'LONG') {
        // Reversal: strong SHORT signal closes LONG and opens SHORT
        if (isWeak) continue  // weak signal doesn't reverse
        closeTrade(sig.price, sig.time, 'reversal')
      }

      // Only open new position on strong signal
      if (isStrong && !openTrade) {
        openTrade = { type: 'SHORT', entry: sig.price, time: sig.time, adds: 1 }
      }
    } else if (sig.label === 'TAKE PROFIT' && openTrade) {
      closeTrade(sig.price, sig.time, 'tp')
    }
  }

  // Scan candles AFTER the last signal for SL/TP hits on the currently open trade
  if (openTrade && candlesSorted) {
    const lastCandle = candlesSorted[candlesSorted.length - 1]
    const hit = lastCandle ? scanBetween(openTrade, lastSigTime, lastCandle.time) : null
    if (hit) {
      const result = hit.reason === 'tp' ? 'win' : 'loss'
      trades.push({ ...openTrade, exit: hit.price, exitTime: hit.time, result, pctChange: hit.pct, exitReason: hit.reason, slHit: hit.slHit, tpHit: hit.tpHit, liquidated: hit.liquidated })
      openTrade = null
    }
  }

  // Any remaining open trade
  if (openTrade) {
    trades.push({ ...openTrade, exit: null, exitTime: null, result: 'open' })
  }

  const closed = trades.filter(t => t.result !== 'open')
  const wins   = closed.filter(t => t.result === 'win').length
  const losses = closed.filter(t => t.result === 'loss').length
  const open   = trades.filter(t => t.result === 'open').length
  const longTrades  = closed.filter(t => t.type === 'LONG')
  const shortTrades = closed.filter(t => t.type === 'SHORT')
  const longWins    = longTrades.filter(t => t.result === 'win').length
  const longLosses  = longTrades.filter(t => t.result === 'loss').length
  const shortWins   = shortTrades.filter(t => t.result === 'win').length
  const shortLosses = shortTrades.filter(t => t.result === 'loss').length
  const winRate = closed.length > 0 ? Math.round((wins / closed.length) * 100) : null
  const avgWin  = closed.filter(t => t.result === 'win').reduce((a, b) => a + (b.pctChange ?? 0), 0) / (wins || 1)
  const avgLoss = closed.filter(t => t.result === 'loss').reduce((a, b) => a + Math.abs(b.pctChange ?? 0), 0) / (losses || 1)

  // Return newest-first for display
  return {
    wins, losses, open, winRate,
    longWins, longLosses, shortWins, shortLosses,
    avgWin: wins > 0 ? avgWin : null,
    avgLoss: losses > 0 ? avgLoss : null,
    trades: [...trades].reverse(),  // newest first for display
    total: closed.length,
  }
}

/**
 * Kite VWAP Strategy — replaces the old "Trend Change" strategy.
 *
 * Pine Script logic:
 * - Computes blueWaves_kite(close, 10, 11) VWAP (= bw1 - bw2) on 4 timeframes:
 *   30m, 60m (1h), 180m (3h), 240m (4h)
 * - Bullish condition: all 4 VWAPs > 0 (confirmed on previous candle via `candles=1` lookback)
 * - Bearish condition: all 4 VWAPs < 0 (confirmed on previous candle)
 * - LONG entry: bullishCond turns true (was false on prev bar)
 * - SHORT entry: bearishCond turns true (was false on prev bar)
 * - Entries are reversals: LONG closes any SHORT, SHORT closes any LONG
 *
 * For the simulation we run on 5m candles and align each HTF VWAP array
 * to the 5m bars (last HTF value at or before each 5m bar's time).
 *
 * @param {Array} klines5m  - 5-minute candles oldest→newest (base chart)
 * @param {Array} klines30m - 30-minute candles oldest→newest
 * @param {Array} klines1h  - 1-hour candles oldest→newest
 * @param {Array} klines3h  - 3-hour candles oldest→newest
 * @param {Array} klines4h  - 4-hour candles oldest→newest
 * @returns {Array} trades array [{ type, entry, exit, time, exitTime, pctChange, result, durationMs }]
 */
export function calcKiteVwapTrades(klines5m, klines30m, klines1h, klines3h, klines4h, { slPct = null, tpPct = null, leverage = 1 } = {}) {
  if (!klines1h || klines1h.length < 20) return []

  const TAKER_FEE = 0.055 / 100  // Bybit taker fee per side
  const feePct = TAKER_FEE * 2 * leverage * 100  // total fee cost as % of position

  const VWAP1 = 10
  const VWAP2 = 11

  // Drop the last (forming) bar from every timeframe
  const k1h  = klines1h.length  > 1 ? klines1h.slice(0, -1)  : klines1h
  const k3h  = klines3h  && klines3h.length  > 1 ? klines3h.slice(0, -1)  : klines3h
  const k4h  = klines4h  && klines4h.length  > 1 ? klines4h.slice(0, -1)  : klines4h

  // Compute VWAP arrays on each TF's native candles
  const computeVwapArr = (kl) => {
    if (!kl || kl.length < 15) return null
    const closes = kl.map(c => c.close)
    return blueWavesKite(closes, VWAP1, VWAP2).vwap
  }

  const vwap60Arr  = computeVwapArr(k1h)
  const vwap180Arr = computeVwapArr(k3h)
  const vwap240Arr = computeVwapArr(k4h)

  if (!vwap60Arr) return []

  // Base TF is 1h. Align 3h and 4h VWAPs to 1h bars.
  const allCandles = k1h
  const v60Full  = vwap60Arr
  const v180Full = k3h ? alignToHTF(k3h, vwap180Arr, allCandles) : allCandles.map(() => null)
  const v240Full = k4h ? alignToHTF(k4h, vwap240Arr, allCandles) : allCandles.map(() => null)

  // Skip first 50 bars for EMA warm-up
  const trimStart = 50
  const candles = allCandles.slice(trimStart)
  const v60  = v60Full.slice(trimStart)
  const v180 = v180Full.slice(trimStart)
  const v240 = v240Full.slice(trimStart)

  const n = candles.length
  const bullish = new Array(n).fill(false)
  const bearish = new Array(n).fill(false)

  for (let i = 0; i < n; i++) {
    const v60v = v60[i], v180v = v180[i], v240v = v240[i]
    const allPos = v60v != null && v60v > 0 &&
                   (v180v != null ? v180v > 0 : true) &&
                   (v240v != null ? v240v > 0 : true)
    const allNeg = v60v != null && v60v < 0 &&
                   (v180v != null ? v180v < 0 : true) &&
                   (v240v != null ? v240v < 0 : true)
    bullish[i] = allPos
    bearish[i] = allNeg
  }

  // Entry: color flip detected on 1h bar close.
  // Execution at next 1h bar's open + slippage — matches bot latency.
  const SLIPPAGE = 0.00075

  const trades = []
  let openTrade = null
  let maxAdverse = 0
  let maxFavorable = 0
  let pendingEntry = null

  for (let i = 1; i < n; i++) {
    const bar  = candles[i]
    const open = bar.open
    const time = bar.time

    // Execute pending entry at this bar's open
    if (pendingEntry && !openTrade) {
      const fillPrice = pendingEntry.type === 'LONG'
        ? open * (1 + SLIPPAGE)
        : open * (1 - SLIPPAGE)
      openTrade = { type: pendingEntry.type, entry: fillPrice, time, startIdx: i }
      maxAdverse = 0
      pendingEntry = null
    }

    const longCond  = bullish[i] && !bullish[i - 1]
    const shortCond = bearish[i] && !bearish[i - 1]

    if (openTrade) {
      if (openTrade.type === 'LONG') {
        const adverse   = ((openTrade.entry - bar.low)  / openTrade.entry) * 100
        const favorable = ((bar.high - openTrade.entry) / openTrade.entry) * 100
        if (adverse   > maxAdverse)   maxAdverse   = adverse
        if (favorable > maxFavorable) maxFavorable = favorable
      } else {
        const adverse   = ((bar.high - openTrade.entry)  / openTrade.entry) * 100
        const favorable = ((openTrade.entry - bar.low)   / openTrade.entry) * 100
        if (adverse   > maxAdverse)   maxAdverse   = adverse
        if (favorable > maxFavorable) maxFavorable = favorable
      }

      // SL check
      if (slPct != null && slPct > 0) {
        const slRaw   = slPct / leverage
        const slPrice = openTrade.type === 'LONG'
          ? openTrade.entry * (1 - slRaw / 100)
          : openTrade.entry * (1 + slRaw / 100)
        const slHit = openTrade.type === 'LONG' ? bar.low <= slPrice : bar.high >= slPrice
        if (slHit) {
          const pctChange = (openTrade.type === 'LONG'
            ? ((slPrice - openTrade.entry) / openTrade.entry) * 100
            : ((openTrade.entry - slPrice) / openTrade.entry) * 100) - feePct
          trades.push({ ...openTrade, exit: slPrice, exitTime: time, pctChange, result: 'loss', slHit: true, exitReason: 'sl', durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
          openTrade = null; maxAdverse = 0; maxFavorable = 0; pendingEntry = null
          continue
        }
      }
      // TP check
      if (tpPct != null && tpPct > 0) {
        const tpRaw   = tpPct / leverage
        const tpPrice = openTrade.type === 'LONG'
          ? openTrade.entry * (1 + tpRaw / 100)
          : openTrade.entry * (1 - tpRaw / 100)
        const tpHit = openTrade.type === 'LONG' ? bar.high >= tpPrice : bar.low <= tpPrice
        if (tpHit) {
          const pctChange = (openTrade.type === 'LONG'
            ? ((tpPrice - openTrade.entry) / openTrade.entry) * 100
            : ((openTrade.entry - tpPrice) / openTrade.entry) * 100) - feePct
          trades.push({ ...openTrade, exit: tpPrice, exitTime: time, pctChange, result: 'win', tpHit: true, exitReason: 'tp', durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
          openTrade = null; maxAdverse = 0; maxFavorable = 0; pendingEntry = null
          continue
        }
      }

      // Close + reverse on opposite flip
      if (openTrade.type === 'LONG' && shortCond) {
        const exitPrice = open * (1 - SLIPPAGE)
        const pctChange = ((exitPrice - openTrade.entry) / openTrade.entry) * 100 - feePct
        trades.push({ ...openTrade, exit: exitPrice, exitTime: time, pctChange, result: pctChange > 0 ? 'win' : 'loss', durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
        openTrade = null; maxAdverse = 0; maxFavorable = 0
        pendingEntry = { type: 'SHORT', time }
      } else if (openTrade.type === 'SHORT' && longCond) {
        const exitPrice = open * (1 + SLIPPAGE)
        const pctChange = ((openTrade.entry - exitPrice) / openTrade.entry) * 100 - feePct
        trades.push({ ...openTrade, exit: exitPrice, exitTime: time, pctChange, result: pctChange > 0 ? 'win' : 'loss', durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
        openTrade = null; maxAdverse = 0; maxFavorable = 0
        pendingEntry = { type: 'LONG', time }
      }
    } else if (!pendingEntry) {
      if (longCond)  pendingEntry = { type: 'LONG',  time }
      if (shortCond) pendingEntry = { type: 'SHORT', time }
    }
  }

  // Mark still-open trade — this is the trade the bot is currently in
  if (openTrade) {
    const lastBar = candles[n - 1]
    const exitPrice = lastBar.close * (openTrade.type === 'LONG' ? (1 - SLIPPAGE) : (1 + SLIPPAGE))
    const pctChange = openTrade.type === 'LONG'
      ? ((exitPrice - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - exitPrice) / openTrade.entry) * 100
    trades.push({ ...openTrade, exit: exitPrice, exitTime: lastBar.time, pctChange, result: 'open', durationMs: (lastBar.time - openTrade.time) * (lastBar.time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
  }

  return trades.reverse()  // newest first for display
}

/**
 * EVA Kite Strategy — SIA base (4-TF VWAP confluence) + EMA trend confirmation.
 *
 * Entry LONG:  SIA turns GREEN  AND  trend is BULLISH  (ema200_1m > ema200_5m)
 * Entry SHORT: SIA turns RED    AND  trend is BEARISH  (ema200_1m < ema200_5m)
 * Exit LONG:   SIA is RED       AND  trend is BEARISH  (both against you)
 * Exit SHORT:  SIA is GREEN     AND  trend is BULLISH  (both against you)
 *
 * This means EVA holds longer than SIA — exits only when BOTH indicators agree against the position.
 */
export function calcEvaKiteTrades(klines5m, klines30m, klines1h, klines3h, klines4h, klines1mRaw, klines5mRaw, { slPct = null, tpPct = null, leverage = 5 } = {}) {
  if (!klines5m || klines5m.length < 50) return { trades: [], wins: 0, losses: 0, open: 0, winRate: null, total: 0, longWins: 0, longLosses: 0, shortWins: 0, shortLosses: 0, avgWin: null, avgLoss: null }

  const VWAP1 = 10
  const VWAP2 = 11
  const CANDLES_CONFIRM = 1
  const SLIPPAGE = 0.00075

  // Strip last forming bar from all timeframes
  const candles = klines5m.slice(0, -1)
  const k30m = klines30m && klines30m.length > 1 ? klines30m.slice(0, -1) : klines30m
  const k1h  = klines1h  && klines1h.length  > 1 ? klines1h.slice(0, -1)  : klines1h
  const k3h  = klines3h  && klines3h.length  > 1 ? klines3h.slice(0, -1)  : klines3h
  const k4h  = klines4h  && klines4h.length  > 1 ? klines4h.slice(0, -1)  : klines4h

  // ── SIA: 4-TF VWAP confluence ──────────────────────────────────────────────
  const computeVwapArr = (kl) => {
    if (!kl || kl.length < 15) return null
    const closes = kl.map(c => c.close)
    return blueWavesKite(closes, VWAP1, VWAP2).vwap
  }
  const vwap30Arr  = computeVwapArr(k30m)
  const vwap60Arr  = computeVwapArr(k1h)
  const vwap180Arr = computeVwapArr(k3h)
  const vwap240Arr = computeVwapArr(k4h)
  if (!vwap30Arr || !vwap60Arr) return { trades: [], wins: 0, losses: 0, open: 0, winRate: null, total: 0, longWins: 0, longLosses: 0, shortWins: 0, shortLosses: 0, avgWin: null, avgLoss: null }

  const v30  = alignToHTF(k30m, vwap30Arr, candles)
  const v60  = alignToHTF(k1h,  vwap60Arr, candles)
  const v180 = k3h ? alignToHTF(k3h, vwap180Arr, candles) : candles.map(() => null)
  const v240 = k4h ? alignToHTF(k4h, vwap240Arr, candles) : candles.map(() => null)

  const n = candles.length
  const siaBull = new Array(n).fill(false)
  const siaBear = new Array(n).fill(false)
  for (let i = CANDLES_CONFIRM; i < n; i++) {
    const idx = i - CANDLES_CONFIRM
    const v30v = v30[idx], v60v = v60[idx]
    siaBull[i] = v30v != null && v60v != null && v30v > 0 && v60v > 0
    siaBear[i] = v30v != null && v60v != null && v30v < 0 && v60v < 0
  }

  // ── EMA Trend: ema200_1m vs ema200_5m per 5m bar ──────────────────────────
  // Compute full EMA200 arrays for 1m and 5m, then align 1m EMA to each 5m bar
  const trendGreen = new Array(n).fill(false)
  const trendRed   = new Array(n).fill(false)
  const k1m = klines1mRaw && klines1mRaw.length > 1 ? klines1mRaw.slice(0, -1) : klines1mRaw
  const k5mForEma = klines5mRaw && klines5mRaw.length > 1 ? klines5mRaw.slice(0, -1) : klines5mRaw
  if (k1m && k1m.length >= 210 && k5mForEma && k5mForEma.length >= 210) {
    const ema1mArr = ema(k1m.map(c => c.close), 200)
    const ema5mArr = ema(k5mForEma.map(c => c.close), 200)
    // For each 5m bar, find the last 1m EMA at or before that 5m bar's time
    let idx1m = 0
    for (let i = 0; i < n; i++) {
      const t5 = candles[i].time
      // Advance 1m index to the last bar at or before this 5m bar
      while (idx1m < k1m.length - 1 && k1m[idx1m + 1].time <= t5) idx1m++
      const e1m = ema1mArr[idx1m]
      // Find the last 5m EMA bar at or before this time
      let idx5 = 0
      for (let j = 0; j < k5mForEma.length; j++) {
        if (k5mForEma[j].time <= t5) idx5 = j; else break
      }
      const e5m = ema5mArr[idx5]
      if (e1m != null && e5m != null) {
        trendGreen[i] = e1m > e5m
        trendRed[i]   = e1m < e5m
      }
    }
  }

  // ── Trade loop ─────────────────────────────────────────────────────────────
  const trades = []
  let openTrade = null
  let maxAdverse = 0
  let maxFavorable = 0
  let pendingEntry = null

  for (let i = 1; i < n; i++) {
    const bar  = candles[i]
    const open = bar.open
    const time = bar.time

    // Execute pending entry at this bar's open + slippage
    if (pendingEntry && !openTrade) {
      const fillPrice = pendingEntry.type === 'LONG'
        ? open * (1 + SLIPPAGE) : open * (1 - SLIPPAGE)
      openTrade = { type: pendingEntry.type, entry: fillPrice, time, startIdx: i }
      maxAdverse = 0; maxFavorable = 0
      pendingEntry = null
    }

    // SIA flips
    const siaGreenFlip = siaBull[i] && !siaBull[i - 1]  // SIA turns green
    const siaRedFlip   = siaBear[i] && !siaBear[i - 1]  // SIA turns red

    // EVA conditions: SIA + trend must BOTH agree
    const enterLong  = siaGreenFlip && trendGreen[i]  // both bullish
    const enterShort = siaRedFlip   && trendRed[i]    // both bearish
    // Exit only when BOTH are against your position
    const exitLong   = siaBear[i] && trendRed[i]      // both bearish = exit long
    const exitShort  = siaBull[i] && trendGreen[i]    // both bullish = exit short

    // Track adverse/favorable excursion
    if (openTrade) {
      if (openTrade.type === 'LONG') {
        const adverse  = ((openTrade.entry - bar.low)  / openTrade.entry) * 100
        const favorable = ((bar.high - openTrade.entry) / openTrade.entry) * 100
        if (adverse > maxAdverse) maxAdverse = adverse
        if (favorable > maxFavorable) maxFavorable = favorable
      } else {
        const adverse  = ((bar.high - openTrade.entry)  / openTrade.entry) * 100
        const favorable = ((openTrade.entry - bar.low) / openTrade.entry) * 100
        if (adverse > maxAdverse) maxAdverse = adverse
        if (favorable > maxFavorable) maxFavorable = favorable
      }

      // SL check on every bar
      if (slPct != null && slPct > 0) {
        const slRaw = slPct / leverage
        const slPrice = openTrade.type === 'LONG'
          ? openTrade.entry * (1 - slRaw / 100) : openTrade.entry * (1 + slRaw / 100)
        const slHit = openTrade.type === 'LONG' ? bar.low <= slPrice : bar.high >= slPrice
        if (slHit) {
          const pctChange = openTrade.type === 'LONG'
            ? ((slPrice - openTrade.entry) / openTrade.entry) * 100
            : ((openTrade.entry - slPrice) / openTrade.entry) * 100
          trades.push({ ...openTrade, exit: slPrice, exitTime: time, pctChange, result: 'loss', slHit: true, exitReason: 'sl', durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
          openTrade = null; maxAdverse = 0; maxFavorable = 0; pendingEntry = null
          continue
        }
      }
      // TP check on every bar
      if (tpPct != null && tpPct > 0) {
        const tpRaw = tpPct / leverage
        const tpPrice = openTrade.type === 'LONG'
          ? openTrade.entry * (1 + tpRaw / 100) : openTrade.entry * (1 - tpRaw / 100)
        const tpHit = openTrade.type === 'LONG' ? bar.high >= tpPrice : bar.low <= tpPrice
        if (tpHit) {
          const pctChange = openTrade.type === 'LONG'
            ? ((tpPrice - openTrade.entry) / openTrade.entry) * 100
            : ((openTrade.entry - tpPrice) / openTrade.entry) * 100
          trades.push({ ...openTrade, exit: tpPrice, exitTime: time, pctChange, result: 'win', tpHit: true, exitReason: 'tp', durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
          openTrade = null; maxAdverse = 0; maxFavorable = 0; pendingEntry = null
          continue
        }
      }
    }

    if (openTrade) {
      // Exit LONG: both SIA red AND trend red
      if (openTrade.type === 'LONG' && exitLong) {
        const exitPrice = open * (1 - SLIPPAGE)
        const pctChange = ((exitPrice - openTrade.entry) / openTrade.entry) * 100
        trades.push({ ...openTrade, exit: exitPrice, exitTime: time, pctChange, result: pctChange > 0 ? 'win' : 'loss', durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
        openTrade = null; maxAdverse = 0; maxFavorable = 0
        // Queue short if both agree on short
        if (enterShort) pendingEntry = { type: 'SHORT', time }
      }
      // Exit SHORT: both SIA green AND trend green
      else if (openTrade.type === 'SHORT' && exitShort) {
        const exitPrice = open * (1 + SLIPPAGE)
        const pctChange = ((openTrade.entry - exitPrice) / openTrade.entry) * 100
        trades.push({ ...openTrade, exit: exitPrice, exitTime: time, pctChange, result: pctChange > 0 ? 'win' : 'loss', durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
        openTrade = null; maxAdverse = 0; maxFavorable = 0
        // Queue long if both agree on long
        if (enterLong) pendingEntry = { type: 'LONG', time }
      }
    } else if (!pendingEntry) {
      // No open trade — enter on dual confirmation
      if (enterLong)  pendingEntry = { type: 'LONG',  time }
      if (enterShort) pendingEntry = { type: 'SHORT', time }
    }
  }

  // Mark still-open trade
  if (openTrade) {
    const lastBar = candles[n - 1]
    const exitPrice = lastBar.close * (openTrade.type === 'LONG' ? (1 - SLIPPAGE) : (1 + SLIPPAGE))
    const pctChange = openTrade.type === 'LONG'
      ? ((exitPrice - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - exitPrice) / openTrade.entry) * 100
    trades.push({ ...openTrade, exit: exitPrice, exitTime: lastBar.time, pctChange, result: 'open', durationMs: (lastBar.time - openTrade.time) * (lastBar.time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
  }

  const tradeList = trades.reverse()  // newest first
  const closed = tradeList.filter(t => t.result !== 'open')
  const wins   = closed.filter(t => t.result === 'win').length
  const losses = closed.filter(t => t.result === 'loss').length
  const openCount = tradeList.filter(t => t.result === 'open').length
  const longTrades  = closed.filter(t => t.type === 'LONG')
  const shortTrades = closed.filter(t => t.type === 'SHORT')
  return {
    trades: tradeList,
    wins, losses, open: openCount,
    winRate: closed.length > 0 ? Math.round((wins / closed.length) * 100) : null,
    total: closed.length,
    longWins: longTrades.filter(t => t.result === 'win').length,
    longLosses: longTrades.filter(t => t.result === 'loss').length,
    shortWins: shortTrades.filter(t => t.result === 'win').length,
    shortLosses: shortTrades.filter(t => t.result === 'loss').length,
    avgWin: wins > 0 ? closed.filter(t => t.result === 'win').reduce((a, b) => a + (b.pctChange ?? 0), 0) / wins : null,
    avgLoss: losses > 0 ? closed.filter(t => t.result === 'loss').reduce((a, b) => a + Math.abs(b.pctChange ?? 0), 0) / losses : null,
  }
}

/**
 * Get the current Kite VWAP trend state (for card indicator / TrendBot).
 * Returns { bullish, bearish, color } where color = true (green), false (red), null (neutral).
 *
 * @param {Array} klines30m - 30-minute candles
 * @param {Array} klines1h  - 1-hour candles
 * @param {Array} klines3h  - 3-hour candles
 * @param {Array} klines4h  - 4-hour candles
 * @returns {Object} { bullish, bearish, color }
 */
/**
 * EVA — Golden Goose (1m/5m 200 EMA Momentum)
 *
 * Entry:
 *   LONG:  1m EMA200 crosses over 5m EMA200 (or 1m > 5m) AND close > prev swing high AND engulfing bull bar
 *   SHORT: 1m EMA200 crosses under 5m EMA200 (or 1m < 5m) AND close < prev swing low AND engulfing bear bar
 *
 * Exit: ATR14-based SL (1.0×ATR). Dual TP:
 *   TP1: 1.8R — closes 60% of position
 *   TP2: 3.5R — closes remaining 40%
 *   Combined pctChange = weighted average of TP1+TP2 (simulated as single exit at blended price)
 *
 * @param {Array}  candles    - LTF OHLCV oldest→newest (5m recommended)
 * @param {Array}  htfCandles - 1m candles for EMA200 (optional, falls back to 5m EMA)
 * @param {Object} opts       - { slPct, tpPct, leverage }
 * @returns {Array} trades — newest first
 */
export function calcEvaTrades(candles, htfCandles, { slPct = null, tpPct = null, leverage = 1, maxLen = 5 } = {}) {
  if (!candles || candles.length < 60) return []

  const TAKER_FEE = 0.055 / 100  // Bybit taker fee per side
  const feePct = TAKER_FEE * 2 * leverage * 100  // total fee cost as % of position

  const bars   = candles.slice(0, -1)
  const n      = bars.length
  const closes = bars.map(c => c.close)
  const highs  = bars.map(c => c.high)
  const lows   = bars.map(c => c.low)
  const opens  = bars.map(c => c.open)

  // ── RMA (Wilder's smoothing for ATR) ─────────────────────────────────────────
  function calcRMA(src, len) {
    const out = new Array(src.length).fill(null)
    let sum = 0, count = 0
    for (let i = 0; i < src.length; i++) {
      if (src[i] == null) continue
      if (count < len) { sum += src[i]; count++; if (count === len) out[i] = sum / len }
      else out[i] = (out[i - 1] * (len - 1) + src[i]) / len
    }
    return out
  }

  // ── ATR14 ────────────────────────────────────────────────────────────────────
  const trArr = bars.map((c, i) => {
    if (i === 0) return c.high - c.low
    return Math.max(c.high - c.low, Math.abs(c.high - bars[i-1].close), Math.abs(c.low - bars[i-1].close))
  })
  const atr14 = calcRMA(trArr, 14)

  // ── tradersheaven1.1 signal detection ────────────────────────────────────────
  // Sweep detection: for each bar i, look back up to 1000 bars for a swept pivot
  // Bearish sweep: prior swing high (high[j-1]<high[j]>high[j+1]) where current bar
  //   wicks above it but closes at or below it and open < it
  // Bullish sweep: prior swing low (low[j-1]>low[j]<low[j+1]) where current bar
  //   wicks below it but closes at or above it and open > it
  const MAX_SWEEP_LOOKBACK = 200
  const bearishSweep = new Array(n).fill(false)
  const bullishSweep = new Array(n).fill(false)

  for (let i = 3; i < n; i++) {
    let thresholdHigh = 0
    let thresholdLow  = 999999999.9

    // Bearish sweep
    for (let j = 1; j <= Math.min(i - 2, MAX_SWEEP_LOOKBACK); j++) {
      const isSwingHigh = highs[i - j - 1] < highs[i - j] && highs[i - j + 1] < highs[i - j]
      if (!isSwingHigh) {
        if (highs[i - j] > thresholdHigh) thresholdHigh = highs[i - j]
        continue
      }
      const pivH = highs[i - j]
      if (pivH < thresholdHigh) continue  // lower pivot, skip
      if (highs[i - j] >= highs[i] || thresholdHigh >= highs[i]) break
      const sweep = highs[i] > pivH && closes[i] <= pivH && opens[i] < pivH && closes[i - j] !== highs[i - j]
      if (pivH > thresholdHigh) thresholdHigh = pivH
      if (highs[i - j] >= highs[i] || thresholdHigh >= highs[i]) break
      if (sweep) { bearishSweep[i] = true; break }
    }

    // Bullish sweep
    for (let j = 1; j <= Math.min(i - 2, MAX_SWEEP_LOOKBACK); j++) {
      const isSwingLow = lows[i - j - 1] > lows[i - j] && lows[i - j + 1] > lows[i - j]
      if (!isSwingLow) {
        if (lows[i - j] < thresholdLow) thresholdLow = lows[i - j]
        continue
      }
      const pivL = lows[i - j]
      if (pivL > thresholdLow) continue
      if (lows[i - j] <= lows[i] || thresholdLow <= lows[i]) break
      const sweep = lows[i] < pivL && closes[i] >= pivL && opens[i] > pivL && opens[i - j] !== lows[i - j]
      if (pivL < thresholdLow) thresholdLow = pivL
      if (lows[i - j] <= lows[i] || thresholdLow <= lows[i]) break
      if (sweep) { bullishSweep[i] = true; break }
    }
  }

  // Pattern trigger: barssince equivalent
  // bear_setup_pattern = barssince(low > high[2])  → gap up: low > high 2 bars ago
  // bull_setup_pattern = barssince(high < low[2])  → gap down: high < low 2 bars ago
  // temp_bear[i] = barsSince_bear <= max_len AND close < high[barsSince_bear + 2]
  // temp_bull[i] = barsSince_bull <= max_len AND close > low[barsSince_bull + 2]
  const MAX_LEN = maxLen

  // Precompute barssince arrays
  const barsSinceBearGap = new Array(n).fill(null)  // barssince(low > high[2])
  const barsSinceBullGap = new Array(n).fill(null)  // barssince(high < low[2])
  for (let i = 2; i < n; i++) {
    if (lows[i] > highs[i - 2]) barsSinceBearGap[i] = 0
    else if (barsSinceBearGap[i - 1] != null) barsSinceBearGap[i] = barsSinceBearGap[i - 1] + 1
    if (highs[i] < lows[i - 2]) barsSinceBullGap[i] = 0
    else if (barsSinceBullGap[i - 1] != null) barsSinceBullGap[i] = barsSinceBullGap[i - 1] + 1
  }

  const tempBear = new Array(n).fill(false)
  const tempBull = new Array(n).fill(false)
  for (let i = 4; i < n; i++) {
    const bsb = barsSinceBearGap[i]
    if (bsb != null && bsb <= MAX_LEN) {
      const refIdx = i - bsb - 2  // high[barsSince + 2] relative to bar i
      if (refIdx >= 0) tempBear[i] = closes[i] < highs[refIdx]
    }
    const bsbu = barsSinceBullGap[i]
    if (bsbu != null && bsbu <= MAX_LEN) {
      const refIdx = i - bsbu - 2  // low[barsSince + 2] relative to bar i
      if (refIdx >= 0) tempBull[i] = closes[i] > lows[refIdx]
    }
  }

  // bear_trigger / bull_trigger: tempBear[i] and NOT tempBear in any of [i-1..i-max_len]
  // Combined signal: trigger + sweep in lookback window [i-max_len..i]
  const ATR_SL_MULT = 1.0
  const TP1_RR      = 1.8
  const TP2_RR      = 3.5
  const TP1_PCT     = 0.60
  const SLIPPAGE    = 0.00055

  const longArr  = new Array(n).fill(false)
  const shortArr = new Array(n).fill(false)

  for (let i = MAX_LEN + 2; i < n; i++) {
    // bear_trigger: tempBear[i] AND no tempBear in [i-MAX_LEN .. i-1]
    let bearStarted = false
    let bullStarted = false
    let bearSweepBack = false
    let bullSweepBack = false
    for (let k = 1; k <= MAX_LEN; k++) {
      if (tempBear[i - k]) bearStarted = true
      if (tempBull[i - k]) bullStarted = true
      if (bearishSweep[i - k] || bearishSweep[i - k + 1]) bearSweepBack = true
      if (bullishSweep[i - k] || bullishSweep[i - k + 1]) bullSweepBack = true
    }
    if (bearishSweep[i]) bearSweepBack = true
    if (bullishSweep[i]) bullSweepBack = true

    const bearTrigger = tempBear[i] && !bearStarted
    const bullTrigger = tempBull[i] && !bullStarted

    longArr[i]  = bullTrigger && bullSweepBack
    shortArr[i] = bearTrigger && bearSweepBack
  }

  // ── Trade simulation ──────────────────────────────────────────────────────────
  const trades = []
  let openTrade    = null
  let maxAdverse   = 0
  let maxFavorable = 0

  for (let i = 1; i < n; i++) {
    const bar  = bars[i]
    const time = bar.time

    if (openTrade) {
      if (openTrade.type === 'LONG') {
        const adv = ((openTrade.entry - bar.low)  / openTrade.entry) * 100
        const fav = ((bar.high - openTrade.entry) / openTrade.entry) * 100
        if (adv > maxAdverse)   maxAdverse   = adv
        if (fav > maxFavorable) maxFavorable = fav
      } else {
        const adv = ((bar.high - openTrade.entry) / openTrade.entry) * 100
        const fav = ((openTrade.entry - bar.low)  / openTrade.entry) * 100
        if (adv > maxAdverse)   maxAdverse   = adv
        if (fav > maxFavorable) maxFavorable = fav
      }

      const closeTrade = (exitPrice, reason) => {
        const fillExit = openTrade.type === 'LONG'
          ? exitPrice * (1 - SLIPPAGE) : exitPrice * (1 + SLIPPAGE)
        const pct = (openTrade.type === 'LONG'
          ? ((fillExit - openTrade.entry) / openTrade.entry) * 100
          : ((openTrade.entry - fillExit) / openTrade.entry) * 100) - feePct
        trades.push({ ...openTrade, exit: fillExit, exitTime: time, pctChange: pct,
          result: pct > 0 ? 'win' : 'loss', exitReason: reason,
          slHit: reason === 'sl', tpHit: reason === 'tp1' || reason === 'tp2',
          durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
        openTrade = null; maxAdverse = 0; maxFavorable = 0
      }

      // 0. Liquidation
      const liqMove  = 0.9 / leverage
      const liqPrice = openTrade.type === 'LONG'
        ? openTrade.entry * (1 - liqMove) : openTrade.entry * (1 + liqMove)
      if (openTrade.type === 'LONG' ? bar.low <= liqPrice : bar.high >= liqPrice) {
        trades.push({ ...openTrade, exit: liqPrice, exitTime: time, pctChange: -100,
          result: 'loss', exitReason: 'liq', slHit: false, tpHit: false,
          durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
        openTrade = null; maxAdverse = 0; maxFavorable = 0; continue
      }

      // SL — user override or ATR-based
      const slPrice = slPct != null && slPct > 0
        ? (openTrade.type === 'LONG'
            ? openTrade.entry * (1 - slPct / leverage / 100)
            : openTrade.entry * (1 + slPct / leverage / 100))
        : openTrade.slPrice

      // TP — user override uses single TP; otherwise dual TP blended price
      const tp1Price = openTrade.tp1Price
      const tp2Price = openTrade.tp2Price
      const tpOverride = tpPct != null && tpPct > 0
        ? (openTrade.type === 'LONG'
            ? openTrade.entry * (1 + tpPct / leverage / 100)
            : openTrade.entry * (1 - tpPct / leverage / 100))
        : null

      // 1. SL
      if (slPrice != null) {
        if (openTrade.type === 'LONG'  && bar.low  <= slPrice) { closeTrade(slPrice, 'sl'); continue }
        if (openTrade.type === 'SHORT' && bar.high >= slPrice) { closeTrade(slPrice, 'sl'); continue }
      }

      // 2. TP (user override = single exit)
      if (tpOverride != null) {
        if (openTrade.type === 'LONG'  && bar.high >= tpOverride) { closeTrade(tpOverride, 'tp'); continue }
        if (openTrade.type === 'SHORT' && bar.low  <= tpOverride) { closeTrade(tpOverride, 'tp'); continue }
      } else {
        // Dual TP: simulate as blended exit price (60% at TP1, 40% at TP2)
        // If TP2 hit this bar, use blended price. If only TP1 hit, use TP1.
        const tp2Hit = tp2Price != null && (openTrade.type === 'LONG' ? bar.high >= tp2Price : bar.low <= tp2Price)
        const tp1Hit = tp1Price != null && (openTrade.type === 'LONG' ? bar.high >= tp1Price : bar.low <= tp1Price)
        if (tp2Hit) {
          const blended = tp1Price * TP1_PCT + tp2Price * (1 - TP1_PCT)
          closeTrade(blended, 'tp2'); continue
        }
        if (tp1Hit) {
          closeTrade(tp1Price, 'tp1'); continue
        }
      }
    }

    // Entry at bar close
    if (!openTrade && (longArr[i] || shortArr[i]) && !(longArr[i] && shortArr[i])) {
      const type      = longArr[i] ? 'LONG' : 'SHORT'
      const entryFill = type === 'LONG'
        ? bar.close * (1 + SLIPPAGE) : bar.close * (1 - SLIPPAGE)
      const atr    = atr14[i] ?? 0.001 * bar.close
      const slDist = atr * ATR_SL_MULT
      const slP    = type === 'LONG' ? entryFill - slDist : entryFill + slDist
      const tp1P   = type === 'LONG' ? entryFill + slDist * TP1_RR : entryFill - slDist * TP1_RR
      const tp2P   = type === 'LONG' ? entryFill + slDist * TP2_RR : entryFill - slDist * TP2_RR
      openTrade = { type, entry: entryFill, time, startIdx: i, slPrice: slP, tp1Price: tp1P, tp2Price: tp2P }
      maxAdverse = 0; maxFavorable = 0
    }
  }

  // Mark still-open trade
  if (openTrade) {
    const lastBar = bars[n - 1]
    const exitP   = lastBar.close
    const pct = openTrade.type === 'LONG'
      ? ((exitP - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - exitP) / openTrade.entry) * 100
    trades.push({ ...openTrade, exit: exitP, exitTime: lastBar.time, pctChange: pct, result: 'open',
      durationMs: (lastBar.time - openTrade.time) * (lastBar.time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
  }

  return trades.reverse()  // newest first
}

export function calcKiteTrend(klines1h, klines3h, klines4h) {
  const VWAP1 = 10, VWAP2 = 11

  const computeVwap = (kl) => {
    if (!kl || kl.length < 15) return null
    const closes = kl.map(c => c.close)
    return blueWavesKite(closes, VWAP1, VWAP2).vwap
  }

  const vwap60Arr  = computeVwap(klines1h)
  const vwap180Arr = computeVwap(klines3h)
  const vwap240Arr = computeVwap(klines4h)

  if (!vwap60Arr) return { bullish: false, bearish: false, color: null }

  // Base is 1h — align 3h and 4h VWAPs to 1h bars (matches calcKiteVwapTrades exactly)
  const target  = klines1h
  const v60arr  = vwap60Arr
  const v180arr = klines3h ? alignToHTF(klines3h, vwap180Arr, target) : target.map(() => null)
  const v240arr = klines4h ? alignToHTF(klines4h, vwap240Arr, target) : target.map(() => null)

  const last = target.length - 1
  const v60  = v60arr[last]  ?? null
  const v180 = v180arr[last] ?? null
  const v240 = v240arr[last] ?? null

  if (v60 == null) return { bullish: false, bearish: false, color: null }

  const bull = v60 > 0 && (v180 != null ? v180 > 0 : true) && (v240 != null ? v240 > 0 : true)
  const bear = v60 < 0 && (v180 != null ? v180 < 0 : true) && (v240 != null ? v240 < 0 : true)

  return { bullish: bull, bearish: bear, color: bull ? true : bear ? false : null }
}

/**
 * Simulate "Trend Change" strategy:
 * - Enter LONG at the first 5m bar after trend flips green, exit when it flips red
 * - Enter SHORT at the first 5m bar after trend flips red, exit when it flips green
 * - 100% capital, 10x leverage per trade (one position at a time)
 *
 * Uses the SAME color logic as the card indicator and calcTrendDuration:
 *   ema200_1m > ema200_5m (+ close filter + fallback)
 * For each 5m bar we align the most-recent 1m EMA200 value, giving ~10 days
 * of history while matching exactly what the green/red indicator on the card shows.
 *
 * @param {Array} klines5m  - 5-minute candles oldest→newest
 * @param {Array} klines1m  - 1-minute candles oldest→newest (for cross-TF EMA)
 * @returns {Array} trades array [{ type, entry, exit, time, exitTime, pctChange, result, durationMs }]
 */
export function calcTrendChangeTrades(klines5m, klines1m) {
  if (!klines5m || klines5m.length < 210) return []

  const candles  = klines5m
  const closes5m = candles.map(c => c.close)
  const ema5mArr = ema(closes5m, 200)

  let colors

  if (klines1m && klines1m.length >= 210) {
    // Mirror the card's ema200_1m > ema200_5m cross logic exactly.
    // For each 5m bar, look up the most-recent 1m EMA200 value at or before that time.
    const closes1m = klines1m.map(c => c.close)
    const ema1mArr = ema(closes1m, 200)
    const aligned1m = []
    let idx1 = 0
    for (let i = 0; i < candles.length; i++) {
      const t = candles[i].time
      while (idx1 < klines1m.length - 1 && klines1m[idx1 + 1].time <= t) idx1++
      aligned1m.push(ema1mArr[idx1] ?? ema1mArr[0])
    }
    colors = candles.map((c, i) => {
      const e1 = aligned1m[i], e5 = ema5mArr[i], cl = c.close
      if (e1 > e5 && cl >= e1) return true
      if (e1 < e5 && cl <= e1) return false
      return e1 > e5
    })
  } else {
    colors = candles.map((c, i) => c.close >= ema5mArr[i])
  }

  const LEVERAGE = 10
  const LIQ_PCT  = (1 / LEVERAGE) * 0.9  // ~9% adverse move = liquidation at 10x

  const trades = []
  let openTrade = null  // { type, entry, time }

  for (let i = 1; i < candles.length; i++) {
    const prev = colors[i - 1]
    const curr = colors[i]
    const price = candles[i].close
    const time  = candles[i].time

    const flippedGreen = !prev && curr   // red → green
    const flippedRed   = prev && !curr   // green → red

    if (openTrade) {
      // ── Check intra-candle liquidation before checking for flip exit ─────────
      const liqPrice = openTrade.type === 'LONG'
        ? openTrade.entry * (1 - LIQ_PCT)
        : openTrade.entry * (1 + LIQ_PCT)
      const liquidated = openTrade.type === 'LONG'
        ? candles[i].low <= liqPrice
        : candles[i].high >= liqPrice
      if (liquidated) {
        trades.push({ ...openTrade, exit: liqPrice, exitTime: time, pctChange: -100, result: 'loss', liquidated: true, durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1) })
        openTrade = null
        // Still check for a new entry on this same bar if it also flipped
        if (flippedGreen) openTrade = { type: 'LONG',  entry: price, time }
        if (flippedRed)   openTrade = { type: 'SHORT', entry: price, time }
        continue
      }

      if (openTrade.type === 'LONG' && flippedRed) {
        // Close LONG, open SHORT
        const pctChange = ((price - openTrade.entry) / openTrade.entry) * 100
        const result = price > openTrade.entry ? 'win' : 'loss'
        trades.push({ ...openTrade, exit: price, exitTime: time, pctChange, result, durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1) })
        openTrade = { type: 'SHORT', entry: price, time }
      } else if (openTrade.type === 'SHORT' && flippedGreen) {
        // Close SHORT, open LONG
        const pctChange = ((openTrade.entry - price) / openTrade.entry) * 100
        const result = price < openTrade.entry ? 'win' : 'loss'
        trades.push({ ...openTrade, exit: price, exitTime: time, pctChange, result, durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1) })
        openTrade = { type: 'LONG', entry: price, time }
      }
    } else {
      // No open trade — enter on first flip
      if (flippedGreen) openTrade = { type: 'LONG',  entry: price, time }
      if (flippedRed)   openTrade = { type: 'SHORT', entry: price, time }
    }
  }

  // Mark any still-open trade
  if (openTrade) {
    const lastBar = candles[candles.length - 1]
    const price = lastBar.close
    const time  = lastBar.time
    const pctChange = openTrade.type === 'LONG'
      ? ((price - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - price) / openTrade.entry) * 100
    trades.push({ ...openTrade, exit: price, exitTime: time, pctChange, result: 'open', durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1) })
  }

  return trades.reverse()  // newest first for display
}

/**
 * Simulate a "Ride the Trend" strategy:
 * - ENTER on candle color flip (red→green = LONG, green→red = SHORT)
 * - TAKE PROFIT when BW1 crossunder fires (for LONG) or BW1 crossover (for SHORT)
 *   within the current trend color — exit early and bank profit
 * - RE-ENTER on next BW1 crossover in the same direction if trend color unchanged
 * - FORCE EXIT (and reverse) on opposite color flip
 *
 * Uses the same color logic as calcTrendChangeTrades.
 * Returns trades array (newest first) and stats compatible with Signals tab rendering.
 *
 * @param {Array} klines5m - 5m candles oldest→newest
 * @param {Array} klines1m - 1m candles oldest→newest
 * @returns {Object} { trades, wins, losses, open, winRate, total, longWins, longLosses,
 *                     shortWins, shortLosses, avgWin, avgLoss }
 */
export function calcTrendRideSignals(klines5m, klines1m) {
  if (!klines5m || klines5m.length < 210) {
    return { trades: [], wins: 0, losses: 0, open: 0, winRate: null, total: 0, longWins: 0, longLosses: 0, shortWins: 0, shortLosses: 0, avgWin: null, avgLoss: null }
  }

  const candles  = klines5m
  const closes5m = candles.map(c => c.close)
  const highs5m  = candles.map(c => c.high)
  const lows5m   = candles.map(c => c.low)
  const hlc3     = candles.map(c => (c.high + c.low + c.close) / 3)
  const ema5mArr = ema(closes5m, 200)
  const n = candles.length

  // ── Candle color (same logic as calcTrendChangeTrades) ───────────────────────
  let colors
  if (klines1m && klines1m.length >= 210) {
    const closes1m = klines1m.map(c => c.close)
    const ema1mArr = ema(closes1m, 200)
    const aligned1m = []
    let idx1 = 0
    for (let i = 0; i < candles.length; i++) {
      const t = candles[i].time
      while (idx1 < klines1m.length - 1 && klines1m[idx1 + 1].time <= t) idx1++
      aligned1m.push(ema1mArr[idx1] ?? ema1mArr[0])
    }
    colors = candles.map((c, i) => {
      const e1 = aligned1m[i], e5 = ema5mArr[i], cl = c.close
      if (e1 > e5 && cl >= e1) return true
      if (e1 < e5 && cl <= e1) return false
      return e1 > e5
    })
  } else {
    colors = candles.map((c, i) => c.close >= ema5mArr[i])
  }

  // ── BW1/BW2 and RSI-Mod ──────────────────────────────────────────────────────
  const { bw1: bw1Arr, bw2: bw2Arr } = blueWavesVwap(hlc3, 9, 12)
  const stochRaw  = stoch(closes5m, highs5m, lows5m, 40)
  const rsiModArr = sma(stochRaw, 2)

  // ── Simulate ─────────────────────────────────────────────────────────────────
  const LEVERAGE = 10
  const LIQ_PCT  = (1 / LEVERAGE) * 0.9  // ~9% adverse move = liquidation at 10x

  const trades = []
  let openTrade = null  // { type, entry, time, entryReason }
  // trendDir: current trend color (true=green/LONG, false=red/SHORT, null=none)
  let trendDir = null

  function closeTrade(exitPrice, exitTime, exitReason) {
    if (!openTrade) return
    const pctChange = openTrade.type === 'LONG'
      ? ((exitPrice - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - exitPrice) / openTrade.entry) * 100
    const result = pctChange > 0 ? 'win' : 'loss'
    trades.push({ ...openTrade, exit: exitPrice, exitTime, pctChange, result, exitReason, adds: 1 })
    openTrade = null
  }

  for (let i = 1; i < n; i++) {
    const prevColor = colors[i - 1]
    const currColor = colors[i]
    const price = closes5m[i]
    const time  = candles[i].time

    const flippedGreen = !prevColor && currColor   // red → green
    const flippedRed   =  prevColor && !currColor  // green → red

    // BW1 crossover/crossunder
    const b1 = bw1Arr[i], b2 = bw2Arr[i]
    const b1p = bw1Arr[i - 1], b2p = bw2Arr[i - 1]
    const bwCrossover  = b2 != null && b2p != null && b1p < b2p && b1 >= b2  // BW1 crossed above BW2 (buy signal)
    const bwCrossunder = b2 != null && b2p != null && b1p > b2p && b1 <= b2  // BW1 crossed below BW2 (exit long / re-entry short)

    // ── Step 0: Intra-candle liquidation check ───────────────────────────────
    if (openTrade) {
      const liqPrice = openTrade.type === 'LONG'
        ? openTrade.entry * (1 - LIQ_PCT)
        : openTrade.entry * (1 + LIQ_PCT)
      const liquidated = openTrade.type === 'LONG'
        ? candles[i].low <= liqPrice
        : candles[i].high >= liqPrice
      if (liquidated) {
        trades.push({ ...openTrade, exit: liqPrice, exitTime: time, pctChange: -100, result: 'loss', exitReason: 'liquidated', liquidated: true, adds: 1 })
        openTrade = null
        trendDir = currColor ? true : false
        // Still allow re-entry from a flip on this same bar below
      }
    }

    // ── Step 1: Handle trend color flip ─────────────────────────────────────
    if (flippedGreen) {
      trendDir = true
      if (openTrade && openTrade.type === 'SHORT') {
        closeTrade(price, time, 'trend_flip')
      }
      if (!openTrade) {
        openTrade = { type: 'LONG', entry: price, time }
      }
    } else if (flippedRed) {
      trendDir = false
      if (openTrade && openTrade.type === 'LONG') {
        closeTrade(price, time, 'trend_flip')
      }
      if (!openTrade) {
        openTrade = { type: 'SHORT', entry: price, time }
      }
    }

    // ── Step 2: Take profit / re-entry via BW signals within current trend ──
    if (!flippedGreen && !flippedRed) {
      if (openTrade) {
        if (openTrade.type === 'LONG' && bwCrossunder) {
          // Take profit on LONG — BW1 crossed below BW2
          closeTrade(price, time, 'bw_exit')
          // Stay in the trend — don't re-enter until next BW crossover
        } else if (openTrade.type === 'SHORT' && bwCrossover) {
          // Take profit on SHORT — BW1 crossed above BW2
          closeTrade(price, time, 'bw_exit')
        }
      } else if (trendDir !== null) {
        // Re-enter after a take-profit exit, same trend direction
        if (trendDir === true && currColor === true && bwCrossover) {
          openTrade = { type: 'LONG', entry: price, time }
        } else if (trendDir === false && currColor === false && bwCrossunder) {
          openTrade = { type: 'SHORT', entry: price, time }
        }
      }
    }
  }

  // Mark any still-open trade
  if (openTrade) {
    const lastBar = candles[n - 1]
    const price = lastBar.close
    const time  = lastBar.time
    const pctChange = openTrade.type === 'LONG'
      ? ((price - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - price) / openTrade.entry) * 100
    trades.push({ ...openTrade, exit: price, exitTime: time, pctChange, result: 'open', exitReason: 'open', adds: 1 })
  }

  // ── Compute stats ────────────────────────────────────────────────────────────
  const closed = trades.filter(t => t.result !== 'open')
  const wins   = closed.filter(t => t.result === 'win').length
  const losses = closed.filter(t => t.result === 'loss').length
  const openCt = trades.filter(t => t.result === 'open').length
  const longTrades   = closed.filter(t => t.type === 'LONG')
  const shortTrades  = closed.filter(t => t.type === 'SHORT')
  const longWins     = longTrades.filter(t => t.result === 'win').length
  const longLosses   = longTrades.filter(t => t.result === 'loss').length
  const shortWins    = shortTrades.filter(t => t.result === 'win').length
  const shortLosses  = shortTrades.filter(t => t.result === 'loss').length
  const winRate  = closed.length > 0 ? Math.round((wins / closed.length) * 100) : null
  const avgWin   = wins   > 0 ? closed.filter(t => t.result === 'win').reduce((a, b)  => a + Math.abs(b.pctChange ?? 0), 0) / wins   : null
  const avgLoss  = losses > 0 ? closed.filter(t => t.result === 'loss').reduce((a, b) => a + Math.abs(b.pctChange ?? 0), 0) / losses : null

  return {
    wins, losses, open: openCt, winRate, total: closed.length,
    longWins, longLosses, shortWins, shortLosses,
    avgWin, avgLoss,
    trades: [...trades].reverse(),  // newest first for display
  }
}

/** Aggregate signals from multiple coins into an overall market sentiment */
export function aggregateSentiment(signals) {
  if (!signals || signals.length === 0) return { label: 'UNKNOWN', score: 0, breakdown: {} }
  const scores   = signals.map(s => s.score)
  const avg      = scores.reduce((a, b) => a + b, 0) / scores.length
  const bulls    = signals.filter(s => s.bullTrend).length
  const bears    = signals.filter(s => s.bearTrend).length
  const longSigs = signals.filter(s => s.allBuy).length
  const shortSigs = signals.filter(s => s.allSell).length

  let label = 'NEUTRAL'
  if (avg >= 40)       label = 'STRONGLY BULLISH'
  else if (avg >= 15)  label = 'BULLISH'
  else if (avg <= -40) label = 'STRONGLY BEARISH'
  else if (avg <= -15) label = 'BEARISH'

  return {
    label,
    score: Math.round(avg),
    breakdown: { bulls, bears, longSigs, shortSigs, total: signals.length }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// calcVidyaTrades — backtest for the Volumatic VIDYA Strategy
//
// Mirrors the Pine Script logic:
//   - VIDYA line + ATR200 bands → trend direction (is_trend_up)
//   - Accumulates up/down volume since last trend flip
//   - Entry: trend_up + delta_vol_pct > 20  → LONG
//            trend_down + delta_vol_pct < -20 → SHORT
//   - Exit: trailing stop (activation + offset as % of entry price)
//           OR hard SL at VIDYA band (smoothed_value)
//
// @param {Array}  candles - OHLCV oldest→newest (15m or 30m recommended)
// @param {Object} opts    - { taActivation, taOffset, leverage, slPct, tpPct }
// @returns {Array} trades — newest first
// ─────────────────────────────────────────────────────────────────────────────
export function calcVidyaTrades(candles, {
  tpPct        = 1.5,   // % take profit (price move, unleveraged)
  slPct        = 0.5,   // % stop loss (price move, unleveraged)
  leverage     = 1,
} = {}) {
  if (!candles || candles.length < 60) return []

  // Drop forming bar
  const bars = candles.slice(0, -1)
  const n    = bars.length

  // ── VIDYA calc ──────────────────────────────────────────────────────────────
  const vidyaLength   = 34
  const vidyaMomentum = 20
  const alpha = 2 / (vidyaLength + 1)

  const src    = bars.map(b => b.close)
  const momentum = src.map((v, i) => i === 0 ? 0 : v - src[i - 1])

  // sum_pos / sum_neg over vidyaMomentum bars (rolling)
  function rollingSum(arr, len, from) {
    let s = 0
    for (let k = Math.max(0, from - len + 1); k <= from; k++) s += arr[k]
    return s
  }

  const vidyaRaw = new Array(n).fill(0)
  for (let i = 1; i < n; i++) {
    const sumPos = rollingSum(momentum.map(m => m >= 0 ? m : 0), vidyaMomentum, i)
    const sumNeg = rollingSum(momentum.map(m => m <  0 ? -m : 0), vidyaMomentum, i)
    const total  = sumPos + sumNeg
    const absCmo = total === 0 ? 0 : Math.abs(100 * (sumPos - sumNeg) / total)
    vidyaRaw[i]  = alpha * absCmo / 100 * src[i] + (1 - alpha * absCmo / 100) * vidyaRaw[i - 1]
  }

  // SMA15 of vidyaRaw
  function sma(arr, len, i) {
    let s = 0, cnt = 0
    for (let k = Math.max(0, i - len + 1); k <= i; k++) { s += arr[k]; cnt++ }
    return cnt > 0 ? s / cnt : arr[i]
  }
  const vidya = vidyaRaw.map((_, i) => sma(vidyaRaw, 15, i))

  // ── ATR200 ──────────────────────────────────────────────────────────────────
  const trArr = bars.map((b, i) => {
    if (i === 0) return b.high - b.low
    return Math.max(b.high - b.low, Math.abs(b.high - bars[i-1].close), Math.abs(b.low - bars[i-1].close))
  })
  // Wilder RMA
  function calcRMA(src2, len) {
    const out = new Array(src2.length).fill(0)
    let sum = 0
    for (let i = 0; i < len && i < src2.length; i++) sum += src2[i]
    out[len - 1] = sum / len
    for (let i = len; i < src2.length; i++) {
      out[i] = (out[i - 1] * (len - 1) + src2[i]) / len
    }
    return out
  }
  const atr200 = calcRMA(trArr, 200)
  const bandDist = 2

  // ── Trend state + volume accumulation ───────────────────────────────────────
  const isTrendUp     = new Array(n).fill(false)
  const smoothed      = new Array(n).fill(null) // hard SL level
  const deltaVolPct   = new Array(n).fill(0)

  let upVol = 0, downVol = 0

  for (let i = 1; i < n; i++) {
    const upper = vidya[i] + atr200[i] * bandDist
    const lower = vidya[i] - atr200[i] * bandDist

    let trendUp = isTrendUp[i - 1]
    if (src[i] > upper) trendUp = true
    if (src[i] < lower) trendUp = false
    isTrendUp[i] = trendUp

    // Detect trend flip
    const flipped = trendUp !== isTrendUp[i - 1]
    if (flipped) { upVol = 0; downVol = 0 }
    else {
      if (bars[i].close > bars[i].open) upVol   += bars[i].volume ?? 0
      if (bars[i].close < bars[i].open) downVol += bars[i].volume ?? 0
    }

    // Delta volume %
    const avg = (upVol + downVol) / 2
    deltaVolPct[i] = avg === 0 ? 0 : ((upVol - downVol) / avg) * 100

    // Smoothed value (trailing VIDYA band — hard SL)
    if (!flipped) {
      smoothed[i] = trendUp ? lower : upper
    }
  }

  // ── Entry / exit simulation ──────────────────────────────────────────────────
  const VIDYA_FEE_PCT = 0.06
  const trades = []

  let inTrade   = false
  let tradeType = null   // 'LONG' | 'SHORT'
  let entryIdx  = -1
  let entryPrice = 0

  for (let i = 200; i < n; i++) {
    const bar   = bars[i]
    const close = bar.close
    const high  = bar.high
    const low   = bar.low

    if (!inTrade) {
      // Entry conditions
      const goLong  = isTrendUp[i]  && deltaVolPct[i] > 20
      const goShort = !isTrendUp[i] && deltaVolPct[i] < -20
      // Only enter on new trend flip with sufficient volume momentum
      const prevGoLong  = isTrendUp[i-1]  && deltaVolPct[i-1] > 20
      const prevGoShort = !isTrendUp[i-1] && deltaVolPct[i-1] < -20
      const newLong  = goLong  && !prevGoLong
      const newShort = goShort && !prevGoShort

      if (newLong || newShort) {
        inTrade   = true
        tradeType = newLong ? 'LONG' : 'SHORT'
        entryIdx  = i
        entryPrice = close
      }
      continue
    }

    // ── Manage open trade ──────────────────────────────────────────────────────
    let maxFav = 0, maxAdv = 0

    if (tradeType === 'LONG') {
      maxFav = (high  - entryPrice) / entryPrice
      maxAdv = (entryPrice - low)   / entryPrice
    } else {
      maxFav = (entryPrice - low)   / entryPrice
      maxAdv = (high - entryPrice)  / entryPrice
    }

    // Fixed TP / SL (unleveraged price %)
    const tpUnlev = tpPct / 100
    const slUnlev = slPct / 100
    const tpHit = maxFav >= tpUnlev
    const slHit = maxAdv >= slUnlev

    // Trend reversal exit
    const trendFlipped = isTrendUp[i] !== isTrendUp[entryIdx]

    const shouldExit = slHit || tpHit || trendFlipped

    if (shouldExit) {
      let exitPct  // unleveraged price return
      let exitReason = 'exit'

      if (slHit) {
        exitPct    = -slUnlev
        exitReason = 'sl'
      } else if (tpHit) {
        exitPct    = tpUnlev
        exitReason = 'tp'
      } else {
        // Trend flip — exit at close
        exitPct    = tradeType === 'LONG'
          ? (close - entryPrice) / entryPrice
          : (entryPrice - close) / entryPrice
      }

      const fee = VIDYA_FEE_PCT / 100
      const netPct = exitPct - fee * 2  // entry + exit fee (unleveraged)

      trades.push({
        type:         tradeType,
        result:       netPct >= 0 ? 'win' : 'loss',
        pctChange:    netPct,
        maxFavorable: maxFav,
        maxAdverse:   maxAdv,
        exitReason,
        entry:        entryPrice,
        exit:         close,
        time:         bar.time ?? bar.openTime,
        exitTime:     bar.time ?? bar.openTime,
        durationMs:   (i - entryIdx) * (bars[1]?.time - bars[0]?.time ?? 0) * 1000,
      })

      inTrade = false
    }
  }

  // Open trade (still running)
  if (inTrade) {
    const lastBar  = bars[n - 1]
    const lastClose = lastBar.close
    const maxFav = tradeType === 'LONG'
      ? (lastClose - entryPrice) / entryPrice
      : (entryPrice - lastClose) / entryPrice
    const maxAdv = tradeType === 'LONG'
      ? (entryPrice - Math.min(...bars.slice(entryIdx).map(b => b.low)))  / entryPrice
      : (Math.max(...bars.slice(entryIdx).map(b => b.high)) - entryPrice) / entryPrice

    trades.push({
      type:         tradeType,
      result:       'open',
      pctChange:    maxFav,
      maxFavorable: maxFav,
      maxAdverse:   maxAdv,
      exitReason:   'open',
      entry:        entryPrice,
      exit:         null,
      time:         bars[entryIdx]?.time ?? bars[entryIdx]?.openTime,
      exitTime:     null,
      durationMs:   null,
    })
  }

  // Return newest first
  return trades.reverse()
}

// ─────────────────────────────────────────────────────────────────────────────
// calcKiteGooseTrades — Kite + Golden Goose Combo
//
// Port of "Kite + Goose (1m/3m Fixed)" Pine Script strategy.
// Intended chart: 3m or 5m candles (baseCandles).
//
// ENTRY:
//   - Kite confluence: 1h + 3h + 4h VWAP all positive (GREEN) or all negative (RED)
//   - Kite flip: GREEN turned on this bar (was not GREEN last bar) → potential long
//                RED turned on this bar (was not RED last bar)    → potential short
//   - Goose filter: 1m EMA200 > 3m EMA200 for longs (bullish micro-alignment)
//                   1m EMA200 < 3m EMA200 for shorts (bearish micro-alignment)
//   - Both must agree → GO LONG / GO SHORT
//
// EXIT:
//   - EMA cross: 1m EMA200 crosses under 3m EMA200 → close LONG
//                1m EMA200 crosses over  3m EMA200 → close SHORT
//   - Optional user SL/TP override (unleveraged %)
//
// @param {Array} baseCandles  - 3m or 5m candles (oldest→newest)
// @param {Array} klines1h     - 1h candles for Kite VWAP
// @param {Array} klines3h     - 3h candles for Kite VWAP
// @param {Array} klines4h     - 4h candles for Kite VWAP
// @param {Array} klines1m     - 1m candles for Golden Goose EMA200
// @param {Array} klines3m     - 3m candles for Golden Goose EMA200
// @param {Object} opts
// @returns {Array} trades — newest first
// ─────────────────────────────────────────────────────────────────────────────
export function calcKiteGooseTrades(baseCandles, klines1h, klines3h, klines4h, klines1m, klines3m, {
  slPct    = null,
  tpPct    = null,
  leverage = 1,
} = {}) {
  if (!baseCandles || baseCandles.length < 20) return []

  const TAKER_FEE = 0.055 / 100  // Bybit taker fee per side
  const feePct = TAKER_FEE * 2 * leverage * 100  // total fee cost as % of position
  if (!klines1h    || klines1h.length < 15)   return []

  const SLIPPAGE = 0.00055
  const VWAP1 = 10, VWAP2 = 11

  // ── Kite VWAP on each HTF ────────────────────────────────────────────────
  // Do NOT slice(0,-1) here. Pine's [1] offset is handled by alignPine below,
  // which requires the next bar to exist before using a bar's value. That
  // naturally makes the forming (last) bar invisible and the last closed bar
  // visible — exactly one bar of delay, matching Pine's [1]+lookahead_on.
  const computeVwap = (kl) => {
    if (!kl || kl.length < 15) return null
    const closes = kl.map(c => c.close)
    return blueWavesKite(closes, VWAP1, VWAP2).vwap
  }

  const vwap1hArr  = computeVwap(klines1h)
  const vwap3hArr  = computeVwap(klines3h)
  const vwap4hArr  = computeVwap(klines4h)
  if (!vwap1hArr) return []

  // Drop forming bar from base candles (15m chart bars)
  const bars = baseCandles.slice(0, -1)
  const n    = bars.length

  // ── Pine-accurate alignment: request.security(tf, expr[1], lookahead=on) ─
  // A HTF bar's value is available once the NEXT bar has opened (= it's closed).
  // srcCandles[j] is usable when srcCandles[j+1] exists AND
  // srcCandles[j+1].time <= targetTime.
  // This gives exactly ONE bar of delay — no double-offset.
  const alignPine = (srcCandles, srcValues, targetCandles) => {
    if (!srcCandles || !srcCandles.length) return targetCandles.map(() => null)
    const aligned = []
    let confirmed = -1
    for (let i = 0; i < targetCandles.length; i++) {
      const tgt = targetCandles[i].time
      // Advance: bar confirmed+1 is closed if bar confirmed+2 has opened
      while (
        confirmed + 2 < srcCandles.length &&
        srcCandles[confirmed + 2].time <= tgt
      ) {
        confirmed++
      }
      // Bootstrap: bar 0 is closed once bar 1 has opened
      if (confirmed === -1 && srcCandles.length >= 2 && srcCandles[1].time <= tgt) {
        confirmed = 0
      }
      aligned.push(confirmed >= 0 ? (srcValues[confirmed] ?? null) : null)
    }
    return aligned
  }

  const v1hBase = alignPine(klines1h, vwap1hArr, bars)
  const v3hBase = klines3h ? alignPine(klines3h, vwap3hArr, bars) : bars.map(() => null)
  const v4hBase = klines4h ? alignPine(klines4h, vwap4hArr, bars) : bars.map(() => null)

  // ── Kite confluence arrays ────────────────────────────────────────────────
  const isGreen = bars.map((_, i) => {
    const a = v1hBase[i], b = v3hBase[i], c = v4hBase[i]
    if (a == null) return false
    return a > 0 && (b != null ? b > 0 : true) && (c != null ? c > 0 : true)
  })
  const isRed = bars.map((_, i) => {
    const a = v1hBase[i], b = v3hBase[i], c = v4hBase[i]
    if (a == null) return false
    return a < 0 && (b != null ? b < 0 : true) && (c != null ? c < 0 : true)
  })

  // ── Golden Goose: 1m EMA200 vs 3m EMA200 aligned to base bars ────────────
  // Pine: ema1m = request.security(..., "1", ta.ema(close, 200)[1], lookahead=on)
  // Same as Kite: do NOT slice — alignPine handles the [1] offset.
  const ema1mFull = klines1m && klines1m.length >= 200
    ? ema(klines1m.map(c => c.close), 200)
    : null
  const ema3mFull = klines3m && klines3m.length >= 200
    ? ema(klines3m.map(c => c.close), 200)
    : null

  const ema1mBase = ema1mFull && klines1m
    ? alignPine(klines1m, ema1mFull, bars)
    : bars.map(() => null)
  const ema3mBase = ema3mFull && klines3m
    ? alignPine(klines3m, ema3mFull, bars)
    : bars.map(() => null)

  // ── Signal arrays ─────────────────────────────────────────────────────────
  const kiteLong  = bars.map((_, i) => i > 0 && isGreen[i] && !isGreen[i - 1])
  const kiteShort = bars.map((_, i) => i > 0 && isRed[i]   && !isRed[i - 1])

  const gooseBull = bars.map((_, i) => {
    const e1 = ema1mBase[i], e3 = ema3mBase[i]
    if (e1 == null || e3 == null) return null  // unknown — don't filter
    return e1 > e3
  })
  const gooseBear = bars.map((_, i) => {
    const e1 = ema1mBase[i], e3 = ema3mBase[i]
    if (e1 == null || e3 == null) return null
    return e1 < e3
  })

  // EMA cross exits
  const crossUnder = bars.map((_, i) => {
    if (i === 0) return false
    const e1p = ema1mBase[i - 1], e3p = ema3mBase[i - 1]
    const e1  = ema1mBase[i],     e3  = ema3mBase[i]
    if (e1 == null || e3 == null || e1p == null || e3p == null) return false
    return e1p >= e3p && e1 < e3  // crossed under
  })
  const crossOver = bars.map((_, i) => {
    if (i === 0) return false
    const e1p = ema1mBase[i - 1], e3p = ema3mBase[i - 1]
    const e1  = ema1mBase[i],     e3  = ema3mBase[i]
    if (e1 == null || e3 == null || e1p == null || e3p == null) return false
    return e1p <= e3p && e1 > e3  // crossed over
  })

  // Final entry — "Missed Boat Fix":
  // Scenario A: Kite flips direction while Goose already aligned → enter.
  // Scenario B: EMA crossover/crossunder fires while Kite already in that zone → enter.
  // null goose = no EMA data available → pass through (allow entry).
  const goLong  = bars.map((_, i) =>
    (kiteLong[i]  && (gooseBull[i] === true || gooseBull[i] === null)) ||
    (crossOver[i] && isGreen[i])
  )
  const goShort = bars.map((_, i) =>
    (kiteShort[i] && (gooseBear[i] === true || gooseBear[i] === null)) ||
    (crossUnder[i] && isRed[i])
  )

  // ── Trade simulation ──────────────────────────────────────────────────────
  // Pine's strategy.entry() auto-reverses: a goLong while SHORT closes the SHORT
  // and opens LONG in one step. We must replicate that here.
  //
  // EMA cross exit: Pine uses crossunder(ema1m, ema3m) where ema1m/ema3m are
  // updated every 1m bar via request.security. When we align 1m EMA to 15m bars,
  // the value is held constant across ~15 consecutive bars and then jumps —
  // creating phantom crosses. Fix: detect EMA cross only when the underlying
  // 1m/3m source data actually changed between consecutive base bars (i.e. the
  // aligned value genuinely transitioned, not just went from null→value).
  const trades = []
  let openTrade = null, maxAdverse = 0, maxFavorable = 0

  const closeTrade = (exitPrice, time, reason) => {
    if (!openTrade) return
    const fillExit = openTrade.type === 'LONG'
      ? exitPrice * (1 - SLIPPAGE) : exitPrice * (1 + SLIPPAGE)
    const pct = (openTrade.type === 'LONG'
      ? ((fillExit - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - fillExit) / openTrade.entry) * 100) - feePct
    trades.push({ ...openTrade, exit: fillExit, exitTime: time, pctChange: pct,
      result: pct > 0 ? 'win' : 'loss', exitReason: reason,
      slHit: reason === 'sl', tpHit: reason === 'tp',
      durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
    openTrade = null; maxAdverse = 0; maxFavorable = 0
  }

  for (let i = 1; i < n; i++) {
    const bar  = bars[i]
    const time = bar.time

    // Track adverse/favorable excursion
    if (openTrade) {
      if (openTrade.type === 'LONG') {
        const adv = ((openTrade.entry - bar.low)  / openTrade.entry) * 100
        const fav = ((bar.high - openTrade.entry) / openTrade.entry) * 100
        if (adv > maxAdverse)   maxAdverse   = adv
        if (fav > maxFavorable) maxFavorable = fav
      } else {
        const adv = ((bar.high - openTrade.entry) / openTrade.entry) * 100
        const fav = ((openTrade.entry - bar.low)  / openTrade.entry) * 100
        if (adv > maxAdverse)   maxAdverse   = adv
        if (fav > maxFavorable) maxFavorable = fav
      }

      // Liquidation
      const liqMove  = 0.9 / leverage
      const liqPrice = openTrade.type === 'LONG'
        ? openTrade.entry * (1 - liqMove) : openTrade.entry * (1 + liqMove)
      if (openTrade.type === 'LONG' ? bar.low <= liqPrice : bar.high >= liqPrice) {
        trades.push({ ...openTrade, exit: liqPrice, exitTime: time, pctChange: -100,
          result: 'loss', exitReason: 'liq', slHit: false, tpHit: false,
          durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
        openTrade = null; maxAdverse = 0; maxFavorable = 0; continue
      }

      // SL override
      if (slPct != null && slPct > 0) {
        const slPrice = openTrade.type === 'LONG'
          ? openTrade.entry * (1 - slPct / leverage / 100)
          : openTrade.entry * (1 + slPct / leverage / 100)
        if (openTrade.type === 'LONG'  && bar.low  <= slPrice) { closeTrade(slPrice, time, 'sl'); continue }
        if (openTrade.type === 'SHORT' && bar.high >= slPrice) { closeTrade(slPrice, time, 'sl'); continue }
      }

      // TP override
      if (tpPct != null && tpPct > 0) {
        const tpPrice = openTrade.type === 'LONG'
          ? openTrade.entry * (1 + tpPct / leverage / 100)
          : openTrade.entry * (1 - tpPct / leverage / 100)
        if (openTrade.type === 'LONG'  && bar.high >= tpPrice) { closeTrade(tpPrice, time, 'tp'); continue }
        if (openTrade.type === 'SHORT' && bar.low  <= tpPrice) { closeTrade(tpPrice, time, 'tp'); continue }
      }

      // EMA cross exit (Pine: crossUnderExit closes LONG, crossOverExit closes SHORT)
      if (openTrade.type === 'LONG'  && crossUnder[i]) { closeTrade(bar.close, time, 'ema_cross'); /* don't continue — allow reversal entry below */ }
      if (openTrade && openTrade.type === 'SHORT' && crossOver[i])  { closeTrade(bar.close, time, 'ema_cross'); }
    }

    // ── ENTRY — Pine's strategy.entry auto-reverses ─────────────────────────
    // If goLong fires while SHORT is open → close SHORT, open LONG (reversal)
    // If goShort fires while LONG is open → close LONG, open SHORT (reversal)
    if (goLong[i]) {
      if (openTrade && openTrade.type === 'SHORT') {
        closeTrade(bar.close, time, 'reversal')
      }
      if (!openTrade) {
        const fill = bar.close * (1 + SLIPPAGE)
        openTrade = { type: 'LONG', entry: fill, time, startIdx: i }
        maxAdverse = 0; maxFavorable = 0
      }
    }
    if (goShort[i]) {
      if (openTrade && openTrade.type === 'LONG') {
        closeTrade(bar.close, time, 'reversal')
      }
      if (!openTrade) {
        const fill = bar.close * (1 - SLIPPAGE)
        openTrade = { type: 'SHORT', entry: fill, time, startIdx: i }
        maxAdverse = 0; maxFavorable = 0
      }
    }
  }

  // Mark still-open trade
  if (openTrade) {
    const lastBar = bars[n - 1]
    const pct = openTrade.type === 'LONG'
      ? ((lastBar.close - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - lastBar.close) / openTrade.entry) * 100
    trades.push({ ...openTrade, exit: lastBar.close, exitTime: lastBar.time, pctChange: pct,
      result: 'open', durationMs: (lastBar.time - openTrade.time) * (lastBar.time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
  }

  return trades.reverse()
}

// ─────────────────────────────────────────────────────────────────────────────
// calcNovaConditions — Market conditions meter for NOVA bot
//
// Three-pillar scoring (0–100):
//
//   1. VWAP Macro Alignment (0–34 pts)
//      1h + 3h + 4h Kite VWAPs all pointing same direction = 34 pts
//      2 of 3 aligned = 17 pts   |   mixed/neutral = 0 pts
//
//   2. RVOL — Relative Volume (0–33 pts)
//      Current 1h bar volume vs SMA50 of 1h volume
//      RVOL >= 1.5 → 33 pts (institutional flow confirmed)
//      RVOL 1.0–1.5 → scaled 17–33 pts
//      RVOL 0.7–1.0 → scaled 0–17 pts
//      RVOL < 0.7  → 0 pts (low liquidity / retail noise)
//
//   3. ADX — Trend Strength (0–33 pts)
//      ADX14 on 1h candles
//      ADX >= 20 → 33 pts (trend expanding, not chop)
//      ADX 15–20 → scaled 17–33 pts (building)
//      ADX 10–15 → scaled 0–17 pts (borderline)
//      ADX < 10  → 0 pts (sideways whipsaw)
//
// Ratings:
//   >= 65 → recommended  (all three pillars green)
//   >= 35 → neutral      (building / approaching triggers)
//   < 35  → not_recommended
//
// @param {Array} klines1h  - 1h candles (oldest→newest)
// @param {Array} klines3h  - 3h candles
// @param {Array} klines4h  - 4h candles
// @param {Array} klines15m - 15m candles (for chop duration count)
// @returns {{ score, rating, vwapDir, rvol, adx, chopDurationBars }}
// ─────────────────────────────────────────────────────────────────────────────
export function calcNovaConditions(klines1h, klines3h, klines4h, klines15m) {
  const MIN_LEN = 20

  if (!klines1h || klines1h.length < MIN_LEN) {
    return { score: 0, rating: 'not_recommended', vwapDir: 'mixed', rvol: 0, adx: 0 }
  }

  // ── Helpers ──────────────────────────────────────────────────────────────
  function calcSma(src, len) {
    const out = new Array(src.length).fill(null)
    for (let i = len - 1; i < src.length; i++) {
      let sum = 0
      for (let j = 0; j < len; j++) sum += (src[i - j] ?? 0)
      out[i] = sum / len
    }
    return out
  }

  function calcRMA(src, len) {
    const out = new Array(src.length).fill(null)
    let sum = 0, count = 0
    for (let i = 0; i < src.length; i++) {
      if (src[i] == null) continue
      if (count < len) { sum += src[i]; count++; if (count === len) out[i] = sum / len }
      else out[i] = (out[i - 1] * (len - 1) + src[i]) / len
    }
    return out
  }

  // ── 1. RVOL — Relative Volume (1h) ───────────────────────────────────────
  const volumes = klines1h.map(c => c.volume ?? 0)
  const vol50   = calcSma(volumes, 50)

  // Use confirmed closed bar (second to last)
  const idx    = klines1h.length - 2
  const curVol = volumes[idx] ?? 0
  const avgVol = vol50[idx] ?? vol50[vol50.length - 1] ?? 0
  const rvol   = avgVol > 0 ? curVol / avgVol : 1

  // 0–50 pts
  let rvolScore = 0
  if (rvol >= 1.5) {
    rvolScore = 50
  } else if (rvol >= 1.0) {
    rvolScore = Math.round(25 + ((rvol - 1.0) / 0.5) * 25)
  } else if (rvol >= 0.7) {
    rvolScore = Math.round(((rvol - 0.7) / 0.3) * 25)
  }

  // ── 2. ADX14 (1h candles) ────────────────────────────────────────────────
  const highs = klines1h.map(c => c.high)
  const lows  = klines1h.map(c => c.low)

  const trArr   = klines1h.map((c, i) => {
    if (i === 0) return c.high - c.low
    return Math.max(c.high - c.low, Math.abs(c.high - klines1h[i-1].close), Math.abs(c.low - klines1h[i-1].close))
  })
  const plusDM  = klines1h.map((_, i) => {
    if (i === 0) return 0
    const up = highs[i] - highs[i - 1], down = lows[i - 1] - lows[i]
    return up > down && up > 0 ? up : 0
  })
  const minusDM = klines1h.map((_, i) => {
    if (i === 0) return 0
    const up = highs[i] - highs[i - 1], down = lows[i - 1] - lows[i]
    return down > up && down > 0 ? down : 0
  })

  const atr14   = calcRMA(trArr,   14)
  const plusDI  = calcRMA(plusDM,  14).map((v, i) => atr14[i] > 0 ? (v / atr14[i]) * 100 : null)
  const minusDI = calcRMA(minusDM, 14).map((v, i) => atr14[i] > 0 ? (v / atr14[i]) * 100 : null)
  const dx      = plusDI.map((p, i) => {
    const m = minusDI[i]
    if (p == null || m == null) return null
    const s = p + m
    return s > 0 ? (Math.abs(p - m) / s) * 100 : 0
  })
  const adxArr  = calcRMA(dx, 14)
  const adx     = adxArr[idx] ?? adxArr[adxArr.length - 1] ?? 0

  // 0–50 pts
  let adxScore = 0
  if (adx >= 20) {
    adxScore = 50
  } else if (adx >= 15) {
    adxScore = Math.round(25 + ((adx - 15) / 5) * 25)
  } else if (adx >= 10) {
    adxScore = Math.round(((adx - 10) / 5) * 25)
  }

  // ── Chop Duration — count consecutive low-ADX bars on 15m ───────────────
  // A bar is "chop" when ADX14 on 15m < 20. Count backwards from the most
  // recent closed bar until we hit a trending bar (ADX >= 20).
  let chopDurationBars = 0
  if (klines15m && klines15m.length >= 30) {
    const h15 = klines15m.map(c => c.high)
    const l15 = klines15m.map(c => c.low)
    const tr15 = klines15m.map((c, i) => {
      if (i === 0) return c.high - c.low
      return Math.max(c.high - c.low, Math.abs(c.high - klines15m[i-1].close), Math.abs(c.low - klines15m[i-1].close))
    })
    const pdm15 = klines15m.map((_, i) => {
      if (i === 0) return 0
      const up = h15[i] - h15[i-1], dn = l15[i-1] - l15[i]
      return up > dn && up > 0 ? up : 0
    })
    const mdm15 = klines15m.map((_, i) => {
      if (i === 0) return 0
      const up = h15[i] - h15[i-1], dn = l15[i-1] - l15[i]
      return dn > up && dn > 0 ? dn : 0
    })
    const atr15  = calcRMA(tr15,  14)
    const pdi15  = calcRMA(pdm15, 14).map((v, i) => atr15[i] > 0 ? (v / atr15[i]) * 100 : null)
    const mdi15  = calcRMA(mdm15, 14).map((v, i) => atr15[i] > 0 ? (v / atr15[i]) * 100 : null)
    const dx15   = pdi15.map((p, i) => {
      const m = mdi15[i]
      if (p == null || m == null) return null
      const s = p + m
      return s > 0 ? (Math.abs(p - m) / s) * 100 : 0
    })
    const adx15arr = calcRMA(dx15, 14)
    // Walk backwards from second-to-last bar (confirmed)
    for (let i = adx15arr.length - 2; i >= 0; i--) {
      const a = adx15arr[i]
      if (a == null) break
      if (a < 20) chopDurationBars++
      else break
    }
  }

  // ── Final score & rating ──────────────────────────────────────────────────
  const score  = rvolScore + adxScore
  const rating = score >= 65 ? 'recommended' : score >= 35 ? 'neutral' : 'not_recommended'

  return {
    score,
    rating,
    rvol: Math.round(rvol * 100) / 100,
    adx:  Math.round(adx * 10) / 10,
    chopDurationBars,
  }
}
