import { useState, useEffect, useRef, useCallback } from 'react'
import { X, Play, Square, Trash2, ChevronDown, ChevronUp, Eye, EyeOff, Key, AlertTriangle, Check, Loader2, Bell, BellOff, Bot, Plus } from 'lucide-react'
import * as MetaAPI from '../services/metatrader'
import { calcSignals, calcVwap, calcEma200 } from '../services/signals'
import { T as Translations } from '../i18n'

const TF_MAP = { '1': '1m', '5': '5m', '15': '15m', '30': '30m' }
const TF_OPTIONS = [
  { value: '1', label: '1m' },
  { value: '5', label: '5m' },
  { value: '15', label: '15m' },
  { value: '30', label: '30m' },
]
const MAX_DCAS = 3
const MAX_PAIRS = 5

export default function EvaBot({ evaPairs, onAddPair, onRemovePair, onClearPairs, open, onToggleOpen, t: tProp }) {
  const t = tProp || Translations.en
  const [_open, _setOpen] = useState(false)
  const isOpen = open !== undefined ? open : _open
  const setOpen = onToggleOpen !== undefined
    ? (val) => { const next = typeof val === 'function' ? val(isOpen) : val; onToggleOpen(next) }
    : _setOpen
  const [running, setRunning] = useState(false)
  const [showApiSetup, setShowApiSetup] = useState(false)
  const [apiToken, setApiToken] = useState('')
  const [accountId, setAccountId] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState(null)
  const [verified, setVerified] = useState(false)
  const [balance, setBalance] = useState(null)
  const [logs, setLogs] = useState([])
  const [expanded, setExpanded] = useState(null)
  const [pairStates, setPairStates] = useState({})
  const [realizedPnl, setRealizedPnl] = useState(0)
  const [startBalance, setStartBalance] = useState(null)
  const leverage = 1  // MT handles leverage at account level — we use 1x for PnL calc (actual leverage is in MT)
  const intervalRef = useRef(null)
  const logsEndRef = useRef(null)
  const pairStatesRef = useRef(pairStates)
  pairStatesRef.current = pairStates
  const htfCacheRef = useRef({})

  // ── Manual pair add ──────────────────────────────────────────────────────
  const [newSymbol, setNewSymbol] = useState('')
  const [newTf, setNewTf] = useState('5')

  const hasKeys = !!(localStorage.getItem('metaapi_token') && localStorage.getItem('metaapi_account'))

  // ── Notifications ────────────────────────────────────────────────────────
  const [showNotifSetup, setShowNotifSetup] = useState(false)
  const [notifType, setNotifType] = useState(() => localStorage.getItem('eva_notif_type') || 'telegram')
  const [tgBotToken, setTgBotToken] = useState(() => localStorage.getItem('eva_notif_tg_token') || '')
  const [tgChatId, setTgChatId] = useState(() => localStorage.getItem('eva_notif_tg_chatid') || '')
  const [discordWebhook, setDiscordWebhook] = useState(() => localStorage.getItem('eva_notif_discord_webhook') || '')
  const [notifEnabled, setNotifEnabled] = useState(() => localStorage.getItem('eva_notif_enabled') === '1')
  const [notifSaving, setNotifSaving] = useState(false)
  const [notifTestStatus, setNotifTestStatus] = useState(null)

  const notifConfigured = notifEnabled && (
    (notifType === 'telegram' && tgBotToken && tgChatId) ||
    (notifType === 'discord' && discordWebhook)
  )

  const sendNotification = useCallback(async (message) => {
    if (!notifEnabled) return
    try {
      if (notifType === 'telegram' && tgBotToken && tgChatId) {
        await fetch(`https://api.telegram.org/bot${tgBotToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: tgChatId, text: `🤖 EVA\n${message}`, parse_mode: 'HTML' }),
        })
      } else if (notifType === 'discord' && discordWebhook) {
        await fetch(discordWebhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: `🤖 **EVA**\n${message}` }),
        })
      }
    } catch {}
  }, [notifEnabled, notifType, tgBotToken, tgChatId, discordWebhook])

  const handleSaveNotif = async (test = false) => {
    localStorage.setItem('eva_notif_type', notifType)
    localStorage.setItem('eva_notif_tg_token', tgBotToken)
    localStorage.setItem('eva_notif_tg_chatid', tgChatId)
    localStorage.setItem('eva_notif_discord_webhook', discordWebhook)
    localStorage.setItem('eva_notif_enabled', notifEnabled ? '1' : '0')
    if (test) {
      setNotifSaving(true)
      setNotifTestStatus(null)
      try {
        if (notifType === 'telegram' && tgBotToken && tgChatId) {
          const res = await fetch(`https://api.telegram.org/bot${tgBotToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: tgChatId, text: '🤖 EVA\nTest notification — connected successfully!', parse_mode: 'HTML' }),
          })
          const data = await res.json()
          setNotifTestStatus(data.ok ? 'ok' : 'error')
        } else if (notifType === 'discord' && discordWebhook) {
          const res = await fetch(discordWebhook, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: '🤖 **EVA**\nTest notification — connected successfully!' }),
          })
          setNotifTestStatus(res.ok ? 'ok' : 'error')
        }
      } catch { setNotifTestStatus('error') }
      setNotifSaving(false)
    } else {
      setShowNotifSetup(false)
    }
  }

  const balanceRef = useRef(balance)
  balanceRef.current = balance

  useEffect(() => { logsEndRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [logs])

  const addLog = useCallback((msg, type = 'info') => {
    const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    setLogs(prev => [...prev.slice(-99), { ts, msg, type }])
  }, [])

  // Fetch balance periodically when running
  useEffect(() => {
    if (!running || !hasKeys) return
    const fetchBal = async () => {
      try { setBalance(await MetaAPI.getWalletBalance()) } catch {}
    }
    fetchBal()
    const iv = setInterval(fetchBal, 30000)
    return () => clearInterval(iv)
  }, [running, hasKeys])

  // Handle API key save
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
      addLog(t.botConnected || 'Connected!', 'success')
      setTimeout(() => { setShowApiSetup(false); setVerified(false) }, 1000)
    } catch (e) {
      setVerifyError(e.message)
      localStorage.removeItem('metaapi_token')
      localStorage.removeItem('metaapi_account')
    } finally {
      setVerifying(false)
    }
  }

  // ── Bot execution loop ───────────────────────────────────────────────────
  const sleep = (ms) => new Promise(r => setTimeout(r, ms))

  const runBotCycle = useCallback(async () => {
    if (evaPairs.length === 0) return

    for (const pair of evaPairs) {
      const pairKey = `${pair.symbol}_${pair.tf}`
      try {
        const klines = await MetaAPI.getKlines(pair.symbol, pair.tf, 3000); await sleep(500)

        // HTF data: cache for 5 minutes
        const HTF_TTL = 5 * 60 * 1000
        const cached = htfCacheRef.current[pair.symbol]
        let htfVwaps, crossEmas
        if (cached && (Date.now() - cached.fetchedAt) < HTF_TTL) {
          htfVwaps = cached.htfVwaps
          crossEmas = cached.crossEmas
        } else {
          const k30m = await MetaAPI.getKlines(pair.symbol, '30', 200); await sleep(500)
          const k1h  = await MetaAPI.getKlines(pair.symbol, '60', 200); await sleep(500)
          const k3h  = await MetaAPI.getKlines(pair.symbol, '180', 200); await sleep(500)
          const k4h  = await MetaAPI.getKlines(pair.symbol, '240', 200); await sleep(500)
          const k8hRaw = await MetaAPI.getKlines(pair.symbol, '480', 200); await sleep(500)
          const k1d  = await MetaAPI.getKlines(pair.symbol, 'D', 200); await sleep(500)
          const k1m  = await MetaAPI.getKlines(pair.symbol, '1', 200); await sleep(500)
          const k5m  = await MetaAPI.getKlines(pair.symbol, '5', 200); await sleep(500)
          let k8h = k8hRaw
          if ((!k8hRaw || k8hRaw.length === 0) && k4h && k4h.length >= 2) {
            k8h = []
            for (let j = 0; j + 1 < k4h.length; j += 2) {
              const a = k4h[j], b = k4h[j + 1]
              k8h.push({
                time: a.time, open: a.open, close: b.close,
                high: Math.max(a.high, b.high), low: Math.min(a.low, b.low),
                volume: a.volume + b.volume,
              })
            }
          }
          htfVwaps = {
            v30: calcVwap(k30m), v60: calcVwap(k1h), v180: calcVwap(k3h),
            v240: calcVwap(k4h), v480: calcVwap(k8h), v1440: calcVwap(k1d),
          }
          crossEmas = { ema200_1m: calcEma200(k1m), ema200_5m: calcEma200(k5m) }
          htfCacheRef.current[pair.symbol] = { htfVwaps, crossEmas, fetchedAt: Date.now() }
        }

        const sigResult = calcSignals(klines, pair.tf, htfVwaps, crossEmas)
        if (!sigResult) continue

        const signals = sigResult.recentSignals ?? []
        if (signals.length === 0) continue

        const latestSig = signals[0]
        const prevState = pairStatesRef.current[pairKey] || {}
        const lastProcessedTime = prevState.lastProcessedTime || 0

        if (latestSig.time <= lastProcessedTime) {
          setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], price: sigResult.price } }))
          continue
        }

        const sym = pair.symbol
        const currentPos = prevState.position || null

        // Volume sizing: split balance across pairs, divide by (1 + MAX_DCAS)
        const walletBal = balanceRef.current?.availableBalance || balanceRef.current?.totalBalance
        if (!walletBal || walletBal < 1) {
          addLog(`${sym} Skipped — no available balance`, 'error')
          continue
        }
        const perCoin = walletBal / evaPairs.length
        const orderSize = perCoin / (1 + MAX_DCAS)

        let inst
        try { inst = await MetaAPI.getInstrumentInfo(sym) } catch { continue }

        const price = sigResult.price
        // For MT: volume is in lots. 1 standard lot = contractSize units of base currency.
        // orderSize is in account currency, so: lots = orderSize / (contractSize * price)
        const contractSize = inst.contractSize || 100000
        const rawLots = orderSize / (contractSize * price)
        const lots = Math.max(inst.minQty, Math.floor(rawLots / inst.qtyStep) * inst.qtyStep)
        const lotsStr = lots.toFixed(2)
        const lotsDecimals = 2

        if (latestSig.label === 'LONG' && latestSig.strength === 'strong') {
          if (currentPos === 'SHORT') {
            try {
              const pos = await MetaAPI.getPositions(sym)
              const shortPos = pos.find(p => p.side === 'Sell')
              if (shortPos) {
                await MetaAPI.closePosition(sym, 'Buy', shortPos.size.toString())
                const revEntry = prevState.entry || price
                const posQty = parseFloat(shortPos.size) || prevState.totalQty || 0
                const revPnlDollar = shortPos.unrealisedPnl || posQty * (revEntry - price)
                const revPnlPct = revEntry ? ((revEntry - price) / revEntry) * 100 : 0
                setRealizedPnl(prev => prev + revPnlDollar)
                addLog(`${sym} Closed SHORT @ ${price.toFixed(5)} | ${revPnlPct >= 0 ? '+' : ''}${revPnlPct.toFixed(2)}% | ${revPnlDollar >= 0 ? '+' : ''}$${revPnlDollar.toFixed(2)}`, 'trade')
                sendNotification(`🔄 SHORT closed (reversal)\n${sym} @ ${price.toFixed(5)} | PnL: ${revPnlDollar >= 0 ? '+' : ''}$${revPnlDollar.toFixed(2)}`)
              }
            } catch (e) { addLog(`${sym} Error closing SHORT: ${e.message}`, 'error') }
          }
          if (currentPos !== 'LONG') {
            try {
              await MetaAPI.placeOrder(sym, 'Buy', lotsStr)
              addLog(`${sym} LONG @ ${price.toFixed(5)} | ${lotsStr} lots`, 'long')
              sendNotification(`📈 LONG opened\n${sym} @ ${price.toFixed(5)} | ${lotsStr} lots`)
              setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], position: 'LONG', entry: price, totalQty: lots, adds: 1, lastProcessedTime: latestSig.time, price } }))
            } catch (e) { addLog(`${sym} Error opening LONG: ${e.message}`, 'error') }
          } else if (currentPos === 'LONG' && latestSig.price < (prevState.entry || Infinity)) {
            const adds = (prevState.adds || 1)
            if (adds < 1 + MAX_DCAS) {
              const dcaLots = Math.max(inst.minQty, Math.floor(rawLots / inst.qtyStep) * inst.qtyStep)
              const dcaLotsStr = dcaLots.toFixed(lotsDecimals)
              try {
                await MetaAPI.placeOrder(sym, 'Buy', dcaLotsStr)
                const newAdds = adds + 1
                const newEntry = ((prevState.entry || price) * adds + price) / newAdds
                const newTotalQty = (prevState.totalQty || 0) + dcaLots
                addLog(`${sym} DCA #${adds} LONG @ ${price.toFixed(5)} | ${dcaLotsStr} lots | avg ${newEntry.toFixed(5)}`, 'long')
                setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], entry: newEntry, totalQty: newTotalQty, adds: newAdds, lastProcessedTime: latestSig.time, price } }))
              } catch (e) { addLog(`${sym} DCA error: ${e.message}`, 'error') }
            } else {
              addLog(`${sym} DCA limit reached (${MAX_DCAS}), skipping`, 'info')
              setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], lastProcessedTime: latestSig.time, price } }))
            }
          } else {
            setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], lastProcessedTime: latestSig.time, price } }))
          }
        } else if (latestSig.label === 'SHORT' && latestSig.strength === 'strong') {
          if (currentPos === 'LONG') {
            try {
              const pos = await MetaAPI.getPositions(sym)
              const longPos = pos.find(p => p.side === 'Buy')
              if (longPos) {
                await MetaAPI.closePosition(sym, 'Sell', longPos.size.toString())
                const revEntry = prevState.entry || price
                const posQty = parseFloat(longPos.size) || prevState.totalQty || 0
                const revPnlDollar = longPos.unrealisedPnl || posQty * (price - revEntry)
                const revPnlPct = revEntry ? ((price - revEntry) / revEntry) * 100 : 0
                setRealizedPnl(prev => prev + revPnlDollar)
                addLog(`${sym} Closed LONG @ ${price.toFixed(5)} | ${revPnlPct >= 0 ? '+' : ''}${revPnlPct.toFixed(2)}% | ${revPnlDollar >= 0 ? '+' : ''}$${revPnlDollar.toFixed(2)}`, 'trade')
                sendNotification(`🔄 LONG closed (reversal)\n${sym} @ ${price.toFixed(5)} | PnL: ${revPnlDollar >= 0 ? '+' : ''}$${revPnlDollar.toFixed(2)}`)
              }
            } catch (e) { addLog(`${sym} Error closing LONG: ${e.message}`, 'error') }
          }
          if (currentPos !== 'SHORT') {
            try {
              await MetaAPI.placeOrder(sym, 'Sell', lotsStr)
              addLog(`${sym} SHORT @ ${price.toFixed(5)} | ${lotsStr} lots`, 'short')
              sendNotification(`📉 SHORT opened\n${sym} @ ${price.toFixed(5)} | ${lotsStr} lots`)
              setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], position: 'SHORT', entry: price, totalQty: lots, adds: 1, lastProcessedTime: latestSig.time, price } }))
            } catch (e) { addLog(`${sym} Error opening SHORT: ${e.message}`, 'error') }
          } else if (currentPos === 'SHORT' && latestSig.price > (prevState.entry || 0)) {
            const adds = (prevState.adds || 1)
            if (adds < 1 + MAX_DCAS) {
              const dcaLots = Math.max(inst.minQty, Math.floor(rawLots / inst.qtyStep) * inst.qtyStep)
              const dcaLotsStr = dcaLots.toFixed(lotsDecimals)
              try {
                await MetaAPI.placeOrder(sym, 'Sell', dcaLotsStr)
                const newAdds = adds + 1
                const newEntry = ((prevState.entry || price) * adds + price) / newAdds
                const newTotalQty = (prevState.totalQty || 0) + dcaLots
                addLog(`${sym} DCA #${adds} SHORT @ ${price.toFixed(5)} | ${dcaLotsStr} lots | avg ${newEntry.toFixed(5)}`, 'short')
                setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], entry: newEntry, totalQty: newTotalQty, adds: newAdds, lastProcessedTime: latestSig.time, price } }))
              } catch (e) { addLog(`${sym} DCA error: ${e.message}`, 'error') }
            } else {
              addLog(`${sym} DCA limit reached (${MAX_DCAS}), skipping`, 'info')
              setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], lastProcessedTime: latestSig.time, price } }))
            }
          } else {
            setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], lastProcessedTime: latestSig.time, price } }))
          }
        } else if (latestSig.label === 'TAKE PROFIT' && currentPos) {
          try {
            const pos = await MetaAPI.getPositions(sym)
            const activePos = pos.find(p => (currentPos === 'LONG' ? p.side === 'Buy' : p.side === 'Sell'))
            if (activePos) {
              const closeSide = currentPos === 'LONG' ? 'Sell' : 'Buy'
              await MetaAPI.closePosition(sym, closeSide, activePos.size.toString())
              const entry = prevState.entry || price
              const posQty = parseFloat(activePos.size) || prevState.totalQty || 0
              const pnlDollar = activePos.unrealisedPnl || (currentPos === 'LONG' ? posQty * (price - entry) : posQty * (entry - price))
              const pnlPct = currentPos === 'LONG' ? ((price - entry) / entry) * 100 : ((entry - price) / entry) * 100
              setRealizedPnl(prev => prev + pnlDollar)
              addLog(`${sym} TAKE PROFIT @ ${price.toFixed(5)} | ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}% | ${pnlDollar >= 0 ? '+' : ''}$${pnlDollar.toFixed(2)}`, pnlDollar >= 0 ? 'success' : 'error')
              sendNotification(`${pnlDollar >= 0 ? '✅' : '❌'} ${currentPos} closed (TAKE PROFIT)\n${sym} @ ${price.toFixed(5)} | PnL: ${pnlDollar >= 0 ? '+' : ''}$${pnlDollar.toFixed(2)}`)
            }
            setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], position: null, entry: null, adds: 0, lastProcessedTime: latestSig.time, price } }))
          } catch (e) { addLog(`${sym} Error closing position: ${e.message}`, 'error') }
        } else {
          setPairStates(prev => ({ ...prev, [pairKey]: { ...prev[pairKey], lastProcessedTime: latestSig.time, price } }))
        }
      } catch (e) {
        addLog(`${pair.symbol} scan error: ${e.message}`, 'error')
      }
      await sleep(2000)
    }
  }, [evaPairs, addLog, sendNotification])

  // Start/stop bot
  const handleStart = async () => {
    if (!hasKeys) { setShowApiSetup(true); return }
    try {
      await MetaAPI.verifyApiKeys()
      const bal = await MetaAPI.getWalletBalance()
      setBalance(bal)
      setStartBalance(bal.totalBalance)
    } catch (e) {
      addLog(`${t.botApiError || 'API error'}: ${e.message}`, 'error')
      setShowApiSetup(true)
      return
    }
    setRunning(true)
    addLog(t.evaStarted || 'EVA started', 'success')
    // Seed lastProcessedTime for all pairs so we don't act on stale signals
    // that existed before the bot was started — only trade NEW signals from now on
    addLog('Scanning current signals (waiting for new ones)...', 'info')
    try {
      const seedStates = {}
      for (const pair of evaPairs) {
        const pairKey = `${pair.symbol}_${pair.tf}`
        try {
          const klines = await MetaAPI.getKlines(pair.symbol, pair.tf, 200)
          const sigResult = calcSignals(klines, pair.tf, null, null)
          const latestTime = sigResult?.recentSignals?.[0]?.time ?? Date.now()
          seedStates[pairKey] = { lastProcessedTime: latestTime }
        } catch { /* skip */ }
      }
      setPairStates(prev => {
        const merged = { ...prev }
        for (const [k, v] of Object.entries(seedStates)) {
          merged[k] = { ...(prev[k] || {}), ...v }
        }
        return merged
      })
      for (const [k, v] of Object.entries(seedStates)) {
        pairStatesRef.current[k] = { ...(pairStatesRef.current[k] || {}), ...v }
      }
    } catch {}
    runBotCycle()
    intervalRef.current = setInterval(runBotCycle, 30000)
  }

  const handleStop = () => {
    setRunning(false)
    clearInterval(intervalRef.current)
    setRealizedPnl(0)
    setStartBalance(null)
    addLog(t.evaStopped || 'EVA stopped', 'info')
  }

  useEffect(() => () => clearInterval(intervalRef.current), [])

  const handleAddPair = () => {
    const sym = newSymbol.trim().toUpperCase()
    if (!sym) return
    onAddPair(sym, newTf, TF_MAP[newTf])
    setNewSymbol('')
  }

  const pairCount = evaPairs.length

  return (
    <>
      {isOpen && (
        <div className="fixed top-14 left-4 z-50 w-[380px] max-h-[calc(100vh-80px)] bg-[#0d0d0d] border border-[#222] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#1a1a1a]">
            <div className="flex items-center gap-2">
              <span className={`text-base leading-none ${running ? 'animate-pulse' : ''}`}>👩‍💼</span>
              <span className="text-white font-bold text-sm">{t.evaTitle || 'EVA'}</span>
              {running && <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-[#6366f122] text-[#818cf8] font-bold">{t.evaLive || 'LIVE'}</span>}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => { setShowNotifSetup(v => !v); setShowApiSetup(false) }}
                className={`p-1.5 rounded-lg border transition-colors ${notifConfigured ? 'border-[#818cf844] text-[#818cf8]' : 'border-[#222] text-[#555] hover:text-white hover:border-[#444]'}`}
                title="Notification settings"
              >
                {notifConfigured ? <Bell size={12} /> : <BellOff size={12} />}
              </button>
              <button onClick={() => { setShowApiSetup(v => !v); setShowNotifSetup(false) }} className="p-1.5 rounded-lg border border-[#222] text-[#555] hover:text-white hover:border-[#444] transition-colors">
                <Key size={12} />
              </button>
              <button onClick={() => setOpen(false)} className="p-1.5 rounded-lg border border-[#222] text-[#555] hover:text-white hover:border-[#444] transition-colors">
                <X size={12} />
              </button>
            </div>
          </div>

          {/* Notification Setup Panel */}
          {showNotifSetup && (
            <div className="p-4 border-b border-[#1a1a1a] bg-[#0a0a0a]">
              <div className="flex items-center gap-2 mb-3">
                <Bell size={14} className="text-[#818cf8]" />
                <span className="text-white font-bold text-xs">{t.botNotifTitle}</span>
              </div>
              <div className="flex items-center justify-between mb-3">
                <span className="text-[#888] text-[10px]">{t.botNotifEnable}</span>
                <button
                  onClick={() => setNotifEnabled(v => !v)}
                  className={`w-9 h-5 rounded-full transition-colors relative ${notifEnabled ? 'bg-[#818cf8]' : 'bg-[#222]'}`}
                >
                  <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${notifEnabled ? 'translate-x-4' : 'translate-x-0.5'}`} />
                </button>
              </div>
              <div className="flex gap-1.5 mb-3">
                {['telegram', 'discord'].map(type => (
                  <button
                    key={type}
                    onClick={() => setNotifType(type)}
                    className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold border transition-colors capitalize ${notifType === type ? 'border-[#818cf8] text-[#818cf8] bg-[#818cf811]' : 'border-[#222] text-[#555] hover:border-[#444] hover:text-[#888]'}`}
                  >
                    {type === 'telegram' ? 'Telegram' : 'Discord'}
                  </button>
                ))}
              </div>
              {notifType === 'telegram' ? (
                <div className="space-y-2 mb-3">
                  <div>
                    <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botNotifTgToken}</label>
                    <input type="text" value={tgBotToken} onChange={e => setTgBotToken(e.target.value)}
                      placeholder={t.botNotifTgTokenPlaceholder}
                      className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#818cf8] transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botNotifTgChatId}</label>
                    <input type="text" value={tgChatId} onChange={e => setTgChatId(e.target.value)}
                      placeholder={t.botNotifTgChatIdPlaceholder}
                      className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#818cf8] transition-colors"
                    />
                  </div>
                  <p className="text-[#333] text-[8px] leading-relaxed">{t.botNotifTgHelp}</p>
                </div>
              ) : (
                <div className="mb-3">
                  <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botNotifDiscordWebhook}</label>
                  <input type="text" value={discordWebhook} onChange={e => setDiscordWebhook(e.target.value)}
                    placeholder={t.botNotifDiscordPlaceholder}
                    className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#818cf8] transition-colors"
                  />
                  <p className="text-[#333] text-[8px] mt-1 leading-relaxed">{t.botNotifDiscordHelp}</p>
                </div>
              )}
              {notifTestStatus === 'ok' && (
                <div className="flex items-center gap-1.5 text-[#818cf8] text-[10px] mb-2 bg-[#818cf811] rounded-lg px-2.5 py-1.5">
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
                  className="flex-1 flex items-center justify-center gap-1.5 bg-[#818cf8] hover:bg-[#6366f1] text-white font-bold py-2 rounded-lg transition-colors text-xs"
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

          {/* API Key Setup */}
          {showApiSetup && (
            <div className="p-4 border-b border-[#1a1a1a] bg-[#0a0a0a]">
              <div className="flex items-center gap-2 mb-3">
                <Key size={14} className="text-[#818cf8]" />
                <span className="text-white font-bold text-xs">{t.evaConnectApi || 'Connect MetaApi'}</span>
              </div>

              <div className="bg-[#141414] border border-[#1a1a1a] rounded-xl p-3 mb-3 text-[10px] text-[#888] space-y-1.5">
                <p className="text-[#ccc] font-bold text-[11px] mb-1">{t.evaApiInstr1 || 'How to connect MetaTrader:'}</p>
                <p>1. {t.evaApiInstr2 || 'Sign up at'} <span className="text-white">metaapi.cloud</span></p>
                <p>2. {t.evaApiInstr3 || 'Connect your MT4/MT5 account in the dashboard'}</p>
                <p>3. {t.evaApiInstr4 || 'Copy your'} <span className="text-white">{t.evaApiToken || 'Auth Token'}</span> {t.evaApiInstr4b || 'from the token page'}</p>
                <p>4. {t.evaApiInstr5 || 'Copy the'} <span className="text-white">{t.evaApiAccId || 'Account ID'}</span> {t.evaApiInstr5b || 'from your provisioned account'}</p>
                <p className="text-[#818cf8] text-[9px]">{t.evaApiNote || 'Free tier: 1 account, limited API calls. Paid plans from ~$10/mo.'}</p>
              </div>

              <div className="space-y-2 mb-3">
                <div>
                  <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.evaTokenLabel || 'Auth Token'}</label>
                  <div className="relative">
                    <input type={showToken ? 'text' : 'password'} value={apiToken} onChange={e => setApiToken(e.target.value)}
                      placeholder={t.evaTokenPlaceholder || 'Paste your MetaApi auth token...'}
                      className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-[#818cf8] transition-colors pr-8"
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
                    className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-[#818cf8] transition-colors"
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
                  className="flex-1 flex items-center justify-center gap-1.5 bg-[#818cf8] hover:bg-[#6366f1] disabled:opacity-40 text-white font-bold py-2 rounded-lg transition-colors text-xs"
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

          {/* Balance + Settings */}
          {!showApiSetup && (
            <div className="px-4 py-2.5 border-b border-[#1a1a1a] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botExchange || 'Exchange'}</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#818cf822] text-[#818cf8] font-bold uppercase">MetaTrader</span>
              </div>
              {balance && (
                <div className="flex items-center justify-between">
                  <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botBalance || 'Balance'}</span>
                  <span className="text-white text-xs font-bold">${balance.totalBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              )}
              {(() => {
                const totalPnlDollar = Object.entries(pairStates).reduce((sum, [, state]) => {
                  if (!state.position || !state.entry || !state.price || !state.totalQty) return sum
                  const pnl = state.position === 'LONG'
                    ? state.totalQty * (state.price - state.entry)
                    : state.totalQty * (state.entry - state.price)
                  return sum + pnl
                }, 0)
                const hasOpen = Object.values(pairStates).some(s => s.position && s.entry && s.price)
                if (!hasOpen) return null
                return (
                  <div className="flex items-center justify-between">
                    <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botUnrealisedPnl || 'Unrealised PnL'}</span>
                    <span className="text-xs font-bold" style={{ color: totalPnlDollar >= 0 ? '#818cf8' : '#ff0000' }}>
                      {totalPnlDollar >= 0 ? '+' : ''}${totalPnlDollar.toFixed(2)}
                    </span>
                  </div>
                )
              })()}
              {running && (
                <div className="flex items-center justify-between">
                  <span className="text-[#444] text-[10px] uppercase tracking-wider">Realized PnL</span>
                  <span className="text-xs font-bold" style={{ color: realizedPnl > 0 ? '#818cf8' : realizedPnl < 0 ? '#ff0000' : '#555' }}>
                    {realizedPnl === 0 ? '—' : `${realizedPnl >= 0 ? '+' : ''}$${realizedPnl.toFixed(2)} (${startBalance ? `${realizedPnl >= 0 ? '+' : ''}${((realizedPnl / startBalance) * 100).toFixed(2)}%` : '—'})`}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botPerCoin || 'Per Coin'}</span>
                <span className="text-[#888] text-[10px]">{pairCount > 0 ? `${Math.round(100 / pairCount)}%` : '—'} {t.botOfBalance || 'of balance'}</span>
              </div>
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
                  className="flex-1 bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-1.5 text-white text-[10px] outline-none focus:border-[#818cf8] transition-colors placeholder-[#444]"
                />
                <select
                  value={newTf}
                  onChange={e => setNewTf(e.target.value)}
                  className="bg-[#0d0d0d] border border-[#222] rounded-lg px-2 py-1.5 text-white text-[10px] outline-none focus:border-[#818cf8] transition-colors"
                >
                  {TF_OPTIONS.map(o => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                <button
                  onClick={handleAddPair}
                  disabled={!newSymbol.trim()}
                  className="px-2 py-1.5 bg-[#818cf8] hover:bg-[#6366f1] disabled:opacity-30 text-white rounded-lg transition-colors"
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>
          )}

          {/* Active pairs */}
          {!showApiSetup && (
            <div className="flex-1 overflow-y-auto">
              {evaPairs.length === 0 ? (
                <div className="p-6 text-center">
                  <Bot size={24} className="text-[#222] mx-auto mb-2" />
                  <p className="text-[#444] text-xs mb-1">{t.evaNooPairs || 'No trading pairs added'}</p>
                  <p className="text-[#333] text-[10px]">{t.evaNoPairsDesc || 'Type a MetaTrader symbol above (e.g. EURUSD, XAUUSD) and click + to add.'}</p>
                </div>
              ) : (
                <div className="divide-y divide-[#111]">
                  {evaPairs.map(pair => {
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
                    const pnlColor = pnlDollar === null ? '#555' : pnlDollar >= 0 ? '#818cf8' : '#ff0000'
                    return (
                      <div key={pairKey} className="px-3 py-2">
                        <div className="flex items-center justify-between">
                          <button onClick={() => setExpanded(isExpanded ? null : pairKey)} className="flex items-center gap-2 flex-1 text-left min-w-0">
                            <span className="text-white text-xs font-bold">{pair.symbol}</span>
                            <span className="text-[#555] text-[9px]">{TF_MAP[pair.tf]}</span>
                            {state.position && (
                              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${state.position === 'LONG' ? 'bg-[#818cf822] text-[#818cf8]' : 'bg-[#ff000022] text-[#ff0000]'}`}>
                                {state.position}
                              </span>
                            )}
                          </button>
                          {pnlDollar !== null && (
                            <span className="text-[10px] font-bold mr-2 flex-shrink-0" style={{ color: pnlColor }}>
                              {pnlDollar >= 0 ? '+' : ''}${pnlDollar.toFixed(2)} <span className="text-[8px] font-normal opacity-60">({pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(1)}%)</span>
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
                            <p>Entry: {state.entry ? `${state.entry.toFixed(5)}` : '—'} {state.adds > 1 ? <span className="text-[#818cf8]">x{state.adds}</span> : ''}</p>
                            <p>Price: {state.price ? `${state.price.toFixed(5)}` : '—'}</p>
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

          {/* Logs */}
          {!showApiSetup && logs.length > 0 && (
            <div className="border-t border-[#1a1a1a] max-h-32 overflow-y-auto bg-[#080808]">
              <div className="px-3 py-1.5 flex items-center justify-between sticky top-0 bg-[#080808] z-10">
                <span className="text-[#333] text-[8px] uppercase tracking-wider font-bold">{t.botActivityLog || 'Activity Log'}</span>
                <button onClick={() => setLogs([])} className="text-[#333] hover:text-[#888] text-[8px] transition-colors">{t.botClear || 'Clear'}</button>
              </div>
              <div className="px-3 pb-2 space-y-0.5">
                {logs.map((log, i) => (
                  <div key={i} className="flex gap-2 text-[9px]">
                    <span className="text-[#333] flex-shrink-0">{log.ts}</span>
                    <span className={
                      log.type === 'error' ? 'text-[#ff0000]' :
                      log.type === 'success' ? 'text-[#818cf8]' :
                      log.type === 'long' ? 'text-[#818cf8]' :
                      log.type === 'short' ? 'text-[#ff0000]' :
                      log.type === 'trade' ? 'text-[#f59e0b]' :
                      'text-[#555]'
                    }>{log.msg}</span>
                  </div>
                ))}
                <div ref={logsEndRef} />
              </div>
            </div>
          )}

          {/* Controls */}
          {!showApiSetup && (
            <div className="px-4 py-3 border-t border-[#1a1a1a] flex gap-2">
              {!running ? (
                <button onClick={handleStart} disabled={evaPairs.length === 0 || pairCount > MAX_PAIRS}
                  className="flex-1 flex items-center justify-center gap-1.5 bg-[#818cf8] hover:bg-[#6366f1] disabled:opacity-30 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-xl transition-colors text-xs"
                >
                  <Play size={13} /> {t.botStartBot || 'Start Bot'}
                </button>
              ) : (
                <button onClick={handleStop}
                  className="flex-1 flex items-center justify-center gap-1.5 bg-[#ff0000] hover:bg-[#cc0000] text-white font-bold py-2.5 rounded-xl transition-colors text-xs"
                >
                  <Square size={13} /> {t.botStopBot || 'Stop Bot'}
                </button>
              )}
              {evaPairs.length > 0 && !running && (
                <button onClick={onClearPairs}
                  className="px-3 py-2.5 bg-[#1a1a1a] hover:bg-[#222] text-[#555] hover:text-[#ff0000] rounded-xl transition-colors text-xs"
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
