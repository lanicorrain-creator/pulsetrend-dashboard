import { useState } from 'react'
import { TrendingUp, TrendingDown, X, Info, BarChart2 } from 'lucide-react'
import { calcSignalStats, calcSignals } from '../services/signals'
import { T as Translations } from '../i18n'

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
  const accent = isGreen ? '#05a70a' : '#ff0000'
  const accentBg = isGreen ? '#05a70a18' : '#ff000018'
  if (totalHrs > 14) return { text: t.trendReversal, color: '#ff9800', bg: '#ff980018' }
  if (totalHrs >= 1 && totalHrs <= 4) return { text: t.trendStrong, color: accent, bg: accentBg }
  if (totalMin >= 5 && totalHrs < 1) return { text: t.trendFresh, color: accent, bg: accentBg }
  return null
}


export default function CoinCard({ data, rank, onAddToBot, botPairs, t: tProp, mode = 'crypto' }) {
  const t = tProp || Translations.en
  const { ticker, signal: sig, klines, htfVwaps, crossEmas } = data
  if (!ticker) return null

  const [showInfo, setShowInfo] = useState(false)
  const [showStats, setShowStats] = useState(false)
  const up = ticker.change24h >= 0


  // Current Trend / candle color (Pine barcolor: ema200_1m vs ema200_5m + close position)
  const cGreen = sig?.candleGreen
  const candleColor = cGreen === true ? '#05a70a' : cGreen === false ? '#ff0000' : '#555'
  const candleBg    = cGreen === true ? '#05a70a18' : cGreen === false ? '#ff000018' : '#ffffff08'

  // Sentiment (1H candle color — same EMA logic as Current Trend but on the 1H timeframe)
  // Yellow when bullish but 1H RSI is overbought (> 60) — caution signal
  const htfGreen = sig?.htfCandleGreen
  const htfRsiOverbought = (sig?.htfRsiMod ?? 50) > 60
  const htfWarn  = htfGreen === true && htfRsiOverbought
  const htfColor = htfWarn ? '#f59e0b' : htfGreen === true ? '#05a70a' : htfGreen === false ? '#ff0000' : '#555'
  const htfBg    = htfWarn ? '#f59e0b18' : htfGreen === true ? '#05a70a18' : htfGreen === false ? '#ff000018' : '#ffffff08'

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
  const paColor = paBullish ? '#05a70a' : paBearish ? '#ff0000' : '#ff9800'
  const paBg    = paBullish ? '#05a70a18' : paBearish ? '#ff000018' : '#ff980018'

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
  const scoreColor = scoreFinal >= 7 ? '#05a70a' : scoreFinal <= 3 ? '#ff0000' : '#f59e0b'
  const scoreLabel = scoreFinal >= 7 ? t.scoreLabels.bullish : scoreFinal <= 3 ? t.scoreLabels.bearish : t.scoreLabels.neutral

  // Recent signals
  const recentSignals = sig?.recentSignals ?? []

  // Glow when a signal fired within last 5 minutes
  const latestSig = recentSignals[0]
  const latestAge = latestSig ? Date.now() - latestSig.time * (latestSig.time < 1e12 ? 1000 : 1) : Infinity
  const hasRecentSignal = latestAge < 5 * 60 * 1000
  const glowColor = hasRecentSignal
    ? (latestSig.label.includes('LONG') ? '#05a70a' : latestSig.label.includes('SHORT') ? '#ff0000' : '#f59e0b')
    : null

  return (
    <div
      className={`bg-[#141414] border rounded-2xl p-5 transition-all duration-200 relative ${hasRecentSignal ? 'signal-glow' : 'border-[#1e1e1e] hover:border-[#333]'}`}
      style={hasRecentSignal ? { '--glow-color': glowColor + '66', borderColor: glowColor + '55' } : undefined}
    >

      {/* ── Header ── */}
      <div className="flex items-start justify-between mb-4">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-[#0d0d0d] border border-[#222] flex items-center justify-center text-xs font-bold text-[#555]">
            #{rank}
          </div>
          <div>
            <p className="font-bold text-white text-base leading-tight">
              {mode === 'metatrader'
                ? (ticker.symbol.includes('/') ? <>{ticker.symbol.split('/')[0]}<span className="text-[#333] font-normal text-xs">/{ticker.symbol.split('/')[1]}</span></> : ticker.symbol)
                : <>{ticker.symbol.replace('USDT', '')}<span className="text-[#333] font-normal text-xs">/USDT</span></>
              }
            </p>
            <p className="text-[#444] text-xs">{mode === 'metatrader' ? t.forexSpot5m : t.perpetual5m}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {sig && recentSignals.length > 0 && (
            <div className="flex items-center gap-1">
              <button
                onClick={() => setShowStats(v => !v)}
                className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border transition-colors ${showStats ? 'border-[#f59e0b44] text-[#f59e0b]' : 'border-[#222] text-[#555] hover:text-white hover:border-[#444]'}`}
              >
                <BarChart2 size={10} />
                {t.stats}
              </button>
              <div className="relative">
                <button
                  onClick={() => setShowInfo(v => !v)}
                  className="flex items-center justify-center w-5 h-5 rounded-full border border-[#222] text-[#555] hover:text-white hover:border-[#444] transition-colors"
                >
                  <Info size={10} />
                </button>
                {showInfo && (
                  <div className="absolute right-0 top-full mt-1 z-50 w-64 p-3 bg-[#1a1a1a] border border-[#333] rounded-xl shadow-lg text-[10px] text-[#999] leading-relaxed space-y-2">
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
          )}
        </div>
      </div>

      {/* ── Stats Window ── */}
      {showStats && sig && <SignalStatsPanel recentSignals={recentSignals} symbol={ticker.symbol} klines={klines} htfVwaps={htfVwaps} crossEmas={crossEmas} onClose={() => setShowStats(false)} onAddToBot={onAddToBot} botPairs={botPairs} t={t} mode={mode} />}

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

      {/* ── Overall Score ── */}
      {sig && (
        <div className="mt-3 border-t border-[#1a1a1a] pt-3 flex items-center justify-between">
          <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.overallScore}</span>
          <span
            className="text-xs font-bold px-2 py-0.5 rounded-lg"
            style={{ color: scoreColor, backgroundColor: scoreColor + '22' }}
          >
            {scoreLabel}
          </span>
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

function simBalance(signals) {
  const closed = calcSignalStats(signals).trades.filter(t => t.result !== 'open').reverse()
  let bal = 1000
  for (const t of closed) {
    bal += bal * ((t.pctChange ?? 0) / 100) * 10
    if (bal <= 0) return 0
  }
  return bal
}

const LEVERAGE_OPTIONS_FOREX = [1, 10, 50, 100, 200, 500]

function SignalStatsPanel({ recentSignals, symbol, klines, htfVwaps, crossEmas, onClose, onAddToBot, botPairs, t: tProp, mode = 'crypto' }) {
  const t = tProp || Translations.en
  const isForex = mode === 'metatrader'
  const [leverage, setLeverage] = useState(isForex ? 100 : 10)

  // For forex: compute which leverage options are profitable so we only show those
  const profitableLeverages = isForex ? (() => {
    const closedTrades_ = calcSignalStats(recentSignals ?? []).trades.filter(t => t.result !== 'open').reverse()
    return LEVERAGE_OPTIONS_FOREX.filter(lv => {
      let bal = 1000
      for (const t of closedTrades_) {
        bal += bal * ((t.pctChange ?? 0) / 100) * lv
        if (bal <= 0) return false
      }
      return bal > 1000
    })
  })() : null

  // Pre-compute which TFs are profitable so we only show those
  const profitableTfs = TF_OPTIONS.filter(opt => {
    const candles = klines?.[opt.key]
    if (!candles) return false
    const sigs = calcSignals(candles, opt.tf, htfVwaps, crossEmas)?.recentSignals ?? []
    return simBalance(sigs) > 1000
  })

  const defaultTf = profitableTfs.find(o => o.key === 'k5m')?.key ?? profitableTfs[0]?.key ?? 'k5m'
  const [selectedTf, setSelectedTf] = useState(defaultTf)
  const [showPnl, setShowPnl] = useState(true)

  // Compute signals for the selected TF
  const tfOption = TF_OPTIONS.find(o => o.key === selectedTf)
  const tfCandles = klines?.[selectedTf]
  const tfSignals = (tfCandles && tfOption)
    ? (calcSignals(tfCandles, tfOption.tf, htfVwaps, crossEmas)?.recentSignals ?? recentSignals)
    : recentSignals

  const stats = calcSignalStats(tfSignals)
  const { wins, losses, open, winRate, total, longWins, longLosses, shortWins, shortLosses, avgWin, avgLoss, trades } = stats

  const winColor  = '#05a70a'
  const lossColor = '#ff0000'
  const openColor = '#f59e0b'

  // Simulate PnL: $1,000 starting balance, compounding
  const startingCapital = 1000
  const closedTrades = [...trades].reverse().filter(t => t.result !== 'open')
  let balance = startingCapital
  let peak = startingCapital
  let maxDrawdown = 0
  const equityCurve = [startingCapital]
  for (const t of closedTrades) {
    const pct = t.pctChange ?? 0
    const pnl = balance * (pct / 100) * leverage
    balance += pnl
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

  return (
    <div className="mb-4 bg-[#0a0a0a] border border-[#222] rounded-xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#1a1a1a]">
        <div className="flex items-center gap-2">
          <p className="text-[#555] text-[10px] uppercase tracking-wider font-bold">{t.signalStatistics}</p>
          {isForex && profitableLeverages && profitableLeverages.length > 0 && (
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
          {profitableTfs.length === 0 && (
            <span className="text-[9px] text-[#333]">{t.noProfit}</span>
          )}
          {profitableTfs.map(opt => (
            <button
              key={opt.key}
              onClick={() => setSelectedTf(opt.key)}
              className={`px-1.5 py-0.5 rounded text-[9px] font-bold border transition-colors ${selectedTf === opt.key ? 'border-[#f59e0b44] text-[#f59e0b] bg-[#f59e0b11]' : 'border-[#1a1a1a] text-[#333] hover:text-[#666] hover:border-[#333]'}`}
            >
              {opt.label}
            </button>
          ))}
          <button onClick={onClose} className="text-[#333] hover:text-[#888] transition-colors ml-1">
            <X size={12} />
          </button>
        </div>
      </div>

      {/* No profitable TFs — replace entire stats content */}
      {profitableTfs.length === 0 ? (
        <div className="px-4 py-8 text-center">
          <p className="text-[#555] text-xs font-bold mb-1">{t.notProfitable}</p>
          <p className="text-[#333] text-[10px]">{t.notProfitableDesc}</p>
        </div>
      ) : (
      <>
      {/* PnL Simulator */}
      {showPnl && closedTrades.length > 0 && (
        <div className="px-3 py-2.5 border-b border-[#1a1a1a]">
          {!isForex && (
            <p className="text-[#444] text-[9px] uppercase tracking-wider font-bold mb-2">
              {t.simulatedPnl}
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
          <p className="text-[#333] text-[8px] mt-1.5">{t.simulatedNote}</p>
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
              <p className="font-bold text-sm" style={{ color: winRate != null ? (winRate >= 55 ? winColor : winRate >= 40 ? '#f59e0b' : lossColor) : '#555' }}>
                {winRate != null ? `${winRate}%` : '—'}
              </p>
              {onAddToBot && profitableTfs.length > 0 && (() => {
                const tfOpt = TF_OPTIONS.find(o => o.key === selectedTf)
                const existingPair = (botPairs || []).find(p => p.symbol === symbol)
                const isExactMatch = existingPair && existingPair.tf === tfOpt?.tf
                return (
                  <button
                    onClick={() => { if (tfOpt && !isExactMatch) onAddToBot(symbol, tfOpt.tf, tfOpt.label) }}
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
                      style={{ color: isExactMatch ? '#05a70a' : '#f59e0b' }}
                    >
                      {isExactMatch ? t.inBot : existingPair ? `${t.switchTo} ${tfOpt?.label}` : t.addToBot}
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
              const exitTag = tr.exitReason === 'trend_flip' ? ' (TF)' : tr.exitReason === 'reversal' ? ' (R)' : ''
              const resultLabel = tr.result === 'win' ? t.winLabel : tr.result === 'loss' ? t.lossLabel : t.openLabel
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
  const color = up ? '#05a70a' : '#ff0000'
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
  const color = profitable ? '#05a70a' : '#ff0000'
  return (
    <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="rounded">
      <line x1={pad} y1={baseY} x2={w - pad} y2={baseY} stroke="#333" strokeWidth="0.5" strokeDasharray="2,2" />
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
