import { useMemo, useState } from 'react'
import { TrendingDown, TrendingUp } from 'lucide-react'

function formatPrice(value) {
  const price = Number(value)
  if (!Number.isFinite(price)) return '—'
  if (price >= 1000) return price.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (price >= 1) return price.toFixed(4)
  return price.toFixed(6)
}

function directionLabel(value, t) {
  if (value === true || value === 'bullish') return t.bullish
  if (value === false || value === 'bearish') return t.bearish
  return t.neutralLabel
}

export default function ScoreScanMenu({ coinData, t }) {
  const [filter, setFilter] = useState('all')
  const bullishCount = coinData.filter(item => item.scoreClassification === 'bullish').length
  const bearishCount = coinData.length - bullishCount
  const visibleRows = useMemo(
    () => filter === 'all' ? coinData : coinData.filter(item => item.scoreClassification === filter),
    [coinData, filter],
  )

  const filters = [
    { key: 'all', label: t.scoreScanAll, count: coinData.length, color: '#aaa' },
    { key: 'bullish', label: t.bullish, count: bullishCount, color: 'var(--green)' },
    { key: 'bearish', label: t.bearish, count: bearishCount, color: 'var(--red)' },
  ]

  return (
    <div className="overflow-hidden rounded-2xl border border-[#222] bg-[#0a0a0a]">
      <div className="flex flex-col gap-3 border-b border-[#222] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-bold text-white">{t.scoreScanResults(coinData.length)}</p>
          <p className="mt-0.5 text-[10px] text-[#555]">{t.scoreScanMenuHint}</p>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t.scoreScanFilter}>
          {filters.map(option => (
            <button
              key={option.key}
              type="button"
              aria-pressed={filter === option.key}
              onClick={() => setFilter(option.key)}
              className={`rounded-lg border px-2.5 py-1 text-[10px] font-bold transition-colors ${filter === option.key ? 'border-[#444] bg-[#1a1a1a]' : 'border-[#222] text-[#555] hover:border-[#333] hover:text-[#888]'}`}
              style={filter === option.key ? { color: option.color } : undefined}
            >
              {option.label} · {option.count}
            </button>
          ))}
        </div>
      </div>

      <div className="sticky top-0 z-10 hidden grid-cols-[44px_minmax(130px,1fr)_84px_84px_90px_96px_110px_72px] gap-3 border-b border-[#1a1a1a] bg-[#0a0a0a] px-4 py-2 text-[9px] font-bold uppercase tracking-wider text-[#444] md:grid">
        <span>#</span>
        <span>{t.scoreScanPair}</span>
        <span>{t.overallScore}</span>
        <span>{t.currentTrend}</span>
        <span>{t.sentiment}</span>
        <span>{t.currentStatus}</span>
        <span>{t.currentPriceAction}</span>
        <span>24h</span>
      </div>

      <div role="list" aria-label={t.scoreScan} className="max-h-[70vh] overflow-y-auto">
        {visibleRows.map((data, index) => {
          const { ticker, signal, overallScore, scoreClassification, scorePriceAction, scoreStatus } = data
          const bullish = scoreClassification === 'bullish'
          const scoreColor = bullish ? 'var(--green)' : 'var(--red)'
          const change = Number(ticker?.change24h)
          const changeUp = Number.isFinite(change) && change >= 0
          const symbol = ticker?.symbol || `pair-${index}`

          return (
            <div
              key={symbol}
              role="listitem"
              className="grid grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 border-b border-[#181818] px-4 py-3 last:border-b-0 hover:bg-[#111] md:grid-cols-[44px_minmax(130px,1fr)_84px_84px_90px_96px_110px_72px]"
              style={{ contentVisibility: 'auto', containIntrinsicSize: '44px' }}
            >
              <span className="text-[10px] font-bold text-[#444]">{index + 1}</span>

              <span className="min-w-0">
                <span className="block truncate text-xs font-bold text-white">{symbol.replace('USDT', '')}</span>
                <span className="block text-[9px] text-[#444]">${formatPrice(ticker?.price)}</span>
              </span>

              <span className="flex items-center justify-end gap-2 md:contents">
                <span className="inline-flex items-center justify-center gap-1 rounded-md px-2 py-1 text-[10px] font-black" style={{ color: scoreColor, backgroundColor: `color-mix(in srgb, ${scoreColor} 10%, transparent)` }}>
                  {bullish ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                  {overallScore.toFixed(1)}
                </span>
                <span className={`hidden text-[10px] font-bold md:block ${signal?.candleGreen ? 'text-[var(--green)]' : 'text-[var(--red)]'}`}>
                  {directionLabel(signal?.candleGreen, t)}
                </span>
                <span className={`hidden text-[10px] font-bold md:block ${signal?.htfCandleGreen ? 'text-[var(--green)]' : 'text-[var(--red)]'}`}>
                  {directionLabel(signal?.htfCandleGreen, t)}
                </span>
                <span className="hidden text-[10px] font-semibold text-[#888] md:block">
                  {scoreStatus === 'overbought' ? t.overbought : scoreStatus === 'oversold' ? t.oversold : t.neutralLabel}
                </span>
                <span className={`hidden text-[10px] font-bold md:block ${scorePriceAction === 'bullish' ? 'text-[var(--green)]' : scorePriceAction === 'bearish' ? 'text-[var(--red)]' : 'text-[var(--amber)]'}`}>
                  {scorePriceAction === 'neutral' ? t.unpredictable : directionLabel(scorePriceAction, t)}
                </span>
                <span className={`hidden text-[10px] font-bold md:block ${changeUp ? 'text-[var(--green)]' : 'text-[var(--red)]'}`}>
                  {Number.isFinite(change) ? `${changeUp ? '+' : ''}${change.toFixed(2)}%` : '—'}
                </span>
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
