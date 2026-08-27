import { useState } from 'react'
import { ExternalLink, Search, X, Loader2, ShieldAlert, BarChart3 } from 'lucide-react'
import { searchSolanaPairs, getPulseTrendCandles } from '../services/dexscreener'
import { calcSignals, calcVwap, calcEma200, calcRocketRegime, calcTrendDuration, calcPriceActionDuration } from '../services/signals'

const MINIMUM_HISTORY = {
  k1m: 200,
  k5m: 200,
  k30m: 12,
  k1h: 200,
  k3h: 12,
  k4h: 12,
  k8h: 12,
  k1d: 10,
}

function formatUsd(value, compact = true) {
  if (!Number.isFinite(value)) return '—'
  if (compact && Math.abs(value) >= 1_000) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2,
    }).format(value)
  }
  if (Math.abs(value) >= 1) return `$${value.toLocaleString('en-US', { maximumFractionDigits: 6 })}`
  if (value === 0) return '$0'
  return `$${value.toPrecision(5)}`
}

function formatAge(timestamp) {
  if (!timestamp) return 'Unknown age'
  const hours = Math.max(0, (Date.now() - timestamp) / 3_600_000)
  if (hours < 24) return `${Math.floor(hours)}h old`
  const days = Math.floor(hours / 24)
  if (days < 90) return `${days}d old`
  return `${Math.floor(days / 30)}mo old`
}

function compactAddress(address) {
  return address ? `${address.slice(0, 5)}…${address.slice(-5)}` : '—'
}

function indicatorScore(signal) {
  if (!signal) return 5
  let points = 0
  if (signal.candleGreen === true) points += 2.5
  else if (signal.candleGreen === false) points -= 2.5
  if (signal.htfCandleGreen === true) points += 2.5
  else if (signal.htfCandleGreen === false) points -= 2.5
  if ((signal.rsiMod ?? 50) > 60) points -= 2.5
  else points += 2.5
  const pa = signal.priceAction
  const paMinutes = pa ? pa.durationMs / 60_000 : 0
  if (pa?.above && signal.candleGreen === true && paMinutes >= 15) points += 2.5
  else if (pa && !pa.above && signal.candleGreen === false && paMinutes >= 15) points -= 2.5
  return Math.round(Math.max(0, Math.min(10, ((points + 10) / 20) * 10)) * 10) / 10
}

function buildPulseTrendAnalysis(pair, klines) {
  const coverage = Object.fromEntries(Object.entries(klines).map(([key, rows]) => [key, rows.length]))
  const missing = Object.entries(MINIMUM_HISTORY)
    .filter(([key, minimum]) => (coverage[key] || 0) < minimum)
    .map(([key, minimum]) => `${key.slice(1)} ${coverage[key] || 0}/${minimum}`)

  if (missing.length) return { pair, klines, coverage, ready: false, missing }

  const htfVwaps = {
    v30: calcVwap(klines.k30m),
    v60: calcVwap(klines.k1h),
    v180: calcVwap(klines.k3h),
    v240: calcVwap(klines.k4h),
    v480: calcVwap(klines.k8h),
    v1440: calcVwap(klines.k1d),
  }
  const crossEmas = {
    ema200_1m: calcEma200(klines.k1m),
    ema200_5m: calcEma200(klines.k5m),
  }
  const signal1h = calcSignals(klines.k1h, '60', htfVwaps)
  const signal = calcSignals(klines.k5m, '5', htfVwaps, crossEmas, {
    k30m: klines.k30m,
    k1h: klines.k1h,
    k3h: klines.k3h,
    k4h: klines.k4h,
  })

  if (!signal) return { pair, klines, coverage, ready: false, missing: ['5m signal history'] }

  signal.symbol = pair.symbol
  signal.htfBullishStructure = signal1h?.bullishStructure ?? false
  signal.htfBearishStructure = signal1h?.bearishStructure ?? false
  signal.htfTrendLabel = signal1h?.trendLabel ?? 'NEUTRAL'
  signal.htfCandleGreen = signal1h?.candleGreen ?? null
  signal.htfAboveEma200 = signal1h?.bullTrend ?? null
  signal.htfRsiMod = signal1h?.rsiMod ?? null
  signal.rocketRegime = calcRocketRegime(klines)
  signal.trendDurationMs = calcTrendDuration(klines.k1m, klines.k5m)
  signal.priceAction = calcPriceActionDuration(klines.k1m)

  return { pair, klines, coverage, ready: true, signal, score: indicatorScore(signal) }
}

function Metric({ label, value, color = '#aaa' }) {
  return (
    <div className="bg-[#0a0a0a] border border-[#1b1b1b] rounded-xl p-2.5">
      <p className="text-[#444] text-[9px] uppercase tracking-wider mb-1">{label}</p>
      <p className="text-[11px] font-bold" style={{ color }}>{value}</p>
    </div>
  )
}

function PulseTrendResult({ analysis }) {
  const { pair, ready, signal, score, coverage, missing } = analysis
  const trendColor = signal?.candleGreen === true ? '#05a70a' : signal?.candleGreen === false ? '#ff4444' : '#777'
  const sentimentColor = signal?.htfCandleGreen === true ? '#05a70a' : signal?.htfCandleGreen === false ? '#ff4444' : '#777'
  const pa = signal?.priceAction
  const paLabel = pa ? (pa.above ? 'BULLISH' : 'BEARISH') : 'UNAVAILABLE'
  const paColor = pa ? (pa.above ? '#05a70a' : '#ff4444') : '#777'
  const scoreColor = score >= 7 ? '#05a70a' : score <= 3 ? '#ff4444' : '#f59e0b'

  return (
    <div className="border border-[#a855f733] bg-[#a855f708] rounded-2xl p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-white font-bold text-sm truncate">{pair.name} <span className="text-[#a855f7]">${pair.symbol}</span></p>
          <p className="text-[#555] text-[10px]">PulseTrend · Solana · {pair.dexId}</p>
        </div>
        <a href={pair.url} target="_blank" rel="noopener noreferrer" className="text-[#777] hover:text-white" title="Open on DEX Screener">
          <ExternalLink size={14} />
        </a>
      </div>

      {!ready ? (
        <div className="bg-[#f59e0b0d] border border-[#f59e0b33] rounded-xl p-3">
          <p className="text-[#f59e0b] text-[11px] font-bold mb-1">PulseTrend is warming up</p>
          <p className="text-[#777] text-[10px] leading-relaxed">
            This pool does not yet have enough closed candles for the same multi-timeframe calculation used on Bybit.
          </p>
          <p className="text-[#555] text-[9px] mt-2 break-words">Missing: {missing.join(' · ')}</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Metric label="Current trend" value={signal.candleGreen ? 'GREEN' : 'RED'} color={trendColor} />
            <Metric label="1H sentiment" value={signal.htfCandleGreen ? 'BULLISH' : 'BEARISH'} color={sentimentColor} />
            <Metric label="Current status" value={(signal.rsiMod ?? 50) > 60 ? 'OVERBOUGHT' : 'OVERSOLD'} />
            <Metric label="Price action" value={paLabel} color={paColor} />
          </div>
          <div className="flex items-center justify-between bg-[#0a0a0a] border border-[#1b1b1b] rounded-xl px-3 py-2.5">
            <span className="text-[#555] text-[10px] uppercase tracking-wider">Overall score</span>
            <span className="font-black text-sm" style={{ color: scoreColor }}>{score}/10</span>
          </div>
          {signal.recentSignals?.length > 0 && (
            <div>
              <p className="text-[#555] text-[9px] uppercase tracking-wider mb-1.5">Recent PulseTrend signals</p>
              <div className="flex flex-wrap gap-1.5">
                {signal.recentSignals.slice(0, 5).map((item, index) => (
                  <span key={`${item.time}-${index}`} className="px-2 py-1 rounded-lg bg-[#111] border border-[#222] text-[9px] font-bold" style={{ color: item.label.includes('LONG') ? '#05a70a' : item.label.includes('SHORT') ? '#ff4444' : '#f59e0b' }}>
                    {item.label}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-[#444]">
        <span>1m: {coverage.k1m}</span><span>5m: {coverage.k5m}</span><span>1h: {coverage.k1h}</span><span>1d: {coverage.k1d}</span>
      </div>
    </div>
  )
}

export default function MemeScanner({ open, onToggleOpen }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [analyzingAddress, setAnalyzingAddress] = useState(null)
  const [analysis, setAnalysis] = useState(null)
  const [error, setError] = useState('')

  const handleSearch = async (event) => {
    event.preventDefault()
    if (!query.trim()) return
    setSearching(true)
    setError('')
    setAnalysis(null)
    try {
      const pairs = await searchSolanaPairs(query)
      setResults(pairs)
      if (!pairs.length) setError('No Solana DEX pairs found. Try a token symbol or mint address.')
    } catch (searchError) {
      setError(searchError.message || 'DEX search failed.')
      setResults([])
    } finally {
      setSearching(false)
    }
  }

  const handleAnalyze = async (pair) => {
    setAnalyzingAddress(pair.pairAddress)
    setError('')
    setAnalysis(null)
    try {
      const klines = await getPulseTrendCandles(pair)
      setAnalysis(buildPulseTrendAnalysis(pair, klines))
    } catch (analysisError) {
      setError(analysisError.message || 'Could not analyze this Solana pool.')
    } finally {
      setAnalyzingAddress(null)
    }
  }

  return (
    <>
      <button
        onClick={() => onToggleOpen(!open)}
        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all ${open ? 'border-[#a855f766] text-[#c084fc] bg-[#a855f711]' : 'border-[#222] text-[#555] hover:text-[#c084fc] hover:border-[#a855f744]'}`}
        title="Solana meme token scanner"
      >
        MEME 🤦
      </button>

      {open && (
        <div className="fixed top-14 right-4 z-50 w-[min(460px,calc(100vw-24px))] max-h-[calc(100vh-72px)] bg-[#0d0d0d] border border-[#a855f733] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#1f1f1f]">
            <div>
              <p className="text-white font-bold text-sm">MEME 🤦</p>
              <p className="text-[#555] text-[9px]">Solana DEX search + PulseTrend analysis</p>
            </div>
            <button onClick={() => onToggleOpen(false)} className="text-[#555] hover:text-white"><X size={15} /></button>
          </div>

          <div className="overflow-y-auto p-4 space-y-4">
            <form onSubmit={handleSearch} className="flex gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#444]" />
                <input
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                  placeholder="Token name, symbol, or mint address"
                  className="w-full bg-[#111] border border-[#252525] focus:border-[#a855f766] rounded-xl py-2.5 pl-9 pr-3 text-xs text-white placeholder-[#444] outline-none"
                />
              </div>
              <button disabled={searching || !query.trim()} className="px-4 rounded-xl bg-[#a855f7] hover:bg-[#9333ea] disabled:opacity-40 text-white text-xs font-bold">
                {searching ? <Loader2 size={14} className="animate-spin" /> : 'Search'}
              </button>
            </form>

            <div className="flex items-start gap-2 bg-[#f59e0b08] border border-[#f59e0b22] rounded-xl p-2.5">
              <ShieldAlert size={13} className="text-[#f59e0b] flex-shrink-0 mt-0.5" />
              <p className="text-[#666] text-[9px] leading-relaxed">DEX pairs can have manipulated volume, duplicate symbols, and thin liquidity. PulseTrend analyzes price data; it does not validate token safety.</p>
            </div>

            {error && <div className="text-[#ff6666] text-[10px] bg-[#ff00000a] border border-[#ff000022] rounded-xl p-3">{error}</div>}
            {analysis && <PulseTrendResult analysis={analysis} />}

            {results.length > 0 ? (
              <div className="space-y-2">
                <p className="text-[#555] text-[9px] uppercase tracking-wider">Best-liquidity Solana pool per token</p>
                {results.map(pair => (
                  <div key={`${pair.tokenAddress}-${pair.pairAddress}`} className="bg-[#111] border border-[#202020] hover:border-[#333] rounded-xl p-3">
                    <div className="flex items-start gap-3">
                      {pair.imageUrl ? <img src={pair.imageUrl} alt="" className="w-9 h-9 rounded-full object-cover bg-[#181818]" /> : <div className="w-9 h-9 rounded-full bg-[#181818] flex items-center justify-center text-[#555] text-xs font-bold">{pair.symbol.slice(0, 2)}</div>}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-white text-xs font-bold truncate">{pair.name} <span className="text-[#a855f7]">${pair.symbol}</span></p>
                          <span className={`text-[10px] font-bold ${(pair.priceChange.h24 || 0) >= 0 ? 'text-[#05a70a]' : 'text-[#ff4444]'}`}>{(pair.priceChange.h24 || 0) >= 0 ? '+' : ''}{(pair.priceChange.h24 || 0).toFixed(2)}%</span>
                        </div>
                        <p className="text-[#444] text-[9px] mt-0.5">{pair.dexId} · {pair.symbol}/{pair.quoteSymbol} · {formatAge(pair.pairCreatedAt)}</p>
                        <div className="grid grid-cols-3 gap-2 mt-2">
                          <div><p className="text-[#3b3b3b] text-[8px]">PRICE</p><p className="text-[#999] text-[9px] font-semibold">{formatUsd(pair.priceUsd, false)}</p></div>
                          <div><p className="text-[#3b3b3b] text-[8px]">LIQUIDITY</p><p className="text-[#999] text-[9px] font-semibold">{formatUsd(pair.liquidityUsd)}</p></div>
                          <div><p className="text-[#3b3b3b] text-[8px]">24H VOL</p><p className="text-[#999] text-[9px] font-semibold">{formatUsd(pair.volume.h24)}</p></div>
                        </div>
                        <p className="text-[#333] text-[8px] font-mono mt-2" title={pair.tokenAddress}>{compactAddress(pair.tokenAddress)}</p>
                      </div>
                    </div>
                    <div className="flex gap-2 mt-3">
                      <button onClick={() => handleAnalyze(pair)} disabled={analyzingAddress !== null} className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#a855f711] border border-[#a855f744] text-[#c084fc] hover:bg-[#a855f722] disabled:opacity-40 text-[10px] font-bold">
                        {analyzingAddress === pair.pairAddress ? <Loader2 size={12} className="animate-spin" /> : <BarChart3 size={12} />}
                        Analyze with PulseTrend
                      </button>
                      <a href={pair.url} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center px-3 rounded-lg border border-[#252525] text-[#555] hover:text-white hover:border-[#444]" title="DEX Screener"><ExternalLink size={12} /></a>
                    </div>
                  </div>
                ))}
              </div>
            ) : !searching && !error && (
              <div className="text-center py-8">
                <p className="text-2xl mb-2">🤦</p>
                <p className="text-[#555] text-xs">Search Solana DEX tokens and apply PulseTrend to their pool candles.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}
