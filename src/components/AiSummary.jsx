import { useState } from 'react'
import { Bot, ChevronDown, ChevronUp, Loader } from 'lucide-react'
import { T as Translations } from '../i18n'

export default function AiSummary({ sentiment, coinData, t: tProp }) {
  const t = tProp || Translations.en
  const [open,    setOpen]    = useState(false)
  const [text,    setText]    = useState('')
  const [loading, setLoading] = useState(false)
  const [done,    setDone]    = useState(false)

  const generate = async () => {
    if (done || loading) { setOpen(v => !v); return }
    setOpen(true)
    setLoading(true)
    setText('')

    // Build context for the AI
    const coinLines = (coinData || [])
      .filter(d => d.ticker && d.signal)
      .map(d => `${d.ticker.symbol}: price $${d.ticker.price.toFixed(2)}, 24h ${d.ticker.change24h.toFixed(2)}%, signal=${d.signal.signal}, score=${d.signal.score}, trend=${d.signal.trendLabel}`)
      .join('\n')

    const prompt = `You are PulseTrend AI, a professional crypto futures market analyst.
Below is real-time data from the top 10 Bybit futures coins analysed using the PulseTrend indicator:

OVERALL SENTIMENT: ${sentiment.label} (score: ${sentiment.score}/100)
Bulls: ${sentiment.breakdown.bulls} / Bears: ${sentiment.breakdown.bears}
Long signals: ${sentiment.breakdown.longSigs} / Short signals: ${sentiment.breakdown.shortSigs}

COIN DATA:
${coinLines}

Write a concise, professional 3–4 sentence market summary covering:
1. The dominant trend direction and strength
2. Which coins show the strongest signals
3. Key risk factors or areas of caution
4. A brief trading bias recommendation

Be direct and data-driven. No fluff.`

    try {
      // Try Nxcode SDK streaming
      const Nxcode = window.Nxcode
      if (Nxcode) {
        await Nxcode.ai.generateStream({
          prompt,
          model: 'fast',
          onChunk: (chunk) => {
            if (chunk.content) setText(prev => prev + chunk.content)
            if (chunk.done) { setLoading(false); setDone(true) }
          }
        })
      } else {
        // Fallback: show a local summary without AI
        const fallback = buildLocalSummary(sentiment, coinData)
        setText(fallback)
        setLoading(false)
        setDone(true)
      }
    } catch (e) {
      const fallback = buildLocalSummary(sentiment, coinData)
      setText(fallback)
      setLoading(false)
      setDone(true)
    }
  }

  return (
    <div className="bg-[#141414] border border-[#222] rounded-2xl overflow-hidden">
      <button
        onClick={generate}
        className="w-full flex items-center justify-between p-5 hover:bg-[#1a1a1a] transition-colors"
      >
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-[#05a70a22] flex items-center justify-center">
            <Bot size={16} className="text-[#05a70a]" />
          </div>
          <div className="text-left">
            <p className="text-white font-semibold text-sm">{t.aiMarketSummary}</p>
            <p className="text-[#444] text-xs">{t.clickToGenerate}</p>
          </div>
        </div>
        {loading
          ? <Loader size={16} className="text-[#05a70a] spin" />
          : open ? <ChevronUp size={16} className="text-[#444]" /> : <ChevronDown size={16} className="text-[#444]" />
        }
      </button>

      {open && (
        <div className="px-5 pb-5 border-t border-[#1a1a1a]">
          {loading && !text && (
            <div className="flex items-center gap-2 pt-4 text-[#444] text-sm">
              <Loader size={14} className="spin text-[#05a70a]" /> {t.analysingMarket}
            </div>
          )}
          {text && (
            <p className="pt-4 text-[#ccc] text-sm leading-relaxed whitespace-pre-wrap">{text}</p>
          )}
        </div>
      )}
    </div>
  )
}

function buildLocalSummary(sentiment, coinData) {
  const topBull = (coinData || []).filter(d => d.signal?.allBuy).map(d => d.ticker?.symbol).join(', ')
  const topBear = (coinData || []).filter(d => d.signal?.allSell).map(d => d.ticker?.symbol).join(', ')
  const trend = sentiment.label

  return `Market sentiment is currently ${trend} with an aggregate score of ${sentiment.score > 0 ? '+' : ''}${sentiment.score}. ` +
    `${sentiment.breakdown.bulls} out of ${sentiment.breakdown.total} top coins are in a bullish trend structure. ` +
    (topBull ? `Active LONG signals: ${topBull}. ` : '') +
    (topBear ? `Active SHORT signals: ${topBear}. ` : '') +
    `Trade in the direction of the dominant structure and wait for confirmed bar closes before acting on signals.`
}
