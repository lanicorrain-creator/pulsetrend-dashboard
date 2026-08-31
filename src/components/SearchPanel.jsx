import { useState, useCallback } from 'react'
import { Search, X, TrendingUp, TrendingDown } from 'lucide-react'
import { searchFutures, getKlines, getTicker } from '../services/bybit'
import { calcSignals, calcVwap, calcEma200, calcTrendDuration, calcPriceActionDuration } from '../services/signals'
import { T as Translations } from '../i18n'

const TF_BASE = '5'
const TF_HTF  = '60'

const fmtPrice = (n) =>
  n >= 1000 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) :
  n >= 1    ? n.toFixed(4) : n.toFixed(6)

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


function Pill({ label, color }) {
  return (
    <span className="px-2 py-0.5 rounded-md text-[10px] font-bold"
      style={{ color, backgroundColor: color + '22' }}>
      {label}
    </span>
  )
}

export default function SearchPanel({ t: tProp }) {
  const t = tProp || Translations.en
  const [query,   setQuery]   = useState('')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [detail,  setDetail]  = useState(null)
  const [detLoad, setDetLoad] = useState(false)

  const handleSearch = useCallback(async (q) => {
    setQuery(q)
    if (q.length < 1) { setResults([]); return }
    setLoading(true)
    try {
      const data = await searchFutures(q)
      setResults(data)
    } catch (e) {
      console.error(e)
    } finally {
      setLoading(false)
    }
  }, [])

  const handleSelect = async (symbol) => {
    setDetLoad(true)
    setDetail(null)
    try {
      const [ticker, klines1m, klines5m, klines30m, klines1h, klines3h, klines4h, klines8h, klines1d] = await Promise.all([
        getTicker(symbol),
        getKlines(symbol, '1',    1000),
        getKlines(symbol, '5',    8640),
        getKlines(symbol, '30',   200),
        getKlines(symbol, '60',   200),
        getKlines(symbol, '180',  200),
        getKlines(symbol, '240',  200),
        getKlines(symbol, '480',  200),
        getKlines(symbol, 'D',    200),
      ])
      const htfVwaps = {
        v30:   calcVwap(klines30m),
        v60:   calcVwap(klines1h),
        v180:  calcVwap(klines3h),
        v240:  calcVwap(klines4h),
        v480:  calcVwap(klines8h),
        v1440: calcVwap(klines1d),
      }
      const crossEmas = {
        ema200_1m: calcEma200(klines1m),
        ema200_5m: calcEma200(klines5m),
      }
      const sig   = calcSignals(klines5m, TF_BASE, htfVwaps, crossEmas, { k30m: klines30m, k1h: klines1h, k3h: klines3h, k4h: klines4h })
      const sig1h = calcSignals(klines1h, TF_HTF,  htfVwaps)
      if (sig) {
        sig.symbol              = symbol
        sig.htfBullishStructure = sig1h?.bullishStructure ?? false
        sig.htfBearishStructure = sig1h?.bearishStructure ?? false
        sig.htfTrendLabel       = sig1h?.trendLabel ?? 'NEUTRAL'
        sig.htfCandleGreen      = sig1h?.candleGreen ?? null
        sig.htfAboveEma200      = sig1h?.bullTrend ?? null
        sig.htfRsiMod           = sig1h?.rsiMod ?? null
        sig.trendDurationMs     = calcTrendDuration(klines1m, klines5m)
        sig.priceAction         = calcPriceActionDuration(klines1m)
      }
      setDetail({ ticker, sig })
    } catch (e) {
      console.error(e)
    } finally {
      setDetLoad(false)
    }
  }

  const clear = () => { setDetail(null); setResults([]); setQuery('') }

  return (
    <div className="bg-[#141414] border border-[#222] rounded-2xl p-6">
      <h3 className="text-white font-bold text-base mb-4">🔍 {t.searchFuturesPairs}</h3>

      {/* Search input */}
      <div className="relative mb-4">
        <Search size={16} className="absolute left-3.5 top-3.5 text-[#444]" />
        <input
          type="text"
          value={query}
          onChange={e => handleSearch(e.target.value)}
          placeholder={t.searchPlaceholder}
          className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#05a70a] rounded-xl pl-10 pr-4 py-3 text-white text-sm outline-none transition-colors"
        />
        {loading && (
          <div className="absolute right-3.5 top-3.5 w-4 h-4 border-2 border-[#05a70a] border-t-transparent rounded-full spin" />
        )}
      </div>

      {/* Results list */}
      {results.length > 0 && !detail && (
        <div className="space-y-1 max-h-72 overflow-y-auto mb-4">
          {results.map(r => (
            <button
              key={r.symbol}
              onClick={() => handleSelect(r.symbol)}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-[#1a1a1a] transition-colors text-left group"
            >
              <span className="text-white font-medium text-sm group-hover:text-[#05a70a] transition-colors">{r.symbol}</span>
              <div className="flex items-center gap-3">
                <span className="text-[#888] text-sm">${fmtPrice(r.price)}</span>
                <span className={`text-xs font-semibold ${r.change24h >= 0 ? 'text-[#05a70a]' : 'text-[#ff0000]'}`}>
                  {r.change24h >= 0 ? '+' : ''}{r.change24h.toFixed(2)}%
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Loading state */}
      {detLoad && (
        <div className="flex items-center gap-2 text-[#555] text-sm py-4">
          <div className="w-4 h-4 border-2 border-[#05a70a] border-t-transparent rounded-full spin" />
          {t.loadingSignalData}
        </div>
      )}

      {/* Detail card — matches CoinCard layout */}
      {detail && (() => {
        const { ticker, sig } = detail
        const up          = ticker.change24h >= 0
        const cGreen      = sig?.candleGreen
        const candleColor = cGreen === true ? '#05a70a' : cGreen === false ? '#ff0000' : '#555'
        const candleBg    = cGreen === true ? '#05a70a18' : cGreen === false ? '#ff000018' : '#ffffff08'
        const htfGreen    = sig?.htfCandleGreen
        const htfRsiOverbought = (sig?.htfRsiMod ?? 50) > 60
        const htfWarn     = htfGreen === true && htfRsiOverbought
        const htfColor    = htfWarn ? 'var(--amber)' : htfGreen === true ? 'var(--green)' : htfGreen === false ? 'var(--red)' : '#555'
        const htfBg       = htfWarn ? 'color-mix(in srgb, var(--amber) 9%, transparent)' : htfGreen === true ? 'color-mix(in srgb, var(--green) 9%, transparent)' : htfGreen === false ? 'color-mix(in srgb, var(--red) 9%, transparent)' : '#ffffff08'
        const rsi         = sig?.rsiMod ?? 50
        const scoreStatus = rsi > 60 ? 'overbought' : rsi < 40 ? 'oversold' : 'neutral'
        const obColor     = '#888'
        const obBg        = '#ffffff08'
        const trendMs     = sig?.trendDurationMs
        const trendDur    = fmtDuration(trendMs)
        const trendStatus = trendStatusMessage(trendMs, cGreen === true, t)
        const pa = sig?.priceAction
        const paMin = pa ? pa.durationMs / 60000 : 0
        const paBullish = pa && pa.above && cGreen === true && paMin >= 15
        const paBearish = pa && !pa.above && cGreen === false && paMin >= 15
        const paLabel = paBullish ? t.bullish : paBearish ? t.bearish : pa ? t.unpredictable : null
        const paColor = paBullish ? '#05a70a' : paBearish ? '#ff0000' : '#ff9800'
        const paBg    = paBullish ? '#05a70a18' : paBearish ? '#ff000018' : '#ff980018'

        return (
          <div className="bg-[#0d0d0d] border border-[#1a1a1a] rounded-xl p-4">

            {/* Header */}
            <div className="flex items-start justify-between mb-4">
              <div>
                <p className="text-white font-bold text-lg leading-tight">
                  {ticker.symbol.replace('USDT', '')}
                  <span className="text-[#333] font-normal text-sm">/USDT</span>
                </p>
                <p className="text-[#444] text-xs">{t.perpetual5m}</p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={clear} className="text-[#444] hover:text-white transition-colors">
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Price */}
            <div className="mb-4">
              <p className="text-white font-bold text-2xl">${fmtPrice(ticker.price)}</p>
              <div className={`flex items-center gap-1 text-sm font-medium ${up ? 'text-[#05a70a]' : 'text-[#ff0000]'}`}>
                {up ? <TrendingUp size={14}/> : <TrendingDown size={14}/>}
                {up ? '+' : ''}{ticker.change24h.toFixed(2)}%
              </div>
            </div>

            {/* 3-stat grid */}
            <div className="grid grid-cols-3 gap-2 mb-4 text-xs">

              {/* Current Trend (barcolor: 1m/5m EMA relationship) */}
              <div className="bg-[#141414] rounded-xl p-2.5">
                <p className="text-[#444] mb-1 text-[10px]">{t.currentTrend}</p>
                <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold"
                  style={{ color: candleColor, backgroundColor: candleBg }}>
                  {sig ? (cGreen === true ? t.green : cGreen === false ? t.red : '—') : '—'}
                </span>
              </div>

              {/* 1H Sentiment */}
              <div className="bg-[#141414] rounded-xl p-2.5">
                <p className="text-[#444] mb-1 text-[10px]">{t.sentiment}</p>
                <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold"
                  style={{ color: htfColor, backgroundColor: htfBg }}>
                  {sig ? (htfGreen === true ? t.bullish : htfGreen === false ? t.bearish : '—') : '—'}
                </span>
              </div>

              {/* Overbought / Oversold */}
              <div className="bg-[#141414] rounded-xl p-2.5">
                <p className="text-[#444] mb-1 text-[10px]">{t.currentStatus}</p>
                <span className="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold"
                  style={{ color: obColor, backgroundColor: obBg }}>
                  {sig ? (scoreStatus === 'overbought' ? t.overbought : scoreStatus === 'oversold' ? t.oversold : t.neutralLabel) : '—'}
                </span>
              </div>
            </div>

            {/* Trend Duration */}
            {sig && trendDur && (
              <div className="mb-4">
                <div className="bg-[#141414] rounded-xl p-2.5 flex items-center justify-between">
                  <p className="text-[#444] text-[10px]">{t.currentTrendDuration}</p>
                  <span className="text-[11px] font-bold" style={{ color: candleColor }}>
                    {trendDur}
                  </span>
                </div>
              </div>
            )}

            {/* Price Action */}
            {sig && paLabel && (
              <div className="mb-4">
                <div className="bg-[#141414] rounded-xl p-2.5 flex items-center justify-between">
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

            {/* Structure pills */}
            {sig && (
              <div className="border-t border-[#1a1a1a] pt-3">
                <div className="flex flex-wrap gap-1.5">
                  {sig.htfBullishStructure && <Pill label={t.bull1h} color="#05a70a" />}
                  {sig.htfBearishStructure && <Pill label={t.bear1h} color="#ff0000" />}
                </div>
              </div>
            )}
          </div>
        )
      })()}

      {!loading && results.length === 0 && query.length > 0 && !detail && (
        <p className="text-[#333] text-sm text-center py-4">{t.noPairsFound(query)}</p>
      )}
      {query.length === 0 && !detail && (
        <p className="text-[#333] text-sm text-center py-4">{t.typeToSearch}</p>
      )}
    </div>
  )
}
