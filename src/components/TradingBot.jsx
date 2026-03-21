import { useState, useEffect, useRef, useCallback } from 'react'
import { X, Play, Square, Trash2, ChevronDown, ChevronUp, Eye, EyeOff, Key, AlertTriangle, Check, Loader2, Bell, BellOff, Bot } from 'lucide-react'
import * as BybitAPI from '../services/bybit'
import * as OkxAPI from '../services/okx'
import * as BinanceAPI from '../services/binance'
import { calcSignals, calcVwap, calcEma200, calcKiteTrend } from '../services/signals'
import { T as Translations } from '../i18n'

const TF_MAP = { '1': '1m', '3': '3m', '5': '5m', '15': '15m', '30': '30m' }
const MAX_DCAS = 3
const BYBIT_MAX_PAIRS = 2
const DEFAULT_MAX_PAIRS = 5

const EXCHANGE_APIS = { bybit: BybitAPI, okx: OkxAPI, binance: BinanceAPI }
const EXCHANGE_LABELS = { bybit: 'Bybit', okx: 'OKX', binance: 'Binance' }
const EXCHANGE_MAX_PAIRS = { bybit: BYBIT_MAX_PAIRS, okx: DEFAULT_MAX_PAIRS, binance: DEFAULT_MAX_PAIRS }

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
  }
}

export default function TradingBot({ botPairsByExchange, onRemovePair, onClearPairs, open, onToggleOpen, activeTab: activeTabProp, onTabChange, t: tProp }) {
  const t = tProp || Translations.en

  // ── Open/close state ───────────────────────────────────────────────────────
  const [_open, _setOpen] = useState(false)
  const isOpen = open !== undefined ? open : _open
  const setOpen = onToggleOpen !== undefined
    ? (val) => { const next = typeof val === 'function' ? val(isOpen) : val; onToggleOpen(next) }
    : _setOpen

  // ── Active tab — controlled from outside if activeTabProp/onTabChange are provided ──
  const [_activeTab, _setActiveTab] = useState('bybit')
  const activeTab = activeTabProp !== undefined ? activeTabProp : _activeTab
  const setActiveTab = onTabChange !== undefined ? onTabChange : _setActiveTab

  // ── Per-exchange state (flat object, updated immutably) ────────────────────
  const [excState, setExcState] = useState(() => makeInitialExcState())

  // ── Per-exchange refs (intervals, pairStates, htfCache) ───────────────────
  const intervalsRef = useRef({ bybit: null, okx: null, binance: null })
  const pairStatesRefs = useRef({ bybit: {}, okx: {}, binance: {} })
  const htfCacheRefs = useRef({ bybit: {}, okx: {}, binance: {} })
  const balanceRefs = useRef({ bybit: null, okx: null, binance: null })
  const logsEndRef = useRef(null)
  const exitSettingsRef = useRef({ useStaticExits, stopLossPct, takeProfitPct })
  useEffect(() => { exitSettingsRef.current = { useStaticExits, stopLossPct, takeProfitPct } }, [useStaticExits, stopLossPct, takeProfitPct])

  // ── SL/TP settings ────────────────────────────────────────────────────────
  const [useStaticExits, setUseStaticExits] = useState(() => localStorage.getItem('sia_static_exits') === '1')
  const [stopLossPct, setStopLossPct] = useState(() => parseFloat(localStorage.getItem('sia_sl_pct') || '2'))
  const [takeProfitPct, setTakeProfitPct] = useState(() => parseFloat(localStorage.getItem('sia_tp_pct') || '4'))
  const [showExitSettings, setShowExitSettings] = useState(false)

  const saveExitSettings = (sl, tp, useStatic) => {
    localStorage.setItem('sia_sl_pct', sl)
    localStorage.setItem('sia_tp_pct', tp)
    localStorage.setItem('sia_static_exits', useStatic ? '1' : '0')
  }

  // ── API Setup UI state ─────────────────────────────────────────────────────
  const [showApiSetup, setShowApiSetup] = useState(false)
  const [apiSetupExchange, setApiSetupExchange] = useState('bybit') // which exchange is being configured
  const [apiKey, setApiKey] = useState('')
  const [apiSecret, setApiSecret] = useState('')
  const [okxPassphrase, setOkxPassphrase] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [showSec, setShowSec] = useState(false)
  const [showPass, setShowPass] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState(null)
  const [verified, setVerified] = useState(false)

  // ── Notifications ──────────────────────────────────────────────────────────
  const [showNotifSetup, setShowNotifSetup] = useState(false)
  const [notifType, setNotifType] = useState(() => localStorage.getItem('notif_type') || 'telegram')
  const [tgBotToken, setTgBotToken] = useState(() => localStorage.getItem('notif_tg_token') || '')
  const [tgChatId, setTgChatId] = useState(() => localStorage.getItem('notif_tg_chatid') || '')
  const [discordWebhook, setDiscordWebhook] = useState(() => localStorage.getItem('notif_discord_webhook') || '')
  const [notifEnabled, setNotifEnabled] = useState(() => localStorage.getItem('notif_enabled') === '1')
  const [notifSaving, setNotifSaving] = useState(false)
  const [notifTestStatus, setNotifTestStatus] = useState(null)

  const notifConfigured = notifEnabled && (
    (notifType === 'telegram' && tgBotToken && tgChatId) ||
    (notifType === 'discord' && discordWebhook)
  )

  // ── Derived helpers ────────────────────────────────────────────────────────
  const hasKeysForExchange = (ex) => {
    if (ex === 'okx') return !!(localStorage.getItem('okx_key') && localStorage.getItem('okx_secret') && localStorage.getItem('okx_passphrase'))
    if (ex === 'binance') return !!(localStorage.getItem('bnb_key') && localStorage.getItem('bnb_secret'))
    return !!(localStorage.getItem('bybit_key') && localStorage.getItem('bybit_secret'))
  }

  const botPairs = (botPairsByExchange || {})[activeTab] || []
  const pairCount = botPairs.length
  const MAX_PAIRS = EXCHANGE_MAX_PAIRS[activeTab]
  const leverage = 10

  // Keep balanceRefs in sync so bot cycles can read latest balance without stale closures
  useEffect(() => { balanceRefs.current.bybit = excState.bybit.balance }, [excState.bybit.balance])
  useEffect(() => { balanceRefs.current.okx = excState.okx.balance }, [excState.okx.balance])
  useEffect(() => { balanceRefs.current.binance = excState.binance.balance }, [excState.binance.balance])

  // Keep pairStatesRefs in sync
  useEffect(() => { pairStatesRefs.current.bybit = excState.bybit.pairStates }, [excState.bybit.pairStates])
  useEffect(() => { pairStatesRefs.current.okx = excState.okx.pairStates }, [excState.okx.pairStates])
  useEffect(() => { pairStatesRefs.current.binance = excState.binance.pairStates }, [excState.binance.pairStates])

  // Auto-scroll logs for active tab
  useEffect(() => { logsEndRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [excState.bybit.logs, excState.okx.logs, excState.binance.logs, activeTab])

  // ── Per-exchange balance polling ───────────────────────────────────────────
  useEffect(() => {
    const intervals = {}
    for (const ex of ['bybit', 'okx', 'binance']) {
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

  // ── Cleanup intervals on unmount ───────────────────────────────────────────
  useEffect(() => () => {
    for (const iv of Object.values(intervalsRef.current)) clearInterval(iv)
  }, [])

  // ── addLog per exchange ────────────────────────────────────────────────────
  const addLog = useCallback((ex, msg, type = 'info') => {
    const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    setExcState(prev => ({
      ...prev,
      [ex]: { ...prev[ex], logs: [...prev[ex].logs.slice(-99), { ts, msg, type }] }
    }))
  }, [])

  // ── setPairState per exchange ──────────────────────────────────────────────
  const updatePairState = useCallback((ex, pairKey, updater) => {
    setExcState(prev => {
      const oldPs = prev[ex].pairStates
      const newPs = { ...oldPs, [pairKey]: typeof updater === 'function' ? updater(oldPs[pairKey] || {}) : updater }
      pairStatesRefs.current[ex] = newPs
      return { ...prev, [ex]: { ...prev[ex], pairStates: newPs } }
    })
  }, [])

  // ── Notifications ──────────────────────────────────────────────────────────
  const sendNotification = useCallback(async (message) => {
    if (!notifEnabled) return
    try {
      if (notifType === 'telegram' && tgBotToken && tgChatId) {
        await fetch(`https://api.telegram.org/bot${tgBotToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: tgChatId, text: `🤖 SIA\n${message}`, parse_mode: 'HTML' }),
        })
      } else if (notifType === 'discord' && discordWebhook) {
        await fetch(discordWebhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: `🤖 **SIA**\n${message}` }),
        })
      }
    } catch {}
  }, [notifEnabled, notifType, tgBotToken, tgChatId, discordWebhook])

  const handleSaveNotif = async (test = false) => {
    localStorage.setItem('notif_type', notifType)
    localStorage.setItem('notif_tg_token', tgBotToken)
    localStorage.setItem('notif_tg_chatid', tgChatId)
    localStorage.setItem('notif_discord_webhook', discordWebhook)
    localStorage.setItem('notif_enabled', notifEnabled ? '1' : '0')
    if (test) {
      setNotifSaving(true)
      setNotifTestStatus(null)
      try {
        if (notifType === 'telegram' && tgBotToken && tgChatId) {
          const res = await fetch(`https://api.telegram.org/bot${tgBotToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: tgChatId, text: '🤖 SIA\nTest notification — connected successfully!', parse_mode: 'HTML' }),
          })
          const data = await res.json()
          setNotifTestStatus(data.ok ? 'ok' : 'error')
        } else if (notifType === 'discord' && discordWebhook) {
          const res = await fetch(discordWebhook, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: '🤖 **SIA**\nTest notification — connected successfully!' }),
          })
          setNotifTestStatus(res.ok ? 'ok' : 'error')
        }
      } catch { setNotifTestStatus('error') }
      setNotifSaving(false)
    } else {
      setShowNotifSetup(false)
    }
  }

  // ── API key save ───────────────────────────────────────────────────────────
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
      addLog(apiSetupExchange, t.botConnected, 'success')
      setTimeout(() => { setShowApiSetup(false); setVerified(false) }, 1000)
    } catch (e) {
      setVerifyError(e.message)
      if (apiSetupExchange === 'okx') {
        localStorage.removeItem('okx_key'); localStorage.removeItem('okx_secret'); localStorage.removeItem('okx_passphrase')
      } else if (apiSetupExchange === 'binance') {
        localStorage.removeItem('bnb_key'); localStorage.removeItem('bnb_secret')
      } else {
        localStorage.removeItem('bybit_key'); localStorage.removeItem('bybit_secret')
      }
    } finally {
      setVerifying(false)
    }
  }

  // ── Bot execution loop (per exchange) ──────────────────────────────────────
  const sleep = (ms) => new Promise(r => setTimeout(r, ms))

  const makeRunBotCycle = useCallback((ex) => {
    return async () => {
      const pairs = (botPairsByExchange || {})[ex] || []
      if (pairs.length === 0) return
      const API = EXCHANGE_APIS[ex]

      for (const pair of pairs) {
        const pairKey = `${pair.symbol}_${pair.tf}`
        try {
          const { useStaticExits: useStatic, stopLossPct: slPct, takeProfitPct: tpPct } = exitSettingsRef.current

          // ── Fetch HTF candles for Kite VWAP strategy (3h/4h/8h/Daily) ─────────
          const HTF_TTL = 5 * 60 * 1000
          const cached = htfCacheRefs.current[ex][pair.symbol]
          let k3h, k4h, k8h, k12h
          if (cached && (Date.now() - cached.fetchedAt) < HTF_TTL) {
            k3h = cached.k3h; k4h = cached.k4h; k8h = cached.k8h; k12h = cached.k12h
          } else {
            k4h  = await API.getKlines(pair.symbol, '240', 200); await sleep(500)
            k12h = await API.getKlines(pair.symbol, '720', 200); await sleep(500)

            if (ex === 'binance') {
              // Binance has no 3h — synthesize from 1h
              const k1h = await API.getKlines(pair.symbol, '60', 200); await sleep(500)
              k3h = []
              for (let j = 0; j + 2 < k1h.length; j += 3) {
                const a = k1h[j], b = k1h[j + 1], c = k1h[j + 2]
                k3h.push({
                  time: a.time, open: a.open, close: c.close,
                  high: Math.max(a.high, b.high, c.high),
                  low: Math.min(a.low, b.low, c.low),
                  volume: a.volume + b.volume + c.volume,
                })
              }
              // Binance has no 8h — synthesize from 4h
              k8h = []
              for (let j = 0; j + 1 < k4h.length; j += 2) {
                const a = k4h[j], b = k4h[j + 1]
                k8h.push({
                  time: a.time, open: a.open, close: b.close,
                  high: Math.max(a.high, b.high),
                  low: Math.min(a.low, b.low),
                  volume: a.volume + b.volume,
                })
              }
            } else {
              k3h = await API.getKlines(pair.symbol, '180', 200); await sleep(500)
              k8h = await API.getKlines(pair.symbol, '480', 200); await sleep(500)
            }

            htfCacheRefs.current[ex][pair.symbol] = { k3h, k4h, k8h, k12h, fetchedAt: Date.now() }
          }

          // ── Kite VWAP trend — same as calcKiteVwapTrades backtest ─────────────
          const kiteTrend = calcKiteTrend(k3h, k4h, k8h, k12h)
          const prevState = pairStatesRefs.current[ex][pairKey] || {}
          const prevKiteColor = prevState.kiteColor ?? null  // true = bull, false = bear, null = neutral

          // Detect flip: Kite was not bullish → now bullish = LONG entry
          //              Kite was not bearish → now bearish = SHORT entry
          const kiteFlipBull = kiteTrend.bullish && prevKiteColor !== true
          const kiteFlipBear = kiteTrend.bearish && prevKiteColor !== false

          // Always update kite color state
          const newKiteColor = kiteTrend.bullish ? true : kiteTrend.bearish ? false : prevKiteColor
          updatePairState(ex, pairKey, ps => ({ ...ps, kiteColor: newKiteColor }))

          // ── Fetch current price for SL/TP monitoring ─────────────────────────
          const ticker = await API.getKlines(pair.symbol, '1', 2)
          const currentPrice = ticker && ticker.length > 0 ? ticker[ticker.length - 1].close : null
          if (currentPrice) updatePairState(ex, pairKey, ps => ({ ...ps, price: currentPrice }))

          // ── Static SL/TP monitoring ───────────────────────────────────────────
          if (useStatic && currentPrice && prevState.position && prevState.entry) {
            const entryP = prevState.entry
            const pos = prevState.position
            const slPrice = pos === 'LONG' ? entryP * (1 - slPct / 100) : entryP * (1 + slPct / 100)
            const tpPrice = pos === 'LONG' ? entryP * (1 + tpPct / 100) : entryP * (1 - tpPct / 100)
            const hitSL = pos === 'LONG' ? currentPrice <= slPrice : currentPrice >= slPrice
            const hitTP = pos === 'LONG' ? currentPrice >= tpPrice : currentPrice <= tpPrice

            if (hitSL || hitTP) {
              const reason = hitTP ? 'TP' : 'SL'
              const side = pos === 'LONG' ? 'Sell' : 'Buy'
              try {
                const positions = await API.getPositions(pair.symbol)
                const openPos = positions.find(p => p.side === (pos === 'LONG' ? 'Buy' : 'Sell'))
                if (openPos) {
                  await API.closePosition(pair.symbol, side, openPos.size.toString())
                  const posQty = parseFloat(openPos.size) || prevState.totalQty || 0
                  const pnlDollar = pos === 'LONG' ? posQty * (currentPrice - entryP) : posQty * (entryP - currentPrice)
                  const pnlPct = ((currentPrice - entryP) / entryP) * 100 * leverage * (pos === 'LONG' ? 1 : -1)
                  setExcState(prev => ({ ...prev, [ex]: { ...prev[ex], realizedPnl: prev[ex].realizedPnl + pnlDollar } }))
                  addLog(ex, `${pair.symbol} ${reason} hit — closed ${pos} @ $${currentPrice.toFixed(2)} | ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}% | ${pnlDollar >= 0 ? '+' : ''}${pnlDollar.toFixed(4)}`, hitTP ? 'trade' : 'error')
                  sendNotification(`${hitTP ? '💸' : '🛑'} ${reason} hit\n${pair.symbol} ${pos} closed @ $${currentPrice.toFixed(2)} | ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}% | PnL: ${pnlDollar >= 0 ? '+' : ''}${pnlDollar.toFixed(4)}`)
                  updatePairState(ex, pairKey, ps => ({ ...ps, position: null, entry: null, totalQty: null, adds: 0, slPrice: null, tpPrice: null }))
                }
              } catch (e) { addLog(ex, `${pair.symbol} Error closing on ${reason}: ${e.message}`, 'error') }
              continue
            }
          }

          // No flip = no action
          if (!kiteFlipBull && !kiteFlipBear) {
            continue
          }

          const sym = pair.symbol
          const lev = leverage
          const currentPos = prevState.position || null

          const excBalance = balanceRefs.current[ex]
          const walletBal = excBalance?.availableBalance || excBalance?.totalBalance
          if (!walletBal || walletBal < 1) {
            addLog(ex, `${sym} Skipped — no available balance`, 'error')
            continue
          }

          const allPairs = (botPairsByExchange || {})[ex] || []
          const perCoin = walletBal / allPairs.length

          let inst
          try { inst = await API.getInstrumentInfo(sym) } catch { continue }

          const price = k30m && k30m.length > 0 ? k30m[k30m.length - 1].close : 0
          const rawQty = (perCoin * lev) / price
          const qty = Math.max(inst.minQty, Math.floor(rawQty / inst.qtyStep) * inst.qtyStep)
          const qtyDecimals = String(inst.qtyStep).split('.')[1]?.length || 0
          const qtyStr = qty.toFixed(qtyDecimals)

          // ── Kite flipped BULLISH → close SHORT if any, open LONG ──────────────
          if (kiteFlipBull) {
            if (currentPos === 'SHORT') {
              try {
                const pos = await API.getPositions(sym)
                const shortPos = pos.find(p => p.side === 'Sell')
                if (shortPos) {
                  await API.closePosition(sym, 'Buy', shortPos.size.toString())
                  const revEntry = prevState.entry || price
                  const posQty = parseFloat(shortPos.size) || prevState.totalQty || 0
                  const revPnlDollar = posQty * (revEntry - price)
                  const revPnlPct = revEntry ? ((revEntry - price) / revEntry) * 100 * lev : 0
                  setExcState(prev => ({ ...prev, [ex]: { ...prev[ex], realizedPnl: prev[ex].realizedPnl + revPnlDollar } }))
                  addLog(ex, `${sym} Closed SHORT @ $${price.toFixed(2)} | ${revPnlPct >= 0 ? '+' : ''}${revPnlPct.toFixed(2)}% | ${revPnlDollar >= 0 ? '+' : ''}${revPnlDollar.toFixed(4)}`, 'trade')
                  sendNotification(`🔄 SHORT closed (Kite flip)\n${sym} @ $${price.toFixed(2)} | ${revPnlPct >= 0 ? '+' : ''}${revPnlPct.toFixed(2)}% | PnL: ${revPnlDollar >= 0 ? '+' : ''}${revPnlDollar.toFixed(4)}`)
                }
              } catch (e) { addLog(ex, `${sym} Error closing SHORT: ${e.message}`, 'error') }
            }
            if (currentPos !== 'LONG') {
              try {
                await API.setLeverage(sym, lev)
                await API.placeOrder(sym, 'Buy', qtyStr)
                const slP = useStatic ? price * (1 - slPct / 100) : null
                const tpP = useStatic ? price * (1 + tpPct / 100) : null
                addLog(ex, `${sym} LONG @ $${price.toFixed(2)} | ${qtyStr} qty | ${lev}x${useStatic ? ` | SL $${slP.toFixed(2)} TP $${tpP.toFixed(2)}` : ''}`, 'long')
                sendNotification(`📈 LONG opened (Kite VWAP)\n${sym} @ $${price.toFixed(2)} | ${qtyStr} qty | ${lev}x${useStatic ? `\nSL: $${slP.toFixed(2)} | TP: $${tpP.toFixed(2)}` : ''}`)
                updatePairState(ex, pairKey, ps => ({ ...ps, position: 'LONG', entry: price, totalQty: qty, adds: 1, price, slPrice: slP, tpPrice: tpP }))
              } catch (e) { addLog(ex, `${sym} Error opening LONG: ${e.message}`, 'error') }
            }
          }

          // ── Kite flipped BEARISH → close LONG if any, open SHORT ──────────────
          if (kiteFlipBear) {
            if (currentPos === 'LONG') {
              try {
                const pos = await API.getPositions(sym)
                const longPos = pos.find(p => p.side === 'Buy')
                if (longPos) {
                  await API.closePosition(sym, 'Sell', longPos.size.toString())
                  const revEntry = prevState.entry || price
                  const posQty = parseFloat(longPos.size) || prevState.totalQty || 0
                  const revPnlDollar = posQty * (price - revEntry)
                  const revPnlPct = revEntry ? ((price - revEntry) / revEntry) * 100 * lev : 0
                  setExcState(prev => ({ ...prev, [ex]: { ...prev[ex], realizedPnl: prev[ex].realizedPnl + revPnlDollar } }))
                  addLog(ex, `${sym} Closed LONG @ $${price.toFixed(2)} | ${revPnlPct >= 0 ? '+' : ''}${revPnlPct.toFixed(2)}% | ${revPnlDollar >= 0 ? '+' : ''}${revPnlDollar.toFixed(4)}`, 'trade')
                  sendNotification(`🔄 LONG closed (Kite flip)\n${sym} @ $${price.toFixed(2)} | ${revPnlPct >= 0 ? '+' : ''}${revPnlPct.toFixed(2)}% | PnL: ${revPnlDollar >= 0 ? '+' : ''}${revPnlDollar.toFixed(4)}`)
                }
              } catch (e) { addLog(ex, `${sym} Error closing LONG: ${e.message}`, 'error') }
            }
            if (currentPos !== 'SHORT') {
              try {
                await API.setLeverage(sym, lev)
                await API.placeOrder(sym, 'Sell', qtyStr)
                const slP = useStatic ? price * (1 + slPct / 100) : null
                const tpP = useStatic ? price * (1 - tpPct / 100) : null
                addLog(ex, `${sym} SHORT @ $${price.toFixed(2)} | ${qtyStr} qty | ${lev}x${useStatic ? ` | SL $${slP.toFixed(2)} TP $${tpP.toFixed(2)}` : ''}`, 'short')
                sendNotification(`📉 SHORT opened (Kite VWAP)\n${sym} @ $${price.toFixed(2)} | ${qtyStr} qty | ${lev}x${useStatic ? `\nSL: $${slP.toFixed(2)} | TP: $${tpP.toFixed(2)}` : ''}`)
                updatePairState(ex, pairKey, ps => ({ ...ps, position: 'SHORT', entry: price, totalQty: qty, adds: 1, price, slPrice: slP, tpPrice: tpP }))
              } catch (e) { addLog(ex, `${sym} Error opening SHORT: ${e.message}`, 'error') }
            }
          }
        } catch (e) {
          addLog(ex, `${pair.symbol} scan error: ${e.message}`, 'error')
        }
        await sleep(2000)
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [botPairsByExchange, addLog, sendNotification, updatePairState])

  // ── Start/stop per exchange ────────────────────────────────────────────────
  const handleStart = async (ex) => {
    if (!hasKeysForExchange(ex)) { setApiSetupExchange(ex); setShowApiSetup(true); return }
    const API = EXCHANGE_APIS[ex]
    try {
      await API.verifyApiKeys()
      const bal = await API.getWalletBalance()
      setExcState(prev => ({ ...prev, [ex]: { ...prev[ex], balance: bal, startBalance: bal.totalBalance } }))
      balanceRefs.current[ex] = bal
    } catch (e) {
      addLog(ex, `${t.botApiError}: ${e.message}`, 'error')
      setApiSetupExchange(ex)
      setShowApiSetup(true)
      return
    }
    setExcState(prev => ({ ...prev, [ex]: { ...prev[ex], running: true } }))
    addLog(ex, t.botStarted, 'success')
    addLog(ex, 'Scanning current signals (waiting for new ones)...', 'info')

    // Seed Kite VWAP color state so bot doesn't immediately trade on start
    const pairs = (botPairsByExchange || {})[ex] || []
    try {
      const seedStates = {}
      for (const pair of pairs) {
        const pairKey = `${pair.symbol}_${pair.tf}`
        try {
          const k4h  = await API.getKlines(pair.symbol, '240', 200)
          const k12h = await API.getKlines(pair.symbol, '720', 200)
          let k3h, k8h
          if (ex === 'binance') {
            const k1h = await API.getKlines(pair.symbol, '60', 200)
            k3h = []
            for (let j = 0; j + 2 < k1h.length; j += 3) {
              const a = k1h[j], b = k1h[j + 1], c = k1h[j + 2]
              k3h.push({ time: a.time, open: a.open, close: c.close, high: Math.max(a.high, b.high, c.high), low: Math.min(a.low, b.low, c.low), volume: a.volume + b.volume + c.volume })
            }
            k8h = []
            for (let j = 0; j + 1 < k4h.length; j += 2) {
              const a = k4h[j], b = k4h[j + 1]
              k8h.push({ time: a.time, open: a.open, close: b.close, high: Math.max(a.high, b.high), low: Math.min(a.low, b.low), volume: a.volume + b.volume })
            }
          } else {
            k3h = await API.getKlines(pair.symbol, '180', 200)
            k8h = await API.getKlines(pair.symbol, '480', 200)
          }
          const trend = calcKiteTrend(k3h, k4h, k8h, k12h)
          const kiteColor = trend.bullish ? true : trend.bearish ? false : null
          seedStates[pairKey] = { kiteColor }
          addLog(ex, `${pair.symbol} Kite seed: ${kiteColor === true ? 'BULL' : kiteColor === false ? 'BEAR' : 'NEUTRAL'}`, 'info')
        } catch { /* skip */ }
      }
      setExcState(prev => {
        const oldPs = prev[ex].pairStates
        const merged = { ...oldPs }
        for (const [k, v] of Object.entries(seedStates)) {
          merged[k] = { ...(oldPs[k] || {}), ...v }
        }
        pairStatesRefs.current[ex] = merged
        return { ...prev, [ex]: { ...prev[ex], pairStates: merged } }
      })
      for (const [k, v] of Object.entries(seedStates)) {
        pairStatesRefs.current[ex][k] = { ...(pairStatesRefs.current[ex][k] || {}), ...v }
      }
    } catch {}

    const cycle = makeRunBotCycle(ex)
    cycle()
    intervalsRef.current[ex] = setInterval(cycle, 30000)
  }

  const handleStop = (ex) => {
    clearInterval(intervalsRef.current[ex])
    intervalsRef.current[ex] = null
    setExcState(prev => ({
      ...prev,
      [ex]: { ...prev[ex], running: false, realizedPnl: 0, startBalance: null }
    }))
    addLog(ex, t.botStopped, 'info')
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

  // ── Derived display values for active tab ─────────────────────────────────
  const activeExcState = excState[activeTab]
  const activePairStates = activeExcState.pairStates
  const activeLogs = activeExcState.logs
  const activeRunning = activeExcState.running
  const activeBalance = activeExcState.balance
  const activeRealizedPnl = activeExcState.realizedPnl
  const activeStartBalance = activeExcState.startBalance

  const anyRunning = excState.bybit.running || excState.okx.running || excState.binance.running

  const [expanded, setExpanded] = useState(null)

  const totalUnrealizedPnl = Object.entries(activePairStates).reduce((sum, [, state]) => {
    if (!state.position || !state.entry || !state.price || !state.totalQty) return sum
    const pnl = state.position === 'LONG'
      ? state.totalQty * (state.price - state.entry)
      : state.totalQty * (state.entry - state.price)
    return sum + pnl
  }, 0)
  const hasOpenPositions = Object.values(activePairStates).some(s => s.position && s.entry && s.price)

  return (
    <>
      {isOpen && (
        <div className="fixed top-14 right-4 z-50 w-[380px] max-h-[calc(100vh-80px)] bg-[#0d0d0d] border border-[#222] rounded-2xl shadow-2xl flex flex-col overflow-hidden">

          {/* ── Header ── */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#1a1a1a]">
            <div className="flex items-center gap-2">
              <span className={`text-base leading-none ${anyRunning ? 'animate-pulse' : ''}`}>👩</span>
              <span className="text-white font-bold text-sm">{t.botTitle}</span>
              {anyRunning && <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-[#05a70a22] text-[#05a70a] font-bold">{t.botLive}</span>}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => { setShowNotifSetup(v => !v); setShowApiSetup(false) }}
                className={`p-1.5 rounded-lg border transition-colors ${notifConfigured ? 'border-[#05a70a44] text-[#05a70a]' : 'border-[#222] text-[#555] hover:text-white hover:border-[#444]'}`}
                title="Notification settings"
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

          {/* ── Exchange Tab Bar ── */}
          <div className="flex border-b border-[#1a1a1a]">
            {['bybit', 'okx', 'binance'].map(ex => (
              <button
                key={ex}
                onClick={() => { setActiveTab(ex); setExpanded(null) }}
                className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-[10px] font-bold uppercase transition-colors border-b-2 ${
                  activeTab === ex
                    ? 'border-[#f59e0b] text-[#f59e0b]'
                    : 'border-transparent text-[#444] hover:text-[#888]'
                }`}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                  style={{ backgroundColor: excState[ex].running ? 'var(--green)' : '#333' }}
                />
                {EXCHANGE_LABELS[ex]}
              </button>
            ))}
          </div>

          {/* ── Notification Setup Panel ── */}
          {showNotifSetup && (
            <div className="p-4 border-b border-[#1a1a1a] bg-[#0a0a0a]">
              <div className="flex items-center gap-2 mb-3">
                <Bell size={14} className="text-[#05a70a]" />
                <span className="text-white font-bold text-xs">{t.botNotifTitle}</span>
              </div>
              <div className="flex items-center justify-between mb-3">
                <span className="text-[#888] text-[10px]">{t.botNotifEnable}</span>
                <button
                  onClick={() => setNotifEnabled(v => !v)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-colors ${notifEnabled ? 'border-[#05a70a] text-[#05a70a] bg-[#05a70a11]' : 'border-[#333] text-[#555] hover:border-[#444] hover:text-[#888]'}`}
                >
                  {notifEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
              <div className="flex gap-1.5 mb-3">
                {['telegram', 'discord'].map(type => (
                  <button
                    key={type}
                    onClick={() => setNotifType(type)}
                    className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold border transition-colors capitalize ${notifType === type ? 'border-[#05a70a] text-[#05a70a] bg-[#05a70a11]' : 'border-[#222] text-[#555] hover:border-[#444] hover:text-[#888]'}`}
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
                      className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#05a70a] transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botNotifTgChatId}</label>
                    <input type="text" value={tgChatId} onChange={e => setTgChatId(e.target.value)}
                      placeholder={t.botNotifTgChatIdPlaceholder}
                      className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#05a70a] transition-colors"
                    />
                  </div>
                  <p className="text-[#333] text-[8px] leading-relaxed">{t.botNotifTgHelp}</p>
                </div>
              ) : (
                <div className="mb-3">
                  <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botNotifDiscordWebhook}</label>
                  <input type="text" value={discordWebhook} onChange={e => setDiscordWebhook(e.target.value)}
                    placeholder={t.botNotifDiscordPlaceholder}
                    className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-[10px] outline-none focus:border-[#05a70a] transition-colors"
                  />
                  <p className="text-[#333] text-[8px] mt-1 leading-relaxed">{t.botNotifDiscordHelp}</p>
                </div>
              )}
              {notifTestStatus === 'ok' && (
                <div className="flex items-center gap-1.5 text-[#05a70a] text-[10px] mb-2 bg-[#05a70a11] rounded-lg px-2.5 py-1.5">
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
                  className="flex-1 flex items-center justify-center gap-1.5 bg-[#05a70a] hover:bg-[#06c40c] text-white font-bold py-2 rounded-lg transition-colors text-xs"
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

          {/* ── API Key Setup ── */}
          {showApiSetup && (
            <div className="p-4 border-b border-[#1a1a1a] bg-[#0a0a0a]">
              <div className="flex items-center gap-2 mb-3">
                <Key size={14} className="text-[#f59e0b]" />
                <span className="text-white font-bold text-xs">Connect API</span>
              </div>
              {/* Exchange selector within API setup */}
              <div className="flex gap-1.5 mb-3">
                {['bybit', 'okx', 'binance'].map(ex => (
                  <button
                    key={ex}
                    onClick={() => { setApiSetupExchange(ex); setApiKey(''); setApiSecret(''); setOkxPassphrase(''); setVerifyError(null) }}
                    className={`flex-1 py-1.5 rounded-lg text-[10px] font-bold border transition-colors uppercase ${apiSetupExchange === ex ? 'border-[#f59e0b] text-[#f59e0b] bg-[#f59e0b11]' : 'border-[#222] text-[#555] hover:border-[#444] hover:text-[#888]'}`}
                  >
                    {ex === 'bybit' ? 'Bybit' : ex === 'okx' ? 'OKX' : <span>Binance <span className="text-[8px] opacity-70 normal-case">(Rec.)</span></span>}
                  </button>
                ))}
              </div>
              {/* Instructions */}
              <div className="bg-[#141414] border border-[#1a1a1a] rounded-xl p-3 mb-3 text-[10px] text-[#888] space-y-1.5">
                {apiSetupExchange === 'bybit' ? (
                  <>
                    <p className="text-[#ccc] font-bold text-[11px] mb-1">{t.botApiInstr1}</p>
                    <p>1. {t.botApiInstr2} <span className="text-white">Bybit.com</span> {t.botApiInstr2b} <span className="text-white">{t.botApiInstr2c}</span> &gt; <span className="text-white">{t.botApiInstr2d}</span></p>
                    <p>2. {t.botApiInstr3} <span className="text-white">{t.botApiInstr3b}</span> &gt; {t.botApiInstr3c} <span className="text-white">{t.botApiInstr3d}</span></p>
                    <p>3. {t.botApiInstr4}</p>
                    <p>4. {t.botApiInstr5}</p>
                    <div className="pl-3 space-y-0.5">
                      <p className="text-[#05a70a]">{t.botApiPerm1}</p>
                      <p className="text-[#05a70a]">{t.botApiPerm2}</p>
                      <p className="text-[#05a70a]">{t.botApiPerm3}</p>
                    </div>
                    <p>5. <span className="text-[#f59e0b]">{t.botApiInstr6}</span> {t.botApiInstr6b}</p>
                    <p>6. {t.botApiInstr7}</p>
                    <p>7. {t.botApiInstr8} <span className="text-white">{t.botApiInstr8b}</span> {t.botApiInstr8c} <span className="text-white">{t.botApiInstr8d}</span></p>
                  </>
                ) : apiSetupExchange === 'binance' ? (
                  <>
                    <p className="text-[#ccc] font-bold text-[11px] mb-1">{t.botBnbApiInstr1 || 'How to create your Binance API Key:'}</p>
                    <p>1. {t.botBnbApiInstr2 || 'Log in to'} <span className="text-white">Binance.com</span> → <span className="text-white">{t.botBnbApiInstr2b || 'Profile'}</span> → <span className="text-white">API Management</span></p>
                    <p>2. {t.botBnbApiInstr3 || 'Click'} <span className="text-white">{t.botBnbApiInstr3b || 'Create API'}</span> → {t.botBnbApiInstr3c || 'choose'} <span className="text-white">System generated</span></p>
                    <p>3. {t.botBnbApiInstr4 || 'Edit permissions and enable:'}</p>
                    <div className="pl-3 space-y-0.5">
                      <p className="text-[#05a70a]">{t.botBnbApiPerm1 || 'Enable Reading'}</p>
                      <p className="text-[#05a70a]">{t.botBnbApiPerm2 || 'Enable Futures'}</p>
                    </div>
                    <p>4. <span className="text-[#f59e0b]">{t.botBnbApiInstr5 || 'Restrict access to trusted IPs'}</span> {t.botBnbApiInstr5b || '(recommended)'}</p>
                    <p>5. {t.botBnbApiInstr6 || 'Copy your API Key and Secret Key below'}</p>
                    <p className="text-[#f59e0b] text-[9px]">{t.botBnbApiNote || 'Note: Secret is shown once — save it immediately.'}</p>
                  </>
                ) : (
                  <>
                    <p className="text-[#ccc] font-bold text-[11px] mb-1">{t.botOkxApiInstr1 || 'How to get OKX API keys'}</p>
                    <p>1. {t.botOkxApiInstr2 || 'Go to'} <span className="text-white">OKX.com</span> → <span className="text-white">Profile</span> → <span className="text-white">API</span></p>
                    <p>2. {t.botOkxApiInstr3 || 'Click'} <span className="text-white">{t.botOkxApiInstr3b || 'Create API Key'}</span></p>
                    <p>3. {t.botOkxApiInstr4 || 'Set a passphrase (you\'ll need it below)'}</p>
                    <p>4. {t.botOkxApiInstr5 || 'Enable permissions:'}</p>
                    <div className="pl-3 space-y-0.5">
                      <p className="text-[#05a70a]">{t.botApiPerm1 || 'Read'}</p>
                      <p className="text-[#05a70a]">{t.botApiPerm2 || 'Trade'}</p>
                    </div>
                    <p>5. <span className="text-[#f59e0b]">{t.botApiInstr6 || 'IP whitelist'}</span> {t.botOkxApiInstr6 || '(optional but recommended)'}</p>
                    <p>6. {t.botOkxApiInstr7 || 'Paste API Key, Secret, and Passphrase below'}</p>
                  </>
                )}
              </div>
              <div className="space-y-2 mb-3">
                <div>
                  <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botApiKeyLabel}</label>
                  <div className="relative">
                    <input type={showKey ? 'text' : 'password'} value={apiKey} onChange={e => setApiKey(e.target.value)}
                      placeholder={t.botApiKeyPlaceholder}
                      className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-[#f59e0b] transition-colors pr-8"
                    />
                    <button onClick={() => setShowKey(v => !v)} className="absolute right-2 top-2 text-[#444] hover:text-white">
                      {showKey ? <EyeOff size={12} /> : <Eye size={12} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botSecretLabel}</label>
                  <div className="relative">
                    <input type={showSec ? 'text' : 'password'} value={apiSecret} onChange={e => setApiSecret(e.target.value)}
                      placeholder={t.botSecretPlaceholder}
                      className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-[#f59e0b] transition-colors pr-8"
                    />
                    <button onClick={() => setShowSec(v => !v)} className="absolute right-2 top-2 text-[#444] hover:text-white">
                      {showSec ? <EyeOff size={12} /> : <Eye size={12} />}
                    </button>
                  </div>
                </div>
                {apiSetupExchange === 'okx' && (
                  <div>
                    <label className="block text-[#555] text-[9px] mb-1 uppercase tracking-wider">{t.botOkxPassLabel || 'Passphrase'}</label>
                    <div className="relative">
                      <input type={showPass ? 'text' : 'password'} value={okxPassphrase} onChange={e => setOkxPassphrase(e.target.value)}
                        placeholder={t.botOkxPassPlaceholder || 'Your OKX API passphrase'}
                        className="w-full bg-[#0d0d0d] border border-[#222] rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-[#f59e0b] transition-colors pr-8"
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
                  className="flex-1 flex items-center justify-center gap-1.5 bg-[#f59e0b] hover:bg-[#d97706] disabled:opacity-40 text-black font-bold py-2 rounded-lg transition-colors text-xs"
                >
                  {verifying ? <Loader2 size={12} className="animate-spin" /> : verified ? <Check size={12} /> : <Key size={12} />}
                  {verifying ? t.botVerifying : verified ? t.botConnected : t.botConnectVerify}
                </button>
                <button onClick={() => setShowApiSetup(false)}
                  className="px-3 py-2 bg-[#1a1a1a] hover:bg-[#222] text-[#888] rounded-lg transition-colors text-xs"
                >
                  {t.botCancel}
                </button>
              </div>
              <p className="text-[#333] text-[8px] mt-2 text-center">
                {apiSetupExchange === 'okx' ? (t.botKeysNoteOkx || t.botKeysNote) : apiSetupExchange === 'binance' ? (t.botKeysNoteBnb || t.botKeysNote) : t.botKeysNote}
              </p>
            </div>
          )}

          {/* ── Balance + Stats (active tab) ── */}
          {!showApiSetup && (
            <div className="px-4 py-2.5 border-b border-[#1a1a1a] space-y-1.5">
              {activeBalance && (
                <div className="flex items-center justify-between">
                  <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botBalance}</span>
                  <span className="text-white text-xs font-bold">${activeBalance.totalBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              )}
              {hasOpenPositions && (
                <div className="flex items-center justify-between">
                  <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botUnrealisedPnl}</span>
                  <span className="text-xs font-bold" style={{ color: totalUnrealizedPnl >= 0 ? 'var(--green)' : 'var(--red)' }}>
                    {totalUnrealizedPnl >= 0 ? '+' : ''}{totalUnrealizedPnl.toFixed(4)}
                  </span>
                </div>
              )}
              {activeRunning && (
                <div className="flex items-center justify-between">
                  <span className="text-[#444] text-[10px] uppercase tracking-wider">Realized PnL</span>
                  <span className="text-xs font-bold" style={{ color: activeRealizedPnl > 0 ? 'var(--green)' : activeRealizedPnl < 0 ? 'var(--red)' : '#555' }}>
                    {activeRealizedPnl === 0 ? '—' : `${activeRealizedPnl >= 0 ? '+' : ''}${activeRealizedPnl.toFixed(4)} (${activeStartBalance ? `${activeRealizedPnl >= 0 ? '+' : ''}${((activeRealizedPnl / activeStartBalance) * 100).toFixed(2)}%` : '—'})`}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botLeverage}</span>
                <span className="text-white text-xs font-bold">10x</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#444] text-[10px] uppercase tracking-wider">Exit Mode</span>
                <button
                  onClick={() => setShowExitSettings(v => !v)}
                  className={`text-[9px] font-bold px-2 py-0.5 rounded border transition-colors ${useStaticExits ? 'border-[#f59e0b44] text-[#f59e0b] bg-[#f59e0b11]' : 'border-[#333] text-[#555]'}`}
                >
                  {useStaticExits ? `SL ${stopLossPct}% / TP ${takeProfitPct}%` : 'Flip on signal'} ⚙
                </button>
              </div>
              {showExitSettings && (
                <div className="bg-[#0a0a0a] border border-[#1a1a1a] rounded-xl p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[#888] text-[10px]">Use Static SL/TP</span>
                    <button
                      onClick={() => { const v = !useStaticExits; setUseStaticExits(v); saveExitSettings(stopLossPct, takeProfitPct, v) }}
                      className={`px-2.5 py-0.5 rounded-lg text-[10px] font-bold border transition-colors ${useStaticExits ? 'border-[#f59e0b] text-[#f59e0b] bg-[#f59e0b11]' : 'border-[#333] text-[#555] hover:border-[#444]'}`}
                    >
                      {useStaticExits ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  {useStaticExits && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <p className="text-[#333] text-[8px] uppercase mb-1">Stop Loss %</p>
                        <input
                          type="number" min="0.1" max="10" step="0.1"
                          value={stopLossPct}
                          onChange={e => { const v = parseFloat(e.target.value) || 2; setStopLossPct(v); saveExitSettings(v, takeProfitPct, useStaticExits) }}
                          className="w-full bg-[#0d0d0d] border border-[#ff000033] focus:border-[#ff000066] text-[#ff4444] text-[10px] font-bold rounded-md px-2 py-1 outline-none"
                        />
                      </div>
                      <div>
                        <p className="text-[#333] text-[8px] uppercase mb-1">Take Profit %</p>
                        <input
                          type="number" min="0.1" max="50" step="0.1"
                          value={takeProfitPct}
                          onChange={e => { const v = parseFloat(e.target.value) || 4; setTakeProfitPct(v); saveExitSettings(stopLossPct, v, useStaticExits) }}
                          className="w-full bg-[#0d0d0d] border border-[#05a70a33] focus:border-[#05a70a66] text-[#05a70a] text-[10px] font-bold rounded-md px-2 py-1 outline-none"
                        />
                      </div>
                    </div>
                  )}
                  {!useStaticExits && (
                    <p className="text-[#333] text-[9px]">Positions close when Kite VWAP flips to the opposite direction.</p>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botPerCoin}</span>
                <span className="text-[#888] text-[10px]">{pairCount > 0 ? `${Math.round(100 / pairCount)}%` : '—'} {t.botOfBalance}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#444] text-[10px] uppercase tracking-wider">{t.botOrderSize}</span>
                <span className="text-[#888] text-[10px]">{t.botOrderSizeValue(25, MAX_DCAS)}</span>
              </div>
              <p className="text-[#333] text-[8px] leading-relaxed">{t.botBalanceDesc(pairCount || 0, MAX_PAIRS, MAX_DCAS)}</p>
            </div>
          )}

          {/* ── Active pairs for current tab ── */}
          {!showApiSetup && (
            <div className="flex-1 overflow-y-auto">
              {botPairs.length === 0 ? (
                <div className="p-6 text-center">
                  <Bot size={24} className="text-[#222] mx-auto mb-2" />
                  <p className="text-[#444] text-xs mb-1">{t.botNoPairs}</p>
                  <p className="text-[#333] text-[10px]">{t.botNoPairsInstr} <span className="text-[#f59e0b]">{t.botNoPairsDesc}</span> {t.botNoPairsInstr2}</p>
                </div>
              ) : (
                <div className="divide-y divide-[#111]">
                  {botPairs.map(pair => {
                    const pairKey = `${pair.symbol}_${pair.tf}`
                    const state = activePairStates[pairKey] || {}
                    const isExpanded = expanded === pairKey
                    const pnlDollar = (state.position && state.entry && state.price && state.totalQty)
                      ? (state.position === 'LONG'
                          ? state.totalQty * (state.price - state.entry)
                          : state.totalQty * (state.entry - state.price))
                      : null
                    const pnlPct = (state.position && state.entry && state.price)
                      ? (state.position === 'LONG'
                          ? ((state.price - state.entry) / state.entry) * 100 * leverage
                          : ((state.entry - state.price) / state.entry) * 100 * leverage)
                      : null
                    const pnlColor = pnlDollar === null ? '#555' : pnlDollar >= 0 ? '#05a70a' : '#ff0000'
                    return (
                      <div key={pairKey} className="px-3 py-2">
                        <div className="flex items-center justify-between">
                          <button onClick={() => setExpanded(isExpanded ? null : pairKey)} className="flex items-center gap-2 flex-1 text-left min-w-0">
                            <span className="text-white text-xs font-bold">{pair.symbol.replace('USDT', '')}</span>
                            <span className="text-[#555] text-[9px]">{TF_MAP[pair.tf]}</span>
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
                            <p>Entry: {state.entry ? `$${state.entry.toFixed(2)}` : '—'} {state.adds > 1 ? <span className="text-[#f59e0b]">x{state.adds}</span> : ''}</p>
                            <p>Price: {state.price ? `$${state.price.toFixed(2)}` : '—'}</p>
                            {state.slPrice && <p>SL: <span className="text-[#ff4444]">${state.slPrice.toFixed(2)}</span> &nbsp; TP: <span className="text-[#05a70a]">${state.tpPrice?.toFixed(2)}</span></p>}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── Logs (active tab) ── */}
          {!showApiSetup && activeLogs.length > 0 && (
            <div className="border-t border-[#1a1a1a] max-h-32 overflow-y-auto bg-[#080808]">
              <div className="px-3 py-1.5 flex items-center justify-between sticky top-0 bg-[#080808] z-10">
                <span className="text-[#333] text-[8px] uppercase tracking-wider font-bold">{t.botActivityLog}</span>
                <button
                  onClick={() => setExcState(prev => ({ ...prev, [activeTab]: { ...prev[activeTab], logs: [] } }))}
                  className="text-[#333] hover:text-[#888] text-[8px] transition-colors"
                >
                  {t.botClear}
                </button>
              </div>
              <div className="px-3 pb-2 space-y-0.5">
                {activeLogs.map((log, i) => (
                  <div key={i} className="flex gap-2 text-[9px]">
                    <span className="text-[#333] flex-shrink-0">{log.ts}</span>
                    <span className={
                      log.type === 'error' ? 'text-[#ff0000]' :
                      log.type === 'success' ? 'text-[#05a70a]' :
                      log.type === 'long' ? 'text-[#05a70a]' :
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

          {/* ── Controls (start/stop for active tab) ── */}
          {!showApiSetup && (
            <div className="px-4 py-3 border-t border-[#1a1a1a] flex gap-2">
              {!activeRunning ? (
                <button
                  onClick={() => handleStart(activeTab)}
                  disabled={botPairs.length === 0 || pairCount > MAX_PAIRS}
                  className="flex-1 flex items-center justify-center gap-1.5 bg-[#05a70a] hover:bg-[#06c40c] disabled:opacity-30 disabled:cursor-not-allowed text-white font-bold py-2.5 rounded-xl transition-colors text-xs"
                >
                  <Play size={13} /> {t.botStartBot}
                </button>
              ) : (
                <button
                  onClick={() => handleStop(activeTab)}
                  className="flex-1 flex items-center justify-center gap-1.5 bg-[#ff0000] hover:bg-[#cc0000] text-white font-bold py-2.5 rounded-xl transition-colors text-xs"
                >
                  <Square size={13} /> {t.botStopBot}
                </button>
              )}
              {botPairs.length > 0 && !activeRunning && (
                <button
                  onClick={() => onClearPairs(activeTab)}
                  className="px-3 py-2.5 bg-[#1a1a1a] hover:bg-[#222] text-[#555] hover:text-[#ff0000] rounded-xl transition-colors text-xs"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          )}

          {/* ── Warnings ── */}
          {!showApiSetup && (
            <div className="px-4 pb-3 space-y-1.5">
              {pairCount > MAX_PAIRS && (
                <div className="flex items-start gap-1.5 bg-[#ff000011] border border-[#ff000033] rounded-lg px-2.5 py-1.5">
                  <AlertTriangle size={10} className="text-[#ff0000] flex-shrink-0 mt-0.5" />
                  <p className="text-[#ff0000] text-[8px] leading-relaxed font-bold">
                    {t.botMaxPairsWarning(MAX_PAIRS, pairCount - MAX_PAIRS)}
                  </p>
                </div>
              )}
              <div className="flex items-start gap-1.5 bg-[#ff980011] border border-[#ff980022] rounded-lg px-2.5 py-1.5">
                <AlertTriangle size={10} className="text-[#ff9800] flex-shrink-0 mt-0.5" />
                <p className="text-[#ff9800] text-[8px] leading-relaxed">
                  {t.botWarningReal}
                </p>
              </div>
            </div>
          )}

        </div>
      )}
    </>
  )
}
