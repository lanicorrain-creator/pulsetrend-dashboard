// testOptimizer.worker.js
// Grid search optimizer for the Volumatic VIDYA Strategy.
// Optimizes Take Profit (TP), Stop Loss (SL), AND Leverage
// on 15m and 30m timeframes simultaneously.
// Self-contained — no imports (same pattern as evaOptimizer.worker.js).

function calcVidyaTrades(candles, { tpPct = 1.5, slPct = 0.5 } = {}) {
  if (!candles || candles.length < 60) return []
  const bars = candles.slice(0, -1)
  const n = bars.length

  const vidyaLength = 34
  const vidyaMomentum = 20
  const alpha = 2 / (vidyaLength + 1)

  const src = bars.map(b => b.close)
  const momentum = src.map((v, i) => i === 0 ? 0 : v - src[i - 1])

  const posM = momentum.map(m => m >= 0 ? m : 0)
  const negM = momentum.map(m => m < 0 ? -m : 0)

  const vidyaRaw = new Array(n).fill(0)
  for (let i = 1; i < n; i++) {
    let sumPos = 0, sumNeg = 0
    for (let k = Math.max(0, i - vidyaMomentum + 1); k <= i; k++) {
      sumPos += posM[k]
      sumNeg += negM[k]
    }
    const total = sumPos + sumNeg
    const absCmo = total === 0 ? 0 : Math.abs(100 * (sumPos - sumNeg) / total)
    vidyaRaw[i] = alpha * absCmo / 100 * src[i] + (1 - alpha * absCmo / 100) * vidyaRaw[i - 1]
  }

  const vidya = new Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0, cnt = 0
    for (let k = Math.max(0, i - 14); k <= i; k++) { s += vidyaRaw[k]; cnt++ }
    vidya[i] = cnt > 0 ? s / cnt : vidyaRaw[i]
  }

  const trArr = bars.map((b, i) => {
    if (i === 0) return b.high - b.low
    return Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))
  })
  const atr200 = new Array(n).fill(0)
  let atrSum = 0
  for (let i = 0; i < 200 && i < n; i++) atrSum += trArr[i]
  if (n >= 200) atr200[199] = atrSum / 200
  for (let i = 200; i < n; i++) atr200[i] = (atr200[i - 1] * 199 + trArr[i]) / 200

  const bandDist = 2
  const isTrendUp = new Array(n).fill(false)
  const deltaVolPct = new Array(n).fill(0)
  let upVol = 0, downVol = 0

  for (let i = 1; i < n; i++) {
    const upper = vidya[i] + atr200[i] * bandDist
    const lower = vidya[i] - atr200[i] * bandDist
    let trendUp = isTrendUp[i - 1]
    if (src[i] > upper) trendUp = true
    if (src[i] < lower) trendUp = false
    isTrendUp[i] = trendUp

    const flipped = trendUp !== isTrendUp[i - 1]
    if (flipped) { upVol = 0; downVol = 0 }
    else {
      if (bars[i].close > bars[i].open) upVol += bars[i].volume ?? 0
      if (bars[i].close < bars[i].open) downVol += bars[i].volume ?? 0
    }
    const avg = (upVol + downVol) / 2
    deltaVolPct[i] = avg === 0 ? 0 : ((upVol - downVol) / avg) * 100
  }

  const FEE_PER_SIDE = 0.06 / 100
  const tpUnlev = tpPct / 100
  const slUnlev = slPct / 100
  const trades = []
  let inTrade = false, tradeType = null, entryIdx = -1, entryPrice = 0

  for (let i = 200; i < n; i++) {
    const bar = bars[i]
    const close = bar.close, high = bar.high, low = bar.low

    if (!inTrade) {
      const goLong = isTrendUp[i] && deltaVolPct[i] > 20
      const goShort = !isTrendUp[i] && deltaVolPct[i] < -20
      const prevGoLong = isTrendUp[i - 1] && deltaVolPct[i - 1] > 20
      const prevGoShort = !isTrendUp[i - 1] && deltaVolPct[i - 1] < -20
      if ((goLong && !prevGoLong) || (goShort && !prevGoShort)) {
        inTrade = true
        tradeType = (goLong && !prevGoLong) ? 'LONG' : 'SHORT'
        entryIdx = i; entryPrice = close
      }
      continue
    }

    const maxFav = tradeType === 'LONG'
      ? (high - entryPrice) / entryPrice
      : (entryPrice - low) / entryPrice
    const maxAdv = tradeType === 'LONG'
      ? (entryPrice - low) / entryPrice
      : (high - entryPrice) / entryPrice

    const tpHit = maxFav >= tpUnlev
    const slHit = maxAdv >= slUnlev
    const trendFlipped = isTrendUp[i] !== isTrendUp[entryIdx]

    if (slHit || tpHit || trendFlipped) {
      let exitPct
      if (slHit) {
        exitPct = -slUnlev
      } else if (tpHit) {
        exitPct = tpUnlev
      } else {
        exitPct = tradeType === 'LONG'
          ? (close - entryPrice) / entryPrice
          : (entryPrice - close) / entryPrice
      }
      trades.push({ pctChange: exitPct })
      inTrade = false
    }
  }
  return trades
}

// ── Simulate compound equity with leverage + fees ─────────────────────────────
function simulate(trades, lev, startCap) {
  if (!trades || trades.length < 2) return { ret: -Infinity, dd: 1 }
  const FEE_PCT = 0.06 / 100
  const chron = trades.slice().reverse()
  let bal = startCap, peak = startCap, maxDD = 0
  for (const tr of chron) {
    const levPct  = (tr.pctChange ?? 0) * lev
    const feeCost = bal * lev * FEE_PCT * 2
    bal = bal * (1 + levPct / 100) - feeCost
    if (bal <= 0) return { ret: -Infinity, dd: 1 }
    if (bal > peak) peak = bal
    const dd = (peak - bal) / peak
    if (dd > maxDD) maxDD = dd
  }
  return { ret: bal / startCap, dd: maxDD }
}

// ── Main handler ──────────────────────────────────────────────────────────────
self.onmessage = ({ data }) => {
  const { candles15m, candles30m, startCap = 1000 } = data

  const TP_CANDIDATES = [0.5, 0.8, 1.0, 1.2, 1.5, 1.8, 2.0, 2.5, 3.0, 3.5, 4.0, 5.0, 6.0, 7.0, 8.0, 10.0]
  const SL_CANDIDATES = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 1.0, 1.2, 1.5, 2.0, 2.5, 3.0]
  const LEV_OPTIONS   = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25]

  // Pre-compute trades for each TP/SL combo per TF (trades don't depend on leverage)
  const tradesCache15 = {}
  const tradesCache30 = {}
  for (const tp of TP_CANDIDATES) {
    for (const sl of SL_CANDIDATES) {
      if (sl >= tp) continue
      const key = `${tp}_${sl}`
      tradesCache15[key] = (candles15m && candles15m.length >= 60)
        ? calcVidyaTrades(candles15m, { tpPct: tp, slPct: sl })
        : null
      tradesCache30[key] = (candles30m && candles30m.length >= 60)
        ? calcVidyaTrades(candles30m, { tpPct: tp, slPct: sl })
        : null
    }
  }

  let bestScore = -Infinity
  let bestTP = 1.5
  let bestSL = 0.5
  let bestLev = 1
  let bestDD = 1

  for (const tp of TP_CANDIDATES) {
    for (const sl of SL_CANDIDATES) {
      if (sl >= tp) continue
      const key = `${tp}_${sl}`
      const trades15 = tradesCache15[key]
      const trades30 = tradesCache30[key]

      for (const lev of LEV_OPTIONS) {
        let combinedRet = 0
        let combinedDD = 0
        let valid = 0

        for (const trades of [trades15, trades30]) {
          if (!trades || trades.length < 2) continue
          const { ret, dd } = simulate(trades, lev, startCap)
          if (ret === -Infinity) continue
          combinedRet += ret
          combinedDD = Math.max(combinedDD, dd)
          valid++
        }

        if (valid === 0) continue
        combinedRet /= valid

        // Hard cap: skip anything with >30% max drawdown
        if (combinedDD > 0.30) continue
        // Need at least a positive return
        if (combinedRet <= 1.0) continue

        const gain    = combinedRet - 1
        const ddFloor = Math.max(combinedDD, 0.01)
        const score   = gain / ddFloor

        if (score > bestScore || (score === bestScore && combinedDD < bestDD)) {
          bestScore = score
          bestTP = tp
          bestSL = sl
          bestLev = lev
          bestDD = combinedDD
        }
      }
    }
  }

  self.postMessage({ bestTA: bestTP, bestTO: bestSL, bestLev })
}
