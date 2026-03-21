// Web Worker: EVA auto-optimize — tradersheaven1.1 (Sweep + Pattern)
// Runs grid search off the main thread so the UI doesn't freeze.
// Optimizes SL, TP (user overrides), and leverage to maximize risk-adjusted compound return.
// The strategy uses ATR-based SL/TP internally; user SL/TP override the ATR exits.

function calcRma(values, length) {
  const out = new Array(values.length).fill(null)
  let sum = 0, count = 0
  for (let i = 0; i < values.length; i++) {
    if (values[i] == null) continue
    if (count < length) {
      sum += values[i]; count++
      if (count === length) out[i] = sum / length
    } else {
      out[i] = (out[i - 1] * (length - 1) + values[i]) / length
    }
  }
  return out
}

function calcEvaTrades(candles, _htf, { slPct = null, tpPct = null, leverage = 1, maxLen = 5 } = {}) {
  if (!candles || candles.length < 20) return []

  const bars   = candles.slice(0, -1)
  const n      = bars.length
  const closes = bars.map(c => c.close)
  const highs  = bars.map(c => c.high)
  const lows   = bars.map(c => c.low)
  const opens  = bars.map(c => c.open)

  // ATR14 via RMA
  const tr = bars.map((c, i) => {
    if (i === 0) return c.high - c.low
    return Math.max(c.high - c.low, Math.abs(c.high - bars[i-1].close), Math.abs(c.low - bars[i-1].close))
  })
  const atr14 = calcRma(tr, 14)

  const MAX_SWEEP_LOOKBACK = 200
  const MAX_LEN = maxLen

  // ── Sweep detection ──────────────────────────────────────────────────────
  const bearishSweep = new Array(n).fill(false)
  const bullishSweep = new Array(n).fill(false)

  for (let i = 3; i < n; i++) {
    let thresholdHigh = 0
    let thresholdLow  = 999999999.9

    for (let j = 1; j <= Math.min(i - 2, MAX_SWEEP_LOOKBACK); j++) {
      const isSwingHigh = highs[i-j-1] < highs[i-j] && highs[i-j+1] < highs[i-j]
      if (!isSwingHigh) {
        if (highs[i-j] > thresholdHigh) thresholdHigh = highs[i-j]
        continue
      }
      const pivH = highs[i-j]
      if (highs[i-j] >= highs[i] || thresholdHigh >= highs[i]) break
      if (pivH >= thresholdHigh) {
        const sweep = highs[i] > pivH && closes[i] <= pivH && opens[i] < pivH && closes[i-j] !== highs[i-j]
        thresholdHigh = pivH
        if (sweep) { bearishSweep[i] = true; break }
      }
    }

    for (let j = 1; j <= Math.min(i - 2, MAX_SWEEP_LOOKBACK); j++) {
      const isSwingLow = lows[i-j-1] > lows[i-j] && lows[i-j+1] > lows[i-j]
      if (!isSwingLow) {
        if (lows[i-j] < thresholdLow) thresholdLow = lows[i-j]
        continue
      }
      const pivL = lows[i-j]
      if (lows[i-j] <= lows[i] || thresholdLow <= lows[i]) break
      if (pivL <= thresholdLow) {
        const sweep = lows[i] < pivL && closes[i] >= pivL && opens[i] > pivL && opens[i-j] !== lows[i-j]
        thresholdLow = pivL
        if (sweep) { bullishSweep[i] = true; break }
      }
    }
  }

  // ── Pattern trigger ──────────────────────────────────────────────────────
  const barsSinceBearGap = new Array(n).fill(null)
  const barsSinceBullGap = new Array(n).fill(null)
  for (let i = 2; i < n; i++) {
    if (lows[i] > highs[i-2])            barsSinceBearGap[i] = 0
    else if (barsSinceBearGap[i-1] != null) barsSinceBearGap[i] = barsSinceBearGap[i-1] + 1
    if (highs[i] < lows[i-2])            barsSinceBullGap[i] = 0
    else if (barsSinceBullGap[i-1] != null) barsSinceBullGap[i] = barsSinceBullGap[i-1] + 1
  }

  const tempBear = new Array(n).fill(false)
  const tempBull = new Array(n).fill(false)
  for (let i = 4; i < n; i++) {
    const bsb = barsSinceBearGap[i]
    if (bsb != null && bsb <= MAX_LEN) {
      const refIdx = i - bsb - 2
      if (refIdx >= 0) tempBear[i] = closes[i] < highs[refIdx]
    }
    const bsbu = barsSinceBullGap[i]
    if (bsbu != null && bsbu <= MAX_LEN) {
      const refIdx = i - bsbu - 2
      if (refIdx >= 0) tempBull[i] = closes[i] > lows[refIdx]
    }
  }

  // ── Signal array ─────────────────────────────────────────────────────────
  const longArr  = new Array(n).fill(false)
  const shortArr = new Array(n).fill(false)

  for (let i = MAX_LEN + 2; i < n; i++) {
    let bearStarted = false, bullStarted = false
    let bearSweepBack = false, bullSweepBack = false
    for (let k = 1; k <= MAX_LEN; k++) {
      if (tempBear[i-k]) bearStarted = true
      if (tempBull[i-k]) bullStarted = true
      if (bearishSweep[i-k] || (i-k+1 < n && bearishSweep[i-k+1])) bearSweepBack = true
      if (bullishSweep[i-k] || (i-k+1 < n && bullishSweep[i-k+1])) bullSweepBack = true
    }
    if (bearishSweep[i]) bearSweepBack = true
    if (bullishSweep[i]) bullSweepBack = true
    longArr[i]  = tempBull[i] && !bullStarted && bullSweepBack
    shortArr[i] = tempBear[i] && !bearStarted && bearSweepBack
  }

  // ── Trade simulation ─────────────────────────────────────────────────────
  const ATR_SL_MULT = 1.0
  const TP1_RR      = 1.8
  const TP2_RR      = 3.5
  const TP1_PCT     = 0.60
  const SLIPPAGE    = 0.00055

  const trades = []
  let openTrade = null, maxAdverse = 0, maxFavorable = 0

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
        const fillExit = openTrade.type === 'LONG' ? exitPrice * (1 - SLIPPAGE) : exitPrice * (1 + SLIPPAGE)
        const pct = openTrade.type === 'LONG'
          ? ((fillExit - openTrade.entry) / openTrade.entry) * 100
          : ((openTrade.entry - fillExit) / openTrade.entry) * 100
        trades.push({ ...openTrade, exit: fillExit, exitTime: time, pctChange: pct,
          result: pct > 0 ? 'win' : 'loss', exitReason: reason,
          slHit: reason === 'sl', tpHit: reason === 'tp1' || reason === 'tp2',
          durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
        openTrade = null; maxAdverse = 0; maxFavorable = 0
      }

      // Liquidation
      const liqMove  = 0.9 / leverage
      const liqPrice = openTrade.type === 'LONG'
        ? openTrade.entry * (1 - liqMove) : openTrade.entry * (1 + liqMove)
      if (openTrade.type === 'LONG' ? bar.low <= liqPrice : bar.high >= liqPrice) {
        trades.push({ ...openTrade, exit: liqPrice, exitTime: time, pctChange: -100,
          result: 'loss', exitReason: 'liq',
          durationMs: (time - openTrade.time) * (time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
        openTrade = null; maxAdverse = 0; maxFavorable = 0; continue
      }

      // User SL override
      const slPrice = slPct != null && slPct > 0
        ? (openTrade.type === 'LONG'
            ? openTrade.entry * (1 - slPct / leverage / 100)
            : openTrade.entry * (1 + slPct / leverage / 100))
        : openTrade.slPrice

      // User TP override or dual ATR TP
      const tpOverride = tpPct != null && tpPct > 0
        ? (openTrade.type === 'LONG'
            ? openTrade.entry * (1 + tpPct / leverage / 100)
            : openTrade.entry * (1 - tpPct / leverage / 100))
        : null

      if (slPrice != null) {
        if (openTrade.type === 'LONG'  && bar.low  <= slPrice) { closeTrade(slPrice, 'sl'); continue }
        if (openTrade.type === 'SHORT' && bar.high >= slPrice) { closeTrade(slPrice, 'sl'); continue }
      }

      if (tpOverride != null) {
        if (openTrade.type === 'LONG'  && bar.high >= tpOverride) { closeTrade(tpOverride, 'tp'); continue }
        if (openTrade.type === 'SHORT' && bar.low  <= tpOverride) { closeTrade(tpOverride, 'tp'); continue }
      } else {
        // Dual ATR TP
        const tp2Hit = openTrade.tp2Price != null && (openTrade.type === 'LONG' ? bar.high >= openTrade.tp2Price : bar.low <= openTrade.tp2Price)
        const tp1Hit = openTrade.tp1Price != null && (openTrade.type === 'LONG' ? bar.high >= openTrade.tp1Price : bar.low <= openTrade.tp1Price)
        if (tp2Hit) {
          const blended = openTrade.tp1Price * TP1_PCT + openTrade.tp2Price * (1 - TP1_PCT)
          closeTrade(blended, 'tp2'); continue
        }
        if (tp1Hit) { closeTrade(openTrade.tp1Price, 'tp1'); continue }
      }
    }

    if (!openTrade && (longArr[i] || shortArr[i]) && !(longArr[i] && shortArr[i])) {
      const type      = longArr[i] ? 'LONG' : 'SHORT'
      const entryFill = type === 'LONG' ? bar.close * (1 + SLIPPAGE) : bar.close * (1 - SLIPPAGE)
      const atr    = atr14[i] ?? 0.001 * bar.close
      const slDist = atr * ATR_SL_MULT
      const slP    = type === 'LONG' ? entryFill - slDist : entryFill + slDist
      const tp1P   = type === 'LONG' ? entryFill + slDist * TP1_RR : entryFill - slDist * TP1_RR
      const tp2P   = type === 'LONG' ? entryFill + slDist * TP2_RR : entryFill - slDist * TP2_RR
      openTrade = { type, entry: entryFill, time, startIdx: i, slPrice: slP, tp1Price: tp1P, tp2Price: tp2P }
      maxAdverse = 0; maxFavorable = 0
    }
  }

  if (openTrade) {
    const lastBar = bars[n - 1]
    const exitP   = lastBar.close
    const pct = openTrade.type === 'LONG'
      ? ((exitP - openTrade.entry) / openTrade.entry) * 100
      : ((openTrade.entry - exitP) / openTrade.entry) * 100
    trades.push({ ...openTrade, exit: exitP, exitTime: lastBar.time, pctChange: pct, result: 'open',
      durationMs: (lastBar.time - openTrade.time) * (lastBar.time < 1e12 ? 1000 : 1), maxAdverse, maxFavorable })
  }

  return trades.reverse()
}

// ── Simulate compound equity curve ──────────────────────────────────────────
// Must match CoinCard.jsx: pctChange * leverage, no separate fee (slippage already in pctChange)
function simCompound(chronTrades, startCap, lev) {
  let bal = startCap, peak = startCap, maxDD = 0
  for (const tr of chronTrades) {
    const levPct = (tr.pctChange ?? 0) * lev
    const pnl = bal * (levPct / 100)
    bal += pnl
    if (bal <= 0) return { finalBal: 0, maxDD: 1 }
    if (bal > peak) peak = bal
    const dd = (peak - bal) / peak
    if (dd > maxDD) maxDD = dd
  }
  return { finalBal: bal, maxDD }
}

function getChron(candles, sl, tp, lev, ml = 5) {
  const raw = calcEvaTrades(candles, null, { slPct: sl, tpPct: tp, leverage: lev, maxLen: ml })
  return [...raw.filter(tr => tr.result !== 'open')].reverse()
}

// ── Score function: Calmar-style risk-adjusted return ───────────────────────
// Prioritises return/drawdown ratio. Falls back to raw return if DD=0.
function score(finalBal, startCap, maxDD) {
  const ret = finalBal / startCap
  if (maxDD <= 0) return ret * 10
  return ret / maxDD
}

self.onmessage = function({ data }) {
  try {
    const { baseCandles, isForex, startCap, EVA_FEE_PCT } = data
    const cap = startCap || 1000

    const LEV_LIST = isForex
      ? [10, 20, 30, 50, 100, 200]
      : [1, 2, 3, 5, 7, 10, 15, 20]

    // Wide SL grid: 0.5% to 15% in steps — always pick a real SL
    const SL_CANDS = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15]
    // TP always null — optimizer only finds best SL, never sets a TP
    const TP_CANDS = [null]
    // MAX_LEN grid: Pine Script default is 5; try a range either side
    const ML_CANDS = [2, 3, 4, 5, 6, 7, 8, 10]

    const MAX_DD_LIMIT = 0.70  // reject combos with >70% max drawdown

    let bestScore  = -Infinity
    let bestSL     = null
    let bestTP     = null
    let bestLev    = isForex ? 50 : 1
    let bestBal    = 0
    let bestDD     = 1
    let bestML     = 5

    // ── STAGE 1: Find best [leverage × maxLen] with ATR exits ─────────────
    let stage1BestScore = -Infinity
    let optLev = isForex ? 50 : 1
    let optML  = 5
    for (const ml of ML_CANDS) {
      for (const lev of LEV_LIST) {
        const chron = getChron(baseCandles, null, null, lev, ml)
        if (chron.length < 1) continue
        const { finalBal, maxDD } = simCompound(chron, cap, lev)
        if (finalBal <= 0 || maxDD > MAX_DD_LIMIT) continue
        const sc = score(finalBal, cap, maxDD)
        if (sc > stage1BestScore) {
          stage1BestScore = sc; optLev = lev; optML = ml
          bestScore = sc; bestBal = finalBal; bestDD = maxDD; bestLev = lev; bestML = ml
        }
      }
    }

    // ── STAGE 2: Full SL × TP × maxLen grid at best leverage ──────────────
    for (const ml of ML_CANDS) {
      for (const sl of SL_CANDS) {
        if (sl != null && optLev > Math.floor(100 / sl)) continue  // would liquidate
        for (const tp of TP_CANDS) {
          // Skip pointless combos: TP should be >= SL (or null)
          if (sl != null && tp != null && tp <= sl) continue
          const chron = getChron(baseCandles, sl, tp, optLev, ml)
          if (chron.length < 1) continue
          const { finalBal, maxDD } = simCompound(chron, cap, optLev)
          if (finalBal <= 0 || maxDD > MAX_DD_LIMIT) continue
          const sc = score(finalBal, cap, maxDD)
          if (sc > bestScore) {
            bestScore = sc; bestSL = sl; bestTP = tp; bestLev = optLev; bestBal = finalBal; bestDD = maxDD; bestML = ml
          }
        }
      }
    }

    // ── STAGE 3: Try all leverages with best SL/TP/maxLen combo ───────────
    for (const lev of LEV_LIST) {
      if (lev === optLev) continue
      if (bestSL != null && lev > Math.floor(100 / bestSL)) continue
      const chron = getChron(baseCandles, bestSL, bestTP, lev, bestML)
      if (chron.length < 1) continue
      const { finalBal, maxDD } = simCompound(chron, cap, lev)
      if (finalBal <= 0 || maxDD > MAX_DD_LIMIT) continue
      const sc = score(finalBal, cap, maxDD)
      if (sc > bestScore) {
        bestScore = sc; bestLev = lev; bestBal = finalBal; bestDD = maxDD
      }
    }

    self.postMessage({ bestSL, bestTP, bestLev, bestBal, bestDD, bestML })

  } catch (err) {
    console.error('evaOptimizer error:', err)
    self.postMessage({ bestSL: null, bestTP: null, bestLev: data?.isForex ? 50 : 1, bestBal: 0, bestDD: 1, bestML: 5 })
  }
}
