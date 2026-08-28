import { useState } from 'react'
import { ChevronDown, TrendingDown, TrendingUp } from 'lucide-react'
import CoinCard from './CoinCard'

function formatPrice(value) {
  const price = Number(value)
  if (!Number.isFinite(price)) return '—'
  if (price >= 1000) return price.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (price >= 1) return price.toFixed(4)
  return price.toFixed(6)
}

function formatTrendAge(durationMs) {
  if (!Number.isFinite(durationMs)) return '—'
  const minutes = Math.floor(durationMs / 60_000)
  return minutes < 1 ? '<1m' : `${minutes}m`
}

/**
 * Compact, uncapped Fresh Trend result menu. Only the selected result mounts a
 * full CoinCard, keeping large scans responsive while every match remains visible.
 */
export default function FreshTrendMenu({ coinData, onAddToHitrunBot, t }) {
  const [expandedSymbol, setExpandedSymbol] = useState(null)
  const activeSymbol = coinData.some(item => item.ticker?.symbol === expandedSymbol)
    ? expandedSymbol
    : null

  return (
    <div className="overflow-hidden rounded-2xl border border-[#222] bg-[#0a0a0a]">
      <div className="flex flex-col gap-1 border-b border-[#222] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs font-bold text-white">{t.freshTrendResults(coinData.length)}</p>
        <p className="text-[10px] text-[#555]">{t.freshTrendMenuHint}</p>
      </div>

      <div className="hidden grid-cols-[44px_minmax(140px,1fr)_110px_90px_110px_80px_28px] gap-3 border-b border-[#1a1a1a] px-4 py-2 text-[9px] font-bold uppercase tracking-wider text-[#444] md:grid">
        <span>#</span>
        <span>{t.freshTrendPair}</span>
        <span>{t.currentTrend}</span>
        <span>{t.freshTrendAge}</span>
        <span>{t.freshTrendPrice}</span>
        <span>24h</span>
        <span />
      </div>

      <div role="list" aria-label={t.freshTrend}>
        {coinData.map((data, index) => {
          const { ticker, signal } = data
          const symbol = ticker?.symbol || `pair-${index}`
          const isOpen = activeSymbol === symbol
          const bullish = signal?.candleGreen === true
          const change = Number(ticker?.change24h)
          const changeUp = Number.isFinite(change) && change >= 0

          return (
            <div key={symbol} role="listitem" className="border-b border-[#181818] last:border-b-0">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setExpandedSymbol(current => current === symbol ? null : symbol)}
                className={`grid w-full grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left transition-colors md:grid-cols-[44px_minmax(140px,1fr)_110px_90px_110px_80px_28px] ${isOpen ? 'bg-[#141414]' : 'hover:bg-[#111]'}`}
              >
                <span className="text-[10px] font-bold text-[#444]">{index + 1}</span>

                <span className="min-w-0">
                  <span className="block truncate text-xs font-bold text-white">{symbol.replace('USDT', '')}</span>
                  <span className="block text-[9px] text-[#444]">{t.usdtPerpetual}</span>
                </span>

                <span className="flex items-center justify-end gap-2 md:contents">
                  <span className={`hidden items-center gap-1 text-[10px] font-bold md:flex ${bullish ? 'text-[var(--green)]' : 'text-[var(--red)]'}`}>
                    {bullish ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                    {bullish ? t.bullish : t.bearish}
                  </span>
                  <span className="hidden text-[10px] font-bold text-[#aaa] md:block">
                    {formatTrendAge(signal?.trendDurationMs)}
                  </span>
                  <span className="hidden text-[10px] font-semibold text-[#888] md:block">
                    ${formatPrice(ticker?.price)}
                  </span>
                  <span className={`hidden text-[10px] font-bold md:block ${changeUp ? 'text-[var(--green)]' : 'text-[var(--red)]'}`}>
                    {Number.isFinite(change) ? `${changeUp ? '+' : ''}${change.toFixed(2)}%` : '—'}
                  </span>
                  <span className={`rounded-md border px-1.5 py-1 text-[9px] font-bold md:hidden ${bullish ? 'border-[color-mix(in_srgb,var(--green)_30%,transparent)] text-[var(--green)]' : 'border-[color-mix(in_srgb,var(--red)_30%,transparent)] text-[var(--red)]'}`}>
                    {bullish ? t.bullish : t.bearish} · {formatTrendAge(signal?.trendDurationMs)}
                  </span>
                  <ChevronDown size={14} className={`text-[#555] transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </span>
              </button>

              {isOpen && (
                <div className="bg-[#080808] p-3 sm:p-4">
                  <div className="max-w-md">
                    <CoinCard
                      data={data}
                      rank={index + 1}
                      onAddToHitrunBot={onAddToHitrunBot}
                      t={t}
                    />
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
