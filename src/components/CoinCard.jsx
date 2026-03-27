import { useState, useRef, useEffect, useMemo } from 'react'
import { TrendingUp, TrendingDown, X, Info } from 'lucide-react'
import { calcSignalStats, calcSignals, calcTrendChangeTrades, calcTrendRideSignals, calcKiteVwapTrades, calcEvaTrades, calcVidyaTrades, calcKiteGooseTrades, calcNovaConditions } from '../services/signals'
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

export default function CoinCard({ data, rank, onAddToBot, botPairs, onAddToTrendBot, trendBotPairs, onAddToEvaBot, evaBotPairs, onAddToHitrunBot, hitrunBotPairs, t: tProp, mode = 'crypto' }) {
  const t = tProp || Translations.en
  const { ticker, signal: sig, klines, htfVwaps, crossEmas } = data

  // ── Hooks must be called unconditionally (Rules of Hooks) ──────────────────
  const [showInfo, setShowInfo] = useState(false)
  const [showStats, setShowStats] = useState(false)
  const [showEva, setShowEva] = useState(false)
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


  // Use all available kline data for maximum backtest history
  // Slice to match bot's fetch limits exactly so VWAP values are identical
  const siaK1h  = klines?.k1h  ? klines.k1h.slice(-1440)  : null
  const siaK3h  = klines?.k3h  ? klines.k3h.slice(-480)   : null
  const siaK4h  = klines?.k4h  ? klines.k4h.slice(-360)   : null

  // Quick trend profitability check for stats button color
  // Uses Kite VWAP strategy (4-TF VWAP confluence) — bar counts match bot exactly
  const _trendTrades = klines ? calcKiteVwapTrades(null, null, siaK1h, siaK3h, siaK4h) : []
  const _trendClosed = _trendTrades.filter(tr => tr.result !== 'open')
  const _trendHasData = _trendClosed.length > 0
  const _trendProfitable = (() => {
    if (_trendClosed.length === 0) return null  // no data yet
    let bal = 1000, peak = 1000
    for (const tr of [..._trendClosed].reverse()) {
      const rawPnl = bal * (tr.pctChange ?? 0) / 100 * 10
      const fees   = bal * 10 * 0.06 / 100 * 2
      bal += rawPnl - fees
      if (bal <= 0) return false
      if (bal > peak) peak = bal
    }
    return bal > 1000
  })()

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
            <div className="flex items-center gap-1">
              <button
                onClick={() => { setShowStats(v => !v); setShowEva(false); setShowTest(false) }}
                className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                  showStats
                    ? 'border-[#f59e0b44] text-[#f59e0b]'
                    : 'border-[#222] text-[#555] hover:text-white hover:border-[#444]'
                }`}
              >
                <span className="text-[11px] leading-none">👧</span>
                SIA
              </button>
              <button
                onClick={() => { setShowEva(v => !v); setShowStats(false); setShowTest(false) }}
                className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                  showEva
                    ? 'border-[#818cf844] text-[#818cf8]'
                    : 'border-[#222] text-[#555] hover:text-white hover:border-[#444]'
                }`}
              >
                <span className="text-[11px] leading-none">👧🏻</span>
                EVA
              </button>
              <button
                onClick={() => { setShowTest(v => !v); setShowStats(false); setShowEva(false) }}
                className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                  showTest
                    ? 'border-[#10b98144] text-[#10b981]'
                    : 'border-[#222] text-[#555] hover:text-white hover:border-[#444]'
                }`}
              >
                <span className="text-[11px] leading-none">⟢</span>
                NOVA
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ── Stats Window ── */}
      {showStats && klines && <SignalStatsPanel recentSignals={recentSignals} symbol={ticker.symbol} klines={klines} htfVwaps={htfVwaps} crossEmas={crossEmas} onClose={() => setShowStats(false)} onAddToBot={onAddToBot} botPairs={botPairs} onAddToTrendBot={onAddToTrendBot} trendBotPairs={trendBotPairs} t={t} mode={mode} />}
      {showEva && <EvaStatsPanel symbol={ticker.symbol} klines={klines} onClose={() => setShowEva(false)} onAddToTrendBot={onAddToTrendBot} trendBotPairs={trendBotPairs} onAddToEvaBot={onAddToEvaBot} evaBotPairs={evaBotPairs} t={t} mode={mode} />}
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

const TF_OPTIONS = [
  { label: '1m',  key: 'k1m',  tf: '1'  },
  { label: '3m',  key: 'k3m',  tf: '3'  },
  { label: '5m',  key: 'k5m',  tf: '5'  },
  { label: '15m', key: 'k15m', tf: '15' },
  { label: '30m', key: 'k30m', tf: '30' },
]

const SIM_MAX_DCAS = 2
const SIM_SLICES  = 1 + SIM_MAX_DCAS  // capital split into 3 equal slices
const SIM_FEE_PCT = 0.06  // taker fee per side (entry + exit)

const LEVERAGE_OPTIONS_FOREX = [50, 100, 200, 300, 400, 500]

// ═══════════════════════════════════════════════════════════════════════════════
// Scalp Panel — Strong LONG/SHORT signals on 1m/3m/5m/15m with DCA + auto-optimize
// ═══════════════════════════════════════════════════════════════════════════════
const SCALP_TFS = [
  { label: '1m',  key: 'k1m',  tf: '1'  },
  { label: '3m',  key: 'k3m',  tf: '3'  },
  { label: '5m',  key: 'k5m',  tf: '5'  },
  { label: '15m', key: 'k15m', tf: '15' },
]

function SignalStatsPanel({ recentSignals, symbol, klines, htfVwaps, crossEmas, onClose, onAddToBot, botPairs, onAddToTrendBot, trendBotPairs, t: tProp, mode = 'crypto' }) {
  const t = tProp || Translations.en
  const isForex = mode === 'metatrader'
  const [leverage, setLeverage] = useState(isForex ? 100 : 1)

  // Forex: filter standard forex ratios by volatility safety (same 0.8 buffer as crypto)
  // profitableLeverages computed after trendMaxSwing is known (see below)
  const profitableLeverages = null  // placeholder — overridden below for forex

  // Show TFs that have signal data
  const availableTfs = TF_OPTIONS.filter(opt => {
    const candles = klines?.[opt.key]
    if (!candles || candles.length === 0) return false
    return recentSignals && recentSignals.length > 0
  })

  const [showPnl, setShowPnl] = useState(true)
  const [activeTab, setActiveTab] = useState('trend')  // 'signals' | 'trend'
  const [showInfoTooltip, setShowInfoTooltip] = useState(false)
  const infoIconRef = useRef(null)
  const [showReturnTooltip, setShowReturnTooltip] = useState(false)
  const returnIconRef = useRef(null)
  const [showPeriodTooltip, setShowPeriodTooltip] = useState(false)
  const periodIconRef = useRef(null)
  const [statTip, setStatTip] = useState(null)  // 'winRate' | 'trades' | 'avgMove' | 'volatility'
  const winRateRef  = useRef(null)
  const tradesRef   = useRef(null)
  const avgMoveRef  = useRef(null)
  const volatilityRef = useRef(null)

  // ── Trade config (for Add to Bot) ────────────────────────────────────────────
  const [showTradeConfig, setShowTradeConfig] = useState(false)
  const [tradeAmount, setTradeAmount] = useState('')         // '' = auto (balance ÷ pairs), or fixed $ amount
  const [tradeLeverage, setTradeLeverage] = useState(isForex ? 50 : 1)
  // capitalPct removed — always uses full auto-split allocation
  // Track adds this session only — so removing + re-adding always starts fresh (no pre-fill from saved state)
  const [addedThisSession, setAddedThisSession] = useState(false)
  // Sim mode: compound (balance grows/shrinks each trade) vs fixed (always trades same $ amount)
  const [simMode, setSimMode] = useState('compound')
  // User-defined SL/TP (as % of account, leveraged). Empty = disabled.
  const [userSL, setUserSL] = useState('')
  const [userTP, setUserTP] = useState('')
  const [autoOptDone, setAutoOptDone] = useState(false)

  // Slice to match bot's fetch limits exactly so VWAP values are identical
  const siaK1h = klines?.k1h  ? klines.k1h.slice(-1440)  : null
  const siaK3h = klines?.k3h  ? klines.k3h.slice(-480)   : null
  const siaK4h = klines?.k4h  ? klines.k4h.slice(-360)   : null

  // ── Kite VWAP simulation (replaces old Trend Change) ────────────────────────
  const TREND_FEE_PCT = 0.06
  const _siaSL = userSL !== '' && !isNaN(parseFloat(userSL)) ? parseFloat(userSL) : null
  const _siaTP = userTP !== '' && !isNaN(parseFloat(userTP)) ? parseFloat(userTP) : null

  const trendTrades = calcKiteVwapTrades(null, null, siaK1h, siaK3h, siaK4h, { slPct: _siaSL, tpPct: _siaTP, leverage: tradeLeverage })
  const trendClosed = trendTrades.filter(tr => tr.result !== 'open')
  const trendOpen   = trendTrades.find(tr => tr.result === 'open') ?? null

  const _slPctRaw = _siaSL
  const _tpPctRaw = _siaTP
  const trendClosedAdj = trendClosed.map(tr => {
    const slUnlev = _slPctRaw != null ? _slPctRaw / tradeLeverage : null
    const tpUnlev = _tpPctRaw != null ? _tpPctRaw / tradeLeverage : null
    const slHit = slUnlev != null && (tr.maxAdverse ?? 0) >= slUnlev
    const tpHit = tpUnlev != null && (tr.maxFavorable ?? 0) >= tpUnlev
    // SL takes priority (hit first in worst case)
    if (slHit && tpHit) {
      // Both could have been hit — can't know order from bar data, assume SL hit first (conservative)
      return { ...tr, result: 'loss', pctChange: -slUnlev }
    }
    if (slHit) return { ...tr, result: 'loss', pctChange: -slUnlev }
    if (tpHit) return { ...tr, result: 'win', pctChange: tpUnlev }
    return tr
  })
  const trendWins   = trendClosedAdj.filter(tr => tr.result === 'win').length
  const trendLosses = trendClosedAdj.filter(tr => tr.result === 'loss').length
  const trendWinRate = trendClosedAdj.length > 0 ? Math.round((trendWins / trendClosedAdj.length) * 100) : null
  const trendLongWins   = trendClosedAdj.filter(tr => tr.type === 'LONG'  && tr.result === 'win').length
  const trendLongLosses = trendClosedAdj.filter(tr => tr.type === 'LONG'  && tr.result === 'loss').length
  const trendShortWins  = trendClosedAdj.filter(tr => tr.type === 'SHORT' && tr.result === 'win').length
  const trendShortLosses= trendClosedAdj.filter(tr => tr.type === 'SHORT' && tr.result === 'loss').length
  const trendAvgWin  = trendWins   > 0 ? trendClosedAdj.filter(tr => tr.result === 'win').reduce((a, b)  => a + Math.abs(b.pctChange ?? 0), 0) / trendWins   : null
  const trendAvgLoss = trendLosses > 0 ? trendClosedAdj.filter(tr => tr.result === 'loss').reduce((a, b) => a + Math.abs(b.pctChange ?? 0), 0) / trendLosses : null

  // Volatility: max adverse excursion across all trades (biggest intra-trade swing against position)
  const allTrades = [...trendClosed, ...(trendOpen ? [trendOpen] : [])]
  const trendMaxSwing = allTrades.length > 0 ? Math.max(...allTrades.map(tr => tr.maxAdverse ?? 0)) : null
  const trendAvgSwing = allTrades.length > 0 ? allTrades.reduce((a, tr) => a + (tr.maxAdverse ?? 0), 0) / allTrades.length : null

  // Safe leverage: when SL is active it caps max loss per trade, so use SL-based cap.
  // Without SL, fall back to volatility-based cap (liquidation protection with 20% buffer).
  const slPctForLev = userSL !== '' && !isNaN(parseFloat(userSL)) ? parseFloat(userSL) : null
  const maxSafeLev = slPctForLev != null && slPctForLev > 0
    ? Math.floor(100 / slPctForLev)
    : (trendMaxSwing != null && trendMaxSwing > 0
        ? Math.floor((100 / trendMaxSwing) * 0.8)
        : null)

  // Forex uses standard broker ratios (1:50 → 1:500); crypto uses fine-grained steps up to 125x
  const ALL_LEVERAGES_CRYPTO = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,30,35,40,45,50,60,70,75,80,90,100,125]
  const ALL_LEVERAGES_FOREX  = [10, 20, 30, 40, 50, 100, 200, 300, 400, 500]
  const ALL_LEVERAGES = isForex ? ALL_LEVERAGES_FOREX : ALL_LEVERAGES_CRYPTO

  const safeLeveragesRaw = maxSafeLev != null
    ? ALL_LEVERAGES.filter(lv => lv <= maxSafeLev)
    : ALL_LEVERAGES
  // For forex: always show at least 1:50 so the selector is never empty.
  // Volatile instruments (metals, indices) may have maxSafeLev < 50 — still show
  // the minimum option so the user can see a selection, just greyed by context.
  const safeLeverages = isForex && safeLeveragesRaw.length === 0
    ? [ALL_LEVERAGES_FOREX[0]]
    : safeLeveragesRaw

  // Auto-clamp tradeLeverage if it exceeds the safe max
  useEffect(() => {
    if (maxSafeLev != null && tradeLeverage > maxSafeLev) {
      const clamped = safeLeverages.length > 0 ? safeLeverages[safeLeverages.length - 1] : (isForex ? 50 : 1)
      setTradeLeverage(clamped)
    }
  }, [maxSafeLev])

  // Equity curve — driven by live trade config inputs
  const TREND_LEV = tradeLeverage
  const trendCapFrac = 1.0
  const trendStartCapital = tradeAmount ? parseFloat(tradeAmount) || 1000 : 1000
  const trendClosedChron = [...trendClosed].reverse()

  // User SL/TP: entered as % of leveraged account. Convert to unleveraged price % threshold.
  const slPct = userSL !== '' && !isNaN(parseFloat(userSL)) ? parseFloat(userSL) : null
  const tpPct = userTP !== '' && !isNaN(parseFloat(userTP)) ? parseFloat(userTP) : null
  // applySlTp checks maxAdverse (worst intra-trade price move against position) to see if SL
  // was hit during the trade. If maxAdverse >= slUnlev, the trade exited at SL = -slPct% account.
  // Similarly checks maxFavorable for TP if available. Falls back to capping pctChange.
  const applySlTp = (pct, maxAdverse, maxFavorable) => {
    const slUnlev = slPct != null ? (slPct / TREND_LEV) : null   // price % that triggers SL
    const tpUnlev = tpPct != null ? (tpPct / TREND_LEV) : null   // price % that triggers TP
    // SL check: if worst intra-trade adverse move exceeded SL threshold, the trade was stopped out
    if (slUnlev != null && maxAdverse != null && maxAdverse >= slUnlev) {
      return -slPct   // account loss = exactly -slPct% (leveraged)
    }
    // TP check: if best intra-trade favorable move exceeded TP threshold, the trade was taken out
    if (tpUnlev != null && maxFavorable != null && maxFavorable >= tpUnlev) {
      return tpPct    // account gain = exactly +tpPct% (leveraged)
    }
    // No SL/TP hit — cap pctChange to SL/TP bounds as a fallback
    const slCap = slUnlev != null ? -slPct : -Infinity
    const tpCap = tpUnlev != null ?  tpPct :  Infinity
    return Math.min(Math.max(pct * TREND_LEV, slCap), tpCap)
  }

  // ── Auto-optimize: find best leverage + SL + TP + capital% combo overall ────
  const runAutoOptimize = () => {
    if (trendClosed.length < 5) return
    const SL_CANDIDATES = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5, 15]
    const TP_CANDIDATES = [null]  // SIA = trend-following, no fixed TP — let winners run
    const LEV_OPTIONS = isForex ? ALL_LEVERAGES : ALL_LEVERAGES.filter(lv => lv <= 20)
    let bestReturn = -Infinity, bestSL = null, bestTP = null, bestLev = isForex ? 50 : 1, bestDD = 1
    let found = false
    const startCap = 1000
    for (const lev of LEV_OPTIONS) {
      for (const sl of SL_CANDIDATES) {
        if (sl != null && lev > Math.floor(100 / sl)) continue
        for (const tp of TP_CANDIDATES) {
          const optTrades = calcKiteVwapTrades(null, null, siaK1h, siaK3h, siaK4h, { slPct: sl, tpPct: tp, leverage: lev })
            .filter(tr => tr.result !== 'open').reverse()
          if (optTrades.length < 2) continue
          let bal = startCap, peak = startCap, maxDD = 0
          for (const tr of optTrades) {
            const levPct = (tr.pctChange ?? 0) * lev
            const fee = bal * lev * TREND_FEE_PCT / 100 * 2
            bal += bal * (levPct / 100) - fee
            if (bal <= 0) { bal = 0; break }
            if (bal > peak) peak = bal
            const dd = (peak - bal) / peak
            if (dd > maxDD) maxDD = dd
          }
          if (bal <= 0 || maxDD > 0.30) continue
          const ret = bal / startCap
          if (ret > bestReturn || (ret === bestReturn && maxDD < bestDD)) {
            bestReturn = ret; bestSL = sl; bestTP = tp; bestLev = lev; bestDD = maxDD; found = true
          }
        }
      }
    }
    if (!found) { setAutoOptDone(true); setTimeout(() => setAutoOptDone(false), 2500); return }
    setUserSL(bestSL != null ? String(bestSL) : '')
    setUserTP(bestTP != null ? String(bestTP) : '')
    setTradeLeverage(bestLev)
    setAutoOptDone(true)
    setTimeout(() => setAutoOptDone(false), 2500)
  }

  // Auto-run SIA optimizer on panel open
  useEffect(() => {
    if (!autoOptDone && trendClosed.length >= 5) runAutoOptimize()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Compound simulation ──
  // SL/TP is already baked into pctChange by calcKiteVwapTrades — just multiply by leverage
  let trendBal  = trendStartCapital
  let trendPeak = trendStartCapital
  let trendMaxDD = 0
  const trendEquity = [trendStartCapital]
  for (const tr of trendClosedChron) {
    const levPct = (tr.pctChange ?? 0) * TREND_LEV
    const rawPnl = trendBal * trendCapFrac * (levPct / 100)
    const fees   = trendBal * trendCapFrac * TREND_LEV * TREND_FEE_PCT / 100 * 2
    trendBal += rawPnl - fees
    if (trendBal <= 0) { trendBal = 0; trendEquity.push(0); break }
    trendEquity.push(trendBal)
    if (trendBal > trendPeak) trendPeak = trendBal
    const dd = ((trendPeak - trendBal) / trendPeak) * 100
    if (dd > trendMaxDD) trendMaxDD = dd
  }
  const trendReturn    = ((trendBal - trendStartCapital) / trendStartCapital) * 100
  const trendProfitable = trendBal > trendStartCapital

  // ── Fixed mode simulation — always trades the same fixed $ amount ──
  const fixedTradeSize = trendStartCapital
  let fixedBal   = trendStartCapital
  let fixedPeak  = trendStartCapital
  let fixedMaxDD = 0
  const fixedEquity = [trendStartCapital]
  for (const tr of trendClosedChron) {
    const levPct = (tr.pctChange ?? 0) * TREND_LEV
    const rawPnl = fixedTradeSize * trendCapFrac * (levPct / 100)
    const fees   = fixedTradeSize * trendCapFrac * TREND_LEV * TREND_FEE_PCT / 100 * 2
    fixedBal += rawPnl - fees
    if (fixedBal <= 0) { fixedBal = 0; fixedEquity.push(0); break }
    fixedEquity.push(fixedBal)
    if (fixedBal > fixedPeak) fixedPeak = fixedBal
    const dd = ((fixedPeak - fixedBal) / fixedPeak) * 100
    if (dd > fixedMaxDD) fixedMaxDD = dd
  }
  const fixedReturn    = ((fixedBal - trendStartCapital) / trendStartCapital) * 100
  const fixedProfitable = fixedBal > trendStartCapital

  // Only trend tab now
  const safeActiveTab = 'trend'

  // Time span of trend trades
  const trendFirstTime = trendClosedChron.length > 0 ? trendClosedChron[0].time : null
  const trendLastTime  = trendClosedChron.length > 0 ? (trendClosedChron[trendClosedChron.length - 1].exitTime ?? trendClosedChron[trendClosedChron.length - 1].time) : null
  const trendSpanMs    = (trendFirstTime && trendLastTime) ? Math.abs(trendLastTime - trendFirstTime) * (trendFirstTime < 1e12 ? 1000 : 1) : 0
  const trendSpanHours = trendSpanMs / 3600000
  const trendSpanLabel = trendSpanHours >= 24 ? `${(trendSpanHours / 24).toFixed(1)}d` : `${Math.round(trendSpanHours)}h`

  // ── Original LONG/SHORT/TAKE PROFIT signal stats (with 5 DCAs) ───────────────
  const stats = calcSignalStats(recentSignals)
  const { wins, losses, open, winRate, total, longWins, longLosses, shortWins, shortLosses, avgWin, avgLoss, trades } = stats

  const winColor  = 'var(--green)'
  const lossColor = 'var(--red)'
  const openColor = 'var(--amber)'

  // Simulate PnL: $1,000 starting capital, 10x leverage, 0.06% taker fees.
  // Capital is split into SIM_SLICES equal portions. Each trade uses `adds`
  // slices (1 initial + up to 5 DCAs). pctChange is already the avg-entry move.
  const startingCapital = 1000
  const SIG_LEV = isForex ? leverage : 10
  const closedTrades = [...trades].reverse().filter(t => t.result !== 'open')
  let balance = startingCapital
  let peak = startingCapital
  let maxDrawdown = 0
  const equityCurve = [startingCapital]
  for (const t of closedTrades) {
    const slicesUsed = Math.min(t.adds ?? 1, SIM_SLICES)
    const fraction   = slicesUsed / SIM_SLICES  // portion of balance deployed
    const pct = t.pctChange ?? 0
    const rawPnl = balance * fraction * (pct / 100) * SIG_LEV
    // fees on each entry and the single exit
    const fees = balance * fraction * SIG_LEV * SIM_FEE_PCT / 100 * (slicesUsed + 1)
    balance += rawPnl - fees
    if (balance <= 0) { balance = 0; equityCurve.push(0); break }
    equityCurve.push(balance)
    if (balance > peak) peak = balance
    const dd = ((peak - balance) / peak) * 100
    if (dd > maxDrawdown) maxDrawdown = dd
  }
  const totalReturn = ((balance - startingCapital) / startingCapital) * 100
  const profitable = balance > startingCapital

  // Compute time span of closed trades
  const firstTradeTime = closedTrades.length > 0 ? closedTrades[0].time : null
  const lastTradeTime = closedTrades.length > 0 ? (closedTrades[closedTrades.length - 1].exitTime || closedTrades[closedTrades.length - 1].time) : null
  const spanMs = (firstTradeTime && lastTradeTime) ? (lastTradeTime - firstTradeTime) * (firstTradeTime < 1e12 ? 1000 : 1) : 0
  const spanHours = spanMs / 3600000
  const spanLabel = spanHours >= 24 ? `${(spanHours / 24).toFixed(1)}d` : `${Math.round(spanHours)}h`

  const fmtTime = (t) => {
    const ms = t * (t < 1e12 ? 1000 : 1)
    const d = new Date(ms)
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }

  const fmtDateTime = (t) => {
    const ms = t * (t < 1e12 ? 1000 : 1)
    const d = new Date(ms)
    const now = Date.now()
    const ageMs = now - ms
    if (ageMs < 86400000) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
  }

  return (
    <div className="mb-4 bg-[#0a0a0a] border border-[#222] rounded-xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#1a1a1a]">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1">
            <p className="text-[#555] text-[10px] uppercase tracking-wider font-bold">{t.signalStatistics}</p>
            {!isForex && <div className="relative">
              <button
                onClick={() => setShowInfoTooltip(v => !v)}
                className="flex items-center justify-center w-5 h-5 rounded-full bg-[#ff000022] border border-[#ff444466] hover:bg-[#ff000044] transition-colors"
                title={t.siaImportantDisclosure}
              >
                <span className="text-[#ff4444] text-[11px] font-black leading-none select-none" style={{ fontStyle: 'italic' }}>i</span>
              </button>
              {showInfoTooltip && (
                <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70" onClick={() => setShowInfoTooltip(false)}>
                  <div className="relative w-[90vw] max-w-lg bg-[#111] border border-[#ff444433] rounded-2xl p-6 shadow-2xl mx-4" onClick={e => e.stopPropagation()}>
                    <button onClick={() => setShowInfoTooltip(false)} className="absolute top-3 right-4 text-[#555] hover:text-white text-lg leading-none">×</button>
                    <div className="flex items-center gap-2 mb-4">
                      <span className="flex items-center justify-center w-7 h-7 rounded-full bg-[#ff000022] border border-[#ff444466] text-[#ff4444] text-[15px] font-black" style={{ fontStyle: 'italic' }}>i</span>
                      <h2 className="text-white font-bold text-sm">{t.siaDisclosureTitle}</h2>
                    </div>
                    <div className="space-y-4 text-[11px] leading-relaxed text-[#999]">
                      <p>{t.siaDisclosureIntro}</p>
                      <div>
                        <p className="text-[#f59e0b] font-bold mb-1">{t.siaPerformanceTitle}</p>
                        <p>{t.siaPerformanceDesc}</p>
                      </div>
                      <div>
                        <p className="text-[#f59e0b] font-bold mb-1">{t.siaBestPerfTitle}</p>
                        <p>{t.siaBestPerfDesc(t.siaBestCoinsEmphasis)}</p>
                      </div>
                      <div>
                        <p className="text-[#f59e0b] font-bold mb-1">{t.siaExecTitle}</p>
                        <p className="mb-2">{t.siaExecDesc}</p>
                        <ul className="space-y-1.5 pl-2">
                          <li><span className="text-white font-semibold">{t.siaMonitorLabel}</span> {t.siaMonitorDesc}</li>
                          <li><span className="text-white font-semibold">{t.siaManualLabel}</span> {t.siaManualDesc}</li>
                          <li><span className="text-[#ff4444] font-semibold">{t.siaRiskLabel}</span> {t.siaRiskDesc}</li>
                        </ul>
                      </div>
                      <div>
                        <p className="text-[#f59e0b] font-bold mb-1">{t.siaStartupTitle}</p>
                        <p>{t.siaStartupDesc}</p>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>}
          </div>
          {/* Tab switcher */}
          <div className="flex items-center gap-0.5 bg-[#111] border border-[#222] rounded-md p-0.5">
            <button
              onClick={() => { setActiveTab('trend'); setSimMode('compound') }}
              className={`px-2 py-0.5 rounded text-[9px] font-bold transition-colors ${safeActiveTab === 'trend' && simMode === 'compound' ? 'bg-[#1a1a1a] text-[#f59e0b]' : 'text-[#444] hover:text-[#666]'}`}
            >{t.compoundTab}</button>
            <button
              onClick={() => { setActiveTab('trend'); setSimMode('fixed') }}
              className={`px-2 py-0.5 rounded text-[9px] font-bold transition-colors ${safeActiveTab === 'trend' && simMode === 'fixed' ? 'bg-[#1a1a1a] text-[#f59e0b]' : 'text-[#444] hover:text-[#666]'}`}
            >{t.fixedTab}</button>
          </div>
          {safeActiveTab === 'signals' && isForex && profitableLeverages && profitableLeverages.length > 0 && (
            <select
              value={leverage}
              onChange={e => setLeverage(Number(e.target.value))}
              className="bg-[#0d0d0d] border border-[#222] hover:border-[#444] text-[#888] hover:text-white text-[9px] font-bold rounded-md px-1.5 py-0.5 outline-none cursor-pointer transition-colors"
            >
              {profitableLeverages.map(lv => (
                <option key={lv} value={lv}>1:{lv}</option>
              ))}
            </select>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {safeActiveTab === 'signals' && availableTfs.length === 0 && (
            <span className="text-[9px] text-[#333]">{t.noData}</span>
          )}
          {safeActiveTab === 'signals' && availableTfs.length > 0 && (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold border border-[#f59e0b44] text-[#f59e0b] bg-[#f59e0b11]">5m</span>
          )}
          <button onClick={onClose} className="text-[#333] hover:text-[#888] transition-colors ml-1">
            <X size={12} />
          </button>
        </div>
      </div>

      {/* ── TREND TAB ─────────────────────────────────────────────── */}
      {safeActiveTab === 'trend' && (
        trendTrades.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-[#555] text-xs font-bold mb-1">{t.noTrendData}</p>
            <p className="text-[#333] text-[10px]">{t.needCandleData}</p>
          </div>
        ) : (<>
          {/* Trend PnL */}
          <div className="px-3 py-2.5 border-b border-[#1a1a1a]">
            <div className="flex items-center justify-between mb-2">
              <p className="text-[#444] text-[9px] uppercase tracking-wider font-bold">
                {t.defaultSettings} · {tradeAmount ? `$${parseFloat(tradeAmount).toLocaleString()}` : 'Auto split'} · {tradeLeverage}x <span className="text-[#2a2a2a] normal-case font-normal">{t.clickEditToChange}</span>
              </p>
              <button
                onClick={() => setShowTradeConfig(v => !v)}
                className={`text-[8px] font-bold px-2 py-1 rounded-lg border transition-colors ${showTradeConfig ? 'border-[#f59e0b] text-[#111] bg-[#f59e0b]' : 'border-[#f59e0b88] text-[#f59e0b] bg-[#f59e0b15] hover:bg-[#f59e0b] hover:text-[#111]'}`}
              >
                ⚙ {t.editBtn}
              </button>
            </div>
            {/* Inline config inputs — shown when Edit is active */}
            {showTradeConfig && (
              <div className="grid grid-cols-2 gap-2 mb-2.5 pb-2.5 border-b border-[#1a1a1a]">
                <div>
                  <p className="text-[#333] text-[8px] uppercase mb-1">{t.amountLabel}</p>
                  <input
                    type="number"
                    min="1"
                    placeholder="Auto"
                    value={tradeAmount}
                    onChange={e => setTradeAmount(e.target.value)}
                    className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#f59e0b55] text-white text-[10px] font-bold rounded-md px-2 py-1 outline-none"
                  />
                </div>
                <div>
                  <p className="text-[#333] text-[8px] uppercase mb-1">{t.leverageLabel}</p>
                  <select
                    value={tradeLeverage}
                    onChange={e => setTradeLeverage(Number(e.target.value))}
                    className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#f59e0b55] text-white text-[10px] font-bold rounded-md px-2 py-1 outline-none cursor-pointer"
                  >
                    {ALL_LEVERAGES.map(lv => <option key={lv} value={lv}>{isForex ? `1:${lv}` : `${lv}x`}</option>)}
                  </select>
                </div>
              </div>
            )}

            {/* Mode label */}
            <div className="flex items-center gap-1.5 mb-2">
              <span className={`text-[8px] font-bold px-1.5 py-0.5 rounded border ${simMode === 'compound' ? 'border-[#f59e0b44] text-[#f59e0b] bg-[#f59e0b11]' : 'border-[#3b82f644] text-[#3b82f6] bg-[#3b82f611]'}`}>
                {simMode === 'compound' ? '↗ Compound' : '= Fixed'}
              </span>
              <span className="text-[#333] text-[8px]">
                {simMode === 'compound' ? 'Profits reinvested each trade' : `Always trades $${tradeAmount || trendStartCapital} per trade`}
              </span>
            </div>

            {(() => {
              const displayBal       = simMode === 'compound' ? trendBal       : fixedBal
              const displayReturn    = simMode === 'compound' ? trendReturn     : fixedReturn
              const displayProfitable= simMode === 'compound' ? trendProfitable : fixedProfitable
              const displayMaxDD     = simMode === 'compound' ? trendMaxDD      : fixedMaxDD
              const displayEquity    = simMode === 'compound' ? trendEquity     : fixedEquity
              return (<>
                <div className="grid grid-cols-2 gap-2 mb-2">
                  <div>
                    <p className="text-[#333] text-[8px] uppercase">{t.finalBalance}</p>
                    <p className="text-[11px] font-bold" style={{ color: displayProfitable ? winColor : lossColor }}>
                      ${displayBal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#333] text-[8px] uppercase">{t.returnLabel}</p>
                    <p className="text-[11px] font-bold flex items-center gap-1" style={{ color: displayProfitable ? winColor : lossColor }}>
                      {displayReturn >= 0 ? '+' : ''}{displayReturn.toFixed(1)}%
                      {trendSpanMs > 0 && <span className="text-[#444] text-[8px] font-normal ml-1 inline-flex items-center gap-0.5">
                        in {trendSpanLabel}
                      </span>}
                    </p>
                  </div>
                  {displayMaxDD > 0 && (
                    <div>
                      <p className="text-[#333] text-[8px] uppercase">{t.maxDrawdown}</p>
                      <p className="text-[11px] font-bold" style={{ color: displayMaxDD > 30 ? lossColor : displayMaxDD > 15 ? openColor : '#888' }}>
                        -{displayMaxDD.toFixed(1)}%
                      </p>
                    </div>
                  )}
                </div>
                {displayEquity.length > 2 && <EquityCurve data={displayEquity} profitable={displayProfitable} />}

                {/* SL / TP inputs */}
                <div className="mt-2 pt-2 border-t border-[#1a1a1a] flex items-center gap-2">
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[8px] text-[#444] uppercase tracking-wider font-bold">SL / TP</span>
                    <div className="relative group">
                      <span className="text-[8px] text-[#444] hover:text-[#888] cursor-help select-none">ⓘ</span>
                      <div className="absolute left-0 bottom-full mb-1 z-50 hidden group-hover:block w-56 bg-[#111] border border-[#2a2a2a] rounded-lg p-2.5 shadow-xl pointer-events-none">
                        <p className="text-[9px] text-[#aaa] font-bold mb-1.5">Stop Loss &amp; Take Profit</p>
                        <p className="text-[8px] text-[#666] leading-relaxed mb-2">
                          Enter as <span className="text-[#aaa]">% of your account balance</span> (leveraged). Leave blank to disable.
                        </p>
                        <div className="space-y-1.5">
                          <div>
                            <p className="text-[8px] text-[#ff4444] font-bold">Stop Loss (SL)</p>
                            <p className="text-[8px] text-[#555] leading-relaxed">
                              Closes the trade if your account loses this %. E.g. SL=1% with 10x leverage means price moves 0.1% against you before closing. Bybit places a native stop order — triggers even if browser is closed.
                            </p>
                          </div>
                          <div>
                            <p className="text-[8px] text-[#05a70a] font-bold">Take Profit (TP)</p>
                            <p className="text-[8px] text-[#555] leading-relaxed">
                              Closes the trade when your account gains this %. Leave blank to let the indicator decide when to exit — the bot will hold until the Sia signal flips.
                            </p>
                          </div>
                          <div className="border-t border-[#1a1a1a] pt-1.5">
                            <p className="text-[8px] text-[#444] leading-relaxed">
                              The backtest stats above <span className="text-[#666]">already apply</span> these exact SL/TP values — what you see is what you would have gotten trading those days with these settings.
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-[8px]" style={{ color: lossColor }}>SL</span>
                    <input
                      type="number"
                      min="0"
                      placeholder="off"
                      value={userSL}
                      onChange={e => setUserSL(e.target.value)}
                      className="w-14 bg-[#0d0d0d] border border-[#222] focus:border-[#ff000055] text-white text-[9px] font-bold rounded px-1.5 py-0.5 outline-none"
                    />
                    <span className="text-[8px] text-[#333]">%</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-[8px]" style={{ color: winColor }}>TP</span>
                    <input
                      type="number"
                      min="0"
                      placeholder="off"
                      value={userTP}
                      onChange={e => setUserTP(e.target.value)}
                      className="w-14 bg-[#0d0d0d] border border-[#222] focus:border-[#05a70a55] text-white text-[9px] font-bold rounded px-1.5 py-0.5 outline-none"
                    />
                    <span className="text-[8px] text-[#333]">%</span>
                  </div>
                  {(userSL !== '' || userTP !== '') && (
                    <button onClick={() => { setUserSL(''); setUserTP('') }} className="text-[8px] text-[#333] hover:text-[#666] ml-1">clear</button>
                  )}
                  <button
                    onClick={runAutoOptimize}
                    disabled={trendClosed.length < 5}
                    className={`text-[8px] font-bold px-1.5 py-0.5 rounded border ml-1 transition-all ${autoOptDone ? 'border-[#f59e0b88] text-[#f59e0b] bg-[#f59e0b18]' : 'border-[#333] text-[#555] hover:border-[#f59e0b66] hover:text-[#f59e0b] bg-transparent'} disabled:opacity-30 disabled:cursor-not-allowed`}
                  >
                    {autoOptDone ? '✓ optimized' : 'auto'}
                  </button>
                </div>

              </>)
            })()}
          </div>

          {/* Trend stats summary */}
          <div className="grid grid-cols-4 gap-0 border-b border-[#1a1a1a]">
            {/* Win Rate */}
            <div className="px-2 py-2.5 text-center border-r border-[#1a1a1a]">
              <p className="text-[#333] text-[9px] uppercase tracking-wider mb-0.5 flex items-center justify-center gap-0.5">
                {t.winRate}
                <span ref={winRateRef} className="text-[#444] text-[9px] cursor-help select-none" style={{ fontStyle: 'normal' }}
                  onMouseEnter={() => setStatTip('winRate')} onMouseLeave={() => setStatTip(null)}>ⓘ</span>
              </p>
              <p className="font-bold text-sm" style={{ color: trendWinRate != null ? (trendWinRate >= 55 ? winColor : trendWinRate >= 40 ? 'var(--amber)' : lossColor) : '#555' }}>
                {trendWinRate != null ? `${trendWinRate}%` : '—'}
              </p>
            </div>
            {/* Trades */}
            <div className="px-2 py-2.5 text-center border-r border-[#1a1a1a]">
              <p className="text-[#333] text-[9px] uppercase tracking-wider mb-0.5 flex items-center justify-center gap-0.5">
                {t.trades}
                <span ref={tradesRef} className="text-[#444] text-[9px] cursor-help select-none" style={{ fontStyle: 'normal' }}
                  onMouseEnter={() => setStatTip('trades')} onMouseLeave={() => setStatTip(null)}>ⓘ</span>
              </p>
              <p className="font-bold text-sm text-white">{trendClosed.length}</p>
              <p className="text-[9px] mt-0.5">
                <span style={{ color: winColor }}>{trendWins}W</span>
                <span className="text-[#333] mx-0.5">/</span>
                <span style={{ color: lossColor }}>{trendLosses}L</span>
                {trendOpen && <><span className="text-[#333] mx-0.5">/</span><span style={{ color: openColor }}>1O</span></>}
              </p>
            </div>
            {/* Avg Move */}
            <div className="px-2 py-2.5 text-center border-r border-[#1a1a1a]">
              <p className="text-[#333] text-[9px] uppercase tracking-wider mb-0.5 flex items-center justify-center gap-0.5">
                {t.avgMove}
                <span ref={avgMoveRef} className="text-[#444] text-[9px] cursor-help select-none" style={{ fontStyle: 'normal' }}
                  onMouseEnter={() => setStatTip('avgMove')} onMouseLeave={() => setStatTip(null)}>ⓘ</span>
              </p>
              {trendAvgWin  != null && <p className="text-[9px]" style={{ color: winColor  }}>+{trendAvgWin.toFixed(2)}%</p>}
              {trendAvgLoss != null && <p className="text-[9px]" style={{ color: lossColor }}>-{trendAvgLoss.toFixed(2)}%</p>}
            </div>
            {/* Volatility */}
            <div className="px-2 py-2.5 text-center">
              <p className="text-[#333] text-[9px] uppercase tracking-wider mb-0.5 flex items-center justify-center gap-0.5">
                {t.volatility}
                <span ref={volatilityRef} className="text-[#444] text-[9px] cursor-help select-none" style={{ fontStyle: 'normal' }}
                  onMouseEnter={() => setStatTip('volatility')} onMouseLeave={() => setStatTip(null)}>ⓘ</span>
              </p>
              {trendMaxSwing != null ? (
                <>
                  <p className="text-[9px]" style={{ color: trendMaxSwing > 5 ? lossColor : trendMaxSwing > 2 ? 'var(--amber)' : '#888' }}>
                    {trendMaxSwing.toFixed(2)}% max
                  </p>
                  <p className="text-[9px] text-[#555]">
                    {trendAvgSwing.toFixed(2)}% avg
                  </p>
                </>
              ) : (
                <p className="text-[9px] text-[#333]">—</p>
              )}
            </div>
          </div>

          {/* Stat tooltips (fixed position, escape overflow) */}
          {statTip && (() => {
            const refMap = { winRate: winRateRef, trades: tradesRef, avgMove: avgMoveRef, volatility: volatilityRef }
            const ref = refMap[statTip]
            if (!ref?.current) return null
            const r = ref.current.getBoundingClientRect()
            const tips = {
              winRate:    t.winRateTip,
              trades:     t.tradesTip,
              avgMove:    t.avgMoveTip,
              volatility: t.volatilityTip,
            }
            return (
              <div
                className="fixed z-[9999] w-60 bg-[#111] border border-[#2a2a2a] rounded-lg p-2.5 shadow-xl pointer-events-none"
                style={{ top: r.top - 4, left: r.left + r.width / 2, transform: 'translate(-50%, -100%)' }}
              >
                <p className="text-[#aaa] text-[9px] leading-relaxed">{tips[statTip]}</p>
              </div>
            )
          })()}

          {/* Add to SIA button */}
          {onAddToTrendBot && trendClosed.length > 0 && (
            <div className="px-3 py-2 border-b border-[#1a1a1a]">
              <button
                onClick={() => {
                  const cfg = {
                    amount: tradeAmount ? parseFloat(tradeAmount) : null,
                    leverage: tradeLeverage,
                    sl_pct: userSL !== '' && !isNaN(parseFloat(userSL)) ? parseFloat(userSL) : null,
                    tp_pct: userTP !== '' && !isNaN(parseFloat(userTP)) ? parseFloat(userTP) : null,
                  }
                  onAddToTrendBot(symbol, '5', '5m', cfg)
                  setAddedThisSession(true)
                }}
                className={`w-full py-1.5 rounded-lg text-[10px] font-bold transition-colors border flex items-center justify-center gap-1.5 ${
                  addedThisSession
                    ? 'border-[#05a70a44] text-[#05a70a] bg-[#05a70a11]'
                    : 'border-[#f59e0b44] text-[#f59e0b] bg-[#f59e0b11] hover:bg-[#f59e0b22]'
                }`}
              >
                {addedThisSession ? <>✓ {t.addedToSia}</> : <>👧 {t.addToSia} — {symbol}</>}
              </button>
            </div>
          )}

          {/* Trend LONG vs SHORT breakdown */}
          <div className="grid grid-cols-2 gap-0 border-b border-[#1a1a1a]">
            <div className="px-3 py-2 border-r border-[#1a1a1a]">
              <p className="text-[9px] font-bold mb-1" style={{ color: winColor }}>LONG</p>
              <div className="flex items-center gap-2 text-[9px]">
                <span style={{ color: winColor }}>{trendLongWins}W</span>
                <span className="text-[#222]">/</span>
                <span style={{ color: lossColor }}>{trendLongLosses}L</span>
                {(trendLongWins + trendLongLosses) > 0 && (
                  <span className="text-[#444]">({Math.round((trendLongWins / (trendLongWins + trendLongLosses)) * 100)}%)</span>
                )}
              </div>
              {(trendLongWins + trendLongLosses) > 0 && (
                <div className="mt-1.5 h-1 bg-[#1a1a1a] rounded-full overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${Math.round((trendLongWins / (trendLongWins + trendLongLosses)) * 100)}%`, backgroundColor: winColor }} />
                </div>
              )}
            </div>
            <div className="px-3 py-2">
              <p className="text-[9px] font-bold mb-1" style={{ color: lossColor }}>SHORT</p>
              <div className="flex items-center gap-2 text-[9px]">
                <span style={{ color: winColor }}>{trendShortWins}W</span>
                <span className="text-[#222]">/</span>
                <span style={{ color: lossColor }}>{trendShortLosses}L</span>
                {(trendShortWins + trendShortLosses) > 0 && (
                  <span className="text-[#444]">({Math.round((trendShortWins / (trendShortWins + trendShortLosses)) * 100)}%)</span>
                )}
              </div>
              {(trendShortWins + trendShortLosses) > 0 && (
                <div className="mt-1.5 h-1 bg-[#1a1a1a] rounded-full overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${Math.round((trendShortWins / (trendShortWins + trendShortLosses)) * 100)}%`, backgroundColor: winColor }} />
                </div>
              )}
            </div>
          </div>

          {/* Trend trade log — last 10 */}
          <div className="divide-y divide-[#0f0f0f] max-h-48 overflow-y-auto">
            {trendTrades.slice(0, 10).map((tr, i) => {
              const entryColor  = tr.type === 'LONG' ? winColor : lossColor
              const resultColor = tr.result === 'win' ? winColor : tr.result === 'loss' ? lossColor : openColor
              const resultLabel = tr.liquidated ? 'LIQ' : tr.slHit ? 'SL' : tr.tpHit ? 'TP' : tr.result === 'win' ? t.winLabel : tr.result === 'loss' ? t.lossLabel : t.openLabel
              const durMs = tr.durationMs || (tr.time && tr.exitTime ? (tr.exitTime > 1e12 ? tr.exitTime - tr.time : (tr.exitTime - tr.time) * 1000) : null)
              const dur = durMs ? fmtDuration(durMs) : null
              const levPct = tr.pctChange != null ? tr.pctChange * TREND_LEV : (tr.pnlPct != null ? tr.pnlPct : null)
              return (
                <div key={i} className="flex items-center justify-between px-3 py-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded" style={{ color: entryColor, backgroundColor: entryColor + '22' }}>{tr.type}</span>
                    {dur && <span className="text-[9px] text-[#2a2a2a]">{dur}</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="text-[9px] text-[#333] font-mono">
                      <span className="text-[#555]">{fmtPrice(tr.entry, mode)}</span>
                      {tr.exit != null && tr.result !== 'open' && <><span className="mx-1 text-[#222]">→</span><span className="text-[#555]">{fmtPrice(tr.exit, mode)}</span></>}
                    </div>
                    <div className="flex items-center gap-1">
                      {levPct != null && (
                        <span className="text-[9px] font-bold" style={{ color: resultColor }}>
                          {levPct >= 0 ? '+' : ''}{levPct.toFixed(2)}%
                        </span>
                      )}
                      <span className="text-[9px] font-bold px-1 py-0.5 rounded" style={{ color: resultColor, backgroundColor: resultColor + '22' }}>{resultLabel}</span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </>)
      )}

      {/* ── SIGNALS TAB ───────────────────────────────────────────── */}
      {/* No TF data available */}
      {safeActiveTab === 'signals' && availableTfs.length === 0 && (
        <div className="px-4 py-8 text-center">
          <p className="text-[#555] text-xs font-bold mb-1">{t.noData}</p>
          <p className="text-[#333] text-[10px]">{t.noDataDesc}</p>
        </div>
      )}
      {safeActiveTab === 'signals' && availableTfs.length > 0 && (
      <>
      {/* PnL Simulator */}
      {showPnl && closedTrades.length > 0 && (
        <div className="px-3 py-2.5 border-b border-[#1a1a1a]">
          {!isForex && (
            <p className="text-[#444] text-[9px] uppercase tracking-wider font-bold mb-2">
              Signals · $1,000 · {SIG_LEV}x · DCA ÷{SIM_SLICES}
            </p>
          )}
          <div className={`grid gap-2 mb-2 ${profitable ? 'grid-cols-2' : 'grid-cols-2'}`}>
            <div>
              <p className="text-[#333] text-[8px] uppercase">{t.finalBalance}</p>
              <p className="text-[11px] font-bold" style={{ color: profitable ? winColor : lossColor }}>
                ${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
            <div>
              <p className="text-[#333] text-[8px] uppercase">{t.returnLabel}</p>
              <p className="text-[11px] font-bold" style={{ color: profitable ? winColor : lossColor }}>
                {totalReturn >= 0 ? '+' : ''}{totalReturn.toFixed(1)}%
                {spanMs > 0 && <span className="text-[#444] text-[8px] font-normal ml-1">in {spanLabel}</span>}
              </p>
            </div>
            {!profitable && (
              <div>
                <p className="text-[#333] text-[8px] uppercase">{t.maxDrawdown}</p>
                <p className="text-[11px] font-bold" style={{ color: maxDrawdown > 30 ? lossColor : maxDrawdown > 15 ? openColor : '#888' }}>
                  -{maxDrawdown.toFixed(1)}%
                </p>
              </div>
            )}
          </div>
          {/* Mini equity curve */}
          {equityCurve.length > 2 && (
            <EquityCurve data={equityCurve} profitable={profitable} />
          )}
          <p className="text-[#333] text-[8px] mt-1.5">{t.sigDcaDesc(SIM_SLICES)}</p>
        </div>
      )}

      {total === 0 && open === 0 ? (
        <div className="px-3 py-4 text-center text-[#333] text-[10px]">
          {t.notEnoughTrades}<br />
          <span className="text-[#222]">{t.notEnoughTradesNote}</span>
        </div>
      ) : (
        <>
          {/* Summary row */}
          <div className="grid grid-cols-3 gap-0 border-b border-[#1a1a1a]">
            <div className="px-3 py-2.5 text-center border-r border-[#1a1a1a] relative">
              <p className="text-[#333] text-[9px] uppercase tracking-wider mb-0.5">{t.winRate}</p>
              <p className="font-bold text-sm" style={{ color: winRate != null ? (winRate >= 55 ? winColor : winRate >= 40 ? 'var(--amber)' : lossColor) : '#555' }}>
                {winRate != null ? `${winRate}%` : '—'}
              </p>
              {onAddToBot && availableTfs.length > 0 && (() => {
                const existingPair = (botPairs || []).find(p => p.symbol === symbol)
                const isExactMatch = existingPair && existingPair.tf === '5'
                return (
                  <button
                    onClick={() => { if (!isExactMatch) onAddToBot(symbol, '5', '5m') }}
                    className={`group absolute bottom-1 left-1 w-4 h-4 rounded-full border transition-colors flex items-center justify-center text-[10px] font-bold leading-none ${
                      isExactMatch
                        ? 'border-[#05a70a44] text-[#05a70a] bg-[#05a70a11] cursor-default'
                        : existingPair
                          ? 'border-[#f59e0b44] text-[#f59e0b] hover:bg-[#f59e0b22] hover:border-[#f59e0b66]'
                          : 'border-[#333] text-[#555] hover:border-[#f59e0b] hover:text-[#f59e0b] hover:bg-[#f59e0b11]'
                    }`}
                  >
                    {isExactMatch ? '\u2713' : '+'}
                    <span className="pointer-events-none absolute bottom-full left-0 mb-1 px-2 py-1 rounded-md bg-[#1a1a1a] border border-[#333] text-[9px] font-bold whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity"
                      style={{ color: isExactMatch ? 'var(--green)' : 'var(--amber)' }}
                    >
                      {isExactMatch ? t.inBot : existingPair ? `${t.switchTo} 5m` : t.addToBot}
                    </span>
                  </button>
                )
              })()}
            </div>
            <div className="px-3 py-2.5 text-center border-r border-[#1a1a1a]">
              <p className="text-[#333] text-[9px] uppercase tracking-wider mb-0.5">{t.trades}</p>
              <p className="font-bold text-sm text-white">{total}</p>
              <p className="text-[9px] mt-0.5">
                <span style={{ color: winColor }}>{wins}W</span>
                <span className="text-[#333] mx-0.5">/</span>
                <span style={{ color: lossColor }}>{losses}L</span>
                {open > 0 && <><span className="text-[#333] mx-0.5">/</span><span style={{ color: openColor }}>{open} {t.openTrade}</span></>}
              </p>
            </div>
            <div className="px-3 py-2.5 text-center">
              <p className="text-[#333] text-[9px] uppercase tracking-wider mb-0.5">{t.avgMove}</p>
              {avgWin != null && <p className="text-[9px]" style={{ color: winColor }}>+{avgWin.toFixed(2)}% {t.win}</p>}
              {avgLoss != null && <p className="text-[9px]" style={{ color: lossColor }}>-{avgLoss.toFixed(2)}% {t.loss}</p>}
              {avgWin == null && avgLoss == null && <p className="text-[9px] text-[#333]">—</p>}
            </div>
          </div>

          {/* LONG vs SHORT breakdown */}
          <div className="grid grid-cols-2 gap-0 border-b border-[#1a1a1a]">
            <div className="px-3 py-2 border-r border-[#1a1a1a]">
              <p className="text-[9px] font-bold mb-1" style={{ color: winColor }}>LONG</p>
              <div className="flex items-center gap-2 text-[9px]">
                <span style={{ color: winColor }}>{longWins}W</span>
                <span className="text-[#222]">/</span>
                <span style={{ color: lossColor }}>{longLosses}L</span>
                {(longWins + longLosses) > 0 && (
                  <span className="text-[#444]">
                    ({Math.round((longWins / (longWins + longLosses)) * 100)}%)
                  </span>
                )}
              </div>
              {/* Mini bar */}
              {(longWins + longLosses) > 0 && (
                <div className="mt-1.5 h-1 bg-[#1a1a1a] rounded-full overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${Math.round((longWins / (longWins + longLosses)) * 100)}%`, backgroundColor: winColor }} />
                </div>
              )}
            </div>
            <div className="px-3 py-2">
              <p className="text-[9px] font-bold mb-1" style={{ color: lossColor }}>SHORT</p>
              <div className="flex items-center gap-2 text-[9px]">
                <span style={{ color: winColor }}>{shortWins}W</span>
                <span className="text-[#222]">/</span>
                <span style={{ color: lossColor }}>{shortLosses}L</span>
                {(shortWins + shortLosses) > 0 && (
                  <span className="text-[#444]">
                    ({Math.round((shortWins / (shortWins + shortLosses)) * 100)}%)
                  </span>
                )}
              </div>
              {(shortWins + shortLosses) > 0 && (
                <div className="mt-1.5 h-1 bg-[#1a1a1a] rounded-full overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${Math.round((shortWins / (shortWins + shortLosses)) * 100)}%`, backgroundColor: winColor }} />
                </div>
              )}
            </div>
          </div>

          {/* Trade log — last 8 */}
          <div className="divide-y divide-[#0f0f0f] max-h-48 overflow-y-auto">
            {trades.slice(0, 8).map((tr, i) => {
              const entryColor = tr.type === 'LONG' ? winColor : lossColor
              const resultColor = tr.result === 'win' ? winColor : tr.result === 'loss' ? lossColor : openColor
              const exitTag = tr.liquidated ? ' (liq)' : tr.exitReason === 'reversal' ? ' (rev)' : tr.exitReason === 'tp' ? ' (tp)' : tr.exitReason === 'confluence_flip' ? ' (htf)' : ''
              const resultLabel = tr.liquidated ? 'LIQ' : tr.result === 'win' ? t.winLabel : tr.result === 'loss' ? t.lossLabel : t.openLabel
              return (
                <div key={i} className="flex items-center justify-between px-3 py-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded" style={{ color: entryColor, backgroundColor: entryColor + '22' }}>{tr.type}{tr.adds > 1 ? ` x${tr.adds}` : ''}</span>
                    <span className="text-[9px] text-[#333]">{fmtTime(tr.time)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="text-[9px] text-[#333] font-mono">
                      <span className="text-[#555]">{fmtPrice(tr.entry)}</span>
                      {tr.exit != null && <><span className="mx-1 text-[#222]">→</span><span className="text-[#555]">{fmtPrice(tr.exit)}</span></>}
                    </div>
                    <div className="flex items-center gap-1">
                      {tr.pctChange != null && (
                        <span className="text-[9px] font-bold" style={{ color: resultColor }}>
                          {tr.result === 'win' ? '+' : '-'}{Math.abs(tr.pctChange).toFixed(2)}%
                        </span>
                      )}
                      <span className="text-[9px] font-bold px-1 py-0.5 rounded" style={{ color: resultColor, backgroundColor: resultColor + '22' }}>{resultLabel}{exitTag}</span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
      </>
      )}
    </div>
  )
}


// ═══════════════════════════════════════════════════════════════════════════════
// EVA Stats Panel — MTF Quant Bot Engine
// TF selector: 5m / 15m / 30m / 1h
// HTF for each: 5m→1h, 15m→4h, 30m→1d, 1h→1d
// ═══════════════════════════════════════════════════════════════════════════════

const EVA_TF_OPTIONS = [
  { label: '15m', baseKey: 'k15m', htfKey: 'k1h',  tf: '15' },
  { label: '30m', baseKey: 'k30m', htfKey: 'k1h',  tf: '30' },
]

function EvaStatsPanel({ symbol, klines, onClose, onAddToTrendBot, trendBotPairs, onAddToEvaBot, evaBotPairs, t: tProp, mode = 'crypto' }) {
  const t = tProp || Translations.en
  const isForex = mode === 'metatrader'

  const [activeTf, setActiveTf]     = useState('15m')
  const [simMode, setSimMode]       = useState('compound')
  const [tradeLeverage, setTradeLeverage] = useState(isForex ? 50 : 1)
  const [tradeAmount, setTradeAmount]     = useState('')
  const [userSL, setUserSL]         = useState('')
  const [userTP, setUserTP]         = useState('')
  const [showTradeConfig, setShowTradeConfig] = useState(false)
  const [addedThisSession, setAddedThisSession] = useState(false)
  const [evaOptRunning, setEvaOptRunning] = useState(false)
  const [evaOptDone, setEvaOptDone]       = useState(false)
  const [showEvaAutoTip, setShowEvaAutoTip] = useState(false)
  const [showEvaInfo, setShowEvaInfo]     = useState(false)
  const [evaMaxLen, setEvaMaxLen]         = useState(5)
  const evaWorkerRef = useRef(null)

  const ALL_LEVERAGES_CRYPTO = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,25,30,40,50,75,100,125]
  const ALL_LEVERAGES_FOREX  = [10,20,30,40,50,100,200,300,400,500]
  const ALL_LEVERAGES        = isForex ? ALL_LEVERAGES_FOREX : ALL_LEVERAGES_CRYPTO

  const tfOpt = EVA_TF_OPTIONS.find(o => o.label === activeTf) || EVA_TF_OPTIONS[0]
  const baseCandles = klines?.[tfOpt.baseKey] ?? []
  const htfCandles  = klines?.[tfOpt.htfKey]  ?? []

  const slVal = userSL !== '' && !isNaN(parseFloat(userSL)) ? parseFloat(userSL) : null
  const tpVal = userTP !== '' && !isNaN(parseFloat(userTP)) ? parseFloat(userTP) : null

  // ── EVA Auto-optimize (Web Worker) ──────────────────────────────────────
  const runEvaAutoOptimize = () => {
    console.log('EVA auto clicked — candles:', baseCandles?.length, 'running:', evaOptRunning)
    if (!baseCandles || baseCandles.length < 20 || evaOptRunning) return
    if (evaWorkerRef.current) { evaWorkerRef.current.terminate(); evaWorkerRef.current = null }
    setEvaOptRunning(true)
    const worker = new Worker(new URL('../workers/evaOptimizer.worker.js', import.meta.url), { type: 'module' })
    evaWorkerRef.current = worker
    worker.onmessage = ({ data: res }) => {
      console.log('EVA optimizer result:', res)
      setEvaOptRunning(false)
      setEvaOptDone(true)
      setTimeout(() => setEvaOptDone(false), 3000)
      if (res.bestSL != null) setUserSL(String(res.bestSL))
      if (res.bestTP != null) setUserTP(String(res.bestTP))
      if (res.bestLev != null) setTradeLeverage(res.bestLev)
      // max_len is fixed at 5 — never changes, ensures bot and CoinCard always match
      evaWorkerRef.current = null
    }
    worker.onerror = (e) => {
      console.error('EVA optimizer worker error:', e)
      setEvaOptRunning(false)
      evaWorkerRef.current = null
    }
    worker.postMessage({
      baseCandles,
      isForex,
      startCap: 1000,
      EVA_FEE_PCT: 0.03,
    })
  }

  // Auto-run EVA optimizer on panel open + whenever timeframe changes
  useEffect(() => {
    // Terminate any in-progress worker from previous TF
    if (evaWorkerRef.current) { evaWorkerRef.current.terminate(); evaWorkerRef.current = null }
    setEvaOptRunning(false)
    setEvaOptDone(false)
    if (baseCandles && baseCandles.length >= 20) runEvaAutoOptimize()
    return () => {
      if (evaWorkerRef.current) { evaWorkerRef.current.terminate(); evaWorkerRef.current = null }
    }
  }, [activeTf]) // eslint-disable-line react-hooks/exhaustive-deps

  // Filter out leverages that cause liquidations — run calcEvaTrades at each leverage level
  const noLiqLeverages = useMemo(() => {
    if (!baseCandles || baseCandles.length < 60) return ALL_LEVERAGES
    return ALL_LEVERAGES.filter(lv => {
      const t = calcEvaTrades(baseCandles, null, { slPct: slVal, tpPct: tpVal, leverage: lv, maxLen: evaMaxLen })
      return t.filter(tr => tr.exitReason === 'liq').length === 0
    })
  }, [baseCandles, slVal, tpVal, activeTf, evaMaxLen])

  const trades = calcEvaTrades(baseCandles, null, { slPct: slVal, tpPct: tpVal, leverage: tradeLeverage, maxLen: evaMaxLen })
  const closed  = trades.filter(tr => tr.result !== 'open')
  const openTr  = trades.find(tr => tr.result === 'open') ?? null

  const liquidations = closed.filter(tr => tr.exitReason === 'liq').length
  const wins        = closed.filter(tr => tr.result === 'win').length
  const losses      = closed.filter(tr => tr.result === 'loss').length
  const winRate     = closed.length > 0 ? Math.round((wins / closed.length) * 100) : null
  const longWins    = closed.filter(tr => tr.type === 'LONG'  && tr.result === 'win').length
  const longLosses  = closed.filter(tr => tr.type === 'LONG'  && tr.result === 'loss').length
  const shortWins   = closed.filter(tr => tr.type === 'SHORT' && tr.result === 'win').length
  const shortLosses = closed.filter(tr => tr.type === 'SHORT' && tr.result === 'loss').length
  const avgWin      = wins   > 0 ? closed.filter(tr => tr.result === 'win').reduce((a, b)  => a + Math.abs(b.pctChange ?? 0), 0) / wins   : null
  const avgLoss     = losses > 0 ? closed.filter(tr => tr.result === 'loss').reduce((a, b) => a + Math.abs(b.pctChange ?? 0), 0) / losses : null

  const allTrades    = [...closed, ...(openTr ? [openTr] : [])]
  const maxAdverse   = allTrades.length > 0 ? Math.max(...allTrades.map(tr => tr.maxAdverse ?? 0))  : null
  const avgAdverse   = allTrades.length > 0 ? allTrades.reduce((a, tr) => a + (tr.maxAdverse ?? 0), 0) / allTrades.length : null

  // Safe leverage — clamp to leverages that don't cause liquidations
  const availLevs = noLiqLeverages.length > 0 ? noLiqLeverages : [isForex ? 10 : 1]

  useEffect(() => {
    if (!availLevs.includes(tradeLeverage)) {
      setTradeLeverage(availLevs[availLevs.length - 1])
    }
  }, [noLiqLeverages.join(',')])

  const TREND_LEV = tradeLeverage
  const startCap  = tradeAmount ? parseFloat(tradeAmount) || 1000 : 1000
  const chron     = [...closed].reverse()

  // Compound simulation
  // Note: pctChange from calcEvaTrades already includes commission — no double-dip
  let bal = startCap, peak = startCap, maxDD = 0
  const equity = [startCap]
  for (const tr of chron) {
    const levPct = (tr.pctChange ?? 0) * TREND_LEV
    const pnl  = bal * (levPct / 100)
    bal += pnl
    if (bal <= 0) { bal = 0; equity.push(0); break }
    equity.push(bal)
    if (bal > peak) peak = bal
    const dd = ((peak - bal) / peak) * 100
    if (dd > maxDD) maxDD = dd
  }
  const totalReturn  = ((bal - startCap) / startCap) * 100
  const profitable   = bal > startCap

  // Fixed simulation
  let fixedBal = startCap, fixedPeak = startCap, fixedDD = 0
  const fixedEquity = [startCap]
  for (const tr of chron) {
    const levPct = (tr.pctChange ?? 0) * TREND_LEV
    const pnl  = startCap * (levPct / 100)
    fixedBal += pnl
    if (fixedBal <= 0) { fixedBal = 0; fixedEquity.push(0); break }
    fixedEquity.push(fixedBal)
    if (fixedBal > fixedPeak) fixedPeak = fixedBal
    const dd = ((fixedPeak - fixedBal) / fixedPeak) * 100
    if (dd > fixedDD) fixedDD = dd
  }
  const fixedReturn    = ((fixedBal - startCap) / startCap) * 100
  const fixedProfitable = fixedBal > startCap

  const displayBal       = simMode === 'compound' ? bal       : fixedBal
  const displayReturn    = simMode === 'compound' ? totalReturn  : fixedReturn
  const displayProfitable= simMode === 'compound' ? profitable : fixedProfitable
  const displayMaxDD     = simMode === 'compound' ? maxDD      : fixedDD
  const displayEquity    = simMode === 'compound' ? equity     : fixedEquity

  // Span
  const firstTime = chron.length > 0 ? chron[0].time : null
  const lastTime  = chron.length > 0 ? (chron[chron.length - 1].exitTime ?? chron[chron.length - 1].time) : null
  const spanMs    = firstTime && lastTime ? Math.abs(lastTime - firstTime) * (firstTime < 1e12 ? 1000 : 1) : 0
  const spanH     = spanMs / 3600000
  const spanLabel = spanH >= 24 ? `${(spanH / 24).toFixed(1)}d` : `${Math.round(spanH)}h`

  const fmtDateTime = (tv) => {
    if (tv == null) return ''
    const ms = tv * (tv < 1e12 ? 1000 : 1)
    const d  = new Date(ms)
    const ageMs = Date.now() - ms
    if (ageMs < 86400000) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
  }

  const fmtDur = (ms) => {
    if (!ms) return null
    const m = Math.floor(ms / 60000)
    const h = Math.floor(m / 60)
    return h > 0 ? `${h}h ${m % 60}m` : `${m}m`
  }

  const winColor  = 'var(--green)'
  const lossColor = 'var(--red)'
  const openColor = 'var(--amber)'
  const evaColor  = '#818cf8'

  return (
    <div className="mb-4 bg-[#0a0a0a] border border-[#818cf822] rounded-xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#1a1a1a]">
        <div className="flex items-center gap-2">
          <p className="text-[#818cf8] text-[10px] uppercase tracking-wider font-bold">EVA</p>
          <div className="relative">
            <button
              onClick={() => setShowEvaInfo(v => !v)}
              className="flex items-center justify-center w-5 h-5 rounded-full bg-[#ff000022] border border-[#ff444466] hover:bg-[#ff000044] transition-colors"
              title="How EVA Works"
            >
              <span className="text-[#ff4444] text-[11px] font-black leading-none select-none" style={{ fontStyle: 'italic' }}>i</span>
            </button>
            {showEvaInfo && (
              <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70" onClick={() => setShowEvaInfo(false)}>
                <div className="relative w-[90vw] max-w-lg bg-[#111] border border-[#ff444433] rounded-2xl p-6 shadow-2xl mx-4" onClick={e => e.stopPropagation()}>
                  <button onClick={() => setShowEvaInfo(false)} className="absolute top-3 right-4 text-[#555] hover:text-white text-lg leading-none">&times;</button>
                  <div className="flex items-center gap-2 mb-4">
                    <span className="flex items-center justify-center w-7 h-7 rounded-full bg-[#ff000022] border border-[#ff444466] text-[#ff4444] text-[15px] font-black" style={{ fontStyle: 'italic' }}>i</span>
                    <h2 className="text-white font-bold text-sm">EVA: Liquidity Sweep &amp; Mean-Reversion Engine</h2>
                  </div>
                  <div className="space-y-4 text-[11px] leading-relaxed text-[#999]">
                    <p>EVA is an algorithmic trading bot engineered to capitalize on institutional liquidity sweeps and false breakouts.</p>
                    <div>
                      <p className="text-[#818cf8] font-bold mb-1">{t.evaDualConfirmTitle}</p>
                      <p>{t.evaDualConfirmDesc}</p>
                    </div>
                    <div>
                      <p className="text-[#f59e0b] font-bold mb-1">{t.evaHowToUseTitle}</p>
                      <p>{t.evaHowToUseDesc}</p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
          {/* Compound / Fixed tabs */}
          <div className="flex items-center gap-0.5 bg-[#111] border border-[#222] rounded-md p-0.5">
            <button onClick={() => setSimMode('compound')}
              className={`px-2 py-0.5 rounded text-[9px] font-bold transition-colors ${simMode === 'compound' ? 'bg-[#1a1a1a] text-[#818cf8]' : 'text-[#444] hover:text-[#666]'}`}>
              {t.compoundTab}
            </button>
            <button onClick={() => setSimMode('fixed')}
              className={`px-2 py-0.5 rounded text-[9px] font-bold transition-colors ${simMode === 'fixed' ? 'bg-[#1a1a1a] text-[#818cf8]' : 'text-[#444] hover:text-[#666]'}`}>
              {t.fixedTab}
            </button>
          </div>
        </div>
        <button onClick={onClose} className="text-[#333] hover:text-[#888] transition-colors ml-1">
          <X size={12} />
        </button>
      </div>

      {/* TF selector */}
      <div className="flex items-center gap-1.5 px-3 py-2 border-b border-[#1a1a1a]">
        <span className="text-[#444] text-[9px] uppercase tracking-wider mr-1">Timeframe</span>
        {EVA_TF_OPTIONS.map(opt => (
          <button key={opt.label} onClick={() => setActiveTf(opt.label)}
            className={`px-2 py-0.5 rounded text-[9px] font-bold border transition-colors ${activeTf === opt.label ? 'border-[#818cf8] text-[#818cf8] bg-[#818cf811]' : 'border-[#222] text-[#444] hover:border-[#444] hover:text-[#888]'}`}>
            {opt.label}
          </button>
        ))}
        <div className="ml-auto"></div>
      </div>

      {trades.length === 0 ? (
        <div className="px-4 py-8 text-center">
          <p className="text-[#555] text-xs font-bold mb-1">No trades</p>
          <p className="text-[#333] text-[10px]">Not enough candle data for {activeTf}</p>
        </div>
      ) : (<>

        {/* PnL section */}
        <div className="px-3 py-2.5 border-b border-[#1a1a1a]">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[#444] text-[9px] uppercase tracking-wider font-bold">
              {tradeAmount ? `$${parseFloat(tradeAmount).toLocaleString()}` : 'Auto split'} · {tradeLeverage}x
              <span className="text-[#2a2a2a] normal-case font-normal ml-1">click edit to change</span>
            </p>
            <button onClick={() => setShowTradeConfig(v => !v)}
              className={`text-[8px] font-bold px-2 py-1 rounded-lg border transition-colors ${showTradeConfig ? 'border-[#818cf8] text-[#111] bg-[#818cf8]' : 'border-[#818cf888] text-[#818cf8] bg-[#818cf815] hover:bg-[#818cf8] hover:text-[#111]'}`}>
              ⚙ Edit
            </button>
          </div>

          {showTradeConfig && (
            <div className="grid grid-cols-2 gap-2 mb-2.5 pb-2.5 border-b border-[#1a1a1a]">
              <div>
                <p className="text-[#333] text-[8px] uppercase mb-1">Amount ($)</p>
                <input type="number" min="1" placeholder="Auto" value={tradeAmount}
                  onChange={e => setTradeAmount(e.target.value)}
                  className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#818cf855] text-white text-[10px] font-bold rounded-md px-2 py-1 outline-none" />
              </div>
              <div>
                <p className="text-[#333] text-[8px] uppercase mb-1">Leverage</p>
                <select value={tradeLeverage} onChange={e => setTradeLeverage(Number(e.target.value))}
                  className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#818cf855] text-white text-[10px] font-bold rounded-md px-2 py-1 outline-none cursor-pointer">
                  {availLevs.map(lv => <option key={lv} value={lv}>{isForex ? `1:${lv}` : `${lv}x`}</option>)}
                </select>
              </div>
            </div>
          )}

          {/* Sim mode label */}
          <div className="flex items-center gap-1.5 mb-2">
            <span className={`text-[8px] font-bold px-1.5 py-0.5 rounded border ${simMode === 'compound' ? 'border-[#818cf844] text-[#818cf8] bg-[#818cf811]' : 'border-[#3b82f644] text-[#3b82f6] bg-[#3b82f611]'}`}>
              {simMode === 'compound' ? '↗ Compound' : '= Fixed'}
            </span>
            <span className="text-[#333] text-[8px]">
              {simMode === 'compound' ? 'Profits reinvested each trade' : `Always trades $${tradeAmount || startCap} per trade`}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 mb-2">
            <div>
              <p className="text-[#333] text-[8px] uppercase">Final Balance</p>
              <p className="text-[11px] font-bold" style={{ color: displayProfitable ? winColor : lossColor }}>
                ${displayBal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
            <div>
              <p className="text-[#333] text-[8px] uppercase">Return</p>
              <p className="text-[11px] font-bold" style={{ color: displayProfitable ? winColor : lossColor }}>
                {displayReturn >= 0 ? '+' : ''}{displayReturn.toFixed(1)}%
                {spanMs > 0 && <span className="text-[#444] text-[8px] font-normal ml-1">in {spanLabel}</span>}
              </p>
            </div>
            {displayMaxDD > 0 && (
              <div>
                <p className="text-[#333] text-[8px] uppercase">Max Drawdown</p>
                <p className="text-[11px] font-bold" style={{ color: displayMaxDD > 30 ? lossColor : displayMaxDD > 15 ? openColor : '#888' }}>
                  -{displayMaxDD.toFixed(1)}%
                </p>
              </div>
            )}
          </div>

          {displayEquity.length > 2 && <EquityCurve data={displayEquity} profitable={displayProfitable} />}

          {/* SL / TP + Auto */}
          <div className="mt-2 pt-2 border-t border-[#1a1a1a] flex items-center gap-2 flex-wrap">
            <span className="text-[8px] text-[#444] uppercase tracking-wider font-bold shrink-0">SL / TP</span>
            <div className="flex items-center gap-1">
              <span className="text-[8px]" style={{ color: lossColor }}>SL</span>
              <input type="number" min="0" placeholder="off" value={userSL} onChange={e => setUserSL(e.target.value)}
                className="w-14 bg-[#0d0d0d] border border-[#222] focus:border-[#ff000055] text-white text-[9px] font-bold rounded px-1.5 py-0.5 outline-none" />
              <span className="text-[8px] text-[#333]">%</span>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-[8px]" style={{ color: winColor }}>TP</span>
              <input type="number" min="0" placeholder="off" value={userTP} onChange={e => setUserTP(e.target.value)}
                className="w-14 bg-[#0d0d0d] border border-[#222] focus:border-[#05a70a55] text-white text-[9px] font-bold rounded px-1.5 py-0.5 outline-none" />
              <span className="text-[8px] text-[#333]">%</span>
            </div>
            {(userSL !== '' || userTP !== '') && (
              <button onClick={() => { setUserSL(''); setUserTP('') }} className="text-[8px] text-[#333] hover:text-[#666]">clear</button>
            )}
            <button
              onClick={runEvaAutoOptimize}
              disabled={evaOptRunning || !baseCandles || baseCandles.length < 20}
              className={`text-[8px] font-bold px-1.5 py-0.5 rounded border ml-auto transition-all ${
                evaOptDone    ? 'border-[#f59e0b88] text-[#f59e0b] bg-[#f59e0b18]' :
                evaOptRunning ? 'border-[#818cf888] text-[#818cf8] bg-[#818cf815] animate-pulse' :
                                'border-[#333] text-[#555] hover:border-[#f59e0b66] hover:text-[#f59e0b] bg-transparent'
              } disabled:opacity-30 disabled:cursor-not-allowed`}
            >
              {evaOptDone ? '✓ optimized' : evaOptRunning ? 'optimizing…' : 'auto'}
            </button>
            <button
              onClick={() => setShowEvaAutoTip(v => !v)}
              className="flex items-center justify-center w-3.5 h-3.5 rounded-full bg-[#ff000022] border border-[#ff444466] hover:bg-[#ff000044] transition-colors flex-shrink-0"
            >
              <span className="text-[#ff4444] text-[8px] font-black leading-none" style={{ fontStyle: 'italic' }}>i</span>
            </button>
          </div>
          {showEvaAutoTip && (
            <div className="mt-1.5 px-2.5 py-2 bg-[#0d0d0d] border border-[#ff444433] rounded-lg text-[9px] leading-relaxed text-[#999]">
              {t.evaAutoTip}
            </div>
          )}
        </div>

        {/* Stats grid */}
        <div className="grid grid-cols-4 gap-0 border-b border-[#1a1a1a]">
          <div className="px-2 py-2.5 text-center border-r border-[#1a1a1a]">
            <p className="text-[#333] text-[9px] uppercase tracking-wider mb-0.5">Win Rate</p>
            <p className="font-bold text-sm" style={{ color: winRate != null ? (winRate >= 55 ? winColor : winRate >= 40 ? openColor : lossColor) : '#555' }}>
              {winRate != null ? `${winRate}%` : '—'}
            </p>
          </div>
          <div className="px-2 py-2.5 text-center border-r border-[#1a1a1a]">
            <p className="text-[#333] text-[9px] uppercase tracking-wider mb-0.5">Trades</p>
            <p className="font-bold text-sm text-white">{closed.length}</p>
            <p className="text-[9px] mt-0.5">
              <span style={{ color: winColor }}>{wins}W</span>
              <span className="text-[#333] mx-0.5">/</span>
              <span style={{ color: lossColor }}>{losses}L</span>
              {liquidations > 0 && <><span className="text-[#333] mx-0.5">/</span><span style={{ color: '#f97316' }}>{liquidations}💀</span></>}
              {openTr && <><span className="text-[#333] mx-0.5">/</span><span style={{ color: openColor }}>1O</span></>}
            </p>
          </div>
          <div className="px-2 py-2.5 text-center border-r border-[#1a1a1a]">
            <p className="text-[#333] text-[9px] uppercase tracking-wider mb-0.5">Avg Move</p>
            {avgWin  != null && <p className="text-[9px]" style={{ color: winColor  }}>+{avgWin.toFixed(2)}%</p>}
            {avgLoss != null && <p className="text-[9px]" style={{ color: lossColor }}>-{avgLoss.toFixed(2)}%</p>}
          </div>
          <div className="px-2 py-2.5 text-center">
            <p className="text-[#333] text-[9px] uppercase tracking-wider mb-0.5">Volatility</p>
            {maxAdverse != null ? (
              <>
                <p className="text-[9px]" style={{ color: maxAdverse > 5 ? lossColor : maxAdverse > 2 ? openColor : '#888' }}>
                  {maxAdverse.toFixed(2)}% max
                </p>
                {avgAdverse != null && <p className="text-[9px] text-[#555]">{avgAdverse.toFixed(2)}% avg</p>}
              </>
            ) : <p className="text-[9px] text-[#333]">—</p>}
          </div>
        </div>

        {/* Add to EVA bot button */}
        {onAddToEvaBot && closed.length > 0 && (
          <div className="px-3 py-2 border-b border-[#1a1a1a]">
            <button
              onClick={() => {
                const cfg = {
                  amount: tradeAmount ? parseFloat(tradeAmount) : null,
                  leverage: tradeLeverage,
                  sl_pct: slVal,
                  tp_pct: tpVal,
                  max_len: evaMaxLen,
                }
                const evaTfOpt = EVA_TF_OPTIONS.find(o => o.label === activeTf) || EVA_TF_OPTIONS[0]
                onAddToEvaBot(symbol, evaTfOpt.tf, activeTf, cfg)
                setAddedThisSession(true)
              }}
              className={`w-full py-1.5 rounded-lg text-[10px] font-bold transition-colors border flex items-center justify-center gap-1.5 ${
                addedThisSession
                  ? 'border-[#05a70a44] text-[#05a70a] bg-[#05a70a11]'
                  : 'border-[#10b98144] text-[#10b981] bg-[#10b98111] hover:bg-[#10b98122]'
              }`}>
              {addedThisSession ? <>✓ Added to EVA Bot</> : <>👧🏻 Add to EVA Bot — {symbol}</>}
            </button>
          </div>
        )}

        {/* LONG vs SHORT breakdown */}
        <div className="grid grid-cols-2 gap-0 border-b border-[#1a1a1a]">
          <div className="px-3 py-2 border-r border-[#1a1a1a]">
            <p className="text-[9px] font-bold mb-1" style={{ color: winColor }}>LONG</p>
            <div className="flex items-center gap-2 text-[9px]">
              <span style={{ color: winColor }}>{longWins}W</span>
              <span className="text-[#222]">/</span>
              <span style={{ color: lossColor }}>{longLosses}L</span>
              {(longWins + longLosses) > 0 && <span className="text-[#444]">({Math.round((longWins / (longWins + longLosses)) * 100)}%)</span>}
            </div>
            {(longWins + longLosses) > 0 && (
              <div className="mt-1.5 h-1 bg-[#1a1a1a] rounded-full overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${Math.round((longWins / (longWins + longLosses)) * 100)}%`, backgroundColor: winColor }} />
              </div>
            )}
          </div>
          <div className="px-3 py-2">
            <p className="text-[9px] font-bold mb-1" style={{ color: lossColor }}>SHORT</p>
            <div className="flex items-center gap-2 text-[9px]">
              <span style={{ color: winColor }}>{shortWins}W</span>
              <span className="text-[#222]">/</span>
              <span style={{ color: lossColor }}>{shortLosses}L</span>
              {(shortWins + shortLosses) > 0 && <span className="text-[#444]">({Math.round((shortWins / (shortWins + shortLosses)) * 100)}%)</span>}
            </div>
            {(shortWins + shortLosses) > 0 && (
              <div className="mt-1.5 h-1 bg-[#1a1a1a] rounded-full overflow-hidden">
                <div className="h-full rounded-full" style={{ width: `${Math.round((shortWins / (shortWins + shortLosses)) * 100)}%`, backgroundColor: winColor }} />
              </div>
            )}
          </div>
        </div>

        {/* Trade log */}
        <div className="divide-y divide-[#0f0f0f] max-h-48 overflow-y-auto">
          {trades.slice(0, 12).map((tr, i) => {
            const entryColor  = tr.type === 'LONG' ? winColor : lossColor
            const resultColor = tr.result === 'win' ? winColor : tr.result === 'loss' ? lossColor : openColor
            const resultLabel = tr.exitReason === 'liq' ? 'LIQ' : tr.slHit ? 'SL' : tr.tpHit ? 'TP' : tr.result === 'win' ? 'WIN' : tr.result === 'loss' ? 'LOSS' : 'OPEN'
            const dur = fmtDur(tr.durationMs)
            const levPct = tr.pctChange != null ? tr.pctChange * TREND_LEV : null
            return (
              <div key={i} className="flex items-center justify-between px-3 py-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded" style={{ color: entryColor, backgroundColor: entryColor + '22' }}>{tr.type}</span>
                  <span className="text-[9px] text-[#333]">{fmtDateTime(tr.time)}</span>
                  {dur && <span className="text-[9px] text-[#2a2a2a]">{dur}</span>}
                </div>
                <div className="flex items-center gap-2">
                  <div className="text-[9px] text-[#333] font-mono">
                    <span className="text-[#555]">{fmtPrice(tr.entry, mode)}</span>
                    {tr.exit != null && tr.result !== 'open' && <><span className="mx-1 text-[#222]">→</span><span className="text-[#555]">{fmtPrice(tr.exit, mode)}</span></>}
                  </div>
                  <div className="flex items-center gap-1">
                    {levPct != null && (
                      <span className="text-[9px] font-bold" style={{ color: resultColor }}>
                        {levPct >= 0 ? '+' : ''}{levPct.toFixed(2)}%
                      </span>
                    )}
                    <span className="text-[9px] font-bold px-1 py-0.5 rounded" style={{ color: resultColor, backgroundColor: resultColor + '22' }}>{resultLabel}</span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </>)}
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

      {/* Add to Hit & Run bot */}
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

function EquityCurve({ data, profitable }) {
  const w = 260, h = 40, pad = 2
  const min = Math.min(...data)
  const max = Math.max(...data)
  const range = max - min || 1
  const startVal = data[0]
  const points = data.map((v, i) => {
    const x = pad + (i / (data.length - 1)) * (w - pad * 2)
    const y = pad + (1 - (v - min) / range) * (h - pad * 2)
    return `${x},${y}`
  }).join(' ')
  // Baseline at starting capital
  const baseY = pad + (1 - (startVal - min) / range) * (h - pad * 2)
  const color = profitable ? 'var(--green)' : 'var(--red)'
  return (
    <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="rounded">
      <line x1={pad} y1={baseY} x2={w - pad} y2={baseY} stroke="var(--border-hi)" strokeWidth="0.5" strokeDasharray="2,2" />
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.8"
      />
    </svg>
  )
}

function Pill({ label, color }) {
  return (
    <span
      className="px-2 py-0.5 rounded-md text-[10px] font-bold"
      style={{ color, backgroundColor: color + '22' }}
    >
      {label}
    </span>
  )
}
