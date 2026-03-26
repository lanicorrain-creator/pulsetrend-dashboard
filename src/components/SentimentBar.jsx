import { useState, useEffect } from 'react'
import { T as Translations } from '../i18n'

function getEtMinutes() {
  const now = new Date()
  const month = now.getUTCMonth() + 1
  const day   = now.getUTCDate()
  const etDst = (month > 3 && month < 11) || (month === 3 && day >= 8) || (month === 11 && day < 1)
  const etMs  = now.getTime() - (etDst ? 4 : 5) * 3600 * 1000
  const et    = new Date(etMs)
  return et.getUTCHours() * 60 + et.getUTCMinutes()
}

function useNyseDangerZone() {
  const [active, setActive] = useState(() => {
    const m = getEtMinutes()
    return m >= 450 && m < 690  // 07:30–11:30 ET
  })
  useEffect(() => {
    const schedule = () => {
      const m = getEtMinutes()
      const isActive = m >= 450 && m < 690
      setActive(isActive)
      // Set timeout to flip at the next boundary
      const msToNext = isActive
        ? (690 - m) * 60000  // ms until 11:30 ET (zone end)
        : m < 450
          ? (450 - m) * 60000  // ms until 07:30 ET (zone start)
          : (1440 - m + 450) * 60000  // past end, wait until tomorrow's 07:30
      const t = setTimeout(schedule, msToNext)
      return t
    }
    const t = schedule()
    return () => clearTimeout(t)
  }, [])
  return active
}

export default function SentimentBar({ coinData, watchlistData, sortMode, btcRocket = 0, btcSignal = null, t: tProp }) {
  const t = tProp || Translations.en
  const dangerZone = useNyseDangerZone()
  const [showDangerInfo, setShowDangerInfo] = useState(false)
  const source = coinData || []
  const sigs = source.map(d => d.signal).filter(Boolean)
  if (sigs.length === 0) return null

  // ── Per-coin weighted score (−100 to +100) ──────────────────────────────────
  // Combines all 5 indicators from each coin card into a single composite score.
  //
  //   Weight  | Indicator              | Logic
  //   --------+------------------------+----------------------------------------
  //     30%   | 1H Sentiment           | htfAboveEma200: price above 1H EMA200
  //     25%   | Current Trend          | candleGreen: 1m/5m EMA cross direction
  //     20%   | Money Flow             | mfRatio > 0 = buying pressure
  //     15%   | Current Status (RSI)   | rsiMod < 40 = oversold (bullish opportunity)
  //           |                        | rsiMod > 60 = overbought (bearish risk)
  //     10%   | Price Action           | price above 1m EMA200 + aligned trend

  const coinScores = sigs.map(s => {
    let pts = 0

    // 1) 1H Sentiment — strongest weight (30 pts)
    //    Above 1H EMA200 = bullish macro trend
    if (s.htfAboveEma200 === true)       pts += 30
    else if (s.htfAboveEma200 === false) pts -= 30

    // 2) Current Trend — candle color direction (25 pts)
    if (s.candleGreen === true)       pts += 25
    else if (s.candleGreen === false) pts -= 25

    // 3) Money Flow — volume-weighted pressure (20 pts)
    const mf = s.mfRatio ?? 0
    if (mf > 0) pts += 20
    else if (mf < 0) pts -= 20

    // 4) RSI status — overbought/oversold (15 pts)
    //    Oversold (< 40) = bullish (room to grow)
    //    Overbought (> 60) = bearish (exhaustion risk)
    //    Middle (40–60) = neutral (0 pts)
    const rsi = s.rsiMod ?? 50
    if (rsi < 40) pts += 15
    else if (rsi > 60) pts -= 15

    // 5) Price Action — alignment with trend (10 pts)
    const pa = s.priceAction
    if (pa) {
      const paMin = pa.durationMs / 60000
      if (pa.above && s.candleGreen === true && paMin >= 15)        pts += 10
      else if (!pa.above && s.candleGreen === false && paMin >= 15) pts -= 10
      // Unpredictable (misaligned) = 0 pts
    }

    return pts
  })

  // Average across all coins → −100 to +100
  const avgScore = coinScores.reduce((a, b) => a + b, 0) / coinScores.length

  // ── Normalise to 0–100 for progress bar ───────────────────────────────────
  const pct = Math.round(((avgScore + 100) / 200) * 100)

  // ── Label ─────────────────────────────────────────────────────────────────
  const label =
    avgScore >= 50  ? t.stronglyBullish :
    avgScore >= 15  ? t.bullish :
    avgScore <= -50 ? t.stronglyBearish :
    avgScore <= -15 ? t.bearish : t.neutralLabel

  // ── Color ─────────────────────────────────────────────────────────────────
  // Yellow when bullish but majority of coins have overbought 1H RSI (> 60)
  const overboughtCount = sigs.filter(s => (s.htfRsiMod ?? s.rsiMod) > 60).length
  const majorityOverbought = overboughtCount >= Math.ceil(sigs.length / 2)

  const isBullishLabel = label === t.stronglyBullish || label === t.bullish
  const isBearishLabel = label === t.stronglyBearish || label === t.bearish
  const color =
    isBullishLabel && majorityOverbought ? 'var(--amber)' :
    isBullishLabel ? 'var(--green)' :
    isBearishLabel ? 'var(--red)' : 'var(--amber)'

  const sentimentLabel = t.overallMarketSentiment
  const coinCount = sigs.length

  return (
    <div className={`bg-[#141414] rounded-2xl p-6 relative transition-all duration-500 ${dangerZone ? 'border border-[#555]' : 'border border-[#222]'}`}>
      {dangerZone && (
        <>
          <button
            onClick={() => setShowDangerInfo(v => !v)}
            className="absolute -top-2.5 left-1/2 -translate-x-1/2 bg-[#1a1a1a] border border-[#555] text-[#777] hover:text-[#aaa] hover:border-[#777] text-[9px] font-bold uppercase tracking-widest px-2 py-0.5 rounded transition-colors duration-200 cursor-pointer"
          >
            Danger Zone
          </button>
          {showDangerInfo && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 z-50 w-72 bg-[#1a1a1a] border border-[#555] rounded-xl p-4 shadow-2xl" onClick={e => e.stopPropagation()}>
              <button onClick={() => setShowDangerInfo(false)} className="absolute top-2 right-3 text-[#555] hover:text-white text-sm">×</button>
              <p className="text-[#aaa] text-[10px] font-bold uppercase tracking-wider mb-2">Why Danger Zone?</p>
              <p className="text-[#777] text-[10px] leading-relaxed">The NYSE opens at 09:30 ET. The two hours before and after the open (07:30–11:30 ET) are historically the most volatile period of the trading day.</p>
              <p className="text-[#777] text-[10px] leading-relaxed mt-2">Large institutional orders hit the market at open, causing sharp and often unpredictable price swings across crypto and traditional assets. Signals during this window have a higher probability of being false or getting stopped out.</p>
              <p className="text-[#555] text-[10px] leading-relaxed mt-2 italic">Proceed with caution or wait for the window to pass.</p>
            </div>
          )}
        </>
      )}
      <div className="flex items-center justify-between mb-4">
        <div>
          <p className="text-[#555] text-xs uppercase tracking-wider mb-1">
            {sentimentLabel}
          </p>
          <span className="text-white font-bold text-xl" style={{ color }}>{label}</span>
        </div>
        <span className="text-[#333] text-xs font-mono">{avgScore >= 0 ? '+' : ''}{avgScore.toFixed(0)}</span>
      </div>

      {/* Bar */}
      <div className="h-3 bg-[#0d0d0d] rounded-full overflow-hidden relative">
        <div className="absolute left-1/2 top-0 w-px h-full bg-[#333] z-10" />
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{ width: `${pct}%`, backgroundColor: color }}
        />
      </div>
      <div className="flex justify-between text-[#333] text-xs mt-1">
        <span>{t.barBearish}</span>
        <span>{t.barNeutral}</span>
        <span>{t.barBullish}</span>
      </div>

      {/* BTC Dominance */}
      {btcSignal && btcSignal.candleGreen != null && (
        <div className="mt-4">
          <span
            className="text-[10px] font-bold"
            style={{ color: btcSignal.candleGreen ? 'var(--green)' : 'var(--red)' }}
          >
            {btcSignal.candleGreen ? t.btcStrength : t.btcWeakness}
          </span>
        </div>
      )}
    </div>
  )
}
