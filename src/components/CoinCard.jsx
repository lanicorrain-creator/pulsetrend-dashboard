import { useState, useRef, useEffect, useMemo } from 'react'
import { TrendingUp, TrendingDown, X, Info } from 'lucide-react'
import { calcKiteGooseTrades, calcNovaConditions } from '../services/signals'
import { T as Translations } from '../i18n'
import TradingViewChart from './TradingViewChart'


const fmtPrice = (n, mode) => {
  if (mode === 'metatrader') {
    // Forex: 4-5 decimals for pairs, 2 for indices/metals > 100
    if (n >= 100) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    if (n >= 1) return n.toFixed(4)
    return n.toFixed(5)
  }
  return n >= 1000 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) :
    n >= 1 ? n.toFixed(4) : n.toFixed(6)
}

function fmtDuration(ms) {
  if (ms == null) return null
  const totalMin = Math.floor(ms / 60000)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

function trendStatusMessage(ms, isGreen, t) {
  if (ms == null) return null
  const totalMin = ms / 60000
  const totalHrs = totalMin / 60
  const accent = isGreen ? 'var(--green)' : 'var(--red)'
  const accentBg = isGreen ? 'color-mix(in srgb, var(--green) 9%, transparent)' : 'color-mix(in srgb, var(--red) 9%, transparent)'
  if (totalHrs > 14) return { text: t.trendReversal, color: '#ff9800', bg: '#ff980018' }
  if (totalHrs >= 1 && totalHrs <= 4) return { text: t.trendStrong, color: accent, bg: accentBg }
  if (totalMin >= 5 && totalHrs < 1) return { text: t.trendFresh, color: accent, bg: accentBg }
  return null
}


function CoinLogo({ src, symbol }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <div className="w-8 h-8 rounded-full bg-[#0d0d0d] border border-[#222] flex items-center justify-center text-[10px] font-bold text-[#555] uppercase">
        {symbol?.slice(0, 2)}
      </div>
    )
  }
  return (
    <img
      src={src}
      alt={symbol}
      onError={() => setFailed(true)}
      className="w-8 h-8 rounded-full bg-[#0d0d0d] border border-[#222] object-contain p-0.5"
    />
  )
}

export default function CoinCard({ data, rank, onAddToHitrunBot, t: tProp, mode = 'crypto' }) {
  const t = tProp || Translations.en
  const { ticker, signal: sig, klines } = data

  // ── Hooks must be called unconditionally (Rules of Hooks) ──────────────────
  const [showInfo, setShowInfo] = useState(false)
  const [showTest, setShowTest] = useState(false)
  const [showChart, setShowChart] = useState(false)

  // sym is used by the noteText initializer — must be null-safe
  const sym = ticker?.symbol ?? ''
  const [noteText, setNoteText] = useState(() => {
    if (!sym) return ''
    try { return JSON.parse(localStorage.getItem('coin_notes') || '{}')[sym] || '' } catch { return '' }
  })
  const [noteEditing, setNoteEditing] = useState(false)
  const noteInputRef = useRef(null)
  const notePreEditRef = useRef('')

  // Guard: after all hooks so React never sees a different hook count
  if (!ticker) return null

  const up = (ticker.change24h ?? 0) >= 0
  const saveNote = (text) => {
    const trimmed = text.trim()
    setNoteText(trimmed)
    setNoteEditing(false)
    try {
      const all = JSON.parse(localStorage.getItem('coin_notes') || '{}')
      if (trimmed) { all[sym] = trimmed } else { delete all[sym] }
      localStorage.setItem('coin_notes', JSON.stringify(all))
    } catch {}
  }


  // Current Trend / candle color (Pine barcolor: ema200_1m vs ema200_5m + close position)
  const cGreen = sig?.candleGreen
  const candleColor = cGreen === true ? 'var(--green)' : cGreen === false ? 'var(--red)' : '#555'
  const candleBg    = cGreen === true ? 'color-mix(in srgb, var(--green) 9%, transparent)' : cGreen === false ? 'color-mix(in srgb, var(--red) 9%, transparent)' : '#ffffff08'

  // Sentiment (1H candle color — same EMA logic as Current Trend but on the 1H timeframe)
  // Yellow when bullish but 1H RSI is overbought (> 60) — caution signal
  const htfGreen = sig?.htfCandleGreen
  const htfRsiOverbought = (sig?.htfRsiMod ?? 50) > 60
  const htfWarn  = htfGreen === true && htfRsiOverbought
  const htfColor = htfWarn ? 'var(--amber)' : htfGreen === true ? 'var(--green)' : htfGreen === false ? 'var(--red)' : '#555'
  const htfBg    = htfWarn ? 'color-mix(in srgb, var(--amber) 9%, transparent)' : htfGreen === true ? 'color-mix(in srgb, var(--green) 9%, transparent)' : htfGreen === false ? 'color-mix(in srgb, var(--red) 9%, transparent)' : '#ffffff08'

  // Overbought / Oversold — plain text, no color coding
  const rsi = sig?.rsiMod ?? 50
  const overbought = rsi > 60
  const obColor = '#888'
  const obBg    = '#ffffff08'

  // Trend duration
  const trendMs = sig?.trendDurationMs
  const trendDur = fmtDuration(trendMs)
  const trendStatus = trendStatusMessage(trendMs, cGreen === true, t)

  // Price action vs 1m EMA200
  const pa = sig?.priceAction
  const paMin = pa ? pa.durationMs / 60000 : 0
  const paBullish = pa && pa.above && cGreen === true && paMin >= 15
  const paBearish = pa && !pa.above && cGreen === false && paMin >= 15
  const paLabel = paBullish ? t.bullish : paBearish ? t.bearish : pa ? t.unpredictable : null
  const paColor = paBullish ? 'var(--green)' : paBearish ? 'var(--red)' : 'var(--amber)'
  const paBg    = paBullish ? 'color-mix(in srgb, var(--green) 9%, transparent)' : paBearish ? 'color-mix(in srgb, var(--red) 9%, transparent)' : 'color-mix(in srgb, var(--amber) 9%, transparent)'

  // Overall score (0–10) based ONLY on the 4 visible card indicators
  // Each indicator contributes equally: +2.5 bullish, -2.5 bearish, 0 neutral
  let scorePts = 0
  if (sig) {
    // Current Trend
    if (cGreen === true) scorePts += 2.5; else if (cGreen === false) scorePts -= 2.5
    // Sentiment
    if (htfGreen === true) scorePts += 2.5; else if (htfGreen === false) scorePts -= 2.5
    // Current Status (overbought/oversold)
    if (overbought) scorePts -= 2.5; else scorePts += 2.5
    // Price Action
    if (paBullish) scorePts += 2.5; else if (paBearish) scorePts -= 2.5
  }
  const scoreRaw   = Math.max(0, Math.min(10, ((scorePts + 10) / 20) * 10))
  const scoreFinal = Math.round(scoreRaw * 10) / 10
  const scoreColor = scoreFinal >= 7 ? 'var(--green)' : scoreFinal <= 3 ? 'var(--red)' : 'var(--amber)'
  const scoreLabel = scoreFinal >= 7 ? t.scoreLabels.bullish : scoreFinal <= 3 ? t.scoreLabels.bearish : t.scoreLabels.neutral

  // Recent signals
  const recentSignals = sig?.recentSignals ?? []


  // Glow when a signal fired within last 5 minutes
  const latestSig = recentSignals[0]
  const latestAge = latestSig ? Date.now() - latestSig.time * (latestSig.time < 1e12 ? 1000 : 1) : Infinity
  const hasRecentSignal = latestAge < 5 * 60 * 1000
  const glowColor = hasRecentSignal
    ? (latestSig.label.includes('LONG') ? 'var(--green)' : latestSig.label.includes('SHORT') ? 'var(--red)' : 'var(--amber)')
    : null

  const coinSymbol = mode !== 'metatrader' ? ticker.symbol.replace('USDT', '').toLowerCase() : null
  const logoUrl = coinSymbol ? `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons/32/color/${coinSymbol}.png` : null

  // Card accent color based on score
  const accentBorderColor = hasRecentSignal
    ? `color-mix(in srgb, ${glowColor} 33%, transparent)`
    : scoreFinal >= 7 ? 'color-mix(in srgb, var(--green) 13%, transparent)' : scoreFinal <= 3 ? 'color-mix(in srgb, var(--red) 13%, transparent)' : 'var(--border-sub)'

  return (
    <div
      className={`bg-[#141414] border rounded-2xl p-5 pb-5 transition-all duration-200 relative min-h-[320px] flex flex-col justify-between ${hasRecentSignal ? 'signal-glow' : 'hover:border-[#333]'}`}
      style={{
        borderColor: accentBorderColor,
        ...(hasRecentSignal ? { '--glow-color': `color-mix(in srgb, ${glowColor} 40%, transparent)` } : undefined),
      }}
    >
      {/* Score color bar — left edge */}
      {sig && (
        <div
          className="absolute left-0 top-4 bottom-4 w-0.5 rounded-full"
          style={{ backgroundColor: scoreFinal >= 7 ? 'color-mix(in srgb, var(--green) 40%, transparent)' : scoreFinal <= 3 ? 'color-mix(in srgb, var(--red) 40%, transparent)' : 'color-mix(in srgb, var(--border-hi) 40%, transparent)' }}
        />
      )}

      {/* ── Header ── */}
      <div className="flex items-start justify-between mb-4 gap-2">
        <div className="flex items-center gap-3 min-w-0 shrink-0">
          {/* Coin logo with rank badge */}
          <div className="relative flex-shrink-0">
            {logoUrl ? (
              <CoinLogo src={logoUrl} symbol={coinSymbol} />
            ) : (
              <div className="w-8 h-8 rounded-full bg-[#0d0d0d] border border-[#222] flex items-center justify-center text-xs font-bold text-[#555]">
                {rank != null ? `#${rank}` : ticker.symbol.replace('USDT','').slice(0,2)}
              </div>
            )}
            {rank != null && logoUrl && (
              <span className="absolute -bottom-1 -right-1 text-[8px] font-bold text-[#555] bg-[#0d0d0d] border border-[#222] rounded-full w-4 h-4 flex items-center justify-center leading-none">
                {rank}
              </span>
            )}
          </div>
          <div>
            <button
              onClick={() => setShowChart(true)}
              className="font-bold text-white text-base leading-tight hover:text-[#f59e0b] transition-colors text-left"
              title="Open TradingView chart"
            >
              {mode === 'metatrader'
                ? (ticker.symbol.includes('/') ? <>{ticker.symbol.split('/')[0]}<span className="text-[#333] font-normal text-xs">/{ticker.symbol.split('/')[1]}</span></> : ticker.symbol)
                : <>{ticker.symbol.replace('USDT', '')}</>
              }
            </button>
            <p className="text-[#444] text-xs">{mode === 'metatrader' ? t.forexSpot5m : ''}</p>
            {/* Coin note */}
            <div className="flex items-center gap-1 mt-0.5">
              {!noteEditing && (
                <button
                  onClick={() => { notePreEditRef.current = noteText; setNoteEditing(true); setTimeout(() => noteInputRef.current?.focus(), 0) }}
                  className="text-[#333] hover:text-[#f59e0b] transition-colors flex-shrink-0"
                  title={noteText ? 'Edit note' : 'Add note'}
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                  </svg>
                </button>
              )}
              {noteEditing ? (
                <input
                  ref={noteInputRef}
                  type="text"
                  value={noteText}
                  maxLength={80}
                  onChange={e => setNoteText(e.target.value)}
                  onBlur={e => saveNote(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') saveNote(e.target.value)
                    if (e.key === 'Escape') { setNoteText(notePreEditRef.current); setNoteEditing(false) }
                  }}
                  placeholder="Add a note…"
                  className="text-[9px] text-[#888] bg-[#0d0d0d] border border-[#333] focus:border-[#f59e0b55] rounded px-1.5 py-0.5 outline-none w-36"
                />
              ) : noteText ? (
                <span
                  onClick={() => { notePreEditRef.current = noteText; setNoteEditing(true); setTimeout(() => noteInputRef.current?.focus(), 0) }}
                  className="text-[9px] text-[#555] hover:text-[#888] cursor-pointer truncate max-w-[120px]"
                  title={noteText}
                >
                  {noteText}
                </span>
              ) : null}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          {sig && klines?.k5m && klines?.k30m && (
            <button
              onClick={() => setShowTest(v => !v)}
              className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                showTest
                  ? 'border-[#10b98144] text-[#10b981]'
                  : 'border-[#222] text-[#555] hover:text-white hover:border-[#444]'
              }`}
            >
              <span className="text-[11px] leading-none">⟢</span>
              NOVA
            </button>
          )}
        </div>
      </div>

      {/* ── NOVA details ── */}
      {showTest && klines && <TestStatsPanel symbol={ticker.symbol} klines={klines} onClose={() => setShowTest(false)} onAddToHitrunBot={onAddToHitrunBot} />}

      {/* ── TradingView Chart Modal ── */}
      {showChart && <TradingViewChart symbol={ticker.symbol} mode={mode} onClose={() => setShowChart(false)} />}

      {/* ── Price + Sparkline ── */}
      <div className="mb-4 flex items-end justify-between">
        <div>
          <p className="text-white font-bold text-2xl">{mode === 'metatrader' ? '' : '$'}{fmtPrice(ticker.price, mode)}</p>
          <div className={`flex items-center gap-1 text-sm font-medium ${up ? 'text-[#05a70a]' : 'text-[#ff0000]'}`}>
            {up ? <TrendingUp size={14}/> : <TrendingDown size={14}/>}
            {up ? '+' : ''}{ticker.change24h.toFixed(2)}%
          </div>
        </div>
        {sig?.sparkline && sig.sparkline.length > 1 && <Sparkline data={sig.sparkline} up={up} />}
      </div>

      {/* ── 3-stat grid ── */}
      <div className="grid grid-cols-3 gap-2 mb-4 text-xs">

        {/* Current Trend (barcolor: 1m/5m EMA relationship) */}
        <div className="bg-[#0d0d0d] rounded-xl p-2.5">
          <p className="text-[#444] mb-1 text-[10px]">{t.currentTrend}</p>
          <span
            className="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold"
            style={{ color: candleColor, backgroundColor: candleBg }}
          >
            {sig ? (cGreen === true ? t.green : cGreen === false ? t.red : '—') : '—'}
          </span>
        </div>

        {/* 1H Sentiment */}
        <div className="bg-[#0d0d0d] rounded-xl p-2.5">
          <p className="text-[#444] mb-1 text-[10px]">{t.sentiment}</p>
          <span
            className="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold"
            style={{ color: htfColor, backgroundColor: htfBg }}
          >
            {sig ? (htfGreen === true ? t.bullish : htfGreen === false ? t.bearish : '—') : '—'}
          </span>
        </div>

        {/* Overbought / Oversold */}
        <div className="bg-[#0d0d0d] rounded-xl p-2.5">
          <p className="text-[#444] mb-1 text-[10px]">{t.currentStatus}</p>
          <span
            className="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold"
            style={{ color: obColor, backgroundColor: obBg }}
          >
            {sig ? (overbought ? t.overbought : t.oversold) : '—'}
          </span>
        </div>
      </div>

      {/* ── Trend Duration ── */}
      {sig && trendDur && (
        <div className="mb-4">
          <div className="bg-[#0d0d0d] rounded-xl p-2.5 flex items-center justify-between">
            <p className="text-[#444] text-[10px]">{t.currentTrendDuration}</p>
            <span className="text-[11px] font-bold" style={{ color: candleColor }}>
              {trendDur}
            </span>
          </div>
        </div>
      )}

      {/* ── Price Action ── */}
      {sig && paLabel && (
        <div className="mb-4">
          <div className="bg-[#0d0d0d] rounded-xl p-2.5 flex items-center justify-between">
            <p className="text-[#444] text-[10px]">{t.currentPriceAction}</p>
            <span
              className="px-2 py-0.5 rounded-md text-[10px] font-bold"
              style={{ color: paColor, backgroundColor: paBg }}
            >
              {paLabel}
            </span>
          </div>
        </div>
      )}


      {!sig && (
        <div className="border-t border-[#1a1a1a] pt-3 text-[#333] text-xs">{t.loadingSignals}</div>
      )}

      {/* ── Overall Score + Info ── */}
      {sig && (
        <div className="mt-3 border-t border-[#1a1a1a] pt-3 flex items-center justify-between">
          <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.overallScore}</span>
          <div className="flex items-center gap-2">
            <span
              className="text-xs font-bold px-2 py-0.5 rounded-lg"
              style={{ color: scoreColor, backgroundColor: scoreColor + '22' }}
            >
              {scoreLabel}
            </span>
            <div className="relative">
              <button
                onClick={() => setShowInfo(v => !v)}
                className="flex items-center justify-center w-5 h-5 rounded-full border border-[#222] text-[#555] hover:text-white hover:border-[#444] transition-colors"
              >
                <Info size={10} />
              </button>
              {showInfo && (
                <div className="absolute right-0 bottom-full mb-1 z-50 w-64 p-3 bg-[#1a1a1a] border border-[#333] rounded-xl shadow-lg text-[10px] text-[#999] leading-relaxed space-y-2">
                  <div>
                    <p className="text-[#ccc] font-semibold">{t.currentTrendInfo}</p>
                    <p>{t.currentTrendInfoDesc}</p>
                    <p className="text-[#f59e0b] mt-0.5">{t.currentTrendInfoNote}</p>
                  </div>
                  <div>
                    <p className="text-[#ccc] font-semibold">{t.sentimentWindowInfo}</p>
                    <p>{t.sentimentWindowDesc}</p>
                  </div>
                  <div>
                    <p className="text-[#ccc] font-semibold">{t.currentStatusInfo}</p>
                    <p>{t.currentStatusDesc}</p>
                  </div>
                  <div>
                    <p className="text-[#ccc] font-semibold">{t.priceActionInfo}</p>
                    <p>{t.priceActionDesc}</p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// NovaGauge — Squeeze Compression Meter
// ─────────────────────────────────────────────────────────────────────────────
function formatChopTime(bars, tfMinutes) {
  const totalMins = bars * tfMinutes
  const d = Math.floor(totalMins / 1440)
  const h = Math.floor((totalMins % 1440) / 60)
  const m = totalMins % 60
  const parts = []
  if (d > 0) parts.push(`${d}d`)
  if (h > 0) parts.push(`${h}h`)
  if (m > 0 || parts.length === 0) parts.push(`${m}m`)
  return parts.join(' ')
}

function NovaGauge({ klines }) {
  const [showNovaInfo, setShowNovaInfo] = useState(false)

  const conditions = useMemo(() => {
    if (!klines?.k1h) return null
    return calcNovaConditions(klines.k1h, klines.k3h, klines.k4h, klines.k15m)
  }, [klines])

  if (!conditions) return null

  const { rvol, adx, chopDurationBars = 0 } = conditions

  const CHART_TF       = 15   // 15m bars
  const MAX_COMP_HOURS = 48   // 100% = 48h of compression

  const totalMins  = chopDurationBars * CHART_TF
  const totalHours = totalMins / 60
  const pct        = Math.min((totalHours / MAX_COMP_HOURS) * 100, 100)
  const timeStr    = formatChopTime(chopDurationBars, CHART_TF)

  const state       = pct >= 76 ? 'coiled' : pct >= 31 ? 'maturing' : 'early'
  const stateColor  = state === 'coiled' ? '#10b981' : state === 'maturing' ? '#f59e0b' : '#ef4444'
  const stateLabel  = state === 'coiled' ? 'Maximum Squeeze' : state === 'maturing' ? 'Building Pressure' : 'Low Probability Setup'
  const stateSub    = state === 'coiled' ? 'System Armed — Breakout Imminent' : state === 'maturing' ? 'Monitoring macro squeeze' : 'Chop forming — Await compression'

  // Gauge geometry
  const W = 164, H = 96
  const cx = W / 2, cy = H - 6
  const R = 72, r = 47

  const toAngle = (v) => Math.PI - (v / 100) * Math.PI

  const arcPath = (a1, a2, oR, iR) => {
    const x1o = cx + oR * Math.cos(a1), y1o = cy - oR * Math.sin(a1)
    const x2o = cx + oR * Math.cos(a2), y2o = cy - oR * Math.sin(a2)
    const x1i = cx + iR * Math.cos(a1), y1i = cy - iR * Math.sin(a1)
    const x2i = cx + iR * Math.cos(a2), y2i = cy - iR * Math.sin(a2)
    const laf = Math.abs(a2 - a1) > Math.PI ? 1 : 0
    return `M ${x1o} ${y1o} A ${oR} ${oR} 0 ${laf} 0 ${x2o} ${y2o} L ${x2i} ${y2i} A ${iR} ${iR} 0 ${laf} 1 ${x1i} ${y1i} Z`
  }

  const aZ1 = toAngle(30)
  const aZ2 = toAngle(75)
  const aE  = toAngle(100)
  const nA  = toAngle(Math.min(pct, 100))
  const nx  = cx + (R - 4) * Math.cos(nA)
  const ny  = cy - (R - 4) * Math.sin(nA)

  const rvolColor = rvol >= 1.5 ? '#10b981' : '#ef4444'
  const adxColor  = adx  >= 30  ? '#10b981' : '#f59e0b'

  return (
    <div className="px-3 py-3 border-b border-[#1a1a1a]">
      {/* Info modal */}
      {showNovaInfo && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75" onClick={() => setShowNovaInfo(false)}>
          <div className="relative w-[92vw] max-w-md bg-[#0e0e0e] border border-[#ef444433] rounded-2xl p-5 shadow-2xl mx-4" onClick={e => e.stopPropagation()}>
            <button className="absolute top-3 right-3 text-[#555] hover:text-white text-sm" onClick={() => setShowNovaInfo(false)}>✕</button>
            <p className="text-[11px] font-bold text-[#ef4444] uppercase tracking-widest mb-4">Squeeze Compression Meter</p>
            <div className="space-y-3 text-[10px] leading-relaxed text-[#888]">
              <div>
                <span className="text-red-400 font-bold">🔴 Low Probability Setup</span>
                <p className="mt-0.5 text-[#555]">Compression is in early formation. Directional bias is not yet established. Signal entries at this stage carry elevated false-positive risk. Insufficient compression — monitor for continuation.</p>
              </div>
              <div>
                <span className="text-yellow-400 font-bold">🟡 Building Pressure</span>
                <p className="mt-0.5 text-[#555]">Compression is maturing. Price range is tightening over a significant time window. Not yet at statistical threshold — monitor for continuation of squeeze.</p>
              </div>
              <div>
                <span className="text-emerald-400 font-bold">🟢 Maximum Squeeze</span>
                <p className="mt-0.5 text-[#555]">Compression has reached the upper boundary of the expected range. Probability of a volatility expansion is elevated.</p>
              </div>
              <div className="border-t border-[#1a1a1a] pt-3 space-y-2">
                <div><span className="text-white font-semibold">RVOL</span><span className="text-[#555]"> — Current volume relative to the 50-bar average. ≥1.5× indicates above-average participation. Below 1.5× suggests low liquidity — breakout confirmation is weaker.</span></div>
                <div><span className="text-white font-semibold">ADX</span><span className="text-[#555]"> — Measures trend strength post-breakout. Below 30 = trend not yet confirmed. Above 30 = directional move is establishing.</span></div>
                <div><span className="text-white font-semibold">Squeeze %</span><span className="text-[#555]"> — Where the current compression duration sits relative to the 48h maximum window. 100% = fully mature squeeze.</span></div>
                <div><span className="text-white font-semibold">Coil Duration</span><span className="text-[#555]"> — The central time metric that tracks exactly how long the pressure has been building.</span></div>
              </div>
              <p className="text-[9px] text-[#333] italic border-t border-[#1a1a1a] pt-3">The above metrics are for reference only. They do not guarantee results.</p>
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between mb-1.5">
        <p className="text-[9px] uppercase tracking-wider text-[#333] font-bold">Squeeze Compression Meter</p>
        <button onClick={() => setShowNovaInfo(true)}
          className="text-[10px] font-bold text-[#ef4444] hover:text-red-300 leading-none select-none cursor-pointer bg-[#ef444418] hover:bg-[#ef444430] rounded-full w-4 h-4 flex items-center justify-center transition-colors"
          title="How this works">i</button>
      </div>
      <div className="flex items-start gap-2">

        {/* Gauge */}
        <div className="flex flex-col items-center flex-shrink-0">
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ overflow: 'visible' }}>
            {/* Track */}
            <path d={arcPath(Math.PI, 0, R, r)} fill="#111" />
            {/* Zone backgrounds */}
            <path d={arcPath(Math.PI, aZ1, R, r)} fill="#ef444410" />
            <path d={arcPath(aZ1,    aZ2, R, r)} fill="#f59e0b10" />
            <path d={arcPath(aZ2,    aE,  R, r)} fill="#10b98110" />
            {/* Filled progress arc */}
            <path d={arcPath(Math.PI, nA, R, r)} fill={stateColor} opacity="0.5"
              style={{ transition: 'all 0.6s ease' }} />
            {/* Dividers */}
            {[30, 75].map(v => {
              const a  = toAngle(v)
              const ox = cx + R * Math.cos(a), oy = cy - R * Math.sin(a)
              const ix = cx + r * Math.cos(a), iy = cy - r * Math.sin(a)
              return <line key={v} x1={ix} y1={iy} x2={ox} y2={oy} stroke="#0a0a0a" strokeWidth="1.5" />
            })}
            {/* Zone labels */}
            <text x={cx - R + 1}  y={cy + 4}      fill="#ef4444" fontSize="5.5" opacity="0.45" fontFamily="Inter,sans-serif">LOW</text>
            <text x={cx - 7}      y={cy - R + 12}  fill="#f59e0b" fontSize="5.5" opacity="0.45" fontFamily="Inter,sans-serif">MED</text>
            <text x={cx + R - 21} y={cy + 4}      fill="#10b981" fontSize="5.5" opacity="0.45" fontFamily="Inter,sans-serif">HIGH</text>
            {/* Needle */}
            <line x1={cx} y1={cy} x2={nx} y2={ny}
              stroke={stateColor} strokeWidth="2.5" strokeLinecap="round"
              style={{ transition: 'all 0.6s ease' }} />
            <circle cx={cx} cy={cy} r="5"   fill={stateColor} />
            <circle cx={cx} cy={cy} r="2.2" fill="#080808" />
            {/* Time label */}
            <text x={cx} y={cy - 15} textAnchor="middle"
              fill="white" fontSize="13" fontWeight="bold" fontFamily="Inter,sans-serif"
              style={{ transition: 'all 0.4s ease' }}>{timeStr}</text>
            <text x={cx} y={cy - 4} textAnchor="middle"
              fill="#383838" fontSize="5.5" fontFamily="Inter,sans-serif">compression</text>
          </svg>
          <div className="text-center -mt-1">
            <p className="text-[10px] font-bold leading-tight" style={{ color: stateColor }}>{stateLabel}</p>
            <p className="text-[8px] mt-0.5" style={{ color: '#383838' }}>{stateSub}</p>
          </div>
        </div>

        {/* Right column */}
        <div className="flex flex-col gap-2 pt-2 flex-1 min-w-0">
          {/* RVOL */}
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[8px] uppercase font-bold" style={{ color: '#2a2a2a' }}>RVOL <span className="normal-case font-normal" style={{ color: '#222' }}>inst. flow</span></p>
              <p className="text-[11px] font-bold leading-tight" style={{ color: rvolColor }}>{rvol}×</p>
            </div>
            <span className="text-[8px] px-1.5 py-0.5 rounded font-bold"
              style={{ background: rvolColor + '20', color: rvolColor }}>
              {rvol >= 1.5 ? '✓' : '✗'}
            </span>
          </div>
          <div className="border-t border-[#181818]" />
          {/* ADX */}
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[8px] uppercase font-bold" style={{ color: '#2a2a2a' }}>ADX <span className="normal-case font-normal" style={{ color: '#222' }}>trend str.</span></p>
              <p className="text-[11px] font-bold leading-tight" style={{ color: adxColor }}>{adx}</p>
            </div>
            <span className="text-[8px] px-1.5 py-0.5 rounded font-bold"
              style={{ background: adxColor + '20', color: adxColor }}>
              {adx >= 30 ? '✓' : '~'}
            </span>
          </div>
          <div className="border-t border-[#181818]" />
          {/* Squeeze % */}
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[8px] uppercase font-bold" style={{ color: '#2a2a2a' }}>Squeeze <span className="normal-case font-normal" style={{ color: '#222' }}>intensity</span></p>
              <p className="text-[11px] font-bold leading-tight" style={{ color: stateColor }}>{Math.round(pct)}%</p>
            </div>
            <span className="text-[8px] px-1.5 py-0.5 rounded font-bold"
              style={{ background: stateColor + '20', color: stateColor }}>
              {state === 'coiled' ? '🔥' : state === 'maturing' ? '⚡' : '—'}
            </span>
          </div>
        </div>

      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST — Kite + Golden Goose Combo backtester
// ─────────────────────────────────────────────────────────────────────────────
function TestStatsPanel({ symbol, klines, onClose, onAddToHitrunBot }) {
  const [simMode, setSimMode]             = useState('compound')
  const [tradeLeverage, setTradeLeverage] = useState(1)
  const [tradeAmount, setTradeAmount]     = useState('')
  const [showTradeConfig, setShowTradeConfig] = useState(false)
  const [addedHitrun, setAddedHitrun]     = useState(false)

  // Compute current open trade from Kite + Goose strategy
  const openTrade = useMemo(() => {
    if (!klines?.k15m || !klines?.k1h || !klines?.k3h || !klines?.k4h || !klines?.k1m || !klines?.k3m) {
      return null
    }
    try {
      const trades = calcKiteGooseTrades(klines.k15m, klines.k1h, klines.k3h, klines.k4h, klines.k1m, klines.k3m, { leverage: tradeLeverage })
      if (trades.length > 0 && trades[0].result === 'open') return trades[0]
    } catch(e) { console.error('[NOVA] error:', e) }
    return null
  }, [klines, tradeLeverage])

  const ALL_LEVERAGES = [1,2,3,4,5,6,7,8,9,10,12,15,20,25,30,40,50,75,100]

  const testColor = '#3b82f6'

  return (
    <div className="mb-4 bg-[#0a0a0a] border border-[#3b82f622] rounded-xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-[#1a1a1a]">
        <p className="text-[10px] uppercase tracking-wider font-bold" style={{ color: testColor }}>⟢ NOVA</p>
        <button onClick={onClose} className="text-[#333] hover:text-[#888] transition-colors ml-1">
          <X size={12} />
        </button>
      </div>

      {/* Trade config */}
      <div className="px-3 py-2.5 border-b border-[#1a1a1a]">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-0.5 bg-[#111] border border-[#222] rounded-md p-0.5">
              <button onClick={() => setSimMode('compound')}
                className={`px-2 py-0.5 rounded text-[9px] font-bold transition-colors ${simMode === 'compound' ? 'bg-[#1a1a1a] text-[#3b82f6]' : 'text-[#444] hover:text-[#666]'}`}>
                Compound
              </button>
              <button onClick={() => setSimMode('fixed')}
                className={`px-2 py-0.5 rounded text-[9px] font-bold transition-colors ${simMode === 'fixed' ? 'bg-[#1a1a1a] text-[#3b82f6]' : 'text-[#444] hover:text-[#666]'}`}>
                Fixed
              </button>
            </div>
            <span className="text-[#444] text-[9px] font-bold">{tradeLeverage}x</span>
          </div>
          <button onClick={() => setShowTradeConfig(v => !v)}
            className={`text-[8px] font-bold px-2 py-1 rounded-lg border transition-colors ${showTradeConfig ? 'border-[#3b82f6] text-[#111] bg-[#3b82f6]' : 'border-[#3b82f688] text-[#3b82f6] bg-[#3b82f615] hover:bg-[#3b82f6] hover:text-[#111]'}`}>
            ⚙ Edit
          </button>
        </div>

        {showTradeConfig && (
          <div className="grid grid-cols-2 gap-2 mb-2 pb-2 border-b border-[#1a1a1a]">
            <div>
              <p className="text-[#333] text-[8px] uppercase mb-1">Amount ($)</p>
              <input type="number" min="1" placeholder="1000" value={tradeAmount}
                onChange={e => setTradeAmount(e.target.value)}
                className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#3b82f655] text-white text-[10px] font-bold rounded-md px-2 py-1 outline-none" />
            </div>
            <div>
              <p className="text-[#333] text-[8px] uppercase mb-1">Leverage</p>
              <select value={tradeLeverage} onChange={e => setTradeLeverage(Number(e.target.value))}
                className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#3b82f655] text-white text-[10px] font-bold rounded-md px-2 py-1 outline-none cursor-pointer">
                {ALL_LEVERAGES.map(lv => <option key={lv} value={lv}>{lv}x</option>)}
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Timeframes */}
      <div className="px-3 py-2.5 border-b border-[#1a1a1a]">
        <div className="flex flex-wrap gap-1.5">
          {['1m','3m','15m','1h','3h','4h'].map(tf => (
            <span key={tf} className="text-[9px] font-bold px-2 py-0.5 rounded-md bg-[#3b82f60c] border border-[#3b82f620] text-[#3b82f6]">{tf}</span>
          ))}
        </div>
      </div>

      {/* Conditions Gauge */}
      <NovaGauge klines={klines} />

      {/* Current open trade */}
      <div className="px-3 py-3 border-b border-[#1a1a1a]">
        {openTrade ? (() => {
          const pnl = openTrade.pctChange * tradeLeverage
          const pnlColor = pnl >= 0 ? '#05a70a' : '#ff4444'
          const hrs = openTrade.durationMs ? Math.floor(openTrade.durationMs / 3600000) : null
          const durLabel = hrs != null ? (hrs >= 24 ? `${Math.floor(hrs/24)}d ${hrs%24}h` : `${hrs}h`) : null
          return (
            <div className={`rounded-lg px-3 py-2.5 border ${openTrade.type === 'LONG' ? 'bg-[#05a70a0d] border-[#05a70a33]' : 'bg-[#ff00000d] border-[#ff000033]'}`}>
              <div className="flex items-center justify-between mb-1.5">
                <span className={`text-[10px] font-bold ${openTrade.type === 'LONG' ? 'text-[#05a70a]' : 'text-[#ff4444]'}`}>
                  {openTrade.type === 'LONG' ? '↑ Long' : '↓ Short'}
                </span>
                <span className="text-[10px] font-bold tabular-nums" style={{ color: pnlColor }}>
                  {pnl >= 0 ? '+' : ''}{pnl.toFixed(2)}%
                </span>
              </div>
              <div className="flex items-center gap-3 text-[9px] text-[#555]">
                <span>Entry <span className="text-[#aaa] font-bold">${openTrade.entry.toFixed(4)}</span></span>
                <span>Now <span className="text-[#aaa] font-bold">${openTrade.exit.toFixed(4)}</span></span>
                {durLabel && <span className="ml-auto">{durLabel}</span>}
              </div>
            </div>
          )
        })() : (
          <div className="flex items-center gap-2 text-[#333] text-[9px]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#333]" />
            No open trade — waiting for signal
          </div>
        )}
      </div>

      {/* Info notice */}
      <div className="px-3 py-4">
        <div className="bg-[#3b82f608] border border-[#3b82f615] rounded-lg px-3 py-3">
          <p className="text-[10px] leading-relaxed text-[#555]">
            Due to Bybit's limited 1m/3m data history, traditional backtesting will yield inaccurate results. Maximize performance by taking profits manually during active sessions, and deploy the bot as an automated safety net to capture unexpected volatility while offline or asleep. Because this system relies heavily on momentum, it is not recommended for sideways markets. Only deploy the bot when you are anticipating a significant directional move up or down
          </p>
        </div>
      </div>

      {/* Add to NOVA bot */}
      {onAddToHitrunBot && (
        <div className="px-3 pb-3">
          <button
            onClick={() => {
              const cfg = {
                amount: tradeAmount ? parseFloat(tradeAmount) : null,
                leverage: tradeLeverage,
              }
              onAddToHitrunBot(symbol, '15', '15m', cfg)
              setAddedHitrun(true)
            }}
            className={`w-full py-1.5 rounded-lg text-[10px] font-bold transition-colors border flex items-center justify-center gap-1.5 ${
              addedHitrun
                ? 'border-[#3b82f644] text-[#3b82f6] bg-[#3b82f611]'
                : 'border-[#3b82f644] text-[#3b82f6] bg-[#3b82f611] hover:bg-[#3b82f622]'
            }`}>
            {addedHitrun ? <>✓ Added to NOVA</> : <>⟢ Add to NOVA — {symbol}</>}
          </button>
        </div>
      )}
    </div>
  )
}

function Sparkline({ data, up }) {
  const w = 80, h = 32, pad = 2
  const min = Math.min(...data)
  const max = Math.max(...data)
  const range = max - min || 1
  const points = data.map((v, i) => {
    const x = pad + (i / (data.length - 1)) * (w - pad * 2)
    const y = pad + (1 - (v - min) / range) * (h - pad * 2)
    return `${x},${y}`
  }).join(' ')
  const color = up ? 'var(--green)' : 'var(--red)'
  return (
    <svg width={w} height={h} className="flex-shrink-0">
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.7"
      />
    </svg>
  )
}
