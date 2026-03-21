import { useState, useEffect, useRef, useCallback } from 'react'
import { X, Play, Square, Trash2, ChevronDown, ChevronUp, Eye, EyeOff, Key, AlertTriangle, Check, Loader2, Bell, BellOff, TrendingUp, Plus } from 'lucide-react'
import * as MetaAPI from '../services/metatrader'
import { calcKiteTrend } from '../services/signals'
import { T as Translations } from '../i18n'

const LEVERAGE = 1  // MT handles leverage at account level
const POLL_INTERVAL = 5 * 60 * 1000  // 5 minutes
const MAX_PAIRS = 5

const BOT_TF = '60'  // SIA uses 1h as the base timeframe for MetaTrader

// Kite VWAP trend from MetaAPI klines (same logic as crypto TrendBot)
function detectKiteTrend(k3h, k4h, k8h, k12h) {
  const { color } = calcKiteTrend(k3h, k4h, k8h, k12h)
  return color  // true = bullish, false = bearish, null = neutral
}

export default function MtSiaBot({ mtSiaPairs, onAddPair, onRemovePair, onClearPairs, open, onToggleOpen, t: tProp }) {
  const t = tProp || Translations.en

  const [_open, _setOpen] = useState(false)
  const isOpen = open !== undefined ? open : _open
  const setOpen = onToggleOpen !== undefined
    ? (val) => { const next = typeof val === 'function' ? val(isOpen) : val; onToggleOpen(next) }
    : _setOpen

  const [running, setRunning] = useState(false)
  const [balance, setBalance] = useState(null)
  const [pairStates, setPairStates] = useState({})
  const [logs, setLogs] = useState([])
  const [realizedPnl, setRealizedPnl] = useState(0)
  const [startBalance, setStartBalance] = useState(null)
  const [expanded, setExpanded] = useState(null)
  const [showTrackRecord, setShowTrackRecord] = useState(false)

  // Persistent trade history — survives page reloads
  const [tradeHistory, setTradeHistory] = useState(() => {
    try { return JSON.parse(localStorage.getItem('mt_sia_trade_history') || '[]') } catch { return [] }
  })

  const intervalRef = useRef(null)
  const logsEndRef = useRef(null)
  const pairStatesRef = useRef(pairStates)
  pairStatesRef.current = pairStates
  const balanceRef = useRef(balance)
  balanceRef.current = balance
  const htfCacheRef = useRef({})
  const tradeHistoryRef = useRef(tradeHistory)
  tradeHistoryRef.current = tradeHistory

  const recordTrade = useCallback((symbol, side, entry, exit, pnlDollar, pnlPct) => {
    const record = { symbol, side, entry, exit, pnlDollar, pnlPct, ts: Date.now() }
    setTradeHistory(prev => {
      const next = [record, ...prev].slice(0, 200) // keep last 200
      localStorage.setItem('mt_sia_trade_history', JSON.stringify(next))
      return next
    })
  }, [])

  // Manual add
  const [newSymbol, setNewSymbol] = useState('')

  // API setup
  const [showApiSetup, setShowApiSetup] = useState(false)
  const [apiToken, setApiToken] = useState('')
  const [accountId, setAccountId] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState(null)
  const [verified, setVerified] = useState(false)

  const hasKeys = !!(localStorage.getItem('metaapi_token') && localStorage.getItem('metaapi_account'))

  // Notifications
  const [showNotifSetup, setShowNotifSetup] = useState(false)
  const [notifType, setNotifType] = useState(() => localStorage.getItem('mt_sia_notif_type') || 'telegram')
  const [tgBotToken, setTgBotToken] = useState(() => localStorage.getItem('mt_sia_notif_tg_token') || '')
  const [tgChatId, setTgChatId] = useState(() => localStorage.getItem('mt_sia_notif_tg_chatid') || '')
  const [discordWebhook, setDiscordWebhook] = useState(() => localStorage.getItem('mt_sia_notif_discord_webhook') || '')
  const [notifEnabled, setNotifEnabled] = useState(() => localStorage.getItem('mt_sia_notif_enabled') === '1')
  const [notifSaving, setNotifSaving] = useState(false)
  const [notifTestStatus, setNotifTestStatus] = useState(null)

  const notifConfigured = notifEnabled && (
    (notifType === 'telegram' && tgBotToken && tgChatId) ||
    (notifType === 'discord' && discordWebhook)
  )

  useEffect(() => { logsEndRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [logs])

  const addLog = useCallback((msg, type = 'info') => {
    const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    setLogs(prev => [...prev.slice(-99), { ts, msg, type }])
  }, [])

  const sendNotification = useCallback(async (message) => {
    if (!notifEnabled) return
    try {
      if (notifType === 'telegram' && tgBotToken && tgChatId) {
        await fetch(`https://api.telegram.org/bot${tgBotToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: tgChatId, text: `👧 SIA\n${message}`, parse_mode: 'HTML' }),
        })
      } else if (notifType === 'discord' && discordWebhook) {
        await fetch(discordWebhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: `👧 **SIA**\n${message}` }),
        })
      }
    } catch {}
  }, [notifEnabled, notifType, tgBotToken, tgChatId, discordWebhook])

  const handleSaveNotif = async (test = false) => {
    localStorage.setItem('mt_sia_notif_type', notifType)
    localStorage.setItem('mt_sia_notif_tg_token', tgBotToken)
    localStorage.setItem('mt_sia_notif_tg_chatid', tgChatId)
    localStorage.setItem('mt_sia_notif_discord_webhook', discordWebhook)
    localStorage.setItem('mt_sia_notif_enabled', notifEnabled ? '1' : '0')
    if (test) {
      setNotifSaving(true)
      setNotifTestStatus(null)
      try {
        if (notifType === 'telegram' && tgBotToken && tgChatId) {
          const res = await fetch(`https://api.telegram.org/bot${tgBotToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: tgChatId, text: '👧 SIA\nTest notification — connected successfully!', parse_mode: 'HTML' }),
          })
          const data = await res.json()
          setNotifTestStatus(data.ok ? 'ok' : 'error')
        } else if (notifType === 'discord' && discordWebhook) {
          const res = await fetch(discordWebhook, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: '👧 **SIA**\nTest notification — connected successfully!' }),
          })
          setNotifTestStatus(res.ok ? 'ok' : 'error')
        }
      } catch { setNotifTestStatus('error') }
      setNotifSaving(false)
    } else {
      setShowNotifSetup(false)
    }
  }

  // Fetch balance periodically
  useEffect(() => {
    if (!running || !hasKeys) return
    const fetchBal = async () => {
      try { setBalance(await MetaAPI.getWalletBalance()) } catch {}
    }
    fetchBal()
    const iv = setInterval(fetchBal, 30000)
    return () => clearInterval(iv)
  }, [running, hasKeys])

  const handleSaveKeys = async () => {
    if (!apiToken.trim() || !accountId.trim()) return
    setVerifying(true)
    setVerifyError(null)
    localStorage.setItem('metaapi_token', apiToken.trim())
    localStorage.setItem('metaapi_account', accountId.trim())
    try {
      await MetaAPI.verifyApiKeys()
      setVerified(true)
      setBalance(await MetaAPI.getWalletBalance())
      addLog('Connected to MetaTrader!', 'success')
      setTimeout(() => { setShowApiSetup(false); setVerified(false) }, 1000)
    } catch (e) {
      setVerifyError(e.message)
      localStorage.removeItem('metaapi_token')
      localStorage.removeItem('metaapi_account')
    } finally {
      setVerifying(false)
    }
  }

  const sleep = (ms) => new Promise(r => setTimeout(r, ms))

  // ── Core SIA bot cycle (Kite VWAP trend flips via MetaAPI) ─────────────────
  const runBotCycle = useCallback(async () => {
    const pairs = mtSiaPairs
    if (pairs.length === 0) return

    for (const pair of pairs) {
      const pairKey = `${pair.symbol}_${pair.tf}`
      try {
        const HTF_TTL = 5 * 60 * 1000
        const cached = htfCacheRef.current[pair.symbol]
        let k5m, k3h, k4h, k8h, k12h

        // Always fetch fresh 5m for price
        k5m = await MetaAPI.getKlines(pair.symbol, '5', 100); await sleep(300)

        // Cache the HTF klines (3h/4h/8h/12h)
        if (cached && (Date.now() - cached.fetchedAt) < HTF_TTL) {
          k3h = cached.k3h; k4h = cached.k4h; k8h = cached.k8h; k12h = cached.k12h
        } else {
          k3h  = await MetaAPI.getKlines(pair.symbol, '180', 200); await sleep(300)
          k4h  = await MetaAPI.getKlines(pair.symbol, '240', 200); await sleep(300)
          k8h  = await MetaAPI.getKlines(pair.symbol, '480', 200); await sleep(300)
          k12h = await MetaAPI.getKlines(pair.symbol, '720', 200); await sleep(300)
          htfCacheRef.current[pair.symbol] = { k3h, k4h, k8h, k12h, fetchedAt: Date.now() }
        }

        if (!k5m || k5m.length < 2) continue
        const price = k5m[k5m.length - 2].close  // last confirmed closed bar
        const currentColor = detectKiteTrend(k3h.slice(0,-1), k4h.slice(0,-1), k8h.slice(0,-1), k12h.slice(0,-1))
        const prevState = pairStatesRef.current[pairKey] || {}
        const prevColor = prevState.color   // undefined = not seeded yet
        const currentPos = prevState.position || null

        if (currentColor === null) {
          if (prevColor === undefined) {
            setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], color: null, price, seeded: true } }))
            addLog(`${pair.symbol} Watching — Kite NEUTRAL (no 4-TF confluence yet)`, 'info')
          } else {
            setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], price } }))
          }
          continue
        }

        // Seed on first run — no trade, just record the trend color
        if (prevColor === undefined || prevColor === null) {
          setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], color: currentColor, price, seeded: true } }))
          addLog(`${pair.symbol} Watching — seeded Kite ${currentColor ? 'BULLISH' : 'BEARISH'}, waiting for flip`, 'info')
          continue
        }

        // Update price + color always
        setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], color: currentColor, price } }))
        pairStatesRef.current[pairKey] = { ...pairStatesRef.current[pairKey], color: currentColor, price }

        const flippedGreen = prevColor === false && currentColor === true   // RED→GREEN = LONG
        const flippedRed   = prevColor === true  && currentColor === false  // GREEN→RED = SHORT

        if (!flippedGreen && !flippedRed) continue

        // Get balance for lot sizing
        const walletBal = balanceRef.current?.availableBalance || balanceRef.current?.totalBalance
        if (!walletBal || walletBal < 1) {
          addLog(`${pair.symbol} Skipped — no available balance`, 'error')
          continue
        }

        let inst
        try { inst = await MetaAPI.getInstrumentInfo(pair.symbol) } catch { continue }

        // Lot sizing: use per-pair amount or auto-split equally across all pairs
        const allPairs = mtSiaPairs
        const perCoin = pair.amount ? Math.min(pair.amount, walletBal) : walletBal / allPairs.length
        const contractSize = inst.contractSize || 100000
        const rawLots = perCoin / (contractSize * price)
        const lots = Math.max(inst.minQty, Math.floor(rawLots / inst.qtyStep) * inst.qtyStep)
        const lotsStr = lots.toFixed(2)

        if (flippedGreen) {
          // Close any existing SHORT first
          if (currentPos === 'SHORT') {
            try {
              const pos = await MetaAPI.getPositions(pair.symbol)
              const shortPos = pos.find(p => p.side === 'Sell')
              if (shortPos) {
                await MetaAPI.closePosition(pair.symbol, 'Buy', shortPos.size.toString())
                const revEntry = prevState.entry || price
                const posQty = parseFloat(shortPos.size) || prevState.totalQty || 0
                const revPnlDollar = shortPos.unrealisedPnl || posQty * (revEntry - price)
                const revPnlPct = revEntry ? ((revEntry - price) / revEntry) * 100 : 0
                setRealizedPnl(prev => prev + revPnlDollar)
                recordTrade(pair.symbol, 'SHORT', revEntry, price, revPnlDollar, revPnlPct)
                addLog(`${pair.symbol} Closed SHORT @ ${price.toFixed(5)} | ${revPnlPct >= 0 ? '+' : ''}${revPnlPct.toFixed(2)}% | ${revPnlDollar >= 0 ? '+' : ''}$${revPnlDollar.toFixed(2)}`, 'trade')
                sendNotification(`🔄 SHORT closed (Kite flip)\n${pair.symbol} @ ${price.toFixed(5)} | PnL: ${revPnlDollar >= 0 ? '+' : ''}$${revPnlDollar.toFixed(2)}`)
              }
            } catch (e) { addLog(`${pair.symbol} Error closing SHORT: ${e.message}`, 'error') }
          }
          try {
            await MetaAPI.placeOrder(pair.symbol, 'Buy', lotsStr)
            addLog(`${pair.symbol} LONG opened @ ${price.toFixed(5)} | ${lotsStr} lots | Kite BULLISH`, 'long')
            sendNotification(`📈 LONG opened (Kite BULLISH)\n${pair.symbol} @ ${price.toFixed(5)} | ${lotsStr} lots`)
            setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], position: 'LONG', entry: price, totalQty: lots, color: currentColor, price } }))
            pairStatesRef.current[pairKey] = { ...pairStatesRef.current[pairKey], position: 'LONG', entry: price, totalQty: lots, color: currentColor, price }
          } catch (e) { addLog(`${pair.symbol} Error opening LONG: ${e.message}`, 'error') }

        } else if (flippedRed) {
          // Close any existing LONG first
          if (currentPos === 'LONG') {
            try {
              const pos = await MetaAPI.getPositions(pair.symbol)
              const longPos = pos.find(p => p.side === 'Buy')
              if (longPos) {
                await MetaAPI.closePosition(pair.symbol, 'Sell', longPos.size.toString())
                const revEntry = prevState.entry || price
                const posQty = parseFloat(longPos.size) || prevState.totalQty || 0
                const revPnlDollar = longPos.unrealisedPnl || posQty * (price - revEntry)
                const revPnlPct = revEntry ? ((price - revEntry) / revEntry) * 100 : 0
                setRealizedPnl(prev => prev + revPnlDollar)
                recordTrade(pair.symbol, 'LONG', revEntry, price, revPnlDollar, revPnlPct)
                addLog(`${pair.symbol} Closed LONG @ ${price.toFixed(5)} | ${revPnlPct >= 0 ? '+' : ''}${revPnlPct.toFixed(2)}% | ${revPnlDollar >= 0 ? '+' : ''}$${revPnlDollar.toFixed(2)}`, 'trade')
                sendNotification(`🔄 LONG closed (Kite flip)\n${pair.symbol} @ ${price.toFixed(5)} | PnL: ${revPnlDollar >= 0 ? '+' : ''}$${revPnlDollar.toFixed(2)}`)
              }
            } catch (e) { addLog(`${pair.symbol} Error closing LONG: ${e.message}`, 'error') }
          }
          try {
            await MetaAPI.placeOrder(pair.symbol, 'Sell', lotsStr)
            addLog(`${pair.symbol} SHORT opened @ ${price.toFixed(5)} | ${lotsStr} lots | Kite BEARISH`, 'short')
            sendNotification(`📉 SHORT opened (Kite BEARISH)\n${pair.symbol} @ ${price.toFixed(5)} | ${lotsStr} lots`)
            setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], position: 'SHORT', entry: price, totalQty: lots, color: currentColor, price } }))
            pairStatesRef.current[pairKey] = { ...pairStatesRef.current[pairKey], position: 'SHORT', entry: price, totalQty: lots, color: currentColor, price }
          } catch (e) { addLog(`${pair.symbol} Error opening SHORT: ${e.message}`, 'error') }
        }

      } catch (e) {
        addLog(`${pair.symbol} scan error: ${e.message}`, 'error')
      }
      await sleep(2000)
    }
  }, [mtSiaPairs, addLog, sendNotification])

  const handleStart = async () => {
    if (!hasKeys) { setShowApiSetup(true); return }
    try {
      await MetaAPI.verifyApiKeys()
      const bal = await MetaAPI.getWalletBalance()
      setBalance(bal)
      setStartBalance(bal.totalBalance)
    } catch (e) {
      addLog(`API error: ${e.message}`, 'error')
      setShowApiSetup(true)
      return
    }
    setRunning(true)
    addLog('SIA started — seeding trend direction...', 'success')
    // Seed: record current trend color for all pairs so we wait for the next flip
    try {
      for (const pair of mtSiaPairs) {
        const pairKey = `${pair.symbol}_${pair.tf}`
        try {
          const k3h  = await MetaAPI.getKlines(pair.symbol, '180', 200); await sleep(300)
          const k4h  = await MetaAPI.getKlines(pair.symbol, '240', 200); await sleep(300)
          const k8h  = await MetaAPI.getKlines(pair.symbol, '480', 200); await sleep(300)
          const k12h = await MetaAPI.getKlines(pair.symbol, '720', 200); await sleep(300)
          const k5m  = await MetaAPI.getKlines(pair.symbol, '5', 50); await sleep(300)
          const seedColor = detectKiteTrend(k3h.slice(0,-1), k4h.slice(0,-1), k8h.slice(0,-1), k12h.slice(0,-1))
          const seedPrice = k5m?.[k5m.length - 2]?.close ?? null
          const update = { color: seedColor, price: seedPrice, seeded: true }
          setPairStates(prev => ({ ...prev, [pairKey]: { ...(prev[pairKey] || {}), ...update } }))
          pairStatesRef.current[pairKey] = { ...(pairStatesRef.current[pairKey] || {}), ...update }
          htfCacheRef.current[pair.symbol] = { k3h, k4h, k8h, k12h, fetchedAt: Date.now() }
          addLog(`${pair.symbol} Seeded — Kite ${seedColor === true ? 'BULLISH' : seedColor === false ? 'BEARISH' : 'NEUTRAL'}, waiting for flip`, 'info')
        } catch {}
      }
    } catch {}
    runBotCycle()
    intervalRef.current = setInterval(runBotCycle, POLL_INTERVAL)
  }

  const handleStop = () => {
    setRunning(false)
    clearInterval(intervalRef.current)
    setRealizedPnl(0)
    setStartBalance(null)
    addLog('SIA stopped', 'info')
  }

  useEffect(() => () => clearInterval(intervalRef.current), [])

  const handleAddPair = () => {
    const sym = newSymbol.trim().toUpperCase()
    if (!sym) return
    onAddPair(sym, BOT_TF, '1h')
    setNewSymbol('')
  }

  const pairCount = mtSiaPairs.length

  // Unrealized PnL across all pairs
  const totalUnrealizedPnl = Object.values(pairStates).reduce((sum, state) => {
    if (!state.position || !state.entry || !state.price || !state.totalQty) return sum
    const pnl = state.position === 'LONG'
      ? state.totalQty * (state.price - state.entry)
      : state.totalQty * (state.entry - state.price)
    return sum + pnl
  }, 0)
  const hasOpenPositions = Object.values(pairStates).some(s => s.position && s.entry && s.price)

  return (
    <>
      {isOpen && (
        <div className="fixed top-14 left-4 z-50 w-[380px] max-h-[calc(100vh-80px)] bg-[#0d0d0d] border border-[#222] rounded-2xl shadow-2xl flex flex-col overflow-hidden">

          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#1a1a1a]">
            <div className="flex items-center gap-2">
              <span className={`text-base leading-none ${running ? 'animate-pulse' : ''}`}>👧</span>
              <span className="text-white font-bold text-sm">SIA</span>
              <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-[#7c3aed22] text-[#7c3aed] font-bold uppercase">MetaTrader</span>
              {running && <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-[#05a70a22] text-[#05a70a] font-bold">LIVE</span>}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => { setShowNotifSetup(v => !v); setShowApiSetup(false) }}
                className={`p-1.5 rounded-lg border transition-colors ${notifConfigured ? 'border-[#7c3aed44] text-[#7c3aed]' : 'border-[#222] text-[#555] hover:text-white hover:border-[#444]'}`}
                title="Notifications"
              >
                {notifConfigured ? <Bell size={12} /> : <BellOff size={12} />}
              </button>
              <button
                onClick={() => { setShowApiSetup(v => !v); setShowNotifSetup(false) }}
                className="p-1.5 rounded-lg border border-[#222] text-[#555] hover:text-white hover:border-[#444] transition-colors"
                title="MetaApi credentials"
              >
                <Key size={12} />
              </button>
              <button onClick={() => setOpen(false)} className="p-1.5 rounded-lg border border-[#222] text-[#555] hover:text-white hover:border-[#444] transition-colors">
                <X size={12} />
              </button>
            </div>
          </div>

          {/* Notification Setup */}
          {showNotifSetup && (
            <div className="p-4 border-b border-[#1a1a1a] bg-[#0a0a0a]">
              <div className="flex items-center gap-2 mb-3">
                <Bell size={14} className="text-[#7c3aed]" />
                <span className="text-white font-bold text-xs">{t.botNotifTitle}</span>
              </div>
              <div className="flex items-center justify-between mb-3">
                <span className="text-[#888] text-[10px]">{t.botNotifEnable}</span>
                <button
                  onClick={() => setNotifEnabled(v => !v)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-colors ${notifEnabled ? 'border-[#7c3aed] text-[#7c3aed] bg-[#7c3aed11]' : 'border-[#333] text-[#555] hover:border-[#444] hover:text-[#888]'}`}
                >
                  {notifEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
              <div className="flex gap-1.5 mb-3">
                {['telegram', 'discord'].map(type => (
                  <button key={type} onClick={() => setNotifType(type)}
                    className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold border transition-colors capitalize ${notifType === type ? 'border-[#7c3aed] text-[#7c3aed] bg-[#7c3aed11]' : 'border-[#222] text-[#555] hover:border-[#444] hover:text-[#888]'}`}
                  >{type === 'telegram' ? 'Telegram' : 'Discord'}</button>
                ))}
              </div>
              {notifType === 'telegram' ? (
                <div className="space-y-2 mb-3">
                  <div>
                    <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botNotifTgToken}</label>
                    <input type="text" value={tgBotToken} onChange={e => setTgBotToken(e.target.value)}
                      placeholder={t.botNotifTgTokenPlaceholder}
                      className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#7c3aed] transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botNotifTgChatId}</label>
                    <input type="text" value={tgChatId} onChange={e => setTgChatId(e.target.value)}
                      placeholder={t.botNotifTgChatIdPlaceholder}
                      className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#7c3aed] transition-colors"
                    />
                  </div>
                </div>
              ) : (
                <div className="mb-3">
                  <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botNotifDiscordWebhook}</label>
                  <input type="text" value={discordWebhook} onChange={e => setDiscordWebhook(e.target.value)}
                    placeholder={t.botNotifDiscordPlaceholder}
                    className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#7c3aed] transition-colors"
                  />
                </div>
              )}
              {notifTestStatus === 'ok' && (
                <div className="flex items-center gap-1.5 text-[#7c3aed] text-[10px] mb-2 bg-[#7c3aed11] rounded-lg px-2.5 py-1.5">
                  <Check size={11} /> {t.botNotifTestOk}
                </div>
              )}
              {notifTestStatus === 'error' && (
                <div className="flex items-center gap-1.5 text-[#ff0000] text-[10px] mb-2 bg-[#ff000011] rounded-lg px-2.5 py-1.5">
                  <AlertTriangle size={11} /> {t.botNotifTestError}
                </div>
              )}
              <div className="flex gap-2">
                <button onClick={() => handleSaveNotif(false)}
                  className="flex-1 flex items-center justify-center gap-1.5 bg-[#7c3aed] hover:bg-[#6d28d9] text-white font-bold py-2 rounded-lg transition-colors text-xs"
                >
                  <Check size={12} /> {t.botNotifSave}
                </button>
                <button onClick={() => handleSaveNotif(true)} disabled={notifSaving}
                  className="px-3 py-2 bg-[#1a1a1a] hover:bg-[#222] text-[#888] disabled:opacity-40 rounded-lg transition-colors text-xs"
                >
                  {notifSaving ? <Loader2 size={12} className="animate-spin" /> : t.botNotifTest}
                </button>
              </div>
            </div>
          )}

          {/* MetaApi key setup */}
          {showApiSetup && (
            <div className="p-4 border-b border-[#1a1a1a] bg-[#0a0a0a]">
              <div className="flex items-center gap-2 mb-3">
                <Key size={14} className="text-[#7c3aed]" />
                <span className="text-white font-bold text-xs">{t.evaConnectApi || 'Connect MetaApi'}</span>
              </div>
              <div className="bg-[#141414] border border-[#1a1a1a] rounded-xl p-3 mb-3 text-[10px] text-[#888] space-y-1.5">
                <p className="text-[#ccc] font-bold text-[11px] mb-1">{t.evaApiInstr1 || 'How to connect MetaTrader:'}</p>
                <p>1. {t.evaApiInstr2 || 'Sign up at'} <span className="text-white">metaapi.cloud</span></p>
                <p>2. {t.evaApiInstr3 || 'Connect your MT4/MT5 account in the dashboard'}</p>
                <p>3. {t.evaApiInstr4 || 'Copy your'} <span className="text-white">{t.evaApiToken || 'Auth Token'}</span> {t.evaApiInstr4b || 'from the token page'}</p>
                <p>4. {t.evaApiInstr5 || 'Copy the'} <span className="text-white">{t.evaApiAccId || 'Account ID'}</span> {t.evaApiInstr5b || 'from your provisioned account'}</p>
                <p className="text-[#7c3aed] text-[9px]">{t.evaApiNote || 'Free tier: 1 account, limited API calls. Paid plans from ~$10/mo.'}</p>
              </div>
              <div className="space-y-2 mb-3">
                <div>
                  <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.evaTokenLabel || 'Auth Token'}</label>
                  <div className="relative">
                    <input type={showToken ? 'text' : 'password'} value={apiToken} onChange={e => setApiToken(e.target.value)}
                      placeholder={t.evaTokenPlaceholder || 'Paste your MetaApi auth token...'}
                      className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-[#7c3aed] transition-colors pr-8"
                    />
                    <button onClick={() => setShowToken(v => !v)} className="absolute right-2 top-2 text-[#444] hover:text-white">
                      {showToken ? <EyeOff size={12} /> : <Eye size={12} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.evaAccIdLabel || 'Account ID'}</label>
                  <input type="text" value={accountId} onChange={e => setAccountId(e.target.value)}
                    placeholder={t.evaAccIdPlaceholder || 'Paste your account ID...'}
                    className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-[#7c3aed] transition-colors"
                  />
                </div>
              </div>
              {verifyError && (
                <div className="flex items-center gap-1.5 text-[#ff0000] text-[10px] mb-2 bg-[#ff000011] rounded-lg px-2.5 py-1.5">
                  <AlertTriangle size={11} /> {verifyError}
                </div>
              )}
              <div className="flex gap-2">
                <button onClick={handleSaveKeys} disabled={verifying || !apiToken.trim() || !accountId.trim()}
                  className="flex-1 flex items-center justify-center gap-1.5 bg-[#7c3aed] hover:bg-[#6d28d9] disabled:opacity-40 text-white font-bold py-2 rounded-lg transition-colors text-xs"
                >
                  {verifying ? <Loader2 size={12} className="animate-spin" /> : verified ? <Check size={12} /> : <Key size={12} />}
                  {verifying ? (t.botVerifying || 'Verifying...') : verified ? (t.botConnected || 'Connected!') : (t.botConnectVerify || 'Connect & Verify')}
                </button>
                <button onClick={() => setShowApiSetup(false)}
                  className="px-3 py-2 bg-[#1a1a1a] hover:bg-[#222] text-[#888] rounded-lg transition-colors text-xs"
                >
                  {t.botCancel || 'Cancel'}
                </button>
              </div>
              <p className="text-[#333] text-[8px] mt-2 text-center">{t.evaKeysNote || 'Credentials stored in your browser only — never sent to any server except MetaApi.'}</p>
            </div>
          )}

          {/* Balance / Stats */}
          {!showApiSetup && (
            <div className="px-4 py-2.5 border-b border-[#1a1a1a] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[#444] text-[10px] uppercase tracking-wider">Strategy</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#7c3aed22] text-[#7c3aed] font-bold">Kite VWAP Trend</span>
              </div>
              {balance && (
                <div className="flex items-center justify-between">
                  <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botBalance || 'Balance'}</span>
                  <span className="text-white text-xs font-bold">${balance.totalBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              )}
              {hasOpenPositions && (
                <div className="flex items-center justify-between">
                  <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botUnrealisedPnl || 'Unrealised PnL'}</span>
                  <span className="text-xs font-bold" style={{ color: totalUnrealizedPnl >= 0 ? '#7c3aed' : '#ff0000' }}>
                    {totalUnrealizedPnl >= 0 ? '+' : ''}${totalUnrealizedPnl.toFixed(2)}
                  </span>
                </div>
              )}
              {running && (
                <div className="flex items-center justify-between">
                  <span className="text-[#444] text-[10px] uppercase tracking-wider">Realized PnL</span>
                  <span className="text-xs font-bold" style={{ color: realizedPnl > 0 ? '#7c3aed' : realizedPnl < 0 ? '#ff0000' : '#555' }}>
                    {realizedPnl === 0 ? '—' : `${realizedPnl >= 0 ? '+' : ''}$${realizedPnl.toFixed(2)} (${startBalance ? `${realizedPnl >= 0 ? '+' : ''}${((realizedPnl / startBalance) * 100).toFixed(2)}%` : '—'})`}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.evaVolume || 'Volume'}</span>
                <span className="text-[#888] text-[10px]">{t.evaVolumeDesc || 'Lots (0.01 = micro)'}</span>
              </div>
            </div>
          )}

          {/* Add pair input */}
          {!showApiSetup && !running && (
            <div className="px-4 py-2.5 border-b border-[#1a1a1a]">
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newSymbol}
                  onChange={e => setNewSymbol(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleAddPair()}
                  placeholder={t.evaSymbolPlaceholder || 'EURUSD, XAUUSD, US30...'}
                  className="flex-1 bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-1.5 text-white text-[10px] outline-none focus:border-[#7c3aed] transition-colors placeholder-[#444]"
                />
                <button
                  onClick={handleAddPair}
                  disabled={!newSymbol.trim()}
                  className="px-2 py-1.5 bg-[#7c3aed] hover:bg-[#6d28d9] disabled:opacity-30 text-white rounded-lg transition-colors"
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
          )}

          {/* Active pairs */}
          {!showApiSetup && (
            <div className="flex-1 overflow-y-auto">
              {mtSiaPairs.length === 0 ? (
                <div className="p-6 text-center">
                  <TrendingUp size={24} className="text-[#222] mx-auto mb-2" />
                  <p className="text-[#444] text-xs mb-1">No pairs added yet</p>
                  <p className="text-[#333] text-[10px]">Type a MetaTrader symbol (e.g. EURUSD, XAUUSD) or open a coin's 👧 SIA panel and click <span className="text-[#7c3aed]">+ Add to SIA</span></p>
                </div>
              ) : (
                <div className="divide-y divide-[#111]">
                  {mtSiaPairs.map(pair => {
                    const pairKey = `${pair.symbol}_${pair.tf}`
                    const state = pairStates[pairKey] || {}
                    const isExpanded = expanded === pairKey
                    const pnlDollar = (state.position && state.entry && state.price && state.totalQty)
                      ? (state.position === 'LONG'
                          ? state.totalQty * (state.price - state.entry)
                          : state.totalQty * (state.entry - state.price))
                      : null
                    const pnlPct = (state.position && state.entry && state.price)
                      ? (state.position === 'LONG'
                          ? ((state.price - state.entry) / state.entry) * 100
                          : ((state.entry - state.price) / state.entry) * 100)
                      : null
                    const pnlColor = pnlDollar === null ? '#555' : pnlDollar >= 0 ? '#7c3aed' : '#ff0000'
                    const trendColor = state.color === true ? '#05a70a' : state.color === false ? '#ff0000' : '#555'
                    return (
                      <div key={pairKey} className="px-3 py-2">
                        <div className="flex items-center justify-between">
                          <button onClick={() => setExpanded(isExpanded ? null : pairKey)} className="flex items-center gap-2 flex-1 text-left min-w-0">
                            <span className="text-white text-xs font-bold">{pair.symbol}</span>
                            <span className="text-[#555] text-[9px]">1h</span>
                            {pair.amount && <span className="text-[#7c3aed] text-[9px]">${pair.amount}</span>}
                            {state.color !== undefined && (
                              <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: trendColor }} title={state.color === true ? 'Kite BULLISH' : state.color === false ? 'Kite BEARISH' : 'NEUTRAL'} />
                            )}
                            {state.position && (
                              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${state.position === 'LONG' ? 'bg-[#7c3aed22] text-[#7c3aed]' : 'bg-[#ff000022] text-[#ff0000]'}`}>
                                {state.position}
                              </span>
                            )}
                          </button>
                          {pnlDollar !== null && (
                            <span className="text-[10px] font-bold mr-2 flex-shrink-0" style={{ color: pnlColor }}>
                              {pnlDollar >= 0 ? '+' : ''}${pnlDollar.toFixed(2)} <span className="text-[8px] font-normal opacity-60">({pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(2)}%)</span>
                            </span>
                          )}
                          <button onClick={() => setExpanded(isExpanded ? null : pairKey)} className="mr-1 text-[#333]">
                            {isExpanded ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                          </button>
                          {!running && (
                            <button onClick={() => onRemovePair(pairKey)} className="p-1 text-[#333] hover:text-[#ff0000] transition-colors">
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>
                        {isExpanded && (
                          <div className="mt-1.5 pl-2 text-[9px] text-[#555] space-y-0.5">
                            <p>Entry: {state.entry ? state.entry.toFixed(5) : '—'}</p>
                            <p>Price: {state.price ? state.price.toFixed(5) : '—'}</p>
                            <p>Trend: <span style={{ color: trendColor }}>{state.color === true ? 'Kite BULLISH' : state.color === false ? 'Kite BEARISH' : '—'}</span></p>
                            <p>Volume: {state.totalQty ? `${state.totalQty.toFixed(2)} lots` : '—'}</p>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Activity log */}
          {!showApiSetup && logs.length > 0 && (
            <div className="border-t border-[#1a1a1a] max-h-32 overflow-y-auto bg-[#080808]">
              <div className="px-3 py-1.5 flex items-center justify-between sticky top-0 bg-[#080808] z-10">
                <span className="text-[#333] text-[8px] uppercase tracking-wider font-bold">{t.botActivityLog || 'Activity Log'}</span>
                <button onClick={() => setLogs([])} className="text-[#333] hover:text-[#888] text-[8px] transition-colors">{t.botClear || 'Clear'}</button>
              </div>
              <div className="px-3 pb-2 space-y-0.5">
                {logs.map((log, i) => (
                  <div key={i} className="flex items-start gap-1.5 text-[9px]">
                    <span className="text-[#333] flex-shrink-0 tabular-nums">{log.ts}</span>
                    <span style={{
                      color: log.type === 'success' ? '#05a70a'
                        : log.type === 'error' ? '#ff0000'
                        : log.type === 'long' ? '#7c3aed'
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
                <span className="text-[#555] text-[8px] uppercase tracking-wider font-bold">Track Record</span>
                <div className="flex items-center gap-2">
                  {(() => {
                    const wins = tradeHistory.filter(t => t.pnlDollar > 0).length
                    const total = tradeHistory.length
                    const cumPnl = tradeHistory.reduce((s, t) => s + t.pnlDollar, 0)
                    return <>
                      <span className="text-[9px] font-bold" style={{ color: cumPnl >= 0 ? '#7c3aed' : '#ff0000' }}>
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
                        <span className="text-[#555] mx-1">{t.symbol}</span>
                        <span className="font-bold flex-shrink-0" style={{ color: t.side === 'LONG' ? '#7c3aed' : 'var(--amber)' }}>{t.side}</span>
                        <span className="font-bold flex-shrink-0 ml-1" style={{ color: t.pnlDollar >= 0 ? 'var(--green)' : 'var(--red)' }}>
                          {t.pnlDollar >= 0 ? '+' : ''}${t.pnlDollar.toFixed(2)}
                        </span>
                      </div>
                    )
                  })}
                  <button
                    onClick={() => { setTradeHistory([]); localStorage.removeItem('mt_sia_trade_history') }}
                    className="mt-1 text-[8px] text-[#333] hover:text-[#ff0000] transition-colors"
                  >
                    Clear history
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Start / Stop */}
          {!showApiSetup && (
            <div className="px-4 py-3 border-t border-[#1a1a1a] flex gap-2">
              {running ? (
                <button onClick={handleStop}
                  className="flex-1 flex items-center justify-center gap-2 bg-[#1a1a1a] hover:bg-[#ff000022] border border-[#333] hover:border-[#ff0000] text-[#888] hover:text-[#ff0000] font-bold py-2 rounded-xl transition-all text-xs"
                >
                  <Square size={12} /> STOP SIA
                </button>
              ) : (
                <button onClick={handleStart} disabled={pairCount === 0 || pairCount > MAX_PAIRS}
                  className="flex-1 flex items-center justify-center gap-2 bg-[#7c3aed] hover:bg-[#6d28d9] disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold py-2 rounded-xl transition-all text-xs"
                >
                  <Play size={12} /> START SIA
                </button>
              )}
              {pairCount > 0 && !running && (
                <button onClick={onClearPairs}
                  className="px-3 py-2 bg-[#1a1a1a] hover:bg-[#222] text-[#555] hover:text-[#ff0000] rounded-xl transition-colors text-xs"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          )}

          {/* Warnings */}
          {!showApiSetup && (
            <div className="px-4 pb-3 space-y-1.5">
              {pairCount > MAX_PAIRS && (
                <div className="flex items-start gap-1.5 bg-[#ff000011] border border-[#ff000033] rounded-lg px-2.5 py-1.5">
                  <AlertTriangle size={10} className="text-[#ff0000] flex-shrink-0 mt-0.5" />
                  <p className="text-[#ff0000] text-[8px] leading-relaxed font-bold">
                    Max {MAX_PAIRS} pairs allowed. Remove {pairCount - MAX_PAIRS} pair{pairCount - MAX_PAIRS > 1 ? 's' : ''} to start.
                  </p>
                </div>
              )}
              <div className="flex items-start gap-1.5 bg-[#ff980011] border border-[#ff980022] rounded-lg px-2.5 py-1.5">
                <AlertTriangle size={10} className="text-[#ff9800] flex-shrink-0 mt-0.5" />
                <p className="text-[#ff9800] text-[8px] leading-relaxed">
                  {t.botWarningReal || 'This bot places real trades with real money. Use at your own risk. Start with small amounts to test.'}
                </p>
              </div>
            </div>
          )}

        </div>
      )}
    </>
  )
}
