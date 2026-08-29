import { useState, useRef, useMemo, useEffect } from 'react'
import { TrendingUp, TrendingDown, X, Info } from 'lucide-react'
import { calcKiteGooseTrades } from '../services/signals'
import { T as Translations } from '../i18n'
import TradingViewChart from './TradingViewChart'
import { calculateOverallScore } from '../services/overallScore'


const PAGE_LOADED_AT = Date.now()

const fmtPrice = (n) =>
  n >= 1000 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) :
    n >= 1 ? n.toFixed(4) : n.toFixed(6)

function fmtDuration(ms) {
  if (ms == null) return null
  const totalMin = Math.floor(ms / 60000)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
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

export default function CoinCard({ data, rank, onAddToHitrunBot, t: tProp }) {
  const t = tProp || Translations.en
  const { ticker, signal: sig, klines } = data

  // ── Hooks must be called unconditionally (Rules of Hooks) ──────────────────
  const [showInfo, setShowInfo] = useState(false)
  const [showChartGuide, setShowChartGuide] = useState(false)
  const [showTest, setShowTest] = useState(false)
  const [showChart, setShowChart] = useState(false)

  // sym is used by the noteText initializer — must be null-safe
  const sym = ticker?.symbol ?? ''
  const [noteText, setNoteText] = useState(() => {
    if (!sym) return ''
    try { return JSON.parse(localStorage.getItem('coin_notes') || '{}')[sym] || '' } catch { return '' }
  })
  const [noteEditing, setNoteEditing] = useState(false)
  const [currentTime, setCurrentTime] = useState(PAGE_LOADED_AT)
  const noteInputRef = useRef(null)
  const notePreEditRef = useRef('')

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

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
    } catch {
      // Notes are optional when browser storage is unavailable.
    }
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

  // Price action vs 1m EMA200
  const pa = sig?.priceAction
  const paMin = pa ? pa.durationMs / 60000 : 0
  const paBullish = pa && pa.above && cGreen === true && paMin >= 15
  const paBearish = pa && !pa.above && cGreen === false && paMin >= 15
  const paLabel = paBullish ? t.bullish : paBearish ? t.bearish : pa ? t.unpredictable : null
  const paColor = paBullish ? 'var(--green)' : paBearish ? 'var(--red)' : 'var(--amber)'
  const paBg    = paBullish ? 'color-mix(in srgb, var(--green) 9%, transparent)' : paBearish ? 'color-mix(in srgb, var(--red) 9%, transparent)' : 'color-mix(in srgb, var(--amber) 9%, transparent)'

  // Overall score (0–10) based ONLY on the 4 visible card indicators.
  // Shared with the all-pairs score scanner so both views always agree.
  const { score: scoreFinal } = calculateOverallScore(sig)
  const scoreColor = scoreFinal >= 7 ? 'var(--green)' : scoreFinal <= 3 ? 'var(--red)' : 'var(--amber)'
  const scoreLabel = scoreFinal >= 7 ? t.scoreLabels.bullish : scoreFinal <= 3 ? t.scoreLabels.bearish : t.scoreLabels.neutral

  // Recent signals
  const recentSignals = sig?.recentSignals ?? []


  // Glow when a signal fired within last 5 minutes
  const latestSig = recentSignals[0]
  const latestAge = latestSig ? currentTime - latestSig.time * (latestSig.time < 1e12 ? 1000 : 1) : Infinity
  const hasRecentSignal = latestAge < 5 * 60 * 1000
  const glowColor = hasRecentSignal
    ? (latestSig.label.includes('LONG') ? 'var(--green)' : latestSig.label.includes('SHORT') ? 'var(--red)' : 'var(--amber)')
    : null

  const coinSymbol = ticker.symbol.replace('USDT', '').toLowerCase()
  const logoUrl = `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons/32/color/${coinSymbol}.png`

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
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setShowChart(true)}
                className="font-bold text-white text-base leading-tight hover:text-[#f59e0b] transition-colors text-left"
                title={t.openTradingView}
              >
                {ticker.symbol.replace('USDT', '')}
              </button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowChartGuide(value => !value)}
                  className={`flex h-5 w-5 items-center justify-center rounded-full border text-[11px] font-black leading-none transition-colors ${showChartGuide ? 'border-[#ff4444] bg-[#ff444422] text-[#ff5555]' : 'border-[#ff444466] bg-[#ff00000a] text-[#ff4444] hover:border-[#ff4444] hover:bg-[#ff000018]'}`}
                  title={t.showChartReadingGuide}
                  aria-label={t.showChartReadingGuide}
                  aria-expanded={showChartGuide}
                >
                  i
                </button>
                {showChartGuide && (
                  <div className="absolute left-0 top-full z-[70] mt-2 w-[min(19rem,calc(100vw-2rem))] rounded-xl border border-[#ff444444] bg-[#151010] p-4 text-[10px] leading-relaxed text-[#aaa] shadow-2xl">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <p className="font-bold uppercase tracking-wider text-[#ff5555]">{t.chartReadingGuideTitle}</p>
                      <button
                        type="button"
                        onClick={() => setShowChartGuide(false)}
                        className="text-[#664444] transition-colors hover:text-[#ff7777]"
                        title={t.close}
                        aria-label={t.close}
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <div className="space-y-3">
                      <p>{t.chartReadingGuideBullish}</p>
                      <p>{t.chartReadingGuideSideways}</p>
                      <p>{t.chartReadingGuideBearish}</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
            {/* Coin note */}
            <div className="flex items-center gap-1 mt-0.5">
              {!noteEditing && (
                <button
                  onClick={() => { notePreEditRef.current = noteText; setNoteEditing(true); setTimeout(() => noteInputRef.current?.focus(), 0) }}
                  className="text-[#333] hover:text-[#f59e0b] transition-colors flex-shrink-0"
                  title={noteText ? t.editNote : t.addNote}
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
                  placeholder={t.addNotePlaceholder}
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
      {showTest && klines && <TestStatsPanel symbol={ticker.symbol} klines={klines} onClose={() => setShowTest(false)} onAddToHitrunBot={onAddToHitrunBot} t={t} />}

      {/* ── TradingView Chart Modal ── */}
      {showChart && <TradingViewChart symbol={ticker.symbol} onClose={() => setShowChart(false)} t={t} />}

      {/* ── Price + Sparkline ── */}
      <div className="mb-4 flex items-end justify-between">
        <div>
          <p className="text-white font-bold text-2xl">${fmtPrice(ticker.price)}</p>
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
// TEST — Kite + Golden Goose Combo backtester
// ─────────────────────────────────────────────────────────────────────────────
function TestStatsPanel({ symbol, klines, onClose, onAddToHitrunBot, t }) {
  const [simMode, setSimMode]             = useState('compound')
  const [tradeLeverage, setTradeLeverage] = useState(1)
  const [tradeAmount, setTradeAmount]     = useState('')
  const [showTradeConfig, setShowTradeConfig] = useState(false)
  const [addedHitrun, setAddedHitrun]     = useState(false)

  // Preserve NOVA's live strategy status while omitting historical timeframe results.
  const openTrade = useMemo(() => {
    if (!klines?.k15m || !klines?.k1h || !klines?.k3h || !klines?.k4h || !klines?.k1m || !klines?.k3m) {
      return null
    }

    try {
      const trades = calcKiteGooseTrades(
        klines.k15m,
        klines.k1h,
        klines.k3h,
        klines.k4h,
        klines.k1m,
        klines.k3m,
        { leverage: tradeLeverage },
      )
      return trades.length > 0 && trades[0].result === 'open' ? trades[0] : null
    } catch (error) {
      console.error('[NOVA] Unable to calculate current trade:', error)
      return null
    }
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
                {t.novaCompound}
              </button>
              <button onClick={() => setSimMode('fixed')}
                className={`px-2 py-0.5 rounded text-[9px] font-bold transition-colors ${simMode === 'fixed' ? 'bg-[#1a1a1a] text-[#3b82f6]' : 'text-[#444] hover:text-[#666]'}`}>
                {t.novaFixed}
              </button>
            </div>
            <span className="text-[#444] text-[9px] font-bold">{tradeLeverage}x</span>
          </div>
          <button onClick={() => setShowTradeConfig(v => !v)}
            className={`text-[8px] font-bold px-2 py-1 rounded-lg border transition-colors ${showTradeConfig ? 'border-[#3b82f6] text-[#111] bg-[#3b82f6]' : 'border-[#3b82f688] text-[#3b82f6] bg-[#3b82f615] hover:bg-[#3b82f6] hover:text-[#111]'}`}>
            ⚙ {t.novaEdit}
          </button>
        </div>

        {showTradeConfig && (
          <div className="grid grid-cols-2 gap-2 mb-2 pb-2 border-b border-[#1a1a1a]">
            <div>
              <p className="text-[#333] text-[8px] uppercase mb-1">{t.amountLabel}</p>
              <input type="number" min="1" placeholder="1000" value={tradeAmount}
                onChange={e => setTradeAmount(e.target.value)}
                className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#3b82f655] text-white text-[10px] font-bold rounded-md px-2 py-1 outline-none" />
            </div>
            <div>
              <p className="text-[#333] text-[8px] uppercase mb-1">{t.leverageLabel}</p>
              <select value={tradeLeverage} onChange={e => setTradeLeverage(Number(e.target.value))}
                className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#3b82f655] text-white text-[10px] font-bold rounded-md px-2 py-1 outline-none cursor-pointer">
                {ALL_LEVERAGES.map(lv => <option key={lv} value={lv}>{lv}x</option>)}
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Current open trade */}
      <div className="px-3 py-3 border-b border-[#1a1a1a]">
        {openTrade ? (() => {
          const pnl = openTrade.pctChange * tradeLeverage
          const pnlColor = pnl >= 0 ? '#05a70a' : '#ff4444'
          const hours = openTrade.durationMs ? Math.floor(openTrade.durationMs / 3600000) : null
          const durationLabel = hours != null
            ? (hours >= 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${hours}h`)
            : null

          return (
            <div className={`rounded-lg px-3 py-2.5 border ${openTrade.type === 'LONG' ? 'bg-[#05a70a0d] border-[#05a70a33]' : 'bg-[#ff00000d] border-[#ff000033]'}`}>
              <div className="flex items-center justify-between mb-1.5">
                <span className={`text-[10px] font-bold ${openTrade.type === 'LONG' ? 'text-[#05a70a]' : 'text-[#ff4444]'}`}>
                  {openTrade.type === 'LONG' ? `↑ ${t.novaLong}` : `↓ ${t.novaShort}`}
                </span>
                <span className="text-[10px] font-bold tabular-nums" style={{ color: pnlColor }}>
                  {pnl >= 0 ? '+' : ''}{pnl.toFixed(2)}%
                </span>
              </div>
              <div className="flex items-center gap-3 text-[9px] text-[#555]">
                <span>{t.novaEntry} <span className="text-[#aaa] font-bold">${openTrade.entry.toFixed(4)}</span></span>
                <span>{t.novaNow} <span className="text-[#aaa] font-bold">${openTrade.exit.toFixed(4)}</span></span>
                {durationLabel && <span className="ml-auto">{durationLabel}</span>}
              </div>
            </div>
          )
        })() : (
          <div className="flex items-center gap-2 text-[#333] text-[9px]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#333]" />
            {t.novaNoOpenTrade}
          </div>
        )}
      </div>

      {/* Info notice */}
      <div className="px-3 py-4">
        <div className="bg-[#3b82f608] border border-[#3b82f615] rounded-lg px-3 py-3">
          <p className="text-[10px] leading-relaxed text-[#555]">
            {t.novaDataNotice}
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
            {addedHitrun ? <>✓ {t.novaAdded}</> : <>⟢ {t.novaAdd} — {symbol}</>}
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
