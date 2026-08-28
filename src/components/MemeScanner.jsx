import { useState } from 'react'
import { Activity, BarChart3, ExternalLink, Loader2, Search, ShieldAlert, X } from 'lucide-react'
import { searchSolanaPairs, getMemeMomentumCandles } from '../services/dexscreener'
import { buildMemeMomentumAnalysis } from '../services/memeMomentum'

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
  if (hours < 1) return `${Math.max(1, Math.floor(hours * 60))}m old`
  if (hours < 24) return `${Math.floor(hours)}h old`
  const days = Math.floor(hours / 24)
  if (days < 90) return `${days}d old`
  return `${Math.floor(days / 30)}mo old`
}

function compactAddress(address) {
  return address ? `${address.slice(0, 5)}…${address.slice(-5)}` : '—'
}

function formatPercent(value) {
  if (!Number.isFinite(value)) return '—'
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`
}

function directionLabel(direction) {
  if (direction === 'bullish') return 'BULLISH'
  if (direction === 'bearish') return 'BEARISH'
  if (direction === 'mixed') return 'MIXED'
  return 'UNAVAILABLE'
}

function directionColor(direction) {
  if (direction === 'bullish') return '#05a70a'
  if (direction === 'bearish') return '#ff4444'
  return '#f59e0b'
}

function Metric({ label, value, detail, color = '#aaa' }) {
  return (
    <div className="rounded-xl border border-[#1b1b1b] bg-[#0a0a0a] p-2.5">
      <p className="mb-1 text-[9px] uppercase tracking-wider text-[#444]">{label}</p>
      <p className="text-[11px] font-bold" style={{ color }}>{value}</p>
      {detail && <p className="mt-0.5 text-[8px] text-[#444]">{detail}</p>}
    </div>
  )
}

function MemeMomentumResult({ analysis }) {
  const {
    pair, ready, missing, status, score, trend1m, trend5m, change5m, change1h,
    volumeImpulse, maxCandleRange, transactions, liquidity, risks, pulseTrend, coverage,
  } = analysis
  const buyPressure = transactions.buyPressure == null
    ? '—'
    : `${Math.round(transactions.buyPressure * 100)}%`
  const scoreColor = score >= 65 ? '#05a70a' : score < 40 ? '#ff4444' : '#f59e0b'

  return (
    <div className="space-y-3 rounded-2xl border border-[#a855f733] bg-[#a855f708] p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-white">{pair.name} <span className="text-[#a855f7]">${pair.symbol}</span></p>
          <p className="text-[10px] text-[#555]">Meme Momentum · Solana · {pair.dexId}</p>
        </div>
        <a href={pair.url} target="_blank" rel="noopener noreferrer" className="text-[#777] hover:text-white" title="Open on DEX Screener">
          <ExternalLink size={14} />
        </a>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-[#222] bg-[#0a0a0a] px-3 py-2.5">
        <div>
          <p className="text-[9px] uppercase tracking-wider text-[#444]">Current assessment</p>
          <p className="mt-0.5 text-xs font-black" style={{ color: status.color }}>{status.label}</p>
        </div>
        <div className="text-right">
          <p className="text-[9px] uppercase tracking-wider text-[#444]">Momentum score</p>
          <p className="text-base font-black" style={{ color: scoreColor }}>{score}<span className="text-[9px] text-[#555]">/100</span></p>
        </div>
      </div>

      {!ready && (
        <div className="rounded-xl border border-[#f59e0b33] bg-[#f59e0b0d] p-3">
          <p className="mb-1 text-[11px] font-bold text-[#f59e0b]">Fast trend is still warming up</p>
          <p className="text-[10px] leading-relaxed text-[#777]">The EMA20/EMA50 model requires 50 closed 1m and 5m pool candles. Liquidity and transaction risks are still evaluated.</p>
          <p className="mt-2 text-[9px] text-[#555]">Missing: {missing.join(' · ')}</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Metric
          label="1m / 5m fast trend"
          value={`${directionLabel(trend1m.direction)} / ${directionLabel(trend5m.direction)}`}
          detail="EMA20 versus EMA50 on closed candles"
          color={trend1m.direction === trend5m.direction ? directionColor(trend1m.direction) : '#f59e0b'}
        />
        <Metric
          label={`Buy pressure · ${transactions.period}`}
          value={buyPressure}
          detail={`${transactions.buys} buys · ${transactions.sells} sells`}
          color={transactions.buyPressure == null ? '#777' : transactions.buyPressure >= 0.55 ? '#05a70a' : transactions.buyPressure < 0.45 ? '#ff4444' : '#f59e0b'}
        />
        <Metric
          label="Volume impulse"
          value={volumeImpulse == null ? '—' : `${volumeImpulse.toFixed(2)}×`}
          detail="Latest 5m average versus prior 20m"
          color={volumeImpulse == null ? '#777' : volumeImpulse >= 1.5 ? '#05a70a' : volumeImpulse < 0.7 ? '#ff4444' : '#aaa'}
        />
        <Metric
          label="Liquidity quality"
          value={liquidity.label}
          detail={formatUsd(liquidity.usd)}
          color={liquidity.label === 'STRONG' ? '#05a70a' : liquidity.label === 'DANGEROUS' ? '#ff4444' : '#f59e0b'}
        />
        <Metric
          label="Price momentum"
          value={`5m ${formatPercent(change5m)}`}
          detail={`1h ${formatPercent(change1h)}`}
          color={change5m > 0 ? '#05a70a' : change5m < 0 ? '#ff4444' : '#aaa'}
        />
        <Metric
          label="Pool volatility"
          value={`${maxCandleRange.toFixed(2)}%`}
          detail="Largest recent 1m candle range"
          color={maxCandleRange >= 20 ? '#ff4444' : maxCandleRange >= 10 ? '#f59e0b' : '#aaa'}
        />
      </div>

      <div className={`rounded-xl border p-3 ${pulseTrend.compatible ? 'border-[#3b82f633] bg-[#3b82f60a]' : 'border-[#222] bg-[#0a0a0a]'}`}>
        <div className="flex items-center gap-2">
          <Activity size={12} className={pulseTrend.compatible ? 'text-[#60a5fa]' : 'text-[#555]'} />
          <p className={`text-[10px] font-bold ${pulseTrend.compatible ? 'text-[#60a5fa]' : 'text-[#666]'}`}>
            {pulseTrend.compatible ? 'PulseTrend compatible' : 'PulseTrend not applied'}
          </p>
        </div>
        {pulseTrend.compatible ? (
          <p className="mt-1.5 text-[9px] text-[#777]">
            Mature-pool confirmation: <span className="font-bold text-[#aaa]">{pulseTrend.trend}</span> trend · <span className="font-bold text-[#aaa]">{pulseTrend.sentiment}</span> 1H · <span className="font-bold text-[#aaa]">{pulseTrend.structure}</span> structure
          </p>
        ) : (
          <p className="mt-1.5 text-[9px] leading-relaxed text-[#555]">
            Reserved for pools at least 9 days old with sufficient closed 1m, 5m, 1h, and higher-timeframe history.
          </p>
        )}
      </div>

      {risks.length > 0 ? (
        <div>
          <p className="mb-1.5 text-[9px] uppercase tracking-wider text-[#555]">Risk flags</p>
          <div className="flex flex-wrap gap-1.5">
            {risks.map(risk => (
              <span key={risk.label} className={`rounded-lg border px-2 py-1 text-[9px] font-bold ${risk.severity === 'critical' ? 'border-[#ff444444] bg-[#ff00000a] text-[#ff6666]' : 'border-[#f59e0b33] bg-[#f59e0b08] text-[#d99a2b]'}`}>
                {risk.label}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <p className="rounded-lg border border-[#05a70a22] bg-[#05a70a08] px-2 py-1.5 text-[9px] font-bold text-[#05a70a]">No automatic risk threshold was triggered.</p>
      )}

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-[#444]">
        <span>Closed candles:</span><span>1m {coverage.k1m}</span><span>5m {coverage.k5m}</span><span>1h {coverage.k1h}</span>
      </div>
      <p className="text-[8px] leading-relaxed text-[#3f3f3f]">This evaluates one DEX liquidity pool. It does not verify token ownership, holder concentration, mint authority, or contract safety.</p>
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
      const klines = await getMemeMomentumCandles(pair)
      setAnalysis(buildMemeMomentumAnalysis(pair, klines))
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
        <div className="fixed top-14 right-4 z-50 flex max-h-[calc(100vh-72px)] w-[min(460px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-[#a855f733] bg-[#0d0d0d] shadow-2xl">
          <div className="flex items-center justify-between border-b border-[#1f1f1f] px-4 py-3">
            <div>
              <p className="text-sm font-bold text-white">MEME 🤦</p>
              <p className="text-[9px] text-[#555]">Solana DEX liquidity, activity, and fast momentum</p>
            </div>
            <button onClick={() => onToggleOpen(false)} className="text-[#555] hover:text-white"><X size={15} /></button>
          </div>

          <div className="space-y-4 overflow-y-auto p-4">
            <form onSubmit={handleSearch} className="flex gap-2">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#444]" />
                <input
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                  placeholder="Token name, symbol, or mint address"
                  className="w-full rounded-xl border border-[#252525] bg-[#111] py-2.5 pl-9 pr-3 text-xs text-white outline-none placeholder-[#444] focus:border-[#a855f766]"
                />
              </div>
              <button disabled={searching || !query.trim()} className="rounded-xl bg-[#a855f7] px-4 text-xs font-bold text-white hover:bg-[#9333ea] disabled:opacity-40">
                {searching ? <Loader2 size={14} className="animate-spin" /> : 'Search'}
              </button>
            </form>

            <div className="flex items-start gap-2 rounded-xl border border-[#f59e0b22] bg-[#f59e0b08] p-2.5">
              <ShieldAlert size={13} className="mt-0.5 flex-shrink-0 text-[#f59e0b]" />
              <p className="text-[9px] leading-relaxed text-[#666]">Meme Momentum evaluates one DEX pool using price, liquidity, volume, and transaction activity. It does not validate token or contract safety.</p>
            </div>

            {error && <div className="rounded-xl border border-[#ff000022] bg-[#ff00000a] p-3 text-[10px] text-[#ff6666]">{error}</div>}
            {analysis && <MemeMomentumResult analysis={analysis} />}

            {results.length > 0 ? (
              <div className="space-y-2">
                <p className="text-[9px] uppercase tracking-wider text-[#555]">Best-liquidity Solana pool per token</p>
                {results.map(pair => (
                  <div key={`${pair.tokenAddress}-${pair.pairAddress}`} className="rounded-xl border border-[#202020] bg-[#111] p-3 hover:border-[#333]">
                    <div className="flex items-start gap-3">
                      {pair.imageUrl ? <img src={pair.imageUrl} alt="" className="h-9 w-9 rounded-full bg-[#181818] object-cover" /> : <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#181818] text-xs font-bold text-[#555]">{pair.symbol.slice(0, 2)}</div>}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-xs font-bold text-white">{pair.name} <span className="text-[#a855f7]">${pair.symbol}</span></p>
                          <span className={`text-[10px] font-bold ${(pair.priceChange.h24 || 0) >= 0 ? 'text-[#05a70a]' : 'text-[#ff4444]'}`}>{formatPercent(pair.priceChange.h24 || 0)}</span>
                        </div>
                        <p className="mt-0.5 text-[9px] text-[#444]">{pair.dexId} · {pair.symbol}/{pair.quoteSymbol} · {formatAge(pair.pairCreatedAt)}</p>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          <div><p className="text-[8px] text-[#3b3b3b]">PRICE</p><p className="text-[9px] font-semibold text-[#999]">{formatUsd(pair.priceUsd, false)}</p></div>
                          <div><p className="text-[8px] text-[#3b3b3b]">LIQUIDITY</p><p className="text-[9px] font-semibold text-[#999]">{formatUsd(pair.liquidityUsd)}</p></div>
                          <div><p className="text-[8px] text-[#3b3b3b]">24H VOL</p><p className="text-[9px] font-semibold text-[#999]">{formatUsd(pair.volume.h24)}</p></div>
                        </div>
                        <p className="mt-2 font-mono text-[8px] text-[#333]" title={pair.tokenAddress}>{compactAddress(pair.tokenAddress)}</p>
                      </div>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <button onClick={() => handleAnalyze(pair)} disabled={analyzingAddress !== null} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#a855f744] bg-[#a855f711] py-2 text-[10px] font-bold text-[#c084fc] hover:bg-[#a855f722] disabled:opacity-40">
                        {analyzingAddress === pair.pairAddress ? <Loader2 size={12} className="animate-spin" /> : <BarChart3 size={12} />}
                        Analyze Meme Momentum
                      </button>
                      <a href={pair.url} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center rounded-lg border border-[#252525] px-3 text-[#555] hover:border-[#444] hover:text-white" title="DEX Screener"><ExternalLink size={12} /></a>
                    </div>
                  </div>
                ))}
              </div>
            ) : !searching && !error && (
              <div className="py-8 text-center">
                <p className="mb-2 text-2xl">🤦</p>
                <p className="text-xs text-[#555]">Search Solana DEX tokens and analyze pool-native momentum.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}
