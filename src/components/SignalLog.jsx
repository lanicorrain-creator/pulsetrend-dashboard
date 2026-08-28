import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { T as Translations } from '../i18n'

const PAGE_LOADED_AT = Date.now()

const fmtPrice = (n) =>
  n >= 1000 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) :
  n >= 1    ? n.toFixed(4) : n.toFixed(6)

export default function SignalLog({ signals, t: tProp }) {
  const t = tProp || Translations.en
  const [expanded, setExpanded] = useState(false)
  const [currentTime, setCurrentTime] = useState(PAGE_LOADED_AT)

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  if (!signals || signals.length === 0) return null

  const visible = expanded ? signals : signals.slice(0, 5)

  return (
    <div className="bg-[#141414] border border-[#222] rounded-2xl overflow-hidden">
      <button
        onClick={() => setExpanded(v => !v)}
        className="w-full flex items-center justify-between px-5 py-3 hover:bg-[#1a1a1a] transition-colors"
      >
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#f59e0b] live-dot" />
          <span className="text-[#555] text-[10px] uppercase tracking-wider font-bold">{t.signalFeed}</span>
          <span className="text-[#333] text-[10px]">({signals.length})</span>
        </div>
        <ChevronDown size={12} className={`text-[#444] transition-transform ${expanded ? 'rotate-180' : ''}`} />
      </button>

      <div className="divide-y divide-[#111]">
        {visible.map((s, i) => {
          const isLong = s.label.includes('LONG')
          const isShort = s.label.includes('SHORT')
          const displayLabel = isLong ? t.signalLong : isShort ? t.signalShort : t.signalTakeProfit
          const color = isLong ? '#05a70a' : isShort ? '#ff0000' : 'var(--amber)'
          const age = Math.max(0, currentTime - s.time * (s.time < 1e12 ? 1000 : 1))
          const ageMin = Math.floor(age / 60000)
          const ageStr = ageMin < 60 ? t.mAgo(ageMin) : t.hmAgo(Math.floor(ageMin / 60), ageMin % 60)
          const sym = (s.symbol || '').replace('USDT', '')

          return (
            <div key={`${s.symbol}-${s.time}-${i}`} className="flex items-center justify-between px-5 py-2.5">
              <div className="flex items-center gap-3">
                <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
                <span className="text-white text-xs font-bold w-12">{sym}</span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded" style={{ color, backgroundColor: color + '18' }}>
                  {displayLabel}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[#666] text-[10px] font-mono">${fmtPrice(s.price)}</span>
                <span className="text-[#333] text-[9px] w-14 text-right">{ageStr}</span>
              </div>
            </div>
          )
        })}
      </div>

      {signals.length > 5 && !expanded && (
        <button
          onClick={() => setExpanded(true)}
          className="w-full py-2 text-[#444] hover:text-[#888] text-[10px] transition-colors"
        >
          {t.showMore(signals.length - 5)}
        </button>
      )}
    </div>
  )
}
