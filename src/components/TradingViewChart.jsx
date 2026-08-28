import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { T as Translations } from '../i18n'

// Maps a Bybit perpetual symbol to TradingView format.
const toTVSymbol = (symbol) => `BYBIT:${symbol}.P`

export default function TradingViewChart({ symbol, onClose, t: tProp }) {
  const t = tProp || Translations.en
  const containerRef = useRef(null)
  const widgetRef = useRef(null)

  const tvSymbol = toTVSymbol(symbol)
  const widgetLocale = t === Translations.sl ? 'sl' : 'en'

  useEffect(() => {
    if (!containerRef.current) return
    // Clean up any previous widget
    containerRef.current.innerHTML = ''

    const script = document.createElement('script')
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js'
    script.type = 'text/javascript'
    script.async = true
    const isLight = document.documentElement.getAttribute('data-theme') === 'light'
    script.innerHTML = JSON.stringify({
      autosize: true,
      symbol: tvSymbol,
      interval: 'H1',
      timezone: 'Etc/UTC',
      theme: isLight ? 'light' : 'dark',
      style: '1',
      locale: widgetLocale,
      backgroundColor: isLight ? '#8aa8c4' : '#0d0d0d',
      gridColor: isLight ? '#7094aa' : '#1a1a1a',
      hide_top_toolbar: false,
      hide_legend: false,
      allow_symbol_change: true,
      save_image: false,
      calendar: false,
      hide_volume: false,
      support_host: 'https://www.tradingview.com',
    })

    const wrapper = document.createElement('div')
    wrapper.className = 'tradingview-widget-container__widget'
    wrapper.style.height = '100%'
    wrapper.style.width = '100%'
    containerRef.current.appendChild(wrapper)
    containerRef.current.appendChild(script)
    widgetRef.current = script

    return () => {
      if (containerRef.current) containerRef.current.innerHTML = ''
    }
  }, [tvSymbol, widgetLocale])

  // Close on backdrop click or Escape
  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      style={{ backgroundColor: 'rgba(0,0,0,0.85)' }}
      onClick={onClose}
    >
      <div
        className="relative w-[90vw] h-[80vh] max-w-6xl bg-[#0d0d0d] border border-[#222] rounded-2xl overflow-hidden shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#1a1a1a]">
          <div className="flex items-center gap-2">
            <span className="text-white font-bold text-sm">{symbol}</span>
            <span className="text-[#555] text-[10px]">TradingView</span>
          </div>
          <button
            onClick={onClose}
            title={t.close}
            aria-label={t.close}
            className="p-1.5 rounded-lg border border-[#222] text-[#555] hover:text-white hover:border-[#444] transition-colors"
          >
            <X size={14} />
          </button>
        </div>
        {/* Chart */}
        <div
          ref={containerRef}
          className="tradingview-widget-container"
          style={{ height: 'calc(100% - 44px)', width: '100%' }}
        />
      </div>
    </div>
  )
}
