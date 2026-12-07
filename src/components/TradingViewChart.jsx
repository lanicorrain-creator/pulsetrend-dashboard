import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { T as Translations } from '../i18n'

// Keep the embedded futures chart on the same exchange as its signal.
const toTVSymbol = (symbol, source) => `${source === 'OKX' ? 'OKX' : 'BYBIT'}:${symbol}.P`

export default function TradingViewChart({ symbol, source, onClose, t: tProp }) {
  const t = tProp || Translations.en
  const containerRef = useRef(null)
  const widgetRef = useRef(null)
  const [showGuide, setShowGuide] = useState(false)

  const tvSymbol = toTVSymbol(symbol, source)
  const widgetLocale = t === Translations.sl ? 'sl' : 'en'

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    // Clean up any previous widget
    container.innerHTML = ''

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
      backgroundColor: isLight ? '#ffffff' : '#0d0d0d',
      gridColor: isLight ? '#e5eaf0' : '#1a1a1a',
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
    container.appendChild(wrapper)
    container.appendChild(script)
    widgetRef.current = script

    return () => {
      container.innerHTML = ''
    }
  }, [tvSymbol, widgetLocale])

  // Close on backdrop click or Escape
  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  return createPortal(
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center p-3"
      style={{ backgroundColor: 'rgba(0,0,0,0.85)' }}
      onClick={onClose}
    >
      <div
        className="relative h-[80vh] w-[90vw] max-w-6xl overflow-hidden rounded-2xl border border-[#222] bg-[#0d0d0d] shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#1a1a1a]">
          <div className="flex items-center gap-2">
            <span className="text-white font-bold text-sm">{symbol}</span>
            <span className="text-[#555] text-[10px]">TradingView</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGuide(value => !value)}
              title={t.showChartReadingGuide}
              aria-label={t.showChartReadingGuide}
              aria-expanded={showGuide}
              className={`flex h-7 w-7 items-center justify-center rounded-full border text-xs font-black leading-none transition-colors ${showGuide ? 'border-[#ff4444] bg-[#ff444422] text-[#ff6666]' : 'border-[#ff444466] bg-[#ff00000a] text-[#ff4444] hover:border-[#ff4444] hover:bg-[#ff000018]'}`}
            >
              i
            </button>
            <button
              onClick={onClose}
              title={t.close}
              aria-label={t.close}
              className="p-1.5 rounded-lg border border-[#222] text-[#555] hover:text-white hover:border-[#444] transition-colors"
            >
              <X size={14} />
            </button>
          </div>
        </div>
        {showGuide && (
          <aside className="absolute right-3 top-12 z-20 w-[min(24rem,calc(100%-1.5rem))] rounded-xl border border-[#ff444444] bg-[#151010] p-4 text-[11px] leading-relaxed text-[#bbb] shadow-2xl backdrop-blur">
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="font-bold uppercase tracking-wider text-[#ff5555]">{t.chartReadingGuideTitle}</p>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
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
          </aside>
        )}
        {/* Chart */}
        <div
          ref={containerRef}
          className="tradingview-widget-container"
          style={{ height: 'calc(100% - 44px)', width: '100%' }}
        />
      </div>
    </div>,
    document.body,
  )
}
