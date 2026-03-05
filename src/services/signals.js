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
 * Align a lower-timeframe array to 1H bars by finding the last LTF value
 * at or before each 1H bar's time. LTF candles must be oldest→newest.
 * Returns null for HTF bars before the LTF data starts.
 */
function alignToHTF(ltfCandles, ltfValues, htfCandles) {
  if (!ltfCandles || !ltfCandles.length) return htfCandles.map(() => null)
  const aligned = []
  const ltfStartTime = ltfCandles[0].time
  let ltfIdx = 0
  for (let h = 0; h < htfCandles.length; h++) {
    const htfTime = htfCandles[h].time
    if (htfTime < ltfStartTime) {
      aligned.push(null)
      continue
    }
    while (ltfIdx < ltfCandles.length - 1 && ltfCandles[ltfIdx + 1].time <= htfTime) {
      ltfIdx++
    }
    aligned.push(ltfValues[ltfIdx] ?? null)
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
 * @returns {Object} latest signal state
 */
export function calcSignals(candles, tfLabel = '60', htfVwaps = null, crossEmas = null) {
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

  // Money Flow — port of Pine Script: mf = mf.fonc(mf.hlc3(), 60)
  // The library mf.hlc3() returns Heikin-Ashi hlc3 (via request.security on HA ticker).
  // fonc(src, len) applies BlueWaves VWAP (esa/d/ci/bw1/bw2) to that source.
  // mf > 0 = green (buying pressure), mf < 0 = red (selling pressure).
  const haClose = candles.map(c => (c.open + c.high + c.low + c.close) / 4)
  const haOpen  = [candles[0].open]
  for (let i = 1; i < n; i++) haOpen.push((haOpen[i - 1] + haClose[i - 1]) / 2)
  const haHigh  = candles.map((c, i) => Math.max(c.high, haOpen[i], haClose[i]))
  const haLow   = candles.map((c, i) => Math.min(c.low, haOpen[i], haClose[i]))
  const haHlc3  = haClose.map((c, i) => (haHigh[i] + haLow[i] + c) / 3)
  const mfBwResult = blueWavesVwap(haHlc3, 60, 60)
  const mfRatio = mfBwResult.vwap[last] ?? 0
  const mfPos   = mfRatio > 0
  const mfNeg   = mfRatio < 0

  // Trend filter (using ema200 as htfEma stand-in since we have 1 TF)
  const bullTrend = closes[last] > e200
  const bearTrend = closes[last] < e200

  // Buy / sell raw — strong signals (all conditions met)
  // Neutral signals — crossover with trend but weaker condition (bw1 already > 0 for scalp, mfNeg for intermediate)
  let rawBuy      = false
  let rawSell     = false
  let rawWeakBuy  = false
  let rawWeakSell = false

  if (isScalp) {
    rawBuy      = rsiMod < 60 && bw1Cross  && bullTrend && bw1 <= 0
    rawSell     = rsiMod > 60 && bw1Cross_ && bearTrend && bw1 >= 0
    rawWeakBuy  = rsiMod < 60 && bw1Cross  && bullTrend && bw1 > 0
    rawWeakSell = rsiMod > 60 && bw1Cross_ && bearTrend && bw1 < 0
  } else if (isIntermediate) {
    rawBuy      = rsiMod < 60 && bw1Cross  && bullTrend && mfPos
    rawSell     = rsiMod > 60 && bw1Cross_ && bearTrend && mfNeg
    rawWeakBuy  = rsiMod < 60 && bw1Cross  && bullTrend && !mfPos
    rawWeakSell = rsiMod > 60 && bw1Cross_ && bearTrend && !mfNeg
  } else if (isSwing) {
    rawBuy      = rsiMod < 60 && bw1Cross  && bullTrend && mfPos
    rawSell     = rsiMod > 60 && bw1Cross_ && bearTrend && mfNeg
    rawWeakBuy  = rsiMod < 60 && bw1Cross  && bullTrend && !mfPos
    rawWeakSell = rsiMod > 60 && bw1Cross_ && bearTrend && !mfNeg
  } else {
    rawBuy      = rsiMod < 60 && bw1Cross  && bullTrend && mfPos
    rawSell     = rsiMod > 60 && bw1Cross_ && bearTrend && mfNeg
    rawWeakBuy  = rsiMod < 60 && bw1Cross  && bullTrend && !mfPos
    rawWeakSell = rsiMod > 60 && bw1Cross_ && bearTrend && !mfNeg
  }

  const allBuy      = rawBuy      && bullTrend
  const allSell     = rawSell     && bearTrend
  const allWeakBuy  = rawWeakBuy  && bullTrend
  const allWeakSell = rawWeakSell && bearTrend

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

  // Start as far back as possible for maximum signal history
  // Need i >= 1 so we can reference i-1 for crossover detection
  const scanStart = Math.max(1, 50)
  for (let i = scanStart; i <= last; i++) {
    const b1 = bw1Arr[i],   b2 = bw2Arr[i]
    const b1p = bw1Arr[i-1], b2p = bw2Arr[i-1]
    const rsi = rsiModArr[i] ?? 50
    const bull = closes[i] > ema200[i]
    const bear = closes[i] < ema200[i]
    const cross  = b1p < b2p && b1 >= b2   // crossover  (potential buy / sell exit)
    const cross_ = b1p > b2p && b1 <= b2   // crossunder (potential sell / buy exit)

    if (!cross && !cross_) continue

    const mfSlice = hlc3.slice(Math.max(0, i - 4), i + 1)
    const mfAvg   = mfSlice.reduce((a, b) => a + b, 0) / mfSlice.length
    const mfP = hlc3[i] > mfAvg
    const mfN = hlc3[i] < mfAvg

    // Strong signals
    const bRaw = isS ? (rsi < 60 && cross  && bull && b1 <= 0)
               : isI ? (rsi < 60 && cross  && bull && mfP)
               :        (rsi < 60 && cross  && bull && mfP)
    const sRaw = isS ? (rsi > 60 && cross_ && bear && b1 >= 0)
               : isI ? (rsi > 60 && cross_ && bear && mfN)
               :        (rsi > 60 && cross_ && bear && mfN)
    // Neutral (weak) signals
    const bWeak = isS ? (rsi < 60 && cross  && bull && b1 > 0)
                : isI ? (rsi < 60 && cross  && bull && !mfP)
                :        (rsi < 60 && cross  && bull && !mfP)
    const sWeak = isS ? (rsi > 60 && cross_ && bear && b1 < 0)
                : isI ? (rsi > 60 && cross_ && bear && !mfN)
                :        (rsi > 60 && cross_ && bear && !mfN)

    let sigLabel = null
    let sigStrength = null  // 'strong' or 'weak'
    // Check entry signals first (they take priority)
    if (bRaw && bull) {
      sigLabel = 'LONG'; sigStrength = 'strong'
      lastSignalLabel = 'LONG'
      lastDirectional = 'LONG'
      hasActiveLong = true;  hasActiveShort = false
      hasActiveWeakLong = false; hasActiveWeakShort = false
    } else if (sRaw && bear) {
      sigLabel = 'SHORT'; sigStrength = 'strong'
      lastSignalLabel = 'SHORT'
      lastDirectional = 'SHORT'
      hasActiveShort = true; hasActiveLong = false
      hasActiveWeakLong = false; hasActiveWeakShort = false
    } else if (bWeak && bull) {
      sigLabel = 'LONG'; sigStrength = 'weak'
      lastSignalLabel = 'LONG'
      lastDirectional = 'LONG'
      hasActiveWeakLong = true; hasActiveWeakShort = false
      hasActiveLong = false; hasActiveShort = false
    } else if (sWeak && bear) {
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
      recentSignals.push({ label: sigLabel, time: candles[i].time, price: closes[i], bull, bear, strength: sigStrength })
    }
  }

  // Keep only the last 100, newest first
  recentSignals.splice(0, Math.max(0, recentSignals.length - 100))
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
 * Pair LONG/SHORT entries with their exits and determine win/loss.
 *
 * Trade closure rules:
 *  - A LONG trade closes when:
 *    1. A TAKE PROFIT signal fires, OR
 *    2. A SHORT signal fires (trend has reversed — SHORT requires bearTrend)
 *  - A SHORT trade closes when:
 *    1. A TAKE PROFIT signal fires, OR
 *    2. A LONG signal fires (trend has reversed — LONG requires bullTrend)
 *
 * DCA (dollar-cost averaging):
 *  - If we're already LONG and another LONG fires at a LOWER price, the average entry
 *    moves down (better entry). If at a higher price, it's ignored (no averaging up).
 *  - If we're already SHORT and another SHORT fires at a HIGHER price, the average entry
 *    moves up (better short entry). If at a lower price, it's ignored.
 *  - This minimizes losses when the trend eventually reverses.
 *
 * @param {Array} recentSignals - newest-first array of { label, price, time }
 * @returns {Object} stats object
 */
const MAX_DCAS = 3  // Max DCA additions per trade (adds caps at 1 + MAX_DCAS = 4)

export function calcSignalStats(recentSignals) {
  if (!recentSignals || recentSignals.length === 0) {
    return { wins: 0, losses: 0, open: 0, winRate: null, trades: [], longWins: 0, longLosses: 0, shortWins: 0, shortLosses: 0 }
  }

  // Reverse to chronological order (oldest first) for sequential pairing
  const ordered = [...recentSignals].reverse()

  const trades = []
  let openTrade = null  // { type, entry (avg), time, adds }

  function closeTrade(exitPrice, exitTime, exitReason) {
    if (!openTrade) return
    let result
    if (openTrade.type === 'LONG') {
      result = exitPrice > openTrade.entry ? 'win' : 'loss'
    } else {
      result = exitPrice < openTrade.entry ? 'win' : 'loss'
    }
    const pctChange = openTrade.type === 'LONG'
      ? ((exitPrice - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - exitPrice) / openTrade.entry) * 100
    trades.push({ ...openTrade, exit: exitPrice, exitTime, result, pctChange, exitReason })
    openTrade = null
  }

  for (const sig of ordered) {
    const isStrong = sig.strength === 'strong'
    const isWeak   = sig.strength === 'weak'

    if (sig.label === 'LONG') {
      if (openTrade && openTrade.type === 'LONG') {
        // DCA: if new long is at a lower price, average down the entry (max 3 DCAs)
        if (sig.price < openTrade.entry && openTrade.adds < 1 + MAX_DCAS) {
          const newAdds = openTrade.adds + 1
          openTrade.entry = (openTrade.entry * openTrade.adds + sig.price) / newAdds
          openTrade.adds = newAdds
        }
        continue
      }
      // Only strong signals open new trades
      if (isWeak && !openTrade) continue
      if (openTrade && openTrade.type === 'SHORT') {
        if (isWeak) continue  // weak signal can't close an opposite trade
        closeTrade(sig.price, sig.time, 'reversal')
      }
      if (isStrong) {
        openTrade = { type: 'LONG', entry: sig.price, time: sig.time, adds: 1 }
      }
    } else if (sig.label === 'SHORT') {
      if (openTrade && openTrade.type === 'SHORT') {
        // DCA: if new short is at a higher price, average up the entry (max 3 DCAs)
        if (sig.price > openTrade.entry && openTrade.adds < 1 + MAX_DCAS) {
          const newAdds = openTrade.adds + 1
          openTrade.entry = (openTrade.entry * openTrade.adds + sig.price) / newAdds
          openTrade.adds = newAdds
        }
        continue
      }
      // Only strong signals open new trades
      if (isWeak && !openTrade) continue
      if (openTrade && openTrade.type === 'LONG') {
        if (isWeak) continue  // weak signal can't close an opposite trade
        closeTrade(sig.price, sig.time, 'reversal')
      }
      if (isStrong) {
        openTrade = { type: 'SHORT', entry: sig.price, time: sig.time, adds: 1 }
      }
    } else if (sig.label === 'TAKE PROFIT' && openTrade) {
      closeTrade(sig.price, sig.time, 'tp')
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
