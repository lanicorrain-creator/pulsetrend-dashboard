import { useState, useEffect, useRef, useCallback } from 'react'
import { X, Play, Square, Trash2, ChevronDown, ChevronUp, Eye, EyeOff, Key, AlertTriangle, Check, Loader2, Bell, BellOff, TrendingUp, FlaskConical, Server, Wifi, WifiOff } from 'lucide-react'
import * as BybitAPI from '../services/bybit'
import * as OkxAPI from '../services/okx'
import * as BinanceAPI from '../services/binance'
import * as MexcAPI from '../services/mexc'
import { T as Translations } from '../i18n'
import { calcEvaTrades } from '../services/signals'

const BYBIT_MAX_PAIRS = 2
const DEFAULT_MAX_PAIRS = 5

const EXCHANGE_APIS = { bybit: BybitAPI, okx: OkxAPI, binance: BinanceAPI, mexc: MexcAPI }
const EXCHANGE_LABELS = { bybit: 'Bybit', okx: 'OKX', binance: 'Binance', mexc: 'MEXC' }
const EXCHANGE_RECOMMENDED = { bybit: true, okx: false, binance: false, mexc: false }
const EXCHANGE_MAX_PAIRS = { bybit: BYBIT_MAX_PAIRS, okx: DEFAULT_MAX_PAIRS, binance: DEFAULT_MAX_PAIRS, mexc: DEFAULT_MAX_PAIRS }

const LEVERAGE = 5
const BAR_CLOSE_BUFFER = 30 * 1000 // 30s after bar close
function msUntilNextBarClose(tfMinutes) {
  const barMs = tfMinutes * 60 * 1000
  const barAge = Date.now() % barMs
  return barMs - barAge + BAR_CLOSE_BUFFER
}
// Bar counts per TF — must match VPS bot exactly so signal logic sees identical data
const TF_BARS = { '1': 2880, '3': 17280, '5': 17280, '15': 5760, '30': 2880, '60': 1440, '120': 720, '240': 360 }

const INITIAL_EXC_STATE = {
  running: false,
  balance: null,
  pairStates: {},
  logs: [],
  realizedPnl: 0,
  startBalance: null,
}

function makeInitialExcState() {
  return {
    bybit: { ...INITIAL_EXC_STATE, pairStates: {}, logs: [] },
    okx: { ...INITIAL_EXC_STATE, pairStates: {}, logs: [] },
    binance: { ...INITIAL_EXC_STATE, pairStates: {}, logs: [] },
    mexc: { ...INITIAL_EXC_STATE, pairStates: {}, logs: [] },
  }
}

// ── Paper Trading ─────────────────────────────────────────────────────────────
// paperState shape per pairKey:
// { position, entry, qty, realizedPnl, trades: [{side, entry, exit, pnl, ts}], amount, price, seeded }

function makePaperState() {
  return {} // pairKey → paperPairState
}

export default function EvaBot({ evaBotPairsByExchange, onRemovePair, onClearPairs, open, onToggleOpen, activeTab: activeTabProp, onTabChange, t: tProp }) {
  const t = tProp || Translations.en

  const [_open, _setOpen] = useState(false)
  const isOpen = open !== undefined ? open : _open
  const setOpen = onToggleOpen !== undefined
    ? (val) => { const next = typeof val === 'function' ? val(isOpen) : val; onToggleOpen(next) }
    : _setOpen

  const [_activeTab, _setActiveTab] = useState('bybit')
  const activeTab = activeTabProp !== undefined ? activeTabProp : _activeTab
  const setActiveTab = onTabChange !== undefined ? onTabChange : _setActiveTab

  // Inner panel tab: 'live' | 'paper' | 'server'
  const [botView, setBotView] = useState('live')

  // ── Tab info tooltips ────────────────────────────────────────────────────────
  const [evaTabTip, setEvaTabTip] = useState(null)
  const evaLiveTabRef   = useRef(null)
  const evaDemoTabRef   = useRef(null)
  const evaServerTabRef = useRef(null)

  // ── Server Bot connection ────────────────────────────────────────────────────
  // The user can point this at their VPS (e.g. http://178.104.16.12:3003)
  // The server bot runs 24/7 independently of this browser.
  const [serverUrl, setServerUrl] = useState(() => localStorage.getItem('eva_server_url') || '')
  const [serverUrlInput, setServerUrlInput] = useState(() => localStorage.getItem('eva_server_url') || '')
  const [serverState, setServerState] = useState(null)  // full state from /status
  const [serverConnected, setServerConnected] = useState(false)
  const [serverConnecting, setServerConnecting] = useState(false)
  const [serverError, setServerError] = useState(null)
  const [serverStarting, setServerStarting] = useState(false)
  const serverPollRef = useRef(null)

  const fetchServerStatus = useCallback(async (url) => {
    if (!url) return
    try {
      const res = await fetch(`${url.replace(/\/$/, '')}/status`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setServerState(data.state)
      setServerConnected(true)
      setServerError(null)
    } catch (e) {
      setServerConnected(false)
      setServerError(e.message)
    }
  }, [])

  // Poll server status every 10s when server view is active
  useEffect(() => {
    if (botView !== 'server' || !serverUrl) return
    fetchServerStatus(serverUrl)
    serverPollRef.current = setInterval(() => fetchServerStatus(serverUrl), 10000)
    return () => { clearInterval(serverPollRef.current); serverPollRef.current = null }
  }, [botView, serverUrl, fetchServerStatus])

  const handleConnectServer = async () => {
    const url = serverUrlInput.trim()
    if (!url) return
    setServerConnecting(true)
    setServerError(null)
    try {
      const res = await fetch(`${url.replace(/\/$/, '')}/status`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      setServerState(data.state)
      setServerConnected(true)
      setServerUrl(url)
      localStorage.setItem('eva_server_url', url)
    } catch (e) {
      setServerError(`Cannot connect: ${e.message}`)
      setServerConnected(false)
    } finally {
      setServerConnecting(false)
    }
  }

  const handleServerStart = async () => {
    if (!serverUrl) return
    const bybitKey    = localStorage.getItem('bybit_key')
    const bybitSecret = localStorage.getItem('bybit_secret')
    if (!bybitKey || !bybitSecret) {
      setServerError('No Bybit API keys — connect keys in the Live tab first')
      return
    }
    const pairs = (evaBotPairsByExchange?.bybit || [])
    if (pairs.length === 0) {
      setServerError('No pairs added — add pairs via coin cards first')
      return
    }
    setServerStarting(true)
    setServerError(null)
    try {
      const payload = {
        bybit_key:    bybitKey,
        bybit_secret: bybitSecret,
        pairs: pairs.map(p => ({ symbol: p.symbol, tf: p.tf ?? '15', leverage: p.leverage, amount: p.amount, sl_pct: p.sl_pct ?? null, tp_pct: p.tp_pct ?? null, max_len: p.max_len ?? 5 })),
        notif_enabled:   notifEnabled,
        notif_type:      notifType,
        tg_token:        tgBotToken,
        tg_chat_id:      tgChatId,
        discord_webhook: discordWebhook,
      }
      const res = await fetch(`${serverUrl.replace(/\/$/, '')}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || 'Start failed')
      setServerState(data.state)
    } catch (e) {
      setServerError(e.message)
    } finally {
      setServerStarting(false)
    }
  }

  const handleServerStop = async () => {
    if (!serverUrl) return
    try {
      const res = await fetch(`${serverUrl.replace(/\/$/, '')}/stop`, { method: 'POST' })
      const data = await res.json()
      if (data.state) setServerState(data.state)
    } catch (e) {
      setServerError(e.message)
    }
  }

  const [excState, setExcState] = useState(() => makeInitialExcState())

  const intervalsRef = useRef({ bybit: null, okx: null, binance: null, mexc: null })
  const pairStatesRefs = useRef({ bybit: {}, okx: {}, binance: {}, mexc: {} })
  const balanceRefs = useRef({ bybit: null, okx: null, binance: null, mexc: null })
  const logsEndRef = useRef(null)

  const [showTrackRecord, setShowTrackRecord] = useState(false)
  const [tradeHistory, setTradeHistory] = useState(() => {
    try { return JSON.parse(localStorage.getItem('eva_trade_history') || '[]') } catch { return [] }
  })

  const recordTrade = useCallback((symbol, side, entry, exit, pnlDollar, pnlPct) => {
    const record = { symbol, side, entry, exit, pnlDollar, pnlPct, ts: Date.now() }
    setTradeHistory(prev => {
      const next = [record, ...prev].slice(0, 200)
      localStorage.setItem('eva_trade_history', JSON.stringify(next))
      return next
    })
  }, [])

  const [showEvaInfo, setShowEvaInfo] = useState(false)
  const [showApiSetup, setShowApiSetup] = useState(false)
  const [apiSetupExchange, setApiSetupExchange] = useState('bybit')
  const [apiKey, setApiKey] = useState('')
  const [apiSecret, setApiSecret] = useState('')
  const [okxPassphrase, setOkxPassphrase] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [showSec, setShowSec] = useState(false)
  const [showPass, setShowPass] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState(null)
  const [verified, setVerified] = useState(false)

  const [showNotifSetup, setShowNotifSetup] = useState(false)
  const [notifType, setNotifType] = useState(() => localStorage.getItem('notif_type') || 'telegram')
  const [tgBotToken, setTgBotToken] = useState(() => localStorage.getItem('notif_tg_token') || '')
  const [tgChatId, setTgChatId] = useState(() => localStorage.getItem('notif_tg_chatid') || '')
  const [discordWebhook, setDiscordWebhook] = useState(() => localStorage.getItem('notif_discord_webhook') || '')
  const [notifEnabled, setNotifEnabled] = useState(() => localStorage.getItem('notif_enabled') === '1')
  const [notifSaving, setNotifSaving] = useState(false)
  const [notifTestStatus, setNotifTestStatus] = useState(null)

  // ── Paper / backtest state ───────────────────────────────────────────────────
  const [paperAmounts, setPaperAmounts] = useState({}) // pairKey → string amount (overrides auto-split)
  const [paperStartingBalance, setPaperStartingBalance] = useState('1000') // total balance to split across pairs
  const [paperExchange, setPaperExchange] = useState('bybit') // which exchange to pull klines from
  const paperIntervalRef = useRef(null)

  const notifConfigured = notifEnabled && (
    (tgBotToken && tgChatId) || discordWebhook
  )

  const hasKeysForExchange = (ex) => {
    if (ex === 'okx') return !!(localStorage.getItem('okx_key') && localStorage.getItem('okx_secret') && localStorage.getItem('okx_passphrase'))
    if (ex === 'binance') return !!(localStorage.getItem('bnb_key') && localStorage.getItem('bnb_secret'))
    return !!(localStorage.getItem('bybit_key') && localStorage.getItem('bybit_secret'))
  }

  const evaBotPairs = (evaBotPairsByExchange || {})[activeTab] || []
  const pairCount = evaBotPairs.length
  const MAX_PAIRS = EXCHANGE_MAX_PAIRS[activeTab]

  // Demo uses only the Bybit pairs (demo always polls Bybit)
  const uniquePaperPairs = (evaBotPairsByExchange || {}).bybit || []

  useEffect(() => { balanceRefs.current.bybit = excState.bybit.balance }, [excState.bybit.balance])
  useEffect(() => { balanceRefs.current.okx = excState.okx.balance }, [excState.okx.balance])
  useEffect(() => { balanceRefs.current.binance = excState.binance.balance }, [excState.binance.balance])
  useEffect(() => { balanceRefs.current.mexc = excState.mexc.balance }, [excState.mexc.balance])

  useEffect(() => { pairStatesRefs.current.bybit = excState.bybit.pairStates }, [excState.bybit.pairStates])
  useEffect(() => { pairStatesRefs.current.okx = excState.okx.pairStates }, [excState.okx.pairStates])
  useEffect(() => { pairStatesRefs.current.binance = excState.binance.pairStates }, [excState.binance.pairStates])
  useEffect(() => { pairStatesRefs.current.mexc = excState.mexc.pairStates }, [excState.mexc.pairStates])

  useEffect(() => { logsEndRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [excState.bybit.logs, excState.okx.logs, excState.binance.logs, excState.mexc.logs, activeTab])

  useEffect(() => {
    const intervals = {}
    for (const ex of ['bybit', 'okx', 'binance', 'mexc']) {
      if (!excState[ex].running || !hasKeysForExchange(ex)) continue
      const API = EXCHANGE_APIS[ex]
      const fetchBal = async () => {
        try {
          const bal = await API.getWalletBalance()
          setExcState(prev => ({ ...prev, [ex]: { ...prev[ex], balance: bal } }))
        } catch {}
      }
      fetchBal()
      intervals[ex] = setInterval(fetchBal, 30000)
    }
    return () => { for (const iv of Object.values(intervals)) clearInterval(iv) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [excState.bybit.running, excState.okx.running, excState.binance.running])

  useEffect(() => () => {
    for (const iv of Object.values(intervalsRef.current)) clearInterval(iv)
    clearInterval(paperIntervalRef.current)
  }, [])

  const addLog = useCallback((ex, msg, type = 'info') => {
    const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    setExcState(prev => ({
      ...prev,
      [ex]: { ...prev[ex], logs: [...prev[ex].logs.slice(-99), { ts, msg, type }] }
    }))
  }, [])

  const updatePairState = useCallback((ex, pairKey, updater) => {
    setExcState(prev => {
      const oldPs = prev[ex].pairStates
      const newPs = { ...oldPs, [pairKey]: typeof updater === 'function' ? updater(oldPs[pairKey] || {}) : updater }
      pairStatesRefs.current[ex] = newPs
      return { ...prev, [ex]: { ...prev[ex], pairStates: newPs } }
    })
  }, [])

  const sendNotification = useCallback(async (message) => {
    if (!notifEnabled) return
    const sends = []
    if (tgBotToken && tgChatId) {
      sends.push(fetch(`https://api.telegram.org/bot${tgBotToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: tgChatId, text: `👧🏻 EVA\n${message}`, parse_mode: 'HTML' }),
      }).catch(() => {}))
    }
    if (discordWebhook) {
      sends.push(fetch(discordWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: `👧🏻 **EVA**\n${message}` }),
      }).catch(() => {}))
    }
    await Promise.all(sends)
  }, [notifEnabled, tgBotToken, tgChatId, discordWebhook])

  const handleSaveNotif = async (test = false) => {
    localStorage.setItem('notif_tg_token', tgBotToken)
    localStorage.setItem('notif_tg_chatid', tgChatId)
    localStorage.setItem('notif_discord_webhook', discordWebhook)
    localStorage.setItem('notif_enabled', notifEnabled ? '1' : '0')
    if (test) {
      setNotifSaving(true)
      setNotifTestStatus(null)
      try {
        const results = []
        if (tgBotToken && tgChatId) {
          const res = await fetch(`https://api.telegram.org/bot${tgBotToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: tgChatId, text: '👧🏻 EVA\nTest notification — connected successfully!', parse_mode: 'HTML' }),
          })
          const data = await res.json()
          results.push(data.ok)
        }
        if (discordWebhook) {
          const res = await fetch(discordWebhook, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: '👧🏻 **EVA**\nTest notification — connected successfully!' }),
          })
          results.push(res.ok)
        }
        setNotifTestStatus(results.length > 0 && results.every(Boolean) ? 'ok' : results.length === 0 ? 'error' : 'ok')
      } catch { setNotifTestStatus('error') }
      setNotifSaving(false)
    } else {
      setShowNotifSetup(false)
    }
  }

  const handleSaveKeys = async () => {
    if (!apiKey.trim() || !apiSecret.trim()) return
    if (apiSetupExchange === 'okx' && !okxPassphrase.trim()) return
    setVerifying(true)
    setVerifyError(null)
    const API = EXCHANGE_APIS[apiSetupExchange]
    if (apiSetupExchange === 'okx') {
      localStorage.setItem('okx_key', apiKey.trim())
      localStorage.setItem('okx_secret', apiSecret.trim())
      localStorage.setItem('okx_passphrase', okxPassphrase.trim())
    } else if (apiSetupExchange === 'binance') {
      localStorage.setItem('bnb_key', apiKey.trim())
      localStorage.setItem('bnb_secret', apiSecret.trim())
    } else if (apiSetupExchange === 'mexc') {
      localStorage.setItem('mexc_key', apiKey.trim())
      localStorage.setItem('mexc_secret', apiSecret.trim())
    } else {
      localStorage.setItem('bybit_key', apiKey.trim())
      localStorage.setItem('bybit_secret', apiSecret.trim())
      localStorage.setItem('bybit_key_set', '1')
    }
    try {
      await API.verifyApiKeys()
      setVerified(true)
      const bal = await API.getWalletBalance()
      setExcState(prev => ({ ...prev, [apiSetupExchange]: { ...prev[apiSetupExchange], balance: bal } }))
      addLog(apiSetupExchange, 'API connected successfully', 'success')
      setTimeout(() => { setShowApiSetup(false); setVerified(false) }, 1000)
    } catch (e) {
      setVerifyError(e.message)
      if (apiSetupExchange === 'okx') {
        localStorage.removeItem('okx_key'); localStorage.removeItem('okx_secret'); localStorage.removeItem('okx_passphrase')
      } else if (apiSetupExchange === 'binance') {
        localStorage.removeItem('bnb_key'); localStorage.removeItem('bnb_secret')
      } else if (apiSetupExchange === 'mexc') {
        localStorage.removeItem('mexc_key'); localStorage.removeItem('mexc_secret')
      } else {
        localStorage.removeItem('bybit_key'); localStorage.removeItem('bybit_secret')
      }
    } finally {
      setVerifying(false)
    }
  }

  const sleep = (ms) => new Promise(r => setTimeout(r, ms))
  const isRateLimit = (e) => /rate limit|too many|10006|10018|50011|1003|429/i.test(e?.message || '')
  const fetchWithRetry = async (fn, maxRetries = 5) => {
    for (let i = 1; i <= maxRetries; i++) {
      try { return await fn() } catch (e) {
        if (isRateLimit(e) && i < maxRetries) { await sleep(2000); continue }
        throw e
      }
    }
  }

  // ── Core trend bot cycle ────────────────────────────────────────────────────
  const makeRunBotCycle = useCallback((ex) => {
    return async () => {
      const pairs = (evaBotPairsByExchange || {})[ex] || []
      if (pairs.length === 0) return
      const API = EXCHANGE_APIS[ex]

      // ── Sync local state with actual exchange positions ──────────────
      // Prevents opening duplicate positions when bot starts fresh
      try {
        const allPositions = await API.getPositions(''); await sleep(300)
        for (const pair of pairs) {
          const pk = `${pair.symbol}_${pair.tf}`
          const ps = pairStatesRefs.current[ex][pk] || {}
          const livePos = allPositions.find(p => p.symbol === pair.symbol && parseFloat(p.size) > 0)
          const liveSide = livePos ? (livePos.side === 'Buy' ? 'LONG' : 'SHORT') : null
          const liveEntry = livePos ? parseFloat(livePos.avgPrice || livePos.entryPrice || 0) : null
          const liveQty = livePos ? parseFloat(livePos.size) : null

          if (!ps.position && liveSide) {
            // Exchange has a position we don't know about — adopt it
            updatePairState(ex, pk, s => ({ ...s, position: liveSide, entry: liveEntry, totalQty: liveQty, seeded: true }))
            addLog(ex, `${pair.symbol} Adopted existing ${liveSide} @ $${liveEntry?.toFixed(4)} from exchange`, 'info')
            // Apply SL/TP to the adopted position if configured
            const adoptSlPct = pair.sl_pct ?? null
            const adoptTpPct = pair.tp_pct ?? null
            if (liveEntry && (adoptSlPct || adoptTpPct) && API.setTradingStop) {
              try {
                const lev = pair.leverage ?? 1
                const tickDec = 4
                let slPrice = '', tpPrice = ''
                if (adoptSlPct > 0) slPrice = liveSide === 'LONG' ? (liveEntry * (1 - adoptSlPct / 100 / lev)).toFixed(tickDec) : (liveEntry * (1 + adoptSlPct / 100 / lev)).toFixed(tickDec)
                if (adoptTpPct > 0) tpPrice = liveSide === 'LONG' ? (liveEntry * (1 + adoptTpPct / 100 / lev)).toFixed(tickDec) : (liveEntry * (1 - adoptTpPct / 100 / lev)).toFixed(tickDec)
                await API.setTradingStop(pair.symbol, { slPrice, tpPrice })
                const slTpStr = [slPrice && `SL $${slPrice}`, tpPrice && `TP $${tpPrice}`].filter(Boolean).join(' / ')
                addLog(ex, `${pair.symbol} SL/TP applied to adopted position: ${slTpStr}`, 'info')
              } catch (e2) {
                addLog(ex, `${pair.symbol} SL/TP set on adoption failed: ${e2.message}`, 'error')
              }
            }
          } else if (ps.position && !liveSide) {
            // We think there's a position but exchange says no — clear ghost
            // Re-seed so we wait for a NEW signal instead of immediately re-entering
            updatePairState(ex, pk, s => ({ ...s, position: null, entry: null, totalQty: null, seenOnce: false }))
            addLog(ex, `${pair.symbol} Cleared ghost ${ps.position} — waiting for next NEW signal`, 'info')
          }
        }
      } catch (e) {
        addLog(ex, `Position sync failed: ${e.message} — proceeding with local state`, 'error')
      }

      for (const pair of pairs) {
        const pairKey = `${pair.symbol}_${pair.tf}`
        try {
          // Fetch klines — TF-specific bar count matches CoinCard + VPS bot exactly
          const pairTf = pair.tf || '15'
          const klines = await fetchWithRetry(() => API.getKlines(pair.symbol, pairTf, TF_BARS[pairTf] ?? 5760)); await sleep(300)

          // Run the SAME backtest engine that the card uses — guarantees signal parity
          const pairLeverage = pair.leverage ?? LEVERAGE
          const pairSlPct = pair.sl_pct ?? null
          const pairTpPct = pair.tp_pct ?? null
          const trades = calcEvaTrades(klines, null, { slPct: pairSlPct, tpPct: pairTpPct, leverage: pairLeverage, maxLen: 5 })
          // trades[0] is newest. If result === 'open', strategy is currently in a position.
          const openTrade = trades.length > 0 && trades[0].result === 'open' ? trades[0] : null
          const strategyPos = openTrade ? openTrade.type : null  // 'LONG' | 'SHORT' | null

          const closedBars = klines.slice(0, -1)
          const price = closedBars.length > 0 ? closedBars[closedBars.length - 1].close : 0

          const prevState = pairStatesRefs.current[ex][pairKey] || {}
          const currentPos = prevState.position || null  // what exchange actually has

          // Update price always
          updatePairState(ex, pairKey, ps => ({ ...ps, price, seeded: true }))

          // ── Seed on first scan: always skip and wait for a NEW signal ──
          if (!prevState.seenOnce) {
            updatePairState(ex, pairKey, ps => ({ ...ps, price, seenOnce: true, seededStrategyPos: strategyPos }))
            if (strategyPos) {
              addLog(ex, `${pair.symbol} seeded — strategy already in ${strategyPos} | waiting for next NEW signal`, 'info')
            }
            continue
          }

          // ── Still waiting for seed to clear ──
          const seededPos = prevState.seededStrategyPos ?? null
          if (seededPos !== null && strategyPos === seededPos && !currentPos) {
            updatePairState(ex, pairKey, ps => ({ ...ps, price }))
            addLog(ex, `${pair.symbol} $${price.toFixed(4)} — waiting for new signal (seeded: ${seededPos})`, 'info')
            continue
          }
          if (prevState.seededStrategyPos !== null && strategyPos !== seededPos) {
            updatePairState(ex, pairKey, ps => ({ ...ps, seededStrategyPos: null }))
          }

          // ── CASE 1: We have a position on exchange, but strategy says flat → close it
          if (currentPos && !strategyPos) {
            try {
              const pos = await API.getPositions(pair.symbol)
              const openPos = pos.find(p => (currentPos === 'LONG' ? p.side === 'Buy' : p.side === 'Sell') && parseFloat(p.size) > 0)
              if (openPos) {
                const closeSide = currentPos === 'LONG' ? 'Sell' : 'Buy'
                await API.closePosition(pair.symbol, closeSide, openPos.size.toString())
                await sleep(1500)
                const verifyPos = await API.getPositions(pair.symbol)
                const stillOpen = verifyPos.find(p => (currentPos === 'LONG' ? p.side === 'Buy' : p.side === 'Sell') && parseFloat(p.size) > 0)
                if (stillOpen) {
                  addLog(ex, `${pair.symbol} ${currentPos} close sent but still open — manual check needed`, 'error')
                  sendNotification(`⚠️ ${pair.symbol} ${currentPos} close FAILED — still open`)
                  continue
                }
                const revEntry = prevState.entry || price
                const posQty = parseFloat(openPos.size) || prevState.totalQty || 0
                const revPnlDollar = currentPos === 'LONG' ? posQty * (price - revEntry) : posQty * (revEntry - price)
                const revPnlPct = revEntry ? (currentPos === 'LONG' ? ((price - revEntry) / revEntry) : ((revEntry - price) / revEntry)) * 100 * pairLeverage : 0
                setExcState(prev => ({ ...prev, [ex]: { ...prev[ex], realizedPnl: prev[ex].realizedPnl + revPnlDollar } }))
                recordTrade(pair.symbol, currentPos, revEntry, price, revPnlDollar, revPnlPct)
                updatePairState(ex, pairKey, ps => ({ ...ps, position: null, entry: null, totalQty: null }))
                addLog(ex, `${pair.symbol} ${currentPos} closed @ $${price.toFixed(4)} | ${revPnlPct >= 0 ? '+' : ''}${revPnlPct.toFixed(2)}%`, 'trade')
                sendNotification(`🛑 ${currentPos} closed\n${pair.symbol} @ $${price.toFixed(4)} | ${revPnlPct >= 0 ? '+' : ''}${revPnlPct.toFixed(2)}%`)
              } else {
                // Exchange doesn't have it either — clear ghost
                updatePairState(ex, pairKey, ps => ({ ...ps, position: null, entry: null, totalQty: null }))
              }
            } catch (e) {
              addLog(ex, `${pair.symbol} Error closing: ${e.message}`, 'error')
            }
            continue
          }

          // ── CASE 2: Strategy says we should be in a position, and we already are → hold
          if (currentPos && strategyPos) {
            addLog(ex, `${pair.symbol} $${price.toFixed(4)} — ${currentPos} open | strategy: ${strategyPos}`, 'info')
            continue
          }

          // ── CASE 3: No position and strategy says flat → wait
          if (!currentPos && !strategyPos) {
            if (!prevState.seeded) {
              addLog(ex, `${pair.symbol} Watching — no open trade in strategy`, 'info')
            }
            continue
          }

          // ── CASE 4: No position but strategy says we should be in one → open
          // This is the ONLY case where we open a new trade

          // Open new position — strategy says we should be in strategyPos
          const excBalance = balanceRefs.current[ex]
          const walletBal = excBalance?.availableBalance || excBalance?.totalBalance
          if (!walletBal || walletBal < 1) {
            addLog(ex, `${pair.symbol} Skipped — no available balance`, 'error')
            continue
          }

          const allPairs = (evaBotPairsByExchange || {})[ex] || []
          const perCoin = pair.amount ? Math.min(pair.amount, walletBal) : walletBal / allPairs.length
          const orderSize = perCoin

          let inst
          try { inst = await API.getInstrumentInfo(pair.symbol) } catch { continue }

          const rawQty = (orderSize * pairLeverage) / price
          const qty = Math.max(inst.minQty, Math.floor(rawQty / inst.qtyStep) * inst.qtyStep)
          const qtyDecimals = String(inst.qtyStep).split('.')[1]?.length || 0
          const qtyStr = qty.toFixed(qtyDecimals)
          const tickDec = String(inst.tickSize).split('.')[1]?.length || 2

          const calcSlTpPrices = (entryPrice, side) => {
            const lev = pairLeverage
            let slPrice = '', tpPrice = ''
            if (pairSlPct != null && pairSlPct > 0) {
              slPrice = side === 'LONG'
                ? (entryPrice * (1 - pairSlPct / 100 / lev)).toFixed(tickDec)
                : (entryPrice * (1 + pairSlPct / 100 / lev)).toFixed(tickDec)
            }
            if (pairTpPct != null && pairTpPct > 0) {
              tpPrice = side === 'LONG'
                ? (entryPrice * (1 + pairTpPct / 100 / lev)).toFixed(tickDec)
                : (entryPrice * (1 - pairTpPct / 100 / lev)).toFixed(tickDec)
            }
            return { slPrice, tpPrice }
          }

          const side = strategyPos  // 'LONG' or 'SHORT'
          const orderSide = side === 'LONG' ? 'Buy' : 'Sell'

          try {
            await API.setLeverage(pair.symbol, pairLeverage)
            await API.placeOrder(pair.symbol, orderSide, qtyStr)
            updatePairState(ex, pairKey, ps => ({ ...ps, position: side, entry: price, totalQty: qty, seeded: true, price }))
            if (API.setTradingStop && (pairSlPct || pairTpPct)) {
              const { slPrice, tpPrice } = calcSlTpPrices(price, side)
              try {
                const pidx = side === 'LONG' ? '1' : '2'
                await API.setTradingStop(pair.symbol, { slPrice, tpPrice, positionIdx: pidx })
                const slTpStr = [slPrice && `SL $${slPrice}`, tpPrice && `TP $${tpPrice}`].filter(Boolean).join(' / ')
                addLog(ex, `${pair.symbol} ${side} opened @ $${price.toFixed(2)} | ${qtyStr} qty | ${pairLeverage}x | ${slTpStr}`, side === 'LONG' ? 'long' : 'short')
              } catch (e2) {
                addLog(ex, `${pair.symbol} ${side} opened (SL/TP set failed: ${e2.message})`, side === 'LONG' ? 'long' : 'short')
              }
            } else {
              addLog(ex, `${pair.symbol} ${side} opened @ $${price.toFixed(2)} | ${qtyStr} qty | ${pairLeverage}x | EVA signal`, side === 'LONG' ? 'long' : 'short')
            }
            const slTpNotifE = (() => { if (API.setTradingStop && (pairSlPct || pairTpPct)) { const { slPrice, tpPrice } = calcSlTpPrices(price, side); return [slPrice && `SL $${slPrice}`, tpPrice && `TP $${tpPrice}`].filter(Boolean).join(' / ') } return '' })()
            sendNotification(`${side === 'LONG' ? '📈' : '📉'} ${side} opened (EVA signal)\n${pair.symbol} @ $${price.toFixed(2)} | ${pairLeverage}x leverage${slTpNotifE ? ` | ${slTpNotifE}` : ''}`)
          } catch (e) { addLog(ex, `${pair.symbol} Error opening ${side}: ${e.message}`, 'error') }

        } catch (e) {
          addLog(ex, `${pair.symbol} scan error: ${e.message}`, 'error')
        }
        await sleep(2000)
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evaBotPairsByExchange, addLog, sendNotification, updatePairState])

  // ── Paper trading state ───────────────────────────────────────────────────────
  const [paperRunning, setPaperRunning]   = useState(false)
  const [paperState, setPaperState]       = useState({})   // pairKey → { position, entry, qty, color, price, realizedPnl, trades[] }
  const [paperLogs, setPaperLogs]         = useState([])
  const paperStateRef   = useRef({})
  const paperLogsEndRef = useRef(null)
  useEffect(() => { paperLogsEndRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [paperLogs])

  // Price ticker refresh every 15s for open positions (unrealized PnL)
  useEffect(() => {
    if (!paperRunning) return
    const API = BybitAPI
    const refresh = async () => {
      for (const [pairKey, ps] of Object.entries(paperStateRef.current)) {
        if (!ps?.position || !ps?.entry) continue
        try {
          const ticker = await API.getTicker(pairKey)
          const livePrice = ticker?.price ?? null
          if (!livePrice || livePrice <= 0) continue
          const updated = { ...paperStateRef.current[pairKey], price: livePrice }
          paperStateRef.current[pairKey] = updated
          setPaperState(prev => ({ ...prev, [pairKey]: updated }))
        } catch {}
        await sleep(200)
      }
    }
    refresh()
    const iv = setInterval(refresh, 15000)
    return () => clearInterval(iv)
  }, [paperRunning])

  const addPaperLog = useCallback((msg, type = 'info') => {
    const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    setPaperLogs(prev => [...prev.slice(-199), { ts, msg, type }])
  }, [])

  // ── Paper trading cycle — mirrors the real bot exactly ───────────────────────
  // Fetches closed bars (strips last), detects EVA signals, paper trades
  const makePaperCycle = useCallback(() => async () => {
    const pairs = uniquePaperPairs
    if (pairs.length === 0) return
    const API = BybitAPI

    for (const pair of pairs) {
      const pairKey = pair.symbol
      try {
        const pairTf = pair.tf || '15'
        const klines = await fetchWithRetry(() => API.getKlines(pairKey, pairTf, TF_BARS[pairTf] ?? 5760))

        // Run the SAME backtest engine — guarantees signal parity with card
        const pairLev = pair.leverage ?? LEVERAGE
        const demoSlPct = pair.sl_pct ?? null
        const demoTpPct = pair.tp_pct ?? null
        const trades = calcEvaTrades(klines, null, { slPct: demoSlPct, tpPct: demoTpPct, leverage: pairLev, maxLen: 5 })
        const openTrade = trades.length > 0 && trades[0].result === 'open' ? trades[0] : null
        const strategyPos = openTrade ? openTrade.type : null

        const closedBars = klines.slice(0, -1)
        const price = closedBars.length > 0 ? closedBars[closedBars.length - 1].close : 0

        const prevPs = paperStateRef.current[pairKey] || {}
        const currentPos = prevPs.position || null
        const totalBal = parseFloat(paperStartingBalance) || 1000
        const autoAmt = totalBal / uniquePaperPairs.length
        const rawAmt = parseFloat(paperAmounts[pairKey]) || autoAmt
        const amount = isNaN(rawAmt) || rawAmt <= 0 ? autoAmt : rawAmt

        const base = { ...prevPs, price, seeded: true }

        // ── Seeding: on first scan, record the active signal and always skip ──
        const signalEntryTime = openTrade ? openTrade.time : null
        if (!prevPs.seenOnce) {
          paperStateRef.current[pairKey] = { ...base, seenOnce: true, seededSignalTime: signalEntryTime }
          setPaperState(prev => ({ ...prev, [pairKey]: paperStateRef.current[pairKey] }))
          if (strategyPos) {
            addPaperLog(`${pairKey.replace('USDT','')} seeded — strategy already in ${strategyPos} | waiting for NEW signal`, 'info')
          } else {
            addPaperLog(`${pairKey.replace('USDT','')} seeded — flat | waiting for signal`, 'info')
          }
          await sleep(600); continue
        }
        // Still waiting for a new signal
        const seededTime = prevPs.seededSignalTime ?? null
        if (!currentPos && strategyPos && seededTime !== null && signalEntryTime === seededTime) {
          paperStateRef.current[pairKey] = { ...base, seenOnce: true, seededSignalTime: seededTime }
          setPaperState(prev => ({ ...prev, [pairKey]: paperStateRef.current[pairKey] }))
          addPaperLog(`${pairKey.replace('USDT','')} $${price.toFixed(4)} — waiting for NEW signal (seeded: ${strategyPos})`, 'info')
          await sleep(600); continue
        }
        // Clear seed once signal entry time changes
        if (seededTime !== null && signalEntryTime !== seededTime) {
          paperStateRef.current[pairKey] = { ...prevPs, seededSignalTime: null }
          setPaperState(prev => ({ ...prev, [pairKey]: paperStateRef.current[pairKey] }))
        }

        // ── Strategy says flat but we have a paper position → close it
        if (currentPos && !strategyPos) {
          let realized = prevPs.realizedPnl || 0
          let tradeList = prevPs.trades || []
          const rawPct = currentPos === 'LONG'
            ? ((price - prevPs.entry) / prevPs.entry) * 100 * pairLev
            : ((prevPs.entry - price) / prevPs.entry) * 100 * pairLev
          let pnlPct = rawPct
          if (demoSlPct != null && demoSlPct > 0 && pnlPct < -demoSlPct) pnlPct = -demoSlPct
          if (demoTpPct != null && demoTpPct > 0 && pnlPct > demoTpPct) pnlPct = demoTpPct
          const pnl = (prevPs.qty || amount / prevPs.entry) * prevPs.entry * (pnlPct / 100 / pairLev)
          realized += pnl
          const tsLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          tradeList = [...tradeList.slice(-19), { side: currentPos, entry: prevPs.entry, exit: price, pnl, pnlPct, ts: tsLabel }]
          const next = { ...base, position: null, entry: null, qty: null, realizedPnl: realized, trades: tradeList }
          paperStateRef.current[pairKey] = next
          setPaperState(prev => ({ ...prev, [pairKey]: next }))
          addPaperLog(`${pairKey.replace('USDT','')} ${currentPos} closed @ $${price.toFixed(4)} | ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}% | ${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}`, pnl >= 0 ? 'trade' : 'error')
          sendNotification(`🛑 ${pairKey.replace('USDT','')} ${currentPos} closed @ $${price.toFixed(4)} | ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}% [Demo]`)
          await sleep(600)
          continue
        }

        // ── Already in position and strategy agrees → hold
        if (currentPos && strategyPos) {
          paperStateRef.current[pairKey] = base
          setPaperState(prev => ({ ...prev, [pairKey]: base }))
          addPaperLog(`${pairKey.replace('USDT','')} $${price.toFixed(4)} — ${currentPos} open | strategy: ${strategyPos}`, 'info')
          await sleep(600)
          continue
        }

        // ── No position and strategy says flat → wait
        if (!currentPos && !strategyPos) {
          paperStateRef.current[pairKey] = base
          setPaperState(prev => ({ ...prev, [pairKey]: base }))
          if (!prevPs.seeded) {
            addPaperLog(`${pairKey.replace('USDT','')} seeded — no open trade in strategy`, 'info')
          } else {
            addPaperLog(`${pairKey.replace('USDT','')} $${price.toFixed(4)} — flat | waiting for signal`, 'info')
          }
          await sleep(600)
          continue
        }

        // ── No position but strategy says open → enter
        const qty = (amount * pairLev) / price
        const next = { ...base, seenOnce: true, seededStrategyPos: null, position: strategyPos, entry: price, qty, realizedPnl: prevPs.realizedPnl || 0, trades: prevPs.trades || [] }
        paperStateRef.current[pairKey] = next
        setPaperState(prev => ({ ...prev, [pairKey]: next }))
        const slTpNote = [!isNaN(demoSlPct) && demoSlPct > 0 && `SL ${demoSlPct}%`, !isNaN(demoTpPct) && demoTpPct > 0 && `TP ${demoTpPct}%`].filter(Boolean).join(' / ')
        addPaperLog(`${pairKey.replace('USDT','')} ${strategyPos === 'LONG' ? '↑' : '↓'} ${strategyPos} @ $${price.toFixed(4)} | $${amount} × ${pairLev}x${slTpNote ? ` | ${slTpNote}` : ''}`, strategyPos === 'LONG' ? 'long' : 'short')
        sendNotification(`${strategyPos === 'LONG' ? '📈' : '📉'} ${pairKey.replace('USDT','')} ${strategyPos} opened @ $${price.toFixed(4)} | $${amount} × ${pairLev}x [Demo]`)
      } catch (e) {
        if (isRateLimit(e)) {
          addPaperLog(`${pairKey.replace('USDT','')} rate limit — retries exhausted, skipping this cycle`, 'warn')
        } else {
          addPaperLog(`${pairKey.replace('USDT','')} error: ${e.message}`, 'error')
        }
      }
      await sleep(600)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uniquePaperPairs, paperAmounts, paperStartingBalance, addPaperLog])

  const handlePaperStart = useCallback(() => {
    if (uniquePaperPairs.length === 0) return
    // Reset seeding on every start so we never enter a mid-signal position
    paperStateRef.current = {}
    setPaperState({})
    setPaperRunning(true)
    setPaperLogs([])
    addPaperLog('Demo started — seeding signals, will enter on next NEW signal only...', 'success')
    const cycle = makePaperCycle()
    cycle()
    paperIntervalRef.current = setInterval(cycle, POLL_INTERVAL)
  }, [makePaperCycle, addPaperLog, uniquePaperPairs])

  const handlePaperStop = useCallback(() => {
    clearInterval(paperIntervalRef.current)
    paperIntervalRef.current = null
    setPaperRunning(false)
    addPaperLog('Demo stopped', 'info')
  }, [addPaperLog])

  const handlePaperReset = useCallback(() => {
    handlePaperStop()
    paperStateRef.current = {}
    setPaperState({})
    setPaperLogs([])
  }, [handlePaperStop])

  const handleStart = async (ex) => {
    if (!hasKeysForExchange(ex)) { setApiSetupExchange(ex); setShowApiSetup(true); return }
    const API = EXCHANGE_APIS[ex]
    try {
      await API.verifyApiKeys()
      const bal = await API.getWalletBalance()
      setExcState(prev => ({ ...prev, [ex]: { ...prev[ex], balance: bal, startBalance: bal.totalBalance } }))
      balanceRefs.current[ex] = bal
    } catch (e) {
      addLog(ex, `API Error: ${e.message}`, 'error')
      setApiSetupExchange(ex)
      setShowApiSetup(true)
      return
    }
    // Reset seeding on every start so first cycle always seeds (never enters mid-signal)
    const pairsForEx = (evaBotPairsByExchange || {})[ex] || []
    pairsForEx.forEach(p => {
      const pk = `${p.symbol}_${p.tf}`
      updatePairState(ex, pk, ps => ({ ...ps, seenOnce: false, seededStrategyPos: null, position: null, entry: null, totalQty: null }))
    })
    setExcState(prev => ({ ...prev, [ex]: { ...prev[ex], running: true } }))
    addLog(ex, 'EVA started — seeding current signals, will enter on next NEW signal only...', 'success')

    const cycle = makeRunBotCycle(ex)
    cycle()
    const scheduleNext = () => {
      const pairs = (evaBotPairsByExchange || {})[ex] || []
      const minTf = pairs.reduce((min, p) => Math.min(min, parseInt(p.tf) || 15), 15)
      const wait = msUntilNextBarClose(minTf)
      intervalsRef.current[ex] = setTimeout(async () => {
        if (!intervalsRef.current[ex]) return
        await cycle()
        scheduleNext()
      }, wait)
    }
    scheduleNext()
  }

  const handleStop = (ex) => {
    clearTimeout(intervalsRef.current[ex])
    intervalsRef.current[ex] = null
    setExcState(prev => ({
      ...prev,
      [ex]: { ...prev[ex], running: false, realizedPnl: 0, startBalance: null }
    }))
    addLog(ex, 'EVA stopped', 'info')
  }

  const handleOpenClick = () => {
    if (!hasKeysForExchange(activeTab) && !isOpen) {
      setOpen(true)
      setApiSetupExchange(activeTab)
      setShowApiSetup(true)
    } else {
      setOpen(o => !o)
    }
  }

  const activeExcState = excState[activeTab]
  const activePairStates = activeExcState.pairStates
  const activeLogs = activeExcState.logs
  const activeRunning = activeExcState.running
  const activeBalance = activeExcState.balance
  const activeRealizedPnl = activeExcState.realizedPnl
  const activeStartBalance = activeExcState.startBalance

  const anyRunning = excState.bybit.running || excState.okx.running || excState.binance.running || excState.mexc.running

  const [expanded, setExpanded] = useState(null)

  const totalUnrealizedPnl = Object.entries(activePairStates).reduce((sum, [, state]) => {
    if (!state.position || !state.entry || !state.price || !state.totalQty) return sum
    const pnl = state.position === 'LONG'
      ? state.totalQty * (state.price - state.entry)
      : state.totalQty * (state.entry - state.price)
    return sum + pnl
  }, 0)
  const hasOpenPositions = Object.values(activePairStates).some(s => s.position && s.entry && s.price)

  // Button that triggers open/close
  const TriggerButton = (
    <button
      onClick={handleOpenClick}
      className={`relative flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all ${
        anyRunning || paperRunning
          ? 'border-[#10b98144] text-[#10b981] bg-[#10b98111] hover:bg-[#10b98122]'
          : 'border-[#222] text-[#555] hover:text-[#888] hover:border-[#333]'
      }`}
      title="EVA Trend Bot"
    >
      <span className={`text-sm leading-none ${anyRunning || paperRunning ? 'animate-pulse' : ''}`}>👧🏻</span>
      <span>EVA</span>
      {(anyRunning || paperRunning) && <span className="w-1.5 h-1.5 rounded-full bg-[#10b981] animate-pulse" />}
    </button>
  )

  return (
    <>
      {TriggerButton}
      {isOpen && (
        <div className="fixed top-14 right-[200px] z-50 w-[380px] max-h-[calc(100vh-80px)] bg-[#0d0d0d] border border-[#222] rounded-2xl shadow-2xl flex flex-col overflow-hidden">

          {/* EVA Info Modal */}
          {showEvaInfo && (
            <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70" onClick={() => setShowEvaInfo(false)}>
              <div className="relative w-[90vw] max-w-lg bg-[#111] border border-[#ff444433] rounded-2xl p-6 shadow-2xl mx-4 max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
                <button onClick={() => setShowEvaInfo(false)} className="absolute top-3 right-4 text-[#555] hover:text-white text-lg leading-none">×</button>
                <div className="flex items-center gap-2 mb-4">
                  <span className="flex items-center justify-center w-7 h-7 rounded-full bg-[#ff000022] border border-[#ff444466] text-[#ff4444] text-[15px] font-black" style={{ fontStyle: 'italic' }}>i</span>
                  <h2 className="text-white font-bold text-sm">{t.evaInfoTitle}</h2>
                </div>
                <div className="space-y-4 text-[11px] leading-relaxed text-[#999]">
                  <p>{t.evaInfoDesc}</p>
                  <div>
                    <p className="text-[#818cf8] font-bold mb-1">{t.evaHowItWorks}</p>
                    <ul className="space-y-1.5 pl-2">
                      <li><span className="text-white font-semibold">{t.evaLiquiditySweep}</span> {t.evaLiquiditySweepDesc}</li>
                      <li><span className="text-white font-semibold">{t.evaFvg}</span> {t.evaFvgDesc}</li>
                      <li><span className="text-white font-semibold">{t.evaExitLabel}</span> {t.evaExitDesc}</li>
                    </ul>
                  </div>
                  <div>
                    <p className="text-[#818cf8] font-bold mb-1">{t.evaSetupGuide}</p>
                    <ul className="space-y-1.5 pl-2">
                      <li><span className="text-white font-semibold">{t.evaStep1Label}</span> {t.evaStep1Desc}</li>
                      <li><span className="text-white font-semibold">{t.evaStep2Label}</span> {t.evaStep2Desc}</li>
                      <li><span className="text-white font-semibold">{t.evaStep3Label}</span> {t.evaStep3Desc}</li>
                      <li><span className="text-white font-semibold">{t.evaStep4Label}</span> {t.evaStep4Desc}</li>
                      <li><span className="text-white font-semibold">{t.evaStep5Label}</span> {t.evaStep5Desc}</li>
                    </ul>
                  </div>
                  <div>
                    <p className="text-[#ff4444] font-bold mb-1">{t.evaRiskWarning}</p>
                    <p>{t.evaRiskWarningDesc}</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#1a1a1a]">
            <div className="flex items-center gap-2">
              <span className={`text-base leading-none ${anyRunning || paperRunning ? 'animate-pulse' : ''}`}>👧🏻</span>
              <span className="text-white font-bold text-sm">EVA</span>
              {anyRunning && <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-[#10b98122] text-[#10b981] font-bold">LIVE</span>}
              {paperRunning && <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-[#f59e0b22] text-[#f59e0b] font-bold animate-pulse">DEMO</span>}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setShowEvaInfo(true)}
                className="flex items-center justify-center w-5 h-5 rounded-full bg-[#ff000022] border border-[#ff444466] hover:bg-[#ff000044] transition-colors"
                title={t.botHowItWorks}
              >
                <span className="text-[#ff4444] text-[11px] font-black leading-none" style={{ fontStyle: 'italic' }}>i</span>
              </button>
              <button
                onClick={() => { setShowNotifSetup(v => !v); setShowApiSetup(false) }}
                className={`p-1.5 rounded-lg border transition-colors ${notifConfigured ? 'border-[#10b98144] text-[#10b981]' : 'border-[#222] text-[#555] hover:text-white hover:border-[#444]'}`}
                title={t.botNotifSettings}
              >
                {notifConfigured ? <Bell size={12} /> : <BellOff size={12} />}
              </button>
              <button
                onClick={() => { setApiSetupExchange(activeTab); setShowApiSetup(v => !v); setShowNotifSetup(false) }}
                className="p-1.5 rounded-lg border border-[#222] text-[#555] hover:text-white hover:border-[#444] transition-colors"
              >
                <Key size={12} />
              </button>
              <button onClick={() => setOpen(false)} className="p-1.5 rounded-lg border border-[#222] text-[#555] hover:text-white hover:border-[#444] transition-colors">
                <X size={12} />
              </button>
            </div>
          </div>

          {/* Live / Paper / Server toggle */}
          <div className="flex border-b border-[#1a1a1a] relative">
            {/* Live */}
            <button
              onClick={() => { setBotView('live'); setShowApiSetup(false); setShowNotifSetup(false) }}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-[10px] font-bold uppercase transition-colors border-b-2 ${botView === 'live' ? 'border-[#10b981] text-[#10b981]' : 'border-transparent text-[#444] hover:text-[#888]'}`}
            >
              <Play size={9} /> {t.botLiveTab}
              <span ref={evaLiveTabRef} className="text-[#444] text-[9px] cursor-help select-none ml-0.5" style={{ fontStyle: 'normal' }}
                onMouseEnter={() => setEvaTabTip('live')} onMouseLeave={() => setEvaTabTip(null)}>ⓘ</span>
            </button>
            {/* Demo */}
            <button
              onClick={() => { setBotView('paper'); setShowApiSetup(false); setShowNotifSetup(false) }}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-[10px] font-bold uppercase transition-colors border-b-2 ${botView === 'paper' ? 'border-[#f59e0b] text-[#f59e0b]' : 'border-transparent text-[#444] hover:text-[#888]'}`}
            >
              <FlaskConical size={9} /> {t.botDemoTab}
              <span ref={evaDemoTabRef} className="text-[#444] text-[9px] cursor-help select-none ml-0.5" style={{ fontStyle: 'normal' }}
                onMouseEnter={() => setEvaTabTip('demo')} onMouseLeave={() => setEvaTabTip(null)}>ⓘ</span>
            </button>
            {/* VPS */}
            <button
              onClick={() => { setBotView('server'); setShowApiSetup(false); setShowNotifSetup(false) }}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-[10px] font-bold uppercase transition-colors border-b-2 ${botView === 'server' ? 'border-[#22d3ee] text-[#22d3ee]' : 'border-transparent text-[#444] hover:text-[#888]'}`}
            >
              <Server size={9} /> {t.botVpsTab}
              {serverConnected && <span className="w-1.5 h-1.5 rounded-full bg-[#22d3ee] flex-shrink-0" />}
              <span ref={evaServerTabRef} className="text-[#444] text-[9px] cursor-help select-none ml-0.5" style={{ fontStyle: 'normal' }}
                onMouseEnter={() => setEvaTabTip('server')} onMouseLeave={() => setEvaTabTip(null)}>ⓘ</span>
            </button>
            {/* Tab tooltips */}
            {evaTabTip && (() => {
              const refMap = { live: evaLiveTabRef, demo: evaDemoTabRef, server: evaServerTabRef }
              const ref = refMap[evaTabTip]
              if (!ref?.current) return null
              const r = ref.current.getBoundingClientRect()
              const tips = {
                live:   t.evaLiveTip,
                demo:   t.evaDemoTip,
                server: null,
              }
              return (
                <div
                  className="fixed z-[9999] w-80 bg-[#111] border border-[#2a2a2a] rounded-lg p-3 shadow-xl pointer-events-none"
                  style={{ top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }}
                >
                  {evaTabTip !== 'server' && <p className="text-[#aaa] text-[9px] leading-relaxed">{tips[evaTabTip]}</p>}
                  {evaTabTip === 'server' && (
                    <div className="space-y-2">
                      <p className="text-white text-[10px] font-bold">{t.vpsTitle}</p>
                      <p className="text-[#aaa] text-[9px] leading-relaxed">{t.vpsEvaDesc}</p>
                      <div className="border-t border-[#222] pt-2 space-y-1.5">
                        <p className="text-[#f59e0b] text-[9px] font-bold uppercase tracking-wider">{t.vpsSetupTitle}</p>
                        <div className="space-y-1">
                          <p className="text-[#aaa] text-[9px]"><span className="text-white font-bold">{t.vpsStep1}</span> {t.vpsStep1Desc}</p>
                          <p className="text-[#aaa] text-[9px]"><span className="text-white font-bold">{t.vpsStep2}</span> {t.vpsStep2Desc}</p>
                          <p className="text-[#555] text-[9px] font-mono bg-[#0a0a0a] rounded px-2 py-1">curl -fsSL https://deb.nodesource.com/setup_20.x | bash -<br/>apt install -y nodejs</p>
                          <p className="text-[#aaa] text-[9px]"><span className="text-white font-bold">{t.vpsStep3}</span> {t.vpsSiaStep3Desc('eva-bot.js', 'signals-node.js')}</p>
                          <p className="text-[#aaa] text-[9px]"><span className="text-white font-bold">{t.vpsStep4}</span> {t.vpsStep4Desc}</p>
                          <p className="text-[#555] text-[9px] font-mono bg-[#0a0a0a] rounded px-2 py-1">node eva-bot.js</p>
                          <p className="text-[#aaa] text-[9px]"><span className="text-white font-bold">{t.vpsStep5}</span> {t.vpsSiaStep5Desc('http://YOUR_IP:3003')}</p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )
            })()}
          </div>

          {/* ── LIVE VIEW ── */}
          {botView === 'live' && (
            <>
              {/* Exchange Tab Bar */}
              <div className="flex border-b border-[#1a1a1a]">
                {['bybit', 'okx', 'binance', 'mexc'].map(ex => (
                  <button
                    key={ex}
                    onClick={() => { setActiveTab(ex); setExpanded(null) }}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-[10px] font-bold uppercase transition-colors border-b-2 ${
                      activeTab === ex
                        ? 'border-[#10b981] text-[#10b981]'
                        : 'border-transparent text-[#444] hover:text-[#888]'
                    }`}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                      style={{ backgroundColor: excState[ex].running ? '#10b981' : '#333' }}
                    />
                    {EXCHANGE_LABELS[ex]}
                    {EXCHANGE_RECOMMENDED[ex] && (
                      <span className="text-[7px] font-bold text-[#05a70a] bg-[#05a70a15] border border-[#05a70a33] rounded px-1 py-0.5 leading-none normal-case tracking-normal ml-0.5">rec</span>
                    )}
                  </button>
                ))}
              </div>

              {/* Notification Setup Panel */}
              {showNotifSetup && (
                <div className="p-4 border-b border-[#1a1a1a] bg-[#0a0a0a]">
                  <div className="flex items-center gap-2 mb-3">
                    <Bell size={14} className="text-[#10b981]" />
                    <span className="text-white font-bold text-xs">{t.botNotifications}</span>
                  </div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-[#888] text-[10px]">{t.botEnableNotif}</span>
                    <button
                      onClick={() => setNotifEnabled(v => !v)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-colors ${notifEnabled ? 'border-[#10b981] text-[#10b981] bg-[#10b98111]' : 'border-[#333] text-[#555] hover:border-[#444] hover:text-[#888]'}`}
                    >
                      {notifEnabled ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  {/* Telegram */}
                  <p className="text-[#555] text-[9px] uppercase tracking-wider font-bold mb-1.5">Telegram</p>
                  <div className="space-y-2 mb-3">
                    <div>
                      <label className="block text-[#444] text-[9px] mb-1">{t.botBotToken}</label>
                      <input type="text" value={tgBotToken} onChange={e => setTgBotToken(e.target.value)}
                        placeholder="123456:ABC-DEF..."
                        className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#10b981] transition-colors"
                      />
                    </div>
                    <div>
                      <label className="block text-[#444] text-[9px] mb-1">{t.botChatId}</label>
                      <input type="text" value={tgChatId} onChange={e => setTgChatId(e.target.value)}
                        placeholder="-100123456789"
                        className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#10b981] transition-colors"
                      />
                    </div>
                  </div>
                  {/* Discord */}
                  <p className="text-[#555] text-[9px] uppercase tracking-wider font-bold mb-1.5">Discord</p>
                  <div className="mb-3">
                    <label className="block text-[#444] text-[9px] mb-1">{t.botDiscordWebhookLabel}</label>
                    <input type="text" value={discordWebhook} onChange={e => setDiscordWebhook(e.target.value)}
                      placeholder="https://discord.com/api/webhooks/..."
                      className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#10b981] transition-colors"
                    />
                  </div>
                  {notifTestStatus === 'ok' && (
                    <div className="flex items-center gap-1.5 text-[#10b981] text-[10px] mb-2 bg-[#10b98111] rounded-lg px-2.5 py-1.5">
                      <Check size={11} /> {t.botTestOk}
                    </div>
                  )}
                  {notifTestStatus === 'error' && (
                    <div className="flex items-center gap-1.5 text-[#ff0000] text-[10px] mb-2 bg-[#ff000011] rounded-lg px-2.5 py-1.5">
                      <AlertTriangle size={11} /> {t.botTestFail}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button onClick={() => handleSaveNotif(false)}
                      className="flex-1 flex items-center justify-center gap-1.5 bg-[#10b981] hover:bg-[#059669] text-white font-bold py-2 rounded-lg transition-colors text-xs"
                    >
                      <Check size={12} /> {t.botSave}
                    </button>
                    <button onClick={() => handleSaveNotif(true)} disabled={notifSaving}
                      className="px-3 py-2 bg-[#1a1a1a] hover:bg-[#222] text-[#888] disabled:opacity-40 rounded-lg transition-colors text-xs"
                    >
                      {notifSaving ? <Loader2 size={12} className="animate-spin" /> : t.botTest}
                    </button>
                  </div>
                </div>
              )}

              {/* API Key Setup */}
              {showApiSetup && (
                <div className="p-4 border-b border-[#1a1a1a] bg-[#0a0a0a]">
                  <div className="flex items-center gap-2 mb-3">
                    <Key size={14} className="text-[#10b981]" />
                    <span className="text-white font-bold text-xs">{t.botConnectApi}</span>
                  </div>
                  <div className="flex gap-1.5 mb-3">
                    {['bybit', 'okx', 'binance', 'mexc'].map(ex => (
                      <button
                        key={ex}
                        onClick={() => { setApiSetupExchange(ex); setApiKey(''); setApiSecret(''); setOkxPassphrase(''); setVerifyError(null) }}
                        className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold border transition-colors uppercase ${apiSetupExchange === ex ? 'border-[#10b981] text-[#10b981] bg-[#10b98111]' : 'border-[#222] text-[#555] hover:border-[#444] hover:text-[#888]'}`}
                      >
                        {EXCHANGE_LABELS[ex]}
                      </button>
                    ))}
                  </div>
                  <div className="bg-[#141414] border border-[#1a1a1a] rounded-xl p-3 mb-3 text-[10px] text-[#888]">
                    <p className="text-[#ccc] font-bold text-[11px] mb-1">{t.botExchangeApiKeys}</p>
                    <p>{t.botExchangeApiDesc}</p>
                  </div>
                  {apiSetupExchange === 'mexc' && (
                    <div className="bg-[#ff000011] border border-[#ff444444] rounded-xl p-3 mb-3">
                      <p className="text-[#ff4444] font-bold text-[10px] mb-1">⚠ MEXC — API Trading Not Available</p>
                      <p className="text-[#ff6666] text-[9px] leading-relaxed">Due to a current limitation of the MEXC API, trading is not possible from this platform. Keys can be saved but will have no effect.</p>
                    </div>
                  )}
                  <div className="space-y-2 mb-3">
                    <div>
                      <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botApiKeyLabel}</label>
                      <div className="relative">
                        <input type={showKey ? 'text' : 'password'} value={apiKey} onChange={e => setApiKey(e.target.value)}
                          placeholder={t.botApiKeyPlaceholder}
                          className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-[#10b981] transition-colors pr-8"
                        />
                        <button onClick={() => setShowKey(v => !v)} className="absolute right-2 top-2 text-[#444] hover:text-white">
                          {showKey ? <EyeOff size={12} /> : <Eye size={12} />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botSecretKeyLabel}</label>
                      <div className="relative">
                        <input type={showSec ? 'text' : 'password'} value={apiSecret} onChange={e => setApiSecret(e.target.value)}
                          placeholder={t.botSecretKeyPlaceholder}
                          className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-[#10b981] transition-colors pr-8"
                        />
                        <button onClick={() => setShowSec(v => !v)} className="absolute right-2 top-2 text-[#444] hover:text-white">
                          {showSec ? <EyeOff size={12} /> : <Eye size={12} />}
                        </button>
                      </div>
                    </div>
                    {apiSetupExchange === 'okx' && (
                      <div>
                        <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botPassphraseLabel}</label>
                        <div className="relative">
                          <input type={showPass ? 'text' : 'password'} value={okxPassphrase} onChange={e => setOkxPassphrase(e.target.value)}
                            placeholder={t.botOkxPassPlaceholder}
                            className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-[#10b981] transition-colors pr-8"
                          />
                          <button onClick={() => setShowPass(v => !v)} className="absolute right-2 top-2 text-[#444] hover:text-white">
                            {showPass ? <EyeOff size={12} /> : <Eye size={12} />}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  {verifyError && (
                    <div className="flex items-center gap-1.5 text-[#ff0000] text-[10px] mb-2 bg-[#ff000011] rounded-lg px-2.5 py-1.5">
                      <AlertTriangle size={11} /> {verifyError}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      onClick={handleSaveKeys}
                      disabled={verifying || !apiKey.trim() || !apiSecret.trim() || (apiSetupExchange === 'okx' && !okxPassphrase.trim())}
                      className="flex-1 flex items-center justify-center gap-1.5 bg-[#10b981] hover:bg-[#059669] disabled:opacity-40 text-white font-bold py-2 rounded-lg transition-colors text-xs"
                    >
                      {verifying ? <Loader2 size={12} className="animate-spin" /> : verified ? <Check size={12} /> : <Key size={12} />}
                      {verifying ? t.botVerifyingBtn : verified ? t.botConnectedBtn : t.botConnectVerifyBtn}
                    </button>
                    <button onClick={() => setShowApiSetup(false)}
                      className="px-3 py-2 bg-[#1a1a1a] hover:bg-[#222] text-[#888] rounded-lg transition-colors text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                  <p className="text-[#333] text-[8px] mt-2 text-center">{t.botKeysLocalNote}</p>
                </div>
              )}

              {/* Balance + Stats */}
              {!showApiSetup && (
                <div className="px-4 py-2.5 border-b border-[#1a1a1a] space-y-1.5">
                  {activeBalance && (
                    <div className="flex items-center justify-between">
                      <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botBalanceLabel}</span>
                      <span className="text-white text-xs font-bold">${activeBalance.totalBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                  )}
                  {hasOpenPositions && (
                    <div className="flex items-center justify-between">
                      <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botUnrealizedPnlLabel}</span>
                      <span className="text-xs font-bold" style={{ color: totalUnrealizedPnl >= 0 ? '#10b981' : '#ff0000' }}>
                        {totalUnrealizedPnl >= 0 ? '+' : ''}{totalUnrealizedPnl.toFixed(4)}
                      </span>
                    </div>
                  )}
                  {activeRunning && (
                    <div className="flex items-center justify-between">
                      <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botRealizedPnlLabel}</span>
                      <span className="text-xs font-bold" style={{ color: activeRealizedPnl > 0 ? '#10b981' : activeRealizedPnl < 0 ? '#ff0000' : '#555' }}>
                        {activeRealizedPnl === 0 ? '—' : `${activeRealizedPnl >= 0 ? '+' : ''}${activeRealizedPnl.toFixed(4)} (${activeStartBalance ? `${activeRealizedPnl >= 0 ? '+' : ''}${((activeRealizedPnl / activeStartBalance) * 100).toFixed(2)}%` : '—'})`}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Active pairs */}
              {!showApiSetup && (
                <div className="flex-1 overflow-y-auto">
                  {evaBotPairs.length === 0 ? (
                    <div className="p-6 text-center">
                      <TrendingUp size={24} className="text-[#222] mx-auto mb-2" />
                      <p className="text-[#444] text-xs mb-1">{t.botNoPairsYet}</p>
                      <p className="text-[#333] text-[10px]">{t.botNoPairsYetEva('#10b981', '#10b981')}</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#111]">
                      {evaBotPairs.map(pair => {
                        const pairKey = `${pair.symbol}_${pair.tf}`
                        const state = activePairStates[pairKey] || {}
                        const isExpanded = expanded === pairKey
                        const pnlDollar = (state.position && state.entry && state.price && state.totalQty)
                          ? (state.position === 'LONG'
                              ? state.totalQty * (state.price - state.entry)
                              : state.totalQty * (state.entry - state.price))
                          : null
                        const pairLev = pair.leverage ?? LEVERAGE
                        const pnlPct = (state.position && state.entry && state.price)
                          ? (state.position === 'LONG'
                              ? ((state.price - state.entry) / state.entry) * 100 * pairLev
                              : ((state.entry - state.price) / state.entry) * 100 * pairLev)
                          : null
                        const pnlColor = pnlDollar === null ? '#555' : pnlDollar >= 0 ? '#10b981' : '#ff0000'
                        const trendColor = state.color === true ? '#05a70a' : state.color === false ? '#ff0000' : '#555'
                        return (
                          <div key={pairKey} className="px-3 py-2">
                            <div className="flex items-center justify-between">
                              <button onClick={() => setExpanded(isExpanded ? null : pairKey)} className="flex items-center gap-2 flex-1 text-left min-w-0">
                                <span className="text-white text-xs font-bold">{pair.symbol.replace('USDT', '')}</span>
                                {state.color !== undefined && (
                                  <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: trendColor }} title={state.color ? t.botGreenTrend : t.botRedTrend} />
                                )}
                                {state.position && (
                                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${state.position === 'LONG' ? 'bg-[#05a70a22] text-[#05a70a]' : 'bg-[#ff000022] text-[#ff0000]'}`}>
                                    {state.position}
                                  </span>
                                )}
                              </button>
                              {pnlDollar !== null && (
                                <span className="text-[10px] font-bold mr-2 flex-shrink-0" style={{ color: pnlColor }}>
                                  {pnlDollar >= 0 ? '+' : ''}{pnlDollar.toFixed(4)} <span className="text-[8px] font-normal opacity-60">({pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(1)}%)</span>
                                </span>
                              )}
                              <button onClick={() => setExpanded(isExpanded ? null : pairKey)} className="mr-1 text-[#333]">
                                {isExpanded ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                              </button>
                              <button onClick={() => onRemovePair(activeTab, pairKey)} className="p-1 text-[#333] hover:text-[#ff0000] transition-colors">
                                <Trash2 size={11} />
                              </button>
                            </div>
                            {isExpanded && (
                              <div className="mt-1.5 pl-2 text-[9px] text-[#555] space-y-0.5">
                                <p>{t.botEntryLabel}: {state.entry ? `$${state.entry.toFixed(2)}` : '—'}</p>
                                <p>{t.botPriceLabel}: {state.price ? `$${state.price.toFixed(2)}` : '—'}</p>
                                <p>Trend: <span style={{ color: trendColor }}>{state.color === true ? 'GREEN' : state.color === false ? 'RED' : '—'}</span></p>
                                <div className="mt-1 pt-1 border-t border-[#1a1a1a] flex items-center gap-2.5">
                                  <span className="text-[#444]">{t.botLeverageLabel2}: <span className="text-[#888]">{pair.leverage ?? LEVERAGE}x</span></span>
                                  {pair.amount && <span className="text-[#444]">{t.botAmountLabel}: <span className="text-[#888]">${pair.amount}</span></span>}
                                  {!pair.amount && <span className="text-[#444]">{t.botAmountLabel}: <span className="text-[#888]">{t.botAutoLabel}</span></span>}
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Logs */}
              {!showApiSetup && activeLogs.length > 0 && (
                <div className="border-t border-[#1a1a1a] max-h-32 overflow-y-auto bg-[#080808]">
                  <div className="px-3 py-1.5 flex items-center justify-between sticky top-0 bg-[#080808] z-10">
                    <span className="text-[#333] text-[8px] uppercase tracking-wider font-bold">{t.botActivityLog}</span>
                    <button
                      onClick={() => setExcState(prev => ({ ...prev, [activeTab]: { ...prev[activeTab], logs: [] } }))}
                      className="text-[#333] hover:text-[#888] text-[8px] transition-colors"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="px-3 pb-2 space-y-0.5">
                    {activeLogs.map((log, i) => (
                      <div key={i} className="flex items-start gap-1.5 text-[9px]">
                        <span className="text-[#333] flex-shrink-0 tabular-nums">{typeof log.ts === 'number' ? new Date(log.ts).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}) : log.ts}</span>
                        <span style={{
                          color: log.type === 'success' ? '#05a70a'
                            : log.type === 'error' ? '#ff0000'
                            : log.type === 'long' ? '#10b981'
                            : log.type === 'short' ? 'var(--amber)'
                            : log.type === 'trade' ? '#22d3ee'
                            : '#555'
                        }}>{log.msg}</span>
                      </div>
                    ))}
                    <div ref={logsEndRef} />
                  </div>
                </div>
              )}

              {/* Track Record */}
              {!showApiSetup && tradeHistory.length > 0 && (
                <div className="border-t border-[#1a1a1a] bg-[#080808]">
                  <button
                    onClick={() => setShowTrackRecord(v => !v)}
                    className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#0d0d0d] transition-colors"
                  >
                    <span className="text-[#555] text-[8px] uppercase tracking-wider font-bold">{t.botTrackRecord}</span>
                    <div className="flex items-center gap-2">
                      {(() => {
                        const wins = tradeHistory.filter(t => t.pnlDollar > 0).length
                        const total = tradeHistory.length
                        const cumPnl = tradeHistory.reduce((s, t) => s + t.pnlDollar, 0)
                        return <>
                          <span className="text-[9px] font-bold" style={{ color: cumPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>
                            {cumPnl >= 0 ? '+' : ''}${cumPnl.toFixed(2)}
                          </span>
                          <span className="text-[#333] text-[9px]">{wins}/{total}</span>
                          <span className="text-[#333] text-[9px]">{showTrackRecord ? '▲' : '▼'}</span>
                        </>
                      })()}
                    </div>
                  </button>
                  {showTrackRecord && (
                    <div className="max-h-40 overflow-y-auto px-3 pb-2 space-y-0.5">
                      {tradeHistory.slice(0, 50).map((t, i) => {
                        const d = new Date(t.ts)
                        const label = d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        return (
                          <div key={i} className="flex items-center justify-between text-[9px]">
                            <span className="text-[#333] flex-shrink-0">{label}</span>
                            <span className="text-[#555] mx-1">{t.symbol.replace('USDT','')}</span>
                            <span className="font-bold flex-shrink-0" style={{ color: t.side === 'LONG' ? 'var(--green)' : 'var(--red)' }}>{t.side}</span>
                            <span className="font-bold flex-shrink-0 ml-1" style={{ color: t.pnlDollar >= 0 ? 'var(--green)' : 'var(--red)' }}>
                              {t.pnlDollar >= 0 ? '+' : ''}${t.pnlDollar.toFixed(4)}
                            </span>
                          </div>
                        )
                      })}
                      <button
                        onClick={() => { setTradeHistory([]); localStorage.removeItem('eva_trade_history') }}
                        className="mt-1 text-[8px] text-[#333] hover:text-[#ff0000] transition-colors"
                      >
                        {t.botClearHistory}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Start/Stop footer */}
              {!showApiSetup && (
                <div className="px-4 py-3 border-t border-[#1a1a1a]">
                  {activeRunning ? (
                    <button
                      onClick={() => handleStop(activeTab)}
                      className="w-full flex items-center justify-center gap-2 bg-[#1a1a1a] hover:bg-[#ff000022] border border-[#333] hover:border-[#ff0000] text-[#888] hover:text-[#ff0000] font-bold py-2 rounded-xl transition-all text-xs"
                    >
                      <Square size={12} /> {t.evaStopEva}
                    </button>
                  ) : (
                    <button
                      onClick={() => handleStart(activeTab)}
                      disabled={evaBotPairs.length === 0}
                      className="w-full flex items-center justify-center gap-2 bg-[#10b981] hover:bg-[#059669] disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-2 rounded-xl transition-all text-xs"
                    >
                      <Play size={12} /> {t.evaStartEva}
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {/* ── DEMO / PAPER VIEW ── */}
          {botView === 'paper' && (
            <>
              {/* Stats bar */}
              {uniquePaperPairs.length > 0 && (() => {
                const totalRealized = Object.values(paperState).reduce((s, ps) => s + (ps?.realizedPnl || 0), 0)
                const totalUnrealized = Object.values(paperState).reduce((s, ps) => {
                  if (!ps?.position || !ps?.entry || !ps?.price || !ps?.qty) return s
                  return s + (ps.position === 'LONG' ? ps.qty * (ps.price - ps.entry) : ps.qty * (ps.entry - ps.price))
                }, 0)
                const hasOpen = Object.values(paperState).some(ps => ps?.position)
                return (
                  <div className="px-4 py-2.5 border-b border-[#1a1a1a] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[#444] text-[10px] uppercase tracking-wider">Realized PnL</span>
                      <span className="text-xs font-bold" style={{ color: totalRealized > 0 ? 'var(--amber)' : totalRealized < 0 ? '#ff0000' : '#555' }}>
                        {totalRealized === 0 ? '—' : `${totalRealized >= 0 ? '+' : ''}$${totalRealized.toFixed(2)}`}
                      </span>
                    </div>
                    {hasOpen && (
                      <div className="flex items-center justify-between">
                        <span className="text-[#444] text-[10px] uppercase tracking-wider">Unrealized PnL</span>
                        <span className="text-xs font-bold" style={{ color: totalUnrealized >= 0 ? 'var(--amber)' : '#ff0000' }}>
                          {totalUnrealized >= 0 ? '+' : ''}${totalUnrealized.toFixed(2)}
                        </span>
                      </div>
                    )}
                    {/* Next poll countdown */}
                    {paperRunning && (
                      <div className="flex items-center justify-between">
                        <span className="text-[#333] text-[9px]">{t.evaPollsInfo}</span>
                        <span className="w-1.5 h-1.5 rounded-full bg-[#f59e0b] animate-pulse" />
                      </div>
                    )}
                  </div>
                )
              })()}

              {/* Starting balance input */}
              {uniquePaperPairs.length > 0 && (
                <div className="px-4 py-2.5 border-b border-[#1a1a1a] flex items-center gap-2">
                  <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botStartingBalance}</span>
                  <span className="text-[#555] text-[10px]">$</span>
                  <input
                    type="number" min="1" value={paperStartingBalance}
                    onChange={e => setPaperStartingBalance(e.target.value)}
                    disabled={paperRunning}
                    className="w-24 bg-[#0d0d0d] border border-[#1a1a1a] rounded px-2 py-0.5 text-white text-[10px] outline-none focus:border-[#f59e0b] transition-colors disabled:opacity-40"
                  />
                  <span className="text-[#333] text-[9px] ml-auto">
                    ${((parseFloat(paperStartingBalance) || 1000) / uniquePaperPairs.length).toFixed(2)} {t.botPerPair}
                  </span>
                </div>
              )}

              {/* Pairs list */}
              <div className="flex-1 overflow-y-auto">
                {uniquePaperPairs.length === 0 ? (
                  <div className="p-6 text-center">
                    <FlaskConical size={24} className="text-[#222] mx-auto mb-2" />
                    <p className="text-[#444] text-xs mb-1">{t.evaNoPairsDemo}</p>
                    <p className="text-[#333] text-[10px]">{t.evaNoPairsDemoDesc}</p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#111]">
                    {uniquePaperPairs.map(pair => {
                      const pairKey = pair.symbol
                      const ps  = paperState[pairKey] || {}
                      const lev = pair.leverage ?? LEVERAGE
                      const totalBal = parseFloat(paperStartingBalance) || 1000
                      const autoAmt = totalBal / uniquePaperPairs.length
                      const amount = paperAmounts[pairKey] ?? String(autoAmt.toFixed(2))
                      const trendColor = ps.color === true ? '#05a70a' : ps.color === false ? '#ff0000' : '#333'
                      const unrealPnl = (ps.position && ps.entry && ps.price && ps.qty)
                        ? (ps.position === 'LONG' ? ps.qty * (ps.price - ps.entry) : ps.qty * (ps.entry - ps.price))
                        : null
                      const unrealPct = (ps.position && ps.entry && ps.price)
                        ? (ps.position === 'LONG'
                            ? ((ps.price - ps.entry) / ps.entry) * 100 * lev
                            : ((ps.entry - ps.price) / ps.entry) * 100 * lev)
                        : null
                      return (
                        <div key={pairKey} className="px-3 py-2.5">
                          {/* Header row */}
                          <div className="flex items-center gap-2">
                            <span className="text-white text-xs font-bold">{pairKey.replace('USDT', '')}</span>
                            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: trendColor }} />
                            {ps.position && (
                              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${ps.position === 'LONG' ? 'bg-[#05a70a22] text-[#05a70a]' : 'bg-[#ff000022] text-[#ff0000]'}`}>
                                {ps.position}
                              </span>
                            )}
                            <span className="text-[#f59e0b44] text-[8px] font-bold px-1 py-0.5 rounded border border-[#f59e0b22]">{t.botDemoLabel}</span>
                            {unrealPnl !== null && (
                              <span className="ml-auto text-[10px] font-bold" style={{ color: unrealPnl >= 0 ? 'var(--amber)' : '#ff0000' }}>
                                {unrealPnl >= 0 ? '+' : ''}${unrealPnl.toFixed(2)}
                                <span className="text-[8px] font-normal opacity-60 ml-0.5">({unrealPct >= 0 ? '+' : ''}{unrealPct?.toFixed(1)}%)</span>
                              </span>
                            )}
                          </div>
                          {/* Amount input */}
                          <div className="mt-1.5 flex items-center gap-2">
                            <span className="text-[#444] text-[9px]">{t.botDollarOverride}</span>
                            <input
                              type="number" min="1" placeholder={autoAmt.toFixed(2)}
                              value={paperAmounts[pairKey] ?? ''}
                              onChange={e => setPaperAmounts(prev => ({ ...prev, [pairKey]: e.target.value }))}
                              disabled={paperRunning}
                              className="w-20 bg-[#0d0d0d] border border-[#1a1a1a] rounded px-2 py-0.5 text-white text-[10px] outline-none focus:border-[#f59e0b] transition-colors disabled:opacity-40"
                            />
                            <span className="text-[#333] text-[9px]">{lev}x</span>
                            {ps.entry && <span className="text-[#333] text-[9px] ml-auto">entry ${ps.entry.toFixed(4)}</span>}
                          </div>
                          {/* Trade history for this pair */}
                          {(ps.trades || []).length > 0 && (
                            <div className="mt-1.5 pt-1.5 border-t border-[#111] space-y-0.5">
                              {(ps.trades || []).slice(-3).reverse().map((tr, i) => (
                                <div key={i} className="flex items-center gap-1.5 text-[8px]">
                                  <span className="text-[#333]">{tr.ts}</span>
                                  <span style={{ color: tr.side === 'LONG' ? 'var(--green)' : 'var(--amber)' }}>{tr.side}</span>
                                  <span className="text-[#2a2a2a]">${tr.entry.toFixed(4)}→${tr.exit.toFixed(4)}</span>
                                  <span className="ml-auto font-bold" style={{ color: tr.pnl >= 0 ? '#22d3ee' : '#ff4444' }}>
                                    {tr.pnl >= 0 ? '+' : ''}${tr.pnl.toFixed(2)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Activity log */}
              {paperLogs.length > 0 && (
                <div className="border-t border-[#1a1a1a] max-h-32 overflow-y-auto bg-[#080808]">
                  <div className="px-3 py-1.5 flex items-center justify-between sticky top-0 bg-[#080808] z-10">
                    <span className="text-[#333] text-[8px] uppercase tracking-wider font-bold">{t.botDemoLog}</span>
                    <button onClick={() => setPaperLogs([])} className="text-[#333] hover:text-[#888] text-[8px]">{t.botClearBtn}</button>
                  </div>
                  <div className="px-3 pb-2 space-y-0.5">
                    {paperLogs.map((log, i) => (
                      <div key={i} className="flex items-start gap-1.5 text-[9px]">
                        <span className="text-[#2a2a2a] flex-shrink-0 tabular-nums">{typeof log.ts === 'number' ? new Date(log.ts).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}) : log.ts}</span>
                        <span style={{
                          color: log.type === 'success' ? '#05a70a'
                            : log.type === 'error'  ? '#ff4444'
                            : log.type === 'long'   ? '#10b981'
                            : log.type === 'short'  ? 'var(--amber)'
                            : log.type === 'trade'  ? '#22d3ee'
                            : '#444'
                        }}>{log.msg}</span>
                      </div>
                    ))}
                    <div ref={paperLogsEndRef} />
                  </div>
                </div>
              )}

              {/* Footer */}
              <div className="px-4 py-3 border-t border-[#1a1a1a] flex gap-2">
                {paperRunning ? (
                  <button onClick={handlePaperStop}
                    className="flex-1 flex items-center justify-center gap-2 bg-[#1a1a1a] hover:bg-[#ff000022] border border-[#333] hover:border-[#ff0000] text-[#888] hover:text-[#ff0000] font-bold py-2 rounded-xl transition-all text-xs"
                  >
                    <Square size={12} /> {t.evaStopDemo}
                  </button>
                ) : (
                  <button onClick={handlePaperStart} disabled={uniquePaperPairs.length === 0}
                    className="flex-1 flex items-center justify-center gap-2 bg-[#f59e0b] hover:bg-[#d97706] disabled:opacity-40 disabled:cursor-not-allowed text-[#111] font-bold py-2 rounded-xl transition-all text-xs"
                  >
                    <FlaskConical size={12} /> {t.evaStartDemo}
                  </button>
                )}
                <button onClick={handlePaperReset}
                  className="px-3 py-2 bg-[#1a1a1a] hover:bg-[#222] text-[#555] hover:text-[#888] rounded-xl transition-colors text-xs border border-[#1a1a1a]"
                >
                  Reset
                </button>
              </div>
            </>
          )}

          {/* ── VPS SERVER BOT VIEW ── */}
          {botView === 'server' && (
            <>
              {/* Connection panel */}
              <div className="p-4 border-b border-[#1a1a1a] space-y-2">
                <div className="flex items-center gap-2 mb-1">
                  {serverConnected
                    ? <Wifi size={12} className="text-[#22d3ee]" />
                    : <WifiOff size={12} className="text-[#444]" />}
                  <span className="text-white font-bold text-xs">{t.botVpsServerBot}</span>
                  {serverConnected && <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-[#22d3ee22] text-[#22d3ee] font-bold">{t.botConnectedBadge}</span>}
                </div>
                <div className="text-[#555] text-[9px] mb-2">
                  {t.botVpsDesc}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={serverUrlInput}
                    onChange={e => setServerUrlInput(e.target.value)}
                    placeholder="http://178.104.16.12:3003"
                    className="flex-1 bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-1.5 text-white text-[10px] outline-none focus:border-[#22d3ee] transition-colors"
                  />
                  <button
                    onClick={handleConnectServer}
                    disabled={serverConnecting || !serverUrlInput.trim()}
                    className="px-3 py-1.5 bg-[#22d3ee22] hover:bg-[#22d3ee33] border border-[#22d3ee44] text-[#22d3ee] disabled:opacity-40 rounded-lg text-[10px] font-bold transition-colors"
                  >
                    {serverConnecting ? <Loader2 size={10} className="animate-spin" /> : t.botConnectBtn}
                  </button>
                </div>
                {serverError && (
                  <div className="flex items-center gap-1.5 text-[#ff4444] text-[9px] bg-[#ff000011] rounded-lg px-2.5 py-1.5">
                    <AlertTriangle size={10} /> {serverError}
                  </div>
                )}
              </div>

              {/* Server bot status */}
              {serverConnected && serverState && (
                <>
                  {/* Stats */}
                  <div className="px-4 py-2.5 border-b border-[#1a1a1a] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botStatusLabel}</span>
                      <span className={`text-[10px] font-bold ${serverState.running ? 'text-[#22d3ee]' : 'text-[#555]'}`}>
                        {serverState.running ? t.botStatusRunning : t.botStatusStopped}
                      </span>
                    </div>
                    {serverState.startBalance && (
                      <div className="flex items-center justify-between">
                        <span className="text-[#444] text-[10px] uppercase tracking-wider">Balance</span>
                        <span className="text-white text-xs font-bold">${(serverState.currentBalance ?? serverState.startBalance)?.toFixed(2)}</span>
                      </div>
                    )}
                    {serverState.realizedPnl !== 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-[#444] text-[10px] uppercase tracking-wider">Realized PnL</span>
                        <span className="text-xs font-bold" style={{ color: serverState.realizedPnl >= 0 ? '#22d3ee' : '#ff0000' }}>
                          {serverState.realizedPnl >= 0 ? '+' : ''}${serverState.realizedPnl?.toFixed(4)}
                        </span>
                      </div>
                    )}
                    {serverState.lastPollAt && (
                      <div className="flex items-center justify-between">
                        <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botLastPoll}</span>
                        <span className="text-[#555] text-[9px]">{new Date(serverState.lastPollAt).toLocaleTimeString()}</span>
                      </div>
                    )}
                  </div>

                  {/* Pair states */}
                  {Object.keys(serverState.pairStates || {}).length > 0 && (
                    <div className="flex-1 overflow-y-auto divide-y divide-[#111]">
                      {Object.entries(serverState.pairStates).map(([symbol, ps]) => {
                        const pairCfg    = (serverState.pairs || []).find(p => p.symbol === symbol) || {}
                        const numPairs   = (serverState.pairs || []).length || 1
                        const bal        = serverState.currentBalance ?? serverState.startBalance ?? 0
                        const allocAmt   = pairCfg.amount ? pairCfg.amount : (bal > 0 ? bal / numPairs : null)
                        const trendColor = ps.color === true ? '#05a70a' : ps.color === false ? '#ff0000' : '#444'
                        const kiteLabel  = ps.color === true ? t.evaGreen : ps.color === false ? t.evaRed : t.evaNeutral
                        const unrealPnl = (ps.position && ps.entry && ps.price && ps.totalQty)
                          ? (ps.position === 'LONG'
                              ? ps.totalQty * (ps.price - ps.entry)
                              : ps.totalQty * (ps.entry - ps.price))
                          : null
                        const pnlPct = (unrealPnl !== null && ps.entry && ps.totalQty)
                          ? (unrealPnl / (ps.totalQty * ps.entry)) * 100 * (pairCfg.leverage || 10)
                          : null
                        const realPnl = ps.realizedPnl || 0
                        return (
                          <div key={symbol} className="px-3 py-2.5">
                            {/* Row 1: name + color dot + position badge + unreal PnL */}
                            <div className="flex items-center gap-2">
                              <span className="text-white text-xs font-bold">{symbol.replace('USDT','')}</span>
                              <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: trendColor }} title={kiteLabel} />
                              {ps.color === false && !ps.position && (
                                <span className="text-[9px] text-[#555]">{t.evaLastRed}</span>
                              )}
                              {ps.color === true && !ps.position && (
                                <span className="text-[9px] text-[#555]">{t.evaLastGreen}</span>
                              )}
                              {ps.position && (
                                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${ps.position === 'LONG' ? 'bg-[#05a70a22] text-[#05a70a]' : 'bg-[#ff000022] text-[#ff0000]'}`}>
                                  {ps.position}
                                </span>
                              )}
                              {unrealPnl !== null && (
                                <span className="ml-auto text-[10px] font-bold tabular-nums" style={{ color: unrealPnl >= 0 ? '#22d3ee' : '#ff4444' }}>
                                  {unrealPnl >= 0 ? '+' : ''}${unrealPnl.toFixed(3)}
                                  {pnlPct !== null && <span className="text-[9px] ml-1 opacity-70">({pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(1)}%)</span>}
                                </span>
                              )}
                            </div>
                            {/* Row 2: leverage · sl · allocation · entry · now */}
                            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[9px] text-[#444]">
                              {pairCfg.leverage && <span className="text-[#555]">{pairCfg.leverage}x</span>}
                              {pairCfg.sl_pct != null && <span className="text-[#e05555]">SL {pairCfg.sl_pct}%</span>}
                              {pairCfg.tp_pct != null && <span className="text-[#22d3ee88]">TP {pairCfg.tp_pct}%</span>}
                              {allocAmt != null && <span className="text-[#555]">${allocAmt.toFixed(2)} alloc</span>}
                              {ps.entry         && <span>entry ${ps.entry?.toFixed(4)}</span>}
                              {ps.price         && <span>now ${ps.price?.toFixed(4)}</span>}
                              {realPnl !== 0    && (
                                <span className="ml-auto" style={{ color: realPnl >= 0 ? '#22d3ee88' : '#ff444488' }}>
                                  realized {realPnl >= 0 ? '+' : ''}${realPnl.toFixed(3)}
                                </span>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {/* Server bot logs */}
                  {(serverState.logs || []).length > 0 && (
                    <div className="border-t border-[#1a1a1a] max-h-32 overflow-y-auto bg-[#080808]">
                      <div className="px-3 py-1.5 sticky top-0 bg-[#080808] z-10">
                        <span className="text-[#333] text-[8px] uppercase tracking-wider font-bold">{t.botServerLog}</span>
                      </div>
                      <div className="px-3 pb-2 space-y-0.5">
                        {[...(serverState.logs || [])].reverse().slice(0, 50).map((log, i) => (
                          <div key={i} className="flex items-start gap-1.5 text-[9px]">
                            <span className="text-[#2a2a2a] flex-shrink-0 tabular-nums">{typeof log.ts === 'number' ? new Date(log.ts).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}) : log.ts}</span>
                            <span style={{
                              color: log.type === 'success' ? '#05a70a'
                                : log.type === 'error'  ? '#ff4444'
                                : log.type === 'long'   ? '#10b981'
                                : log.type === 'short'  ? 'var(--amber)'
                                : log.type === 'trade'  ? '#22d3ee'
                                : '#444'
                            }}>{log.msg}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Start/Stop footer */}
                  <div className="px-4 py-3 border-t border-[#1a1a1a]">
                    {serverState.running ? (
                      <button
                        onClick={handleServerStop}
                        className="w-full flex items-center justify-center gap-2 bg-[#1a1a1a] hover:bg-[#ff000022] border border-[#333] hover:border-[#ff0000] text-[#888] hover:text-[#ff0000] font-bold py-2 rounded-xl transition-all text-xs"
                      >
                        <Square size={12} /> {t.botStopServerBot}
                      </button>
                    ) : (
                      <button
                        onClick={handleServerStart}
                        disabled={serverStarting}
                        className="w-full flex items-center justify-center gap-2 bg-[#22d3ee] hover:bg-[#06b6d4] disabled:opacity-40 text-[#111] font-bold py-2 rounded-xl transition-all text-xs"
                      >
                        {serverStarting ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
                        {serverStarting ? t.evaStarting : t.botStartServerBot}
                      </button>
                    )}
                    <p className="text-[#333] text-[8px] mt-1.5 text-center">
                      {t.evaUsesKeys}
                    </p>
                  </div>
                </>
              )}

              {/* Not yet connected placeholder */}
              {!serverConnected && (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
                  <Server size={28} className="text-[#222] mb-3" />
                  <p className="text-[#444] text-xs mb-1">{t.botNotConnected}</p>
                  <p className="text-[#333] text-[10px]">{t.botVpsConnectInstr(3003)}</p>
                </div>
              )}
            </>
          )}

        </div>
      )}
    </>
  )
}
