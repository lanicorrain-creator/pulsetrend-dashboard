import { useState, useRef, useEffect } from 'react'
import { Bot, Send, X, MessageCircle, Loader, LogIn } from 'lucide-react'
import { getKlines, getTicker } from '../services/bybit'
import { calcSignals, calcVwap, calcEma200, calcTrendDuration, calcPriceActionDuration } from '../services/signals'
import { T as Translations } from '../i18n'

const TF_BASE = '5'
const TF_HTF  = '60'

// Extract the first likely ticker from an English or Slovenian question.
function extractSymbol(msg) {
  const words = msg.toUpperCase().match(/\p{L}{2,14}/gu) || []
  const skip = new Set([
    'THE','AND','FOR','NOT','BUT','NOW','CAN','HAS','HAD','HOW','WHY','ARE','WAS','GET','GOT','LET','MAY','SAY','HER','HIS','ITS','OUR','OUT','USE','WAY','ALL','ANY','FEW','HIM','HIT','OLD','SEE','SET','TOP','TRY','BIG','DID','FAR','HOT','LOW','RUN','SIT','TEN','YES','YET','AGO','BAD','BIT','BOX','CUT','DAY','END','EYE','LOT','MAN','MEN','PAY','PUT','RED','SHE','SHOULD','WOULD','COULD','LONG','SHORT',
    'ALI','NAJ','KAJ','KAKO','KDAJ','KJE','ZAKAJ','KATERI','KATERA','KATERO','SEM','IMA','IMAM','JE','SO','ZA','PRI','BREZ','ZDAJ','LAHKO','PROSIM','MENIS','MISLIS','DOBER','DOBRA','NAJBOLJSI','NAJBOLJSA','KUPIM','PRODAM','DOLGA','KRATKA','POZICIJA',
  ])
  for (const word of words) {
    const raw = word.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    if (skip.has(raw)) continue
    if (raw.endsWith('USDT')) return raw
    if (/^[A-Z0-9]{2,10}$/.test(raw)) return raw + 'USDT'
  }
  return null
}

async function fetchPairData(symbol) {
  try {
    const [ticker, k1m, k5m, k30m, k1h, k3h, k4h, k8h, k1d] = await Promise.all([
      getTicker(symbol),
      getKlines(symbol, '1', 1000),
      getKlines(symbol, '5', 8640),
      getKlines(symbol, '30', 200),
      getKlines(symbol, '60', 200),
      getKlines(symbol, '180', 200),
      getKlines(symbol, '240', 200),
      getKlines(symbol, '480', 200),
      getKlines(symbol, 'D', 200),
    ])
    const htfVwaps = {
      v30: calcVwap(k30m), v60: calcVwap(k1h), v180: calcVwap(k3h),
      v240: calcVwap(k4h), v480: calcVwap(k8h), v1440: calcVwap(k1d),
    }
    const crossEmas = { ema200_1m: calcEma200(k1m), ema200_5m: calcEma200(k5m) }
    const sig = calcSignals(k5m, TF_BASE, htfVwaps, crossEmas, { k30m: k30m, k1h: k1h, k3h: k3h, k4h: k4h })
    const sig1h = calcSignals(k1h, TF_HTF, htfVwaps)
    if (sig) {
      sig.htfBullishStructure = sig1h?.bullishStructure ?? false
      sig.htfBearishStructure = sig1h?.bearishStructure ?? false
      sig.htfCandleGreen = sig1h?.candleGreen ?? null
      sig.trendDurationMs = calcTrendDuration(k1m, k5m)
      sig.priceAction = calcPriceActionDuration(k1m)
    }
    return { ticker, sig }
  } catch {
    return null
  }
}

function buildDataContext(ticker, sig) {
  if (!ticker || !sig) return 'No data available for this pair.'

  const pa = sig.priceAction
  const paMin = pa ? Math.floor(pa.durationMs / 60000) : null
  const paBullish = pa && pa.above && sig.candleGreen === true && paMin >= 15
  const paBearish = pa && !pa.above && sig.candleGreen === false && paMin >= 15
  const paLabel = paBullish ? 'BULLISH' : paBearish ? 'BEARISH' : 'UNPREDICTABLE'

  const trendMs = sig.trendDurationMs
  const trendMin = trendMs ? Math.floor(trendMs / 60000) : null
  const trendH = trendMin != null ? Math.floor(trendMin / 60) : null
  const trendM = trendMin != null ? trendMin % 60 : null
  const trendDurStr = trendH > 0 ? `${trendH}h ${trendM}m` : trendMin != null ? `${trendMin}m` : 'unknown'

  return `PAIR: ${ticker.symbol} @ $${ticker.price} (${ticker.change24h >= 0 ? '+' : ''}${ticker.change24h.toFixed(2)}% 24h)

INDICATOR READINGS:
- Current Trend: ${sig.candleGreen === true ? 'GREEN' : sig.candleGreen === false ? 'RED' : 'NEUTRAL'} — held for ${trendDurStr}
- Sentiment (1H): ${sig.htfCandleGreen === true ? 'BULLISH' : sig.htfCandleGreen === false ? 'BEARISH' : 'NEUTRAL'}
- Current Status: ${sig.rsiMod > 60 ? 'OVERBOUGHT' : 'OVERSOLD'} (RSI-Mod: ${sig.rsiMod?.toFixed(1)})
- Current Price Action: ${paLabel}${paMin != null ? ` (${paMin}m)` : ''}`
}

const SYSTEM_PROMPT = `You are PulseTrend AI. When given indicator data for a pair, respond with ONLY this format — nothing else:

**[SYMBOL]**
• Trend: [one sentence on Current Trend + duration]
• Sentiment: [one sentence on 1H Sentiment]
• Status: [one sentence on OVERBOUGHT/OVERSOLD]
• Price Action: [one sentence on BULLISH/BEARISH/UNPREDICTABLE]

**Score: [X/10]** — [BULLISH / BEARISH / NEUTRAL / MIXED] bias

_[One sentence max risk note]_

Scoring rules (out of 10):
- Trend GREEN + Sentiment BULLISH + Price Action BULLISH = 8-10
- Trend RED + Sentiment BEARISH + Price Action BEARISH = 1-3
- Mixed signals = 4-6
- OVERBOUGHT on a bullish setup = cap at 7, OVERSOLD on bearish = floor at 4
- Trend duration > 14h = reduce score by 1 (exhaustion risk)
- Trend duration < 1h = add 1 (fresh momentum)

Keep every bullet to one short sentence. No extra commentary. No price targets.`

export default function AiAssistant({ coinData, t: tProp }) {
  const t = tProp || Translations.en
  const [open, setOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [streamText, setStreamText] = useState('')
  const [user, setUser] = useState(null)
  const [authLoading, setAuthLoading] = useState(false)
  const messagesRef = useRef(null)
  const inputRef = useRef(null)

  // Listen for auth state changes
  useEffect(() => {
    const Nxcode = window.Nxcode
    if (!Nxcode?.auth) return
    if (Nxcode.auth.isLoggedIn()) setUser(Nxcode.auth.getUser())
    const unsub = Nxcode.auth.onAuthStateChange((u) => setUser(u))
    return () => unsub?.()
  }, [])

  useEffect(() => {
    if (messagesRef.current) {
      messagesRef.current.scrollTop = messagesRef.current.scrollHeight
    }
  }, [messages, streamText])

  useEffect(() => {
    if (open && inputRef.current) inputRef.current.focus()
  }, [open])

  const handleLogin = async () => {
    setAuthLoading(true)
    try {
      const Nxcode = window.Nxcode
      if (Nxcode?.auth) {
        await Nxcode.auth.login()
      }
    } catch (e) {
      console.error('Login failed:', e)
    } finally {
      setAuthLoading(false)
    }
  }

  const sendMessage = async () => {
    const text = input.trim()
    if (!text || loading) return

    setInput('')
    const userMsg = { role: 'user', content: text }
    setMessages(prev => [...prev, userMsg])
    setLoading(true)
    setStreamText('')

    // Extract symbol and fetch live data
    const symbol = extractSymbol(text)
    let dataContext = ''

    if (symbol) {
      // Check if we already have this coin in loaded data
      const existing = (coinData || []).find(d => d.ticker?.symbol === symbol)
      if (existing?.ticker && existing?.signal) {
        dataContext = buildDataContext(existing.ticker, existing.signal)
      } else {
        // Fetch fresh data for the pair
        setStreamText(t.fetchingLiveData(symbol))
        const result = await fetchPairData(symbol)
        if (result) {
          dataContext = buildDataContext(result.ticker, result.sig)
        } else {
          dataContext = t.couldNotFetch(symbol)
        }
      }
    }

    // Build message history for context
    const history = [...messages, userMsg].map(m => ({
      role: m.role,
      content: m.content,
    }))

    // If we have data, inject it as a system context in the last user message
    if (dataContext) {
      const lastIdx = history.length - 1
      history[lastIdx] = {
        role: 'user',
        content: `${history[lastIdx].content}\n\n---\n${dataContext}`,
      }
    }

    // Prepend system instruction
    const chatMessages = [
      { role: 'user', content: `${SYSTEM_PROMPT}\n\n${t.aiLanguageInstruction}` },
      { role: 'assistant', content: t.aiReady },
      ...history,
    ]

    setStreamText('')
    let fullText = ''

    try {
      const Nxcode = window.Nxcode
      if (Nxcode) {
        await Nxcode.ai.chatStream({
          messages: chatMessages,
          model: 'fast',
          onChunk: (chunk) => {
            if (chunk.content) {
              fullText += chunk.content
              setStreamText(fullText)
            }
            if (chunk.done) {
              setMessages(prev => [...prev, { role: 'assistant', content: fullText }])
              setStreamText('')
              setLoading(false)
            }
          },
        })
      } else {
        fullText = t.aiGatewayUnavailable
        setMessages(prev => [...prev, { role: 'assistant', content: fullText }])
        setLoading(false)
      }
    } catch (e) {
      fullText = t.aiError(e.message || t.unknownError)
      setMessages(prev => [...prev, { role: 'assistant', content: fullText }])
      setStreamText('')
      setLoading(false)
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-6 right-6 z-50 w-14 h-14 rounded-full bg-[#05a70a] hover:bg-[#04960a] flex items-center justify-center shadow-lg shadow-[#05a70a33] transition-all hover:scale-105"
      >
        <MessageCircle size={24} className="text-white" />
      </button>
    )
  }

  return (
    <div className="fixed bottom-6 right-6 z-50 w-[380px] h-[520px] bg-[#141414] border border-[#222] rounded-2xl flex flex-col shadow-2xl shadow-black/50">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#1a1a1a]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#05a70a22] flex items-center justify-center">
            <Bot size={16} className="text-[#05a70a]" />
          </div>
          <div>
            <p className="text-white font-semibold text-sm">{t.pulseTrendAi}</p>
            <p className="text-[#444] text-[10px]">{user ? user.name || user.email : t.signInForAccess}</p>
          </div>
        </div>
        <button onClick={() => setOpen(false)} className="text-[#444] hover:text-white transition-colors">
          <X size={16} />
        </button>
      </div>

      {/* Messages */}
      <div ref={messagesRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {!user && (
          <div className="text-center py-8">
            <div className="w-12 h-12 rounded-2xl bg-[#05a70a11] flex items-center justify-center mx-auto mb-3">
              <LogIn size={24} className="text-[#05a70a]" />
            </div>
            <p className="text-[#888] text-sm font-medium mb-1">{t.signInToUseAi}</p>
            <p className="text-[#444] text-xs leading-relaxed mb-4">
              {t.signInDesc}
            </p>
            <button
              onClick={handleLogin}
              disabled={authLoading}
              className="px-4 py-2 bg-[#05a70a] hover:bg-[#04960a] text-white text-sm font-medium rounded-xl transition-colors disabled:opacity-50"
            >
              {authLoading ? t.signingIn : t.signIn}
            </button>
          </div>
        )}

        {user && messages.length === 0 && !streamText && (
          <div className="text-center py-8">
            <div className="w-12 h-12 rounded-2xl bg-[#05a70a11] flex items-center justify-center mx-auto mb-3">
              <Bot size={24} className="text-[#05a70a]" />
            </div>
            <p className="text-[#888] text-sm font-medium mb-1">{t.askMeAnything}</p>
            <p className="text-[#444] text-xs leading-relaxed">
              {t.aiTryLong}<br />
              {t.aiTryShort}<br />
              {t.aiTrySafest}
            </p>
          </div>
        )}

        {messages.map((msg, i) => (
          <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                msg.role === 'user'
                  ? 'bg-[#05a70a] text-white rounded-br-sm'
                  : 'bg-[#0d0d0d] text-[#ccc] border border-[#1a1a1a] rounded-bl-sm'
              }`}
            >
              {msg.content}
            </div>
          </div>
        ))}

        {streamText && (
          <div className="flex justify-start">
            <div className="max-w-[85%] rounded-xl rounded-bl-sm px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap bg-[#0d0d0d] text-[#ccc] border border-[#1a1a1a]">
              {streamText}
            </div>
          </div>
        )}

        {loading && !streamText && (
          <div className="flex justify-start">
            <div className="rounded-xl rounded-bl-sm px-3 py-2 bg-[#0d0d0d] border border-[#1a1a1a] flex items-center gap-2">
              <Loader size={12} className="text-[#05a70a] spin" />
              <span className="text-[#444] text-xs">{t.analyzing}</span>
            </div>
          </div>
        )}
      </div>

      {/* Input */}
      <div className="px-3 pb-3 pt-1 border-t border-[#1a1a1a]">
        <div className="flex items-center gap-2 bg-[#0d0d0d] border border-[#222] rounded-xl px-3 py-2 focus-within:border-[#05a70a] transition-colors">
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={user ? t.askAboutPair : t.signInToUse}
            className="flex-1 bg-transparent text-white text-sm outline-none placeholder-[#444]"
            disabled={loading || !user}
          />
          <button
            onClick={sendMessage}
            disabled={loading || !input.trim() || !user}
            className="text-[#05a70a] disabled:text-[#333] transition-colors"
          >
            <Send size={16} />
          </button>
        </div>
        <p className="text-[#333] text-[9px] text-center mt-1.5">
          {t.notFinancialAdvice}
          {user && (
            <span
              className="ml-1 text-[#444] hover:text-[#888] cursor-pointer transition-colors"
              onClick={() => window.Nxcode?.auth?.logout()}
            >
              {t.signOut}
            </span>
          )}
        </p>
      </div>
    </div>
  )
}
