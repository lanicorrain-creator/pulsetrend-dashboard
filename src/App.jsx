import { useState, useEffect, useCallback, useRef, Component } from 'react'
import { RefreshCw, WifiOff, Key, Plus, X, Volume2, VolumeX, Sun, Moon, Bell, Megaphone, Trash2 } from 'lucide-react'
import ApiKeyModal from './components/ApiKeyModal'
import CoinCard from './components/CoinCard'
import SentimentBar from './components/SentimentBar'
import SearchPanel from './components/SearchPanel'
import MtSiaBot from './components/MtSiaBot'
import TrendBot from './components/TrendBot'
import EvaBot from './components/EvaBot'
import HitRunBot from './components/HitRunBot'
import BetaGate, { checkBetaAccess } from './components/BetaGate'
import { ChevronDown } from 'lucide-react'
import { getTopCoins, getTopCoinsByVolume, getBiggestGainers, getBiggestLosers, getKlines, searchFutures, getTicker } from './services/bybit'
import * as TD from './services/twelvedata'
import { getBatchKlines as tdGetBatchKlines } from './services/twelvedata'
import { calcSignals, calcVwap, calcEma200, calcRocketRegime, calcTrendDuration, calcPriceActionDuration } from './services/signals'
import { T } from './i18n'

const TF_BASE = '5'   // 5m — main signals on cards
const TF_HTF  = '60'  // 1h — structure reference

class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error } }
  render() {
    if (this.state.error) {
      return (
        <div style={{ background: 'var(--bg-app)', minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem' }}>
          <div style={{ background: '#1a0000', border: '1px solid #ff000044', borderRadius: '12px', padding: '2rem', maxWidth: '600px', width: '100%' }}>
            <p style={{ color: '#ff4444', fontWeight: 'bold', marginBottom: '1rem', fontFamily: 'monospace' }}>Runtime Error — click anywhere caused a crash:</p>
            <pre style={{ color: '#ff8888', fontSize: '12px', whiteSpace: 'pre-wrap', fontFamily: 'monospace', marginBottom: '1rem' }}>{this.state.error?.message}</pre>
            <pre style={{ color: 'var(--text-dim)', fontSize: '10px', whiteSpace: 'pre-wrap', fontFamily: 'monospace', maxHeight: '200px', overflow: 'auto' }}>{this.state.error?.stack}</pre>
            <button onClick={() => this.setState({ error: null })} style={{ marginTop: '1rem', background: 'var(--bg-inner)', border: '1px solid var(--border-xhi)', color: 'var(--text-main)', padding: '0.5rem 1rem', borderRadius: '8px', cursor: 'pointer' }}>Retry</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

export default function App() {
  const [betaUnlocked, setBetaUnlocked] = useState(() => checkBetaAccess())

  if (!betaUnlocked) {
    return <BetaGate onAccessGranted={() => setBetaUnlocked(true)} />
  }

  return <ErrorBoundary><Dashboard /></ErrorBoundary>
}

function Dashboard() {
  const [showModal,  setShowModal]  = useState(false)
  const [coinData,   setCoinData]   = useState([])
  const [loading,    setLoading]    = useState(false)
  const [lastUpdate, setLastUpdate] = useState(null)
  const [error,      setError]      = useState(null)
  const [connected,  setConnected]  = useState(false)
  const [sortMode,   setSortMode]   = useState('marketcap') // 'marketcap' | 'volume' | 'gainers' | 'losers' | 'watchlist'
  const [dropOpen,   setDropOpen]   = useState(false)
  const [showRiskInfo, setShowRiskInfo] = useState(false)
  const [showEasterEgg, setShowEasterEgg] = useState(false)
  const [btcRocketState, setBtcRocketState] = useState(0)
  const [watchlist, setWatchlist] = useState(() => {
    try { return JSON.parse(localStorage.getItem('watchlist') || '[]') } catch { return [] }
  })
  const [watchlistData, setWatchlistData] = useState([])
  const [watchlistLoading, setWatchlistLoading] = useState(false)
  const [watchInput, setWatchInput] = useState('')
  const [watchSearch, setWatchSearch] = useState([])
  const [watchSearchOpen, setWatchSearchOpen] = useState(false)
  const [watchSort, setWatchSort] = useState('default') // 'default' | 'score' | 'change' | 'name'
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem('sound_alerts') !== 'off')

  // ── Lanicor Announcements ──────────────────────────────────────────────────
  const LANICOR_URL = 'http://178.104.16.12:3005'
  const [lanicorOpen, setLanicorOpen] = useState(false)
  const [lanicorAnnouncements, setLanicorAnnouncements] = useState([])
  const [lanicorUnread, setLanicorUnread] = useState(0)
  const lanicorPollRef = useRef(null)

  const fetchLanicor = useCallback(async () => {
    try {
      const res = await fetch(`${LANICOR_URL}/announcements`)
      if (!res.ok) return
      const data = await res.json()
      const items = data.announcements || []
      setLanicorAnnouncements(items)
      const lastSeen = parseInt(localStorage.getItem('lanicor_last_seen') || '0')
      const newItems = items.filter(a => a.ts > lastSeen)
      if (newItems.length > 0) {
        setLanicorUnread(newItems.length)
        setLanicorOpen(true)  // auto-open when new message arrives
      }
    } catch {}
  }, [])

  useEffect(() => {
    fetchLanicor()
    lanicorPollRef.current = setInterval(fetchLanicor, 60000)
    return () => clearInterval(lanicorPollRef.current)
  }, [fetchLanicor])

  const handleOpenLanicor = () => {
    setLanicorOpen(v => !v)
    if (!lanicorOpen) {
      setLanicorUnread(0)
      localStorage.setItem('lanicor_last_seen', Date.now().toString())
    }
  }

  // ── Lanicor Admin ──────────────────────────────────────────────────────────
  const [lanicorAdmin, setLanicorAdmin] = useState(() => localStorage.getItem('lanicor_admin_pw') || '')
  const [lanicorAdminInput, setLanicorAdminInput] = useState('')
  const [lanicorShowAdmin, setLanicorShowAdmin] = useState(false)
  const [lanicorMsg, setLanicorMsg] = useState('')
  const [lanicorType, setLanicorType] = useState('info')
  const [lanicorSending, setLanicorSending] = useState(false)

  const handleLanicorLogin = () => {
    const pw = lanicorAdminInput.trim()
    if (!pw) return
    localStorage.setItem('lanicor_admin_pw', pw)
    setLanicorAdmin(pw)
    setLanicorAdminInput('')
  }

  const handleLanicorLogout = () => {
    localStorage.removeItem('lanicor_admin_pw')
    setLanicorAdmin('')
    setLanicorShowAdmin(false)
  }

  const handleLanicorSend = async () => {
    const text = lanicorMsg.trim()
    if (!text || !lanicorAdmin) return
    setLanicorSending(true)
    try {
      const res = await fetch(`${LANICOR_URL}/announcements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${lanicorAdmin}` },
        body: JSON.stringify({ text, type: lanicorType }),
      })
      const data = await res.json()
      if (data.ok) {
        setLanicorMsg('')
        fetchLanicor()
      }
    } catch {}
    setLanicorSending(false)
  }

  const handleLanicorDelete = async (id) => {
    if (!lanicorAdmin) return
    try {
      await fetch(`${LANICOR_URL}/announcements/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${lanicorAdmin}` },
      })
      fetchLanicor()
    } catch {}
  }
  const [trendBotPairsByExchange, setTrendBotPairsByExchange] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('trend_bot_pairs_by_exchange') || 'null')
      if (stored && (stored.bybit || stored.okx || stored.binance)) return stored
      return { bybit: [], okx: [], binance: [] }
    } catch { return { bybit: [], okx: [], binance: [] } }
  })
  const [trendBotActiveTab, setTrendBotActiveTab] = useState('bybit')
  const [trendBotOpen, setTrendBotOpen] = useState(false)
  const [evaBotPairsByExchange, setEvaBotPairsByExchange] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('eva_bot_pairs_by_exchange') || 'null')
      if (stored && (stored.bybit || stored.okx || stored.binance)) return stored
      return { bybit: [], okx: [], binance: [] }
    } catch { return { bybit: [], okx: [], binance: [] } }
  })
  const [evaBotActiveTab, setEvaBotActiveTab] = useState('bybit')
  const [evaBotOpen, setEvaBotOpen] = useState(false)
  const [hitrunBotPairsByExchange, setHitrunBotPairsByExchange] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('hitrun_bot_pairs_by_exchange') || 'null')
      if (stored && (stored.bybit || stored.okx || stored.binance)) return stored
      return { bybit: [], okx: [], binance: [] }
    } catch { return { bybit: [], okx: [], binance: [] } }
  })
  const [hitrunBotActiveTab, setHitrunBotActiveTab] = useState('bybit')
  const [hitrunBotOpen, setHitrunBotOpen] = useState(false)
  const [lang, setLang] = useState(() => localStorage.getItem('lang') || 'en')
  const t = T[lang]
  const [mtSiaPairs, setMtSiaPairs] = useState(() => {
    try { return JSON.parse(localStorage.getItem('mt_sia_pairs') || '[]') } catch { return [] }
  })
  const [mtSiaOpen, setMtSiaOpen] = useState(false)
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'dark')

  // ── Mode toggle (Crypto / MetaTrader) ───────────────────────────────────
  const [mode, setMode] = useState(() => localStorage.getItem('dashboard_mode') || 'crypto')
  const [mtSortMode, setMtSortMode] = useState('forex')
  const [mtCoinData, setMtCoinData] = useState([])
  const [mtLoading, setMtLoading] = useState(false)
  const [mtLastUpdate, setMtLastUpdate] = useState(null)
  const [mtWatchlist, setMtWatchlist] = useState(() => {
    try { return JSON.parse(localStorage.getItem('mt_watchlist') || '[]') } catch { return [] }
  })
  const [mtWatchlistData, setMtWatchlistData] = useState([])
  const [mtWatchlistLoading, setMtWatchlistLoading] = useState(false)
  const [mtWatchInput, setMtWatchInput] = useState('')
  const [mtWatchSearch, setMtWatchSearch] = useState([])
  const [mtWatchSearchOpen, setMtWatchSearchOpen] = useState(false)
  const [mtDropOpen, setMtDropOpen] = useState(false)
  const [tdKeyInput, setTdKeyInput] = useState('')
  const [tdKeySet, setTdKeySet] = useState(() => TD.hasApiKey())
  const [mtError, setMtError] = useState(null)

  useEffect(() => { localStorage.setItem('dashboard_mode', mode) }, [mode])
  useEffect(() => { localStorage.setItem('mt_watchlist', JSON.stringify(mtWatchlist)) }, [mtWatchlist])
  useEffect(() => { localStorage.setItem('lang', lang) }, [lang])
  useEffect(() => {
    localStorage.setItem('theme', theme)
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])
  const prevSignalKeysRef = useRef(new Set())
  const watchSearchRef = useRef(null)
  const intervalRef = useRef(null)
  const marketCapDataRef = useRef([])
  const watchIntervalRef = useRef(null)
  const mtIntervalRef = useRef(null)
  const mtWatchIntervalRef = useRef(null)
  const mtWatchSearchRef = useRef(null)

  // On startup: restore keys from file backup if localStorage is missing them (e.g. after reinstall)
  useEffect(() => {
    const isElectron = typeof window.electronAPI?.loadKeys === 'function'
    if (isElectron && !localStorage.getItem('bybit_key_set')) {
      window.electronAPI.loadKeys().then(saved => {
        if (saved?.bybit_key) {
          localStorage.setItem('bybit_key',     saved.bybit_key)
          localStorage.setItem('bybit_secret',  saved.bybit_secret || '')
          localStorage.setItem('bybit_key_set', '1')
          if (saved.okx_key)    { localStorage.setItem('okx_key',    saved.okx_key);    localStorage.setItem('okx_secret',    saved.okx_secret    || ''); localStorage.setItem('okx_passphrase', saved.okx_passphrase || '') }
          if (saved.bnb_key)    { localStorage.setItem('bnb_key',    saved.bnb_key);    localStorage.setItem('bnb_secret',    saved.bnb_secret    || '') }
        } else {
          setShowModal(true)
        }
      }).catch(() => setShowModal(true))
    } else if (!localStorage.getItem('bybit_key_set')) {
      setShowModal(true)
    }
  }, [])

  const handleSave = (key, secret) => {
    if (key) {
      localStorage.setItem('bybit_key', key)
      localStorage.setItem('bybit_secret', secret)
    }
    localStorage.setItem('bybit_key_set', '1')
    // Back up all keys to file so they survive reinstalls (Electron only)
    if (typeof window.electronAPI?.saveKeys === 'function') {
      window.electronAPI.saveKeys({
        bybit_key:       localStorage.getItem('bybit_key')       || '',
        bybit_secret:    localStorage.getItem('bybit_secret')    || '',
        okx_key:         localStorage.getItem('okx_key')         || '',
        okx_secret:      localStorage.getItem('okx_secret')      || '',
        okx_passphrase:  localStorage.getItem('okx_passphrase')  || '',
        bnb_key:         localStorage.getItem('bnb_key')         || '',
        bnb_secret:      localStorage.getItem('bnb_secret')      || '',
      })
    }
    setShowModal(false)
  }

  // ── Sound alerts ─────────────────────────────────────────────────────────
  const playBeep = useCallback((type) => {
    if (!soundEnabled) return
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.connect(gain)
      gain.connect(ctx.destination)
      gain.gain.value = 0.15
      if (type === 'long') { osc.frequency.value = 880; osc.type = 'sine' }
      else if (type === 'short') { osc.frequency.value = 440; osc.type = 'square' }
      else { osc.frequency.value = 660; osc.type = 'triangle' }
      osc.start()
      osc.stop(ctx.currentTime + 0.15)
    } catch {}
  }, [soundEnabled])

  // Detect new signals across all data and update log
  const detectNewSignals = useCallback((allData) => {
    const newKeys = new Set()
    const newEntries = []
    for (const d of allData) {
      const sym = d.ticker?.symbol || d.signal?.symbol
      const signals = d.signal?.recentSignals ?? []
      for (const s of signals) {
        const key = `${sym}-${s.label}-${s.time}`
        newKeys.add(key)
        if (!prevSignalKeysRef.current.has(key)) {
          const age = Date.now() - s.time * (s.time < 1e12 ? 1000 : 1)
          if (age < 5 * 60 * 1000) {
            newEntries.push({ symbol: sym, label: s.label, price: s.price, time: s.time })
          }
        }
      }
    }
    prevSignalKeysRef.current = newKeys
    if (newEntries.length > 0) {
      const hasLong = newEntries.some(e => e.label.includes('LONG'))
      const hasShort = newEntries.some(e => e.label.includes('SHORT'))
      if (hasLong) playBeep('long')
      else if (hasShort) playBeep('short')
      else playBeep('tp')
    }
  }, [playBeep])

  useEffect(() => {
    localStorage.setItem('sound_alerts', soundEnabled ? 'on' : 'off')
  }, [soundEnabled])

  const fetchAll = useCallback(async () => {
    if (sortMode === 'watchlist') return  // watchlist has its own fetch cycle
    setLoading(true)
    setError(null)
    try {
      const fetchMap = { marketcap: getTopCoins, volume: getTopCoinsByVolume, gainers: getBiggestGainers, losers: getBiggestLosers }
      const tickers = await (fetchMap[sortMode] || getTopCoins)(10)
      setConnected(true)

      let btcRocket = 0

      const withSignals = await Promise.all(
        tickers.map(async (ticker) => {
          try {
            // Fetch all required timeframes in parallel (including 1m for candle color)
            // k3m at 17280 = 60 days (used by Kite+Goose backtest). k1m at 2880 for EMA200 warmup.
            // k5m at 17280 = 60 days. HTF bars scaled to match 60-day window.
            const [klines1m, klines3m, klines5m, klines15m, klines30m, klines1h, klines3h, klines4h, klines8h, klines1d] = await Promise.all([
              getKlines(ticker.symbol, '1',    2880),
              getKlines(ticker.symbol, '3',    17280),
              getKlines(ticker.symbol, '5',    17280), // 60 days of 5m bars
              getKlines(ticker.symbol, '15',   5760),  // 60 days of 15m bars
              getKlines(ticker.symbol, '30',   2880),  // 60 days of 30m bars
              getKlines(ticker.symbol, '60',   1440),  // 60 days of 1h bars
              getKlines(ticker.symbol, '180',  480),   // 60 days of 3h bars (480 × 3h = 60d)
              getKlines(ticker.symbol, '240',  360),   // 60 days of 4h bars (360 × 4h = 60d)
              getKlines(ticker.symbol, '480',  200),
              getKlines(ticker.symbol, 'D',    200),
            ])
            // Build synthetic 8H candles from 4H if Bybit didn't return 8H data
            let k8hData = klines8h
            if ((!klines8h || klines8h.length === 0) && klines4h && klines4h.length >= 2) {
              k8hData = []
              for (let j = 0; j + 1 < klines4h.length; j += 2) {
                const a = klines4h[j], b = klines4h[j + 1]
                k8hData.push({
                  time: a.time, open: a.open, close: b.close,
                  high: Math.max(a.high, b.high), low: Math.min(a.low, b.low),
                  volume: a.volume + b.volume,
                })
              }
            }
            // Compute per-TF vwap values for structure confluence
            const htfVwaps = {
              v30:   calcVwap(klines30m),
              v60:   calcVwap(klines1h),
              v180:  calcVwap(klines3h),
              v240:  calcVwap(klines4h),
              v480:  calcVwap(k8hData),
              v1440: calcVwap(klines1d),
            }
            // Cross-TF EMA200 for candle color (Pine: ema200_1m vs ema200_5m)
            const crossEmas = {
              ema200_1m: calcEma200(klines1m),
              ema200_5m: calcEma200(klines5m),
            }
            const sig1h = calcSignals(klines1h, TF_HTF,  htfVwaps)
            const sig   = calcSignals(klines5m, TF_BASE, htfVwaps, crossEmas, { k30m: klines30m, k1h: klines1h, k3h: klines3h, k4h: klines4h })
            // Rocket regime: scan 1H bars with per-bar aligned VWAP+EMA data
            const rocket = calcRocketRegime({
              k1m: klines1m, k5m: klines5m, k30m: klines30m, k1h: klines1h,
              k3h: klines3h, k4h: klines4h, k8h: k8hData, k1d: klines1d,
            })
            if (sig) {
              sig.symbol = ticker.symbol
              sig.htfBullishStructure = sig1h?.bullishStructure ?? false
              sig.htfBearishStructure = sig1h?.bearishStructure ?? false
              sig.htfTrendLabel       = sig1h?.trendLabel ?? 'NEUTRAL'
              sig.htfCandleGreen      = sig1h?.candleGreen ?? null
              sig.htfAboveEma200      = sig1h?.bullTrend ?? null
              sig.htfRsiMod           = sig1h?.rsiMod ?? null
              sig.rocketRegime        = rocket
              sig.trendDurationMs     = calcTrendDuration(klines1m, klines5m)
              sig.priceAction         = calcPriceActionDuration(klines1m)
            }
            return { ticker, signal: sig, klines: { k1m: klines1m, k3m: klines3m, k5m: klines5m, k15m: klines15m, k30m: klines30m, k1h: klines1h, k3h: klines3h, k4h: klines4h, k8h: k8hData, k1d: klines1d }, htfVwaps, crossEmas }
          } catch {
            return { ticker, signal: null }
          }
        })
      )

      // If BTC is in the coin list, prefer its already-computed rocket regime
      const btcInList = withSignals.find(d => d.ticker?.symbol === 'BTCUSDT' && d.signal?.rocketRegime != null)
      if (btcInList) btcRocket = btcInList.signal.rocketRegime
      // Persist non-zero value so rocket never flashes grey between refreshes
      if (btcRocket !== 0) setBtcRocketState(btcRocket)
      const finalData = withSignals.map(d => ({ ...d, btcRocket }))
      setCoinData(finalData)
      if (sortMode === 'marketcap') marketCapDataRef.current = finalData
      detectNewSignals(finalData)
      setLastUpdate(new Date())
    } catch (e) {
      setError(e.message)
      setConnected(false)
    } finally {
      setLoading(false)
    }
  }, [sortMode])

  useEffect(() => {
    fetchAll()
    intervalRef.current = setInterval(fetchAll, 60_000)
    return () => clearInterval(intervalRef.current)
  }, [fetchAll])

  // ── Watchlist ─────────────────────────────────────────────────────────────
  const fetchCoinSignal = useCallback(async (symbol) => {
    const ticker = await getTicker(symbol)
    const [klines1m, klines3m, klines5m, klines15m, klines30m, klines1h, klines3h, klines4h, klines8h, klines1d] = await Promise.all([
      getKlines(symbol, '1',   2880),
      getKlines(symbol, '3',   17280),
      getKlines(symbol, '5',   17280), // 60 days of 5m bars
      getKlines(symbol, '15',  5760),  // 60 days of 15m bars
      getKlines(symbol, '30',  2880),  // 60 days of 30m bars
      getKlines(symbol, '60',  1440),  // 60 days of 1h bars
      getKlines(symbol, '180', 480),   // 60 days of 3h bars
      getKlines(symbol, '240', 360),   // 60 days of 4h bars
      getKlines(symbol, '480', 200),
      getKlines(symbol, 'D',   200),
    ])
    let k8hData = klines8h
    if ((!klines8h || klines8h.length === 0) && klines4h?.length >= 2) {
      k8hData = []
      for (let j = 0; j + 1 < klines4h.length; j += 2) {
        const a = klines4h[j], b = klines4h[j + 1]
        k8hData.push({ time: a.time, open: a.open, close: b.close, high: Math.max(a.high, b.high), low: Math.min(a.low, b.low), volume: a.volume + b.volume })
      }
    }
    const htfVwaps = { v30: calcVwap(klines30m), v60: calcVwap(klines1h), v180: calcVwap(klines3h), v240: calcVwap(klines4h), v480: calcVwap(k8hData), v1440: calcVwap(klines1d) }
    const crossEmas = { ema200_1m: calcEma200(klines1m), ema200_5m: calcEma200(klines5m) }
    const sig1h = calcSignals(klines1h, TF_HTF,  htfVwaps)
    const sig   = calcSignals(klines5m, TF_BASE, htfVwaps, crossEmas, { k30m: klines30m, k1h: klines1h, k3h: klines3h, k4h: klines4h })
    const rocket = calcRocketRegime({ k1m: klines1m, k5m: klines5m, k30m: klines30m, k1h: klines1h, k3h: klines3h, k4h: klines4h, k8h: k8hData, k1d: klines1d })
    if (sig) {
      sig.symbol = symbol
      sig.htfBullishStructure = sig1h?.bullishStructure ?? false
      sig.htfBearishStructure = sig1h?.bearishStructure ?? false
      sig.htfTrendLabel       = sig1h?.trendLabel ?? 'NEUTRAL'
      sig.htfCandleGreen      = sig1h?.candleGreen ?? null
      sig.htfAboveEma200      = sig1h?.bullTrend ?? null
      sig.htfRsiMod           = sig1h?.rsiMod ?? null
      sig.rocketRegime        = rocket
      sig.trendDurationMs     = calcTrendDuration(klines1m, klines5m)
      sig.priceAction         = calcPriceActionDuration(klines1m)
    }
    return { ticker, signal: sig, klines: { k1m: klines1m, k3m: klines3m, k5m: klines5m, k15m: klines15m, k30m: klines30m, k1h: klines1h, k3h: klines3h, k4h: klines4h, k8h: k8hData, k1d: klines1d }, htfVwaps, crossEmas }
  }, [])

  const fetchWatchlist = useCallback(async () => {
    if (watchlist.length === 0) { setWatchlistData([]); return }
    setWatchlistLoading(true)
    try {
      const results = await Promise.all(watchlist.map(sym => fetchCoinSignal(sym).catch(() => null)))
      const filtered = results.filter(Boolean)
      setWatchlistData(filtered)
      detectNewSignals(filtered)
    } finally {
      setWatchlistLoading(false)
    }
  }, [watchlist, fetchCoinSignal])

  useEffect(() => {
    fetchWatchlist()
    clearInterval(watchIntervalRef.current)
    watchIntervalRef.current = setInterval(fetchWatchlist, 60_000)
    return () => clearInterval(watchIntervalRef.current)
  }, [fetchWatchlist])

  // Persist watchlist to localStorage
  useEffect(() => {
    localStorage.setItem('watchlist', JSON.stringify(watchlist))
  }, [watchlist])

  const addToWatchlist = (symbol) => {
    if (watchlist.includes(symbol) || watchlist.length >= 20) return
    setWatchlist(prev => [...prev, symbol])
    setWatchInput('')
    setWatchSearch([])
    setWatchSearchOpen(false)
  }

  const removeFromWatchlist = (symbol) => {
    setWatchlist(prev => prev.filter(s => s !== symbol))
  }

  const handleWatchSearch = async (q) => {
    setWatchInput(q)
    if (q.length < 1) { setWatchSearch([]); setWatchSearchOpen(false); return }
    const results = await searchFutures(q)
    setWatchSearch(results.slice(0, 8))
    setWatchSearchOpen(true)
  }

  // ── MetaTrader data fetching ──────────────────────────────────────────────
  // Build per-symbol signal from pre-fetched kline maps
  const buildMTSignal = useCallback((ticker, klinesMap) => {
    const symbol = ticker.symbol
    const klines1m  = klinesMap['1']?.[symbol]  ?? []
    const klines5m  = klinesMap['5']?.[symbol]  ?? []
    const klines15m = klinesMap['15']?.[symbol] ?? []
    const klines30m = klinesMap['30']?.[symbol] ?? []
    const klines1h  = klinesMap['60']?.[symbol] ?? []
    const klines4h  = klinesMap['240']?.[symbol] ?? []
    const klines1d  = klinesMap['D']?.[symbol]  ?? []

    // Synthesize 8H from 4H
    let k8hData = []
    if (klines4h.length >= 2) {
      for (let j = 0; j + 1 < klines4h.length; j += 2) {
        const a = klines4h[j], b = klines4h[j + 1]
        k8hData.push({ time: a.time, open: a.open, close: b.close, high: Math.max(a.high, b.high), low: Math.min(a.low, b.low), volume: a.volume + b.volume })
      }
    }
    const htfVwaps = { v30: calcVwap(klines30m), v60: calcVwap(klines1h), v180: null, v240: calcVwap(klines4h), v480: calcVwap(k8hData), v1440: calcVwap(klines1d) }
    const crossEmas = { ema200_1m: calcEma200(klines1m), ema200_5m: calcEma200(klines5m) }
    const sig1h = calcSignals(klines1h, TF_HTF, htfVwaps)
    const sig = calcSignals(klines5m, TF_BASE, htfVwaps, crossEmas, { k30m: klines30m, k1h: klines1h, k3h: null, k4h: klines4h })
    const rocket = calcRocketRegime({ k1m: klines1m, k5m: klines5m, k30m: klines30m, k1h: klines1h, k3h: null, k4h: klines4h, k8h: k8hData, k1d: klines1d })
    if (sig) {
      sig.symbol = symbol
      sig.htfBullishStructure = sig1h?.bullishStructure ?? false
      sig.htfBearishStructure = sig1h?.bearishStructure ?? false
      sig.htfTrendLabel       = sig1h?.trendLabel ?? 'NEUTRAL'
      sig.htfCandleGreen      = sig1h?.candleGreen ?? null
      sig.htfAboveEma200      = sig1h?.bullTrend ?? null
      sig.htfRsiMod           = sig1h?.rsiMod ?? null
      sig.rocketRegime        = rocket
      sig.trendDurationMs     = calcTrendDuration(klines1m, klines5m)
      sig.priceAction         = calcPriceActionDuration(klines1m)
    }
    return { ticker, signal: sig, klines: { k1m: klines1m, k3m: null, k5m: klines5m, k15m: klines15m, k30m: klines30m, k1h: klines1h, k3h: null, k4h: klines4h, k8h: k8hData, k1d: klines1d }, htfVwaps, crossEmas }
  }, [])

  // Single-symbol fetch (for watchlist)
  const fetchMTCoinSignal = useCallback(async (symbol) => {
    const ticker = await TD.getTicker(symbol)
    // Fetch intervals sequentially (respects rate limit queue)
    const intervals = [
      ['1',   5000], ['5',   5000], ['15',  2000], ['30',  5000],
      ['60',  5000], ['240', 5000], ['D',   1000],
    ]
    const klinesMap = {}
    for (const [iv, lim] of intervals) {
      klinesMap[iv] = { [symbol]: await TD.getKlines(symbol, iv, lim) }
    }
    return buildMTSignal(ticker, klinesMap)
  }, [buildMTSignal])

  const fetchMT = useCallback(async () => {
    if (mtSortMode === 'watchlist' || !TD.hasApiKey()) return
    setMtLoading(true)
    setMtError(null)
    try {
      // 1 API call: batch quotes for all symbols in the category
      const tickers = await TD.getByCategory(mtSortMode)
      if (tickers.length === 0) { setMtLoading(false); return }
      const symbols = tickers.map(t => t.symbol)

      // 7 API calls: one per interval, each fetching all symbols in batch
      // Grow plan: 5000 candle max per request
      // 5m:  5000 candles = ~17 days  → SIA backtest depth
      // 30m: 5000 candles = ~104 days → HTF VWAP alignment for full 5m history
      // 1h:  5000 candles = ~208 days → HTF VWAP alignment
      // 4h:  5000 candles = ~833 days → HTF VWAP alignment
      // TwelveData batch limit: symbols × outputsize must be ≤ 100,000
      const maxPerSymbol = Math.floor(100000 / symbols.length)
      const cap = (n) => Math.min(n, maxPerSymbol)
      const intervals = [
        ['1',   cap(500)],  ['5',   cap(5000)], ['15',  cap(1000)], ['30',  cap(1500)],
        ['60',  cap(1500)], ['240', cap(1000)], ['D',   cap(500)],
      ]
      const klinesMap = {}
      for (const [iv, lim] of intervals) {
        klinesMap[iv] = await tdGetBatchKlines(symbols, iv, lim)
      }

      const withSignals = tickers.map(ticker => {
        try {
          return buildMTSignal(ticker, klinesMap)
        } catch {
          return { ticker, signal: null }
        }
      })
      setMtCoinData(withSignals)
      detectNewSignals(withSignals)
      setMtLastUpdate(new Date())
    } catch (e) {
      console.error('MT fetch error:', e.message)
      setMtError(e.message)
    } finally {
      setMtLoading(false)
    }
  }, [mtSortMode, buildMTSignal, detectNewSignals])

  useEffect(() => {
    if (mode !== 'metatrader' || !TD.hasApiKey()) return
    fetchMT()
    mtIntervalRef.current = setInterval(fetchMT, 300_000) // 5 min
    return () => clearInterval(mtIntervalRef.current)
  }, [fetchMT, mode])

  const fetchMTWatchlist = useCallback(async () => {
    if (mtWatchlist.length === 0) { setMtWatchlistData([]); return }
    setMtWatchlistLoading(true)
    try {
      const results = await Promise.all(mtWatchlist.map(sym => fetchMTCoinSignal(sym).catch(() => null)))
      setMtWatchlistData(results.filter(Boolean))
    } finally {
      setMtWatchlistLoading(false)
    }
  }, [mtWatchlist, fetchMTCoinSignal])

  useEffect(() => {
    if (mode !== 'metatrader') return
    fetchMTWatchlist()
    mtWatchIntervalRef.current = setInterval(fetchMTWatchlist, 300_000)
    return () => clearInterval(mtWatchIntervalRef.current)
  }, [fetchMTWatchlist, mode])

  const addToMtWatchlist = (symbol) => {
    if (mtWatchlist.includes(symbol) || mtWatchlist.length >= 20) return
    setMtWatchlist(prev => [...prev, symbol])
    setMtWatchInput('')
    setMtWatchSearch([])
    setMtWatchSearchOpen(false)
  }

  const removeFromMtWatchlist = (symbol) => {
    setMtWatchlist(prev => prev.filter(s => s !== symbol))
  }

  const handleMtWatchSearch = async (q) => {
    setMtWatchInput(q)
    if (q.length < 1) { setMtWatchSearch([]); setMtWatchSearchOpen(false); return }
    const results = await TD.searchSymbols(q)
    setMtWatchSearch(results.slice(0, 8))
    setMtWatchSearchOpen(true)
  }

  const handleSaveTdKey = async () => {
    if (!tdKeyInput.trim()) return
    TD.setApiKey(tdKeyInput.trim())
    setMtError(null)
    // Validate key with a lightweight ping before accepting
    try {
      await TD.getByCategory('forex', 1)
      setTdKeyInput('')
      setTdKeySet(true)
      setMtCoinData([])
      fetchMT()
    } catch (e) {
      setMtError(`API key error: ${e.message}`)
      TD.setApiKey('')  // clear bad key
    }
  }

  // ── MT SIA pairs ──────────────────────────────────────────────────────────
  useEffect(() => {
    localStorage.setItem('mt_sia_pairs', JSON.stringify(mtSiaPairs))
  }, [mtSiaPairs])

  const addMtSiaPair = (symbol, _tf, _tfLabel, cfg = {}) => {
    if (mtSiaPairs.some(p => p.symbol === symbol)) return
    setMtSiaPairs(prev => [...prev.filter(p => p.symbol !== symbol), {
      symbol, tf: '60', tfLabel: '1h',
      amount: cfg.amount || null,
      leverage: cfg.leverage || null,
    }])
  }

  const removeMtSiaPair = (pairKey) => {
    setMtSiaPairs(prev => prev.filter(p => `${p.symbol}_${p.tf}` !== pairKey))
  }

  const clearMtSiaPairs = () => {
    setMtSiaPairs([])
  }

  // ── Trend Bot pairs ────────────────────────────────────────────────────────
  useEffect(() => {
    localStorage.setItem('trend_bot_pairs_by_exchange', JSON.stringify(trendBotPairsByExchange))
  }, [trendBotPairsByExchange])

  const allTrendBotPairs = [
    ...(trendBotPairsByExchange.bybit || []),
    ...(trendBotPairsByExchange.okx || []),
    ...(trendBotPairsByExchange.binance || []),
  ]

  const addTrendBotPair = (symbol, tf, tfLabel, cfg = {}) => {
    const ex = trendBotActiveTab
    setTrendBotPairsByExchange(prev => {
      const list = prev[ex] || []
      const entry = { symbol, tf, tfLabel, ...cfg }
      return { ...prev, [ex]: [...list.filter(p => p.symbol !== symbol), entry] }
    })
  }

  const removeTrendBotPair = (exchange, pairKey) => {
    setTrendBotPairsByExchange(prev => ({
      ...prev,
      [exchange]: (prev[exchange] || []).filter(p => `${p.symbol}_${p.tf}` !== pairKey)
    }))
  }

  const clearTrendBotPairs = (exchange) => {
    setTrendBotPairsByExchange(prev => ({ ...prev, [exchange]: [] }))
  }

  // ── EVA Bot pairs ──────────────────────────────────────────────────────────
  useEffect(() => {
    localStorage.setItem('eva_bot_pairs_by_exchange', JSON.stringify(evaBotPairsByExchange))
  }, [evaBotPairsByExchange])

  const allEvaBotPairs = [
    ...(evaBotPairsByExchange.bybit || []),
    ...(evaBotPairsByExchange.okx || []),
    ...(evaBotPairsByExchange.binance || []),
  ]

  const addEvaBotPair = (symbol, tf, tfLabel, cfg = {}) => {
    const ex = evaBotActiveTab
    setEvaBotPairsByExchange(prev => {
      const list = prev[ex] || []
      const entry = { symbol, tf, tfLabel, ...cfg }
      return { ...prev, [ex]: [...list.filter(p => p.symbol !== symbol), entry] }
    })
  }

  const removeEvaBotPair = (exchange, pairKey) => {
    setEvaBotPairsByExchange(prev => ({
      ...prev,
      [exchange]: (prev[exchange] || []).filter(p => `${p.symbol}_${p.tf}` !== pairKey)
    }))
  }

  const clearEvaBotPairs = (exchange) => {
    setEvaBotPairsByExchange(prev => ({ ...prev, [exchange]: [] }))
  }

  // ── Hit & Run Bot pairs ─────────────────────────────────────────────────────
  useEffect(() => {
    localStorage.setItem('hitrun_bot_pairs_by_exchange', JSON.stringify(hitrunBotPairsByExchange))
  }, [hitrunBotPairsByExchange])

  const allHitrunBotPairs = [
    ...(hitrunBotPairsByExchange.bybit || []),
    ...(hitrunBotPairsByExchange.okx || []),
    ...(hitrunBotPairsByExchange.binance || []),
  ]

  const addHitrunBotPair = (symbol, tf, tfLabel, cfg = {}) => {
    const ex = hitrunBotActiveTab
    setHitrunBotPairsByExchange(prev => {
      const list = prev[ex] || []
      const entry = { symbol, tf, tfLabel, ...cfg }
      return { ...prev, [ex]: [...list.filter(p => p.symbol !== symbol), entry] }
    })
  }

  const removeHitrunBotPair = (exchange, pairKey) => {
    setHitrunBotPairsByExchange(prev => ({
      ...prev,
      [exchange]: (prev[exchange] || []).filter(p => `${p.symbol}_${p.tf}` !== pairKey)
    }))
  }

  const clearHitrunBotPairs = (exchange) => {
    setHitrunBotPairsByExchange(prev => ({ ...prev, [exchange]: [] }))
  }

  return (
    <div className="min-h-screen bg-[#0d0d0d] text-white" data-theme={theme} onClick={() => { dropOpen && setDropOpen(false); mtDropOpen && setMtDropOpen(false) }}>
      {showModal && (
        <ApiKeyModal
          onSave={handleSave}
          onSkip={() => { localStorage.setItem('bybit_key_set', '1'); setShowModal(false) }}
          t={t}
        />
      )}

      {/* Header */}
      <div className="border-b border-[#1a1a1a] sticky top-0 z-40 bg-[#0d0d0d]/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img src="/logo.svg" alt="PulseTrend" className="w-8 h-8" />
            <h1 className="text-white font-bold text-lg leading-tight">PulseTrend</h1>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-[#141414] border border-[#222] rounded-full text-xs">
              <span className={`w-2 h-2 rounded-full ${connected ? 'bg-[#05a70a] live-dot' : 'bg-[#ff0000]'}`} />
              <span className={connected ? 'text-[#05a70a]' : 'text-[#ff0000]'}>
                {connected ? t.live : t.offline}
              </span>
            </div>

            {(mode === 'crypto' ? lastUpdate : mtLastUpdate) && (
              <span className="text-[#333] text-xs hidden sm:block">
                {(mode === 'crypto' ? lastUpdate : mtLastUpdate)?.toLocaleTimeString()}
              </span>
            )}

            <button
              onClick={() => mode === 'metatrader' ? fetchMT() : fetchAll()}
              disabled={loading || mtLoading}
              className="p-2 rounded-xl bg-[#141414] border border-[#222] hover:border-[#444] transition-colors disabled:opacity-50"
            >
              <RefreshCw size={15} className={`text-[#888] ${(loading || mtLoading) ? 'spin' : ''}`} />
            </button>

            <button
              onClick={() => setSoundEnabled(v => !v)}
              className={`p-2 rounded-xl bg-[#141414] border transition-colors ${soundEnabled ? 'border-[#05a70a44]' : 'border-[#222] hover:border-[#444]'}`}
              title={soundEnabled ? t.soundAlertsOn : t.soundAlertsOff}
            >
              {soundEnabled ? <Volume2 size={15} className="text-[#05a70a]" /> : <VolumeX size={15} className="text-[#555]" />}
            </button>

            {/* Theme toggle */}
            <button
              onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}
              className="p-2 rounded-xl bg-[#141414] border border-[#222] hover:border-[#444] transition-colors"
              title={theme === 'dark' ? t.switchToLight : t.switchToDark}
            >
              {theme === 'dark'
                ? <Sun size={15} className="text-[#888] hover:text-white" />
                : <Moon size={15} className="text-[#888] hover:text-white" />
              }
            </button>

            {/* Language toggle */}
            <button
              onClick={() => setLang(l => l === 'en' ? 'sl' : 'en')}
              className="px-2.5 py-1.5 rounded-xl bg-[#141414] border border-[#222] hover:border-[#444] transition-colors text-[11px] font-bold text-[#888] hover:text-white"
              title={lang === 'en' ? t.switchToSlovenian : t.switchToEnglish}
            >
              {lang === 'en' ? '🇸🇮 SL' : '🇬🇧 EN'}
            </button>

            {/* Lanicor bell */}
            <div className="relative">
              <button
                onClick={handleOpenLanicor}
                className={`p-2 rounded-xl bg-[#141414] border transition-colors ${lanicorOpen ? 'border-[#f59e0b44] bg-[#f59e0b0a]' : 'border-[#222] hover:border-[#444]'}`}
                title="Lanicor"
              >
                <Bell size={15} className={lanicorOpen ? 'text-[#f59e0b]' : 'text-[#888]'} />
                {lanicorUnread > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#f59e0b] text-[#000] text-[9px] font-bold flex items-center justify-center">
                    {lanicorUnread > 9 ? '9+' : lanicorUnread}
                  </span>
                )}
              </button>

              {/* Lanicor panel */}
              {lanicorOpen && (
                <div className="absolute top-full right-0 mt-2 w-[340px] bg-[#0d0d0d] border border-[#2a2a2a] rounded-2xl shadow-2xl overflow-hidden z-50">
                  {/* Header */}
                  <div className="flex items-center justify-between px-4 py-3 border-b border-[#1a1a1a]">
                    <div className="flex items-center gap-2">
                      <Megaphone size={14} className="text-[#f59e0b]" />
                      <span className="text-white font-bold text-[13px] select-none cursor-default" onClick={(e) => { if (e.detail === 3) setLanicorShowAdmin(v => !v) }}>Lanicor</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {lanicorAdmin && (
                        <button onClick={() => setLanicorShowAdmin(v => !v)} className={`text-[10px] font-bold px-2 py-0.5 rounded-md transition-colors ${lanicorShowAdmin ? 'bg-[#f59e0b22] text-[#f59e0b]' : 'text-[#333] hover:text-[#888]'}`}>
                          Admin
                        </button>
                      )}
                      <button onClick={() => setLanicorOpen(false)} className="text-[#444] hover:text-[#888] transition-colors">
                        <X size={14} />
                      </button>
                    </div>
                  </div>

                  {/* Admin compose */}
                  {lanicorAdmin && lanicorShowAdmin && (
                    <div className="px-3 py-3 border-b border-[#1a1a1a] bg-[#0a0a0a]">
                      <textarea
                        value={lanicorMsg}
                        onChange={e => setLanicorMsg(e.target.value)}
                        placeholder="Write a message..."
                        className="w-full bg-[#141414] border border-[#222] rounded-lg px-3 py-2 text-[12px] text-white placeholder-[#333] resize-none focus:outline-none focus:border-[#f59e0b44]"
                        rows={3}
                      />
                      <div className="flex items-center justify-between mt-2">
                        <div className="flex gap-1.5">
                          {[['info', '#3b82f6'], ['warning', '#f59e0b'], ['success', '#05a70a']].map(([t, c]) => (
                            <button
                              key={t}
                              onClick={() => setLanicorType(t)}
                              className="w-5 h-5 rounded-full border-2 transition-all flex items-center justify-center"
                              style={{ borderColor: lanicorType === t ? c : '#222', background: lanicorType === t ? c + '22' : 'transparent' }}
                              title={t}
                            >
                              <span className="w-2 h-2 rounded-full" style={{ background: c }} />
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-2">
                          <button onClick={handleLanicorLogout} className="text-[9px] text-[#333] hover:text-[#666]">Logout</button>
                          <button
                            onClick={handleLanicorSend}
                            disabled={!lanicorMsg.trim() || lanicorSending}
                            className="px-3 py-1 rounded-lg bg-[#f59e0b] text-black text-[11px] font-bold hover:bg-[#d97706] transition-colors disabled:opacity-30"
                          >
                            {lanicorSending ? 'Sending...' : 'Send'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Admin login (hidden, triple-tap the header Lanicor text to reveal) */}
                  {!lanicorAdmin && lanicorShowAdmin && (
                    <div className="px-3 py-3 border-b border-[#1a1a1a] bg-[#0a0a0a]">
                      <div className="flex gap-2">
                        <input
                          type="password"
                          value={lanicorAdminInput}
                          onChange={e => setLanicorAdminInput(e.target.value)}
                          onKeyDown={e => e.key === 'Enter' && handleLanicorLogin()}
                          placeholder="Admin password"
                          className="flex-1 bg-[#141414] border border-[#222] rounded-lg px-3 py-1.5 text-[11px] text-white placeholder-[#333] focus:outline-none focus:border-[#f59e0b44]"
                        />
                        <button onClick={handleLanicorLogin} className="px-3 py-1.5 rounded-lg bg-[#f59e0b] text-black text-[11px] font-bold hover:bg-[#d97706]">
                          Login
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Feed */}
                  <div className="max-h-[360px] overflow-y-auto">
                    {lanicorAnnouncements.length === 0 ? (
                      <div className="px-4 py-8 text-center text-[#333] text-[11px]">No announcements yet</div>
                    ) : (
                      lanicorAnnouncements.map(a => {
                        const typeColor = a.type === 'warning' ? '#f59e0b' : a.type === 'success' ? '#05a70a' : '#3b82f6'
                        const typeBg    = a.type === 'warning' ? '#f59e0b0d' : a.type === 'success' ? '#05a70a0d' : '#3b82f60d'
                        const date = new Date(a.ts)
                        const now  = new Date()
                        const isToday = date.toDateString() === now.toDateString()
                        const timeStr = isToday
                          ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        return (
                          <div key={a.id} className="px-4 py-3 border-b border-[#111] last:border-0 group" style={{ background: typeBg }}>
                            <div className="flex items-start gap-2.5">
                              <span className="w-1.5 h-1.5 rounded-full mt-1.5 flex-shrink-0" style={{ background: typeColor }} />
                              <div className="flex-1 min-w-0">
                                <p className="text-[#ccc] text-[12px] leading-relaxed">{a.text}</p>
                                <p className="text-[#444] text-[10px] mt-1">{timeStr}</p>
                              </div>
                              {lanicorAdmin && (
                                <button onClick={() => handleLanicorDelete(a.id)} className="opacity-0 group-hover:opacity-100 text-[#333] hover:text-[#f66] transition-all mt-0.5">
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={() => setShowModal(true)}
              className="p-2 rounded-xl bg-[#141414] border border-[#222] hover:border-[#444] transition-colors"
            >
              <Key size={15} className="text-[#888]" />
            </button>
          </div>
        </div>

        {/* Mode toggle — full-width tab bar below the main header row */}
        <div className="max-w-7xl mx-auto px-4 pb-2 flex gap-1">
          <button
            onClick={() => setMode('crypto')}
            className={`px-4 py-1.5 text-[12px] font-bold rounded-lg transition-colors ${mode === 'crypto' ? 'bg-[#05a70a22] text-[#05a70a] border border-[#05a70a44]' : 'text-[#555] hover:text-white border border-transparent'}`}
          >
            {t.cryptoMode}
          </button>
          <button
            onClick={() => setMode('metatrader')}
            className={`px-4 py-1.5 text-[12px] font-bold rounded-lg transition-colors ${mode === 'metatrader' ? 'bg-[#818cf822] text-[#818cf8] border border-[#818cf844]' : 'text-[#555] hover:text-white border border-transparent'}`}
          >
            {t.mtMode}
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">

        {error && (
          <div className="bg-[#ff000011] border border-[#ff000033] rounded-xl p-4 text-[#ff6666] text-sm flex items-center gap-2">
            <WifiOff size={16} /> {error} — {t.checkConnection}
          </div>
        )}

        {mode === 'crypto' && (marketCapDataRef.current.length > 0 || (sortMode === 'watchlist' && watchlistData.length > 0)) && (
          <SentimentBar coinData={marketCapDataRef.current} watchlistData={watchlistData} sortMode={sortMode} btcRocket={btcRocketState} btcSignal={(marketCapDataRef.current.find(d => d.ticker?.symbol === 'BTCUSDT') || watchlistData.find(d => d.ticker?.symbol === 'BTCUSDT'))?.signal ?? null} t={t} />
        )}

        {/* Top 10 */}
        <div>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
            {mode === 'crypto' ? (
              /* ── Crypto sort dropdown ── */
              <div className="relative">
                <button
                  onClick={() => setDropOpen(o => !o)}
                  className="flex items-center gap-2 text-white font-bold text-base bg-[#141414] border border-[#222] hover:border-[#444] rounded-xl px-3 py-2 transition-colors"
                >
                  {{ marketcap: t.topByMarketCap, volume: t.topByVolume, gainers: t.biggestGainers, losers: t.biggestLosers, watchlist: t.myWatchlist }[sortMode]}
                  <ChevronDown size={14} className={`text-[#888] transition-transform ${dropOpen ? 'rotate-180' : ''}`} />
                </button>
                {dropOpen && (
                  <div className="absolute top-full left-0 mt-1 bg-[#141414] border border-[#222] rounded-xl overflow-hidden z-50 min-w-[200px]">
                    {[
                      { key: 'marketcap',   label: t.topByMarketCap },
                      { key: 'volume',      label: t.topByVolume },
                      { key: 'gainers',     label: t.biggestGainers },
                      { key: 'losers',      label: t.biggestLosers },
                      { key: 'watchlist',   label: t.myWatchlist },
                    ].map(opt => (
                      <button
                        key={opt.key}
                        onClick={() => { setSortMode(opt.key); setDropOpen(false) }}
                        className={`w-full text-left px-4 py-2.5 text-sm transition-colors ${sortMode === opt.key ? 'text-[#05a70a] bg-[#05a70a11]' : 'text-[#888] hover:text-white hover:bg-[#1a1a1a]'}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              /* ── MT sort dropdown ── */
              <div className="relative">
                <button
                  onClick={() => setMtDropOpen(o => !o)}
                  className="flex items-center gap-2 text-white font-bold text-base bg-[#141414] border border-[#222] hover:border-[#444] rounded-xl px-3 py-2 transition-colors"
                >
                  {{ forex: t.topForex, metals: t.topMetals, exotics: t.topExotics, indices: t.topIndices, watchlist: t.mtWatchlist }[mtSortMode]}
                  <ChevronDown size={14} className={`text-[#888] transition-transform ${mtDropOpen ? 'rotate-180' : ''}`} />
                </button>
                {mtDropOpen && (
                  <div className="absolute top-full left-0 mt-1 bg-[#141414] border border-[#222] rounded-xl overflow-hidden z-50 min-w-[200px]">
                    {[
                      { key: 'forex',   label: t.topForex },
                      { key: 'metals',  label: t.topMetals },
                      { key: 'exotics', label: t.topExotics },
                      { key: 'indices', label: t.topIndices },
                      { key: 'watchlist', label: t.mtWatchlist },
                    ].map(opt => (
                      <button
                        key={opt.key}
                        onClick={() => { setMtSortMode(opt.key); setMtDropOpen(false) }}
                        className={`w-full text-left px-4 py-2.5 text-sm transition-colors ${mtSortMode === opt.key ? 'text-[#818cf8] bg-[#818cf811]' : 'text-[#888] hover:text-white hover:bg-[#1a1a1a]'}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            <button
              onClick={e => { e.stopPropagation(); setShowRiskInfo(true) }}
              className="flex items-center justify-center w-4 h-4 rounded-full bg-[#ff000022] border border-[#ff444466] text-[#ff4444] text-[9px] font-black hover:bg-[#ff000044] transition-colors flex-shrink-0"
              style={{ fontStyle: 'italic' }}
              title="Risk Disclosure"
            >i</button>

            {/* Bot button — Nova for crypto, EVA for metatrader */}
            {mode === 'crypto' && (
              <>
                <TrendBot
                  trendBotPairsByExchange={trendBotPairsByExchange}
                  onRemovePair={removeTrendBotPair}
                  onClearPairs={clearTrendBotPairs}
                  open={trendBotOpen}
                  onToggleOpen={setTrendBotOpen}
                  activeTab={trendBotActiveTab}
                  onTabChange={setTrendBotActiveTab}
                  t={t}
                />
                <EvaBot
                  evaBotPairsByExchange={evaBotPairsByExchange}
                  onRemovePair={removeEvaBotPair}
                  onClearPairs={clearEvaBotPairs}
                  open={evaBotOpen}
                  onToggleOpen={setEvaBotOpen}
                  activeTab={evaBotActiveTab}
                  onTabChange={setEvaBotActiveTab}
                  t={t}
                />
                <HitRunBot
                  hitrunBotPairsByExchange={hitrunBotPairsByExchange}
                  onRemovePair={removeHitrunBotPair}
                  onClearPairs={clearHitrunBotPairs}
                  open={hitrunBotOpen}
                  onToggleOpen={setHitrunBotOpen}
                  activeTab={hitrunBotActiveTab}
                  onTabChange={setHitrunBotActiveTab}
                  t={t}
                />
              </>
            )}

            {mode === 'metatrader' && (
              <button
                onClick={() => setMtSiaOpen(o => !o)}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-sm font-bold transition-all ${
                  mtSiaOpen
                    ? 'bg-[#7c3aed22] border-[#7c3aed44] text-[#7c3aed]'
                    : 'bg-[#141414] border-[#222] text-[#888] hover:border-[#444] hover:text-white'
                }`}
              >
                <span className={`text-base leading-none ${mtSiaOpen ? 'animate-pulse' : ''}`}>👧</span>
                SIA
                {mtSiaPairs.length > 0 && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${mtSiaOpen ? 'bg-[#7c3aed33] text-[#7c3aed]' : 'bg-[#222] text-[#555]'}`}>
                    {mtSiaPairs.length}
                  </span>
                )}
              </button>
            )}
            </div>
            {(loading || mtLoading || (sortMode === 'watchlist' && watchlistLoading) || (mtSortMode === 'watchlist' && mtWatchlistLoading)) && <div className="w-4 h-4 border-2 border-[#05a70a] border-t-transparent rounded-full spin" />}
          </div>

          {mode === 'crypto' ? (
            /* ── CRYPTO MODE CONTENT ── */
            sortMode === 'watchlist' ? (
              <>
                {/* Add coin input */}
                <div className="relative mb-4" ref={watchSearchRef}>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input
                        type="text"
                        value={watchInput}
                        onChange={e => handleWatchSearch(e.target.value)}
                        onFocus={() => watchInput.length > 0 && setWatchSearchOpen(true)}
                        placeholder={t.addSymbolPlaceholder}
                        className="w-full bg-[#141414] border border-[#222] hover:border-[#333] focus:border-[#444] rounded-xl px-4 py-2.5 text-sm text-white placeholder-[#444] outline-none transition-colors"
                      />
                      {watchSearchOpen && watchSearch.length > 0 && (
                        <div className="absolute top-full left-0 right-0 mt-1 bg-[#141414] border border-[#222] rounded-xl overflow-hidden z-50 shadow-xl">
                          {watchSearch.map(r => (
                            <button
                              key={r.symbol}
                              onClick={() => addToWatchlist(r.symbol)}
                              className="w-full flex items-center justify-between px-4 py-2.5 text-sm hover:bg-[#1a1a1a] transition-colors"
                            >
                              <span className="text-white font-medium">{r.symbol}</span>
                              <span className={`text-xs ${r.change24h >= 0 ? 'text-[#05a70a]' : 'text-[#ff0000]'}`}>
                                {r.change24h >= 0 ? '+' : ''}{r.change24h.toFixed(2)}%
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      onClick={() => { if (watchInput.trim()) addToWatchlist(watchInput.trim().toUpperCase()) }}
                      className="px-4 py-2.5 bg-[#141414] border border-[#222] hover:border-[#f59e0b] hover:text-[#f59e0b] text-[#555] rounded-xl transition-colors"
                    >
                      <Plus size={16} />
                    </button>
                  </div>
                </div>

                {/* Watchlist chips */}
                {watchlist.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-4">
                    {watchlist.map(sym => (
                      <div key={sym} className="flex items-center gap-1 px-2.5 py-1 bg-[#141414] border border-[#222] rounded-lg text-xs text-[#888]">
                        <span>{sym.replace('USDT', '')}</span>
                        <button onClick={() => removeFromWatchlist(sym)} className="text-[#444] hover:text-[#ff0000] transition-colors ml-0.5">
                          <X size={10} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Watchlist sort */}
                {watchlistData.length > 1 && (
                  <div className="flex items-center gap-1.5 mb-4">
                    <span className="text-[#444] text-[10px] uppercase tracking-wider mr-1">{t.sortLabel}</span>
                    {[
                      { key: 'default', label: t.sortDefault },
                      { key: 'score',   label: t.sortScore },
                      { key: 'change',  label: t.sort24h },
                      { key: 'name',    label: t.sortName },
                    ].map(opt => (
                      <button
                        key={opt.key}
                        onClick={() => setWatchSort(opt.key)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-colors ${watchSort === opt.key ? 'border-[#05a70a] text-[#05a70a] bg-[#05a70a11]' : 'border-[#222] text-[#555] hover:border-[#444] hover:text-[#888]'}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}

                {/* Watchlist cards */}
                {watchlist.length === 0 && (
                  <div className="text-center py-10 text-[#333] text-sm border border-dashed border-[#1a1a1a] rounded-2xl">
                    {t.watchlistEmpty}
                  </div>
                )}
                {watchlistData.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {[...watchlistData].sort((a, b) => {
                      if (watchSort === 'score') {
                        const sa = a.signal ? ((a.signal.candleGreen === true ? 2.5 : a.signal.candleGreen === false ? -2.5 : 0) + (a.signal.htfCandleGreen === true ? 2.5 : a.signal.htfCandleGreen === false ? -2.5 : 0) + ((a.signal.rsiMod ?? 50) > 60 ? -2.5 : 2.5) + (a.signal.priceAction && a.signal.priceAction.above && a.signal.candleGreen === true && a.signal.priceAction.durationMs / 60000 >= 15 ? 2.5 : a.signal.priceAction && !a.signal.priceAction.above && a.signal.candleGreen === false && a.signal.priceAction.durationMs / 60000 >= 15 ? -2.5 : 0)) : 0
                        const sb = b.signal ? ((b.signal.candleGreen === true ? 2.5 : b.signal.candleGreen === false ? -2.5 : 0) + (b.signal.htfCandleGreen === true ? 2.5 : b.signal.htfCandleGreen === false ? -2.5 : 0) + ((b.signal.rsiMod ?? 50) > 60 ? -2.5 : 2.5) + (b.signal.priceAction && b.signal.priceAction.above && b.signal.candleGreen === true && b.signal.priceAction.durationMs / 60000 >= 15 ? 2.5 : b.signal.priceAction && !b.signal.priceAction.above && b.signal.candleGreen === false && b.signal.priceAction.durationMs / 60000 >= 15 ? -2.5 : 0)) : 0
                        return sb - sa
                      }
                      if (watchSort === 'change') return (b.ticker?.change24h ?? 0) - (a.ticker?.change24h ?? 0)
                      if (watchSort === 'name') return (a.ticker?.symbol ?? '').localeCompare(b.ticker?.symbol ?? '')
                      return 0
                    }).map((d) => (
                      <CoinCard key={d.ticker?.symbol} data={d} rank={null} onAddToTrendBot={addTrendBotPair} trendBotPairs={allTrendBotPairs} onAddToEvaBot={addEvaBotPair} evaBotPairs={allEvaBotPairs} onAddToHitrunBot={addHitrunBotPair} hitrunBotPairs={allHitrunBotPairs} t={t} />
                    ))}
                  </div>
                )}
                {watchlist.length > 0 && watchlistData.length === 0 && watchlistLoading && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {watchlist.map((_, i) => <SkeletonCard key={i} />)}
                  </div>
                )}
              </>
            ) : (
              <>
                {coinData.length === 0 && loading && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {Array.from({ length: 10 }).map((_, i) => <SkeletonCard key={i} />)}
                  </div>
                )}

                {coinData.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {coinData.map((d, i) => (
                      <CoinCard key={d.ticker?.symbol || i} data={d} rank={i + 1} onAddToTrendBot={addTrendBotPair} trendBotPairs={allTrendBotPairs} onAddToEvaBot={addEvaBotPair} evaBotPairs={allEvaBotPairs} onAddToHitrunBot={addHitrunBotPair} hitrunBotPairs={allHitrunBotPairs} t={t} />
                    ))}
                  </div>
                )}
              </>
            )
          ) : (
            /* ── METATRADER MODE CONTENT ── */
            !tdKeySet ? (
              /* TD API key prompt */
              <div className="bg-[#141414] border border-[#818cf833] rounded-2xl p-6 text-center max-w-md mx-auto">
                <p className="text-[#818cf8] font-bold text-sm mb-2">{t.tdApiKey}</p>
                <p className="text-[#666] text-xs mb-4">{t.tdApiPrompt}</p>
                <input
                  type="text"
                  value={tdKeyInput}
                  onChange={e => setTdKeyInput(e.target.value)}
                  placeholder={t.pasteApiKey}
                  className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#818cf8] rounded-xl px-4 py-2.5 text-sm text-white placeholder-[#444] outline-none transition-colors mb-3"
                />
                <button
                  onClick={handleSaveTdKey}
                  disabled={!tdKeyInput.trim()}
                  className="px-6 py-2 bg-[#818cf8] hover:bg-[#6366f1] disabled:opacity-40 text-white text-sm font-bold rounded-xl transition-colors"
                >
                  {t.tdSave}
                </button>
                <p className="text-[#444] text-[10px] mt-3">
                  <a href="https://twelvedata.com" target="_blank" rel="noopener noreferrer" className="text-[#818cf8] underline">{t.tdGetKey}</a>
                </p>
                <div className="bg-[#818cf811] rounded-xl p-3 mt-3 border border-[#818cf833] text-left">
                  <p className="text-[#818cf8] text-xs font-semibold mb-0.5">⚡ {t.growSubRequired}</p>
                  <p className="text-[#666] text-xs"><span className="text-[#818cf8]">Grow</span> {t.growSubDescText}</p>
                </div>
              </div>
            ) : mtSortMode === 'watchlist' ? (
              <>
                {/* MT Watchlist input */}
                <div className="relative mb-4" ref={mtWatchSearchRef}>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input
                        type="text"
                        value={mtWatchInput}
                        onChange={e => handleMtWatchSearch(e.target.value)}
                        onFocus={() => mtWatchInput.length > 0 && setMtWatchSearchOpen(true)}
                        placeholder={t.addMtSymbolPlaceholder}
                        className="w-full bg-[#141414] border border-[#222] hover:border-[#333] focus:border-[#444] rounded-xl px-4 py-2.5 text-sm text-white placeholder-[#444] outline-none transition-colors"
                      />
                      {mtWatchSearchOpen && mtWatchSearch.length > 0 && (
                        <div className="absolute top-full left-0 right-0 mt-1 bg-[#141414] border border-[#222] rounded-xl overflow-hidden z-50 shadow-xl">
                          {mtWatchSearch.map(r => (
                            <button
                              key={r.symbol}
                              onClick={() => addToMtWatchlist(r.symbol)}
                              className="w-full flex items-center justify-between px-4 py-2.5 text-sm hover:bg-[#1a1a1a] transition-colors"
                            >
                              <span className="text-white font-medium">{r.symbol}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      onClick={() => { if (mtWatchInput.trim()) addToMtWatchlist(mtWatchInput.trim().toUpperCase()) }}
                      className="px-4 py-2.5 bg-[#141414] border border-[#222] hover:border-[#818cf8] hover:text-[#818cf8] text-[#555] rounded-xl transition-colors"
                    >
                      <Plus size={16} />
                    </button>
                  </div>
                </div>

                {/* MT Watchlist chips */}
                {mtWatchlist.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-4">
                    {mtWatchlist.map(sym => (
                      <div key={sym} className="flex items-center gap-1 px-2.5 py-1 bg-[#141414] border border-[#222] rounded-lg text-xs text-[#888]">
                        <span>{sym}</span>
                        <button onClick={() => removeFromMtWatchlist(sym)} className="text-[#444] hover:text-[#ff0000] transition-colors ml-0.5">
                          <X size={10} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {mtWatchlist.length === 0 && (
                  <div className="text-center py-10 text-[#333] text-sm border border-dashed border-[#1a1a1a] rounded-2xl">
                    {t.watchlistEmpty}
                  </div>
                )}
                {mtWatchlistData.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {mtWatchlistData.map((d) => (
                      <CoinCard key={d.ticker?.symbol} data={d} rank={null} onAddToTrendBot={addMtSiaPair} trendBotPairs={mtSiaPairs} t={t} mode="metatrader" />
                    ))}
                  </div>
                )}
                {mtWatchlist.length > 0 && mtWatchlistData.length === 0 && mtWatchlistLoading && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {mtWatchlist.map((_, i) => <SkeletonCard key={i} />)}
                  </div>
                )}
              </>
            ) : (
              <>
                {mtCoinData.length === 0 && mtLoading && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {Array.from({ length: 7 }).map((_, i) => <SkeletonCard key={i} />)}
                  </div>
                )}

                {mtCoinData.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {mtCoinData.map((d, i) => (
                      <CoinCard key={d.ticker?.symbol || i} data={d} rank={i + 1} onAddToTrendBot={addMtSiaPair} trendBotPairs={mtSiaPairs} t={t} mode="metatrader" />
                    ))}
                  </div>
                )}

                {mtCoinData.length === 0 && !mtLoading && tdKeySet && (
                  <div className="bg-[#141414] border border-[#ff000033] rounded-2xl p-6 text-center max-w-md mx-auto">
                    <p className="text-[#ff6666] font-bold text-sm mb-1">{t.noDataReceived}</p>
                    <p className="text-[#666] text-xs mb-4">
                      {mtError ? mtError : t.apiKeyInvalid}
                    </p>
                    <input
                      type="text"
                      value={tdKeyInput}
                      onChange={e => setTdKeyInput(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && handleSaveTdKey()}
                      placeholder={t.pasteTdApiKey}
                      className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#818cf8] rounded-xl px-4 py-2.5 text-sm text-white placeholder-[#444] outline-none transition-colors mb-3"
                    />
                    <div className="flex gap-2 justify-center">
                      <button
                        onClick={handleSaveTdKey}
                        disabled={!tdKeyInput.trim()}
                        className="px-6 py-2 bg-[#818cf8] hover:bg-[#6366f1] disabled:opacity-40 text-white text-sm font-bold rounded-xl transition-colors"
                      >
                        {t.saveRetry}
                      </button>
                      <button
                        onClick={fetchMT}
                        className="px-6 py-2 bg-[#141414] border border-[#333] hover:border-[#555] text-[#888] hover:text-white text-sm font-bold rounded-xl transition-colors"
                      >
                        {t.retry}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )
          )}
        </div>

        {mode === 'crypto' && <SearchPanel t={t} />}


        <p className="text-center text-[#222] text-xs pb-2">
          {t.footerMain}
        </p>
        <p className="text-center pb-2">
          <button onClick={() => setShowEasterEgg(true)} className="text-[#1a1a1a] hover:text-[#444] text-[9px] transition-colors duration-300 bg-transparent border-none cursor-pointer">📖</button>
        </p>
        <p className="text-center text-[#222] text-[10px] pb-4 max-w-xl mx-auto leading-relaxed">
          {t.footerDisclaimer}
        </p>
      </div>

      <MtSiaBot mtSiaPairs={mtSiaPairs} onAddPair={addMtSiaPair} onRemovePair={removeMtSiaPair} onClearPairs={clearMtSiaPairs} open={mtSiaOpen} onToggleOpen={setMtSiaOpen} t={t} />

      {showRiskInfo && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/70" onClick={() => setShowRiskInfo(false)}>
          <div className="relative w-[90vw] max-w-lg bg-[#111] border border-[#ff444433] rounded-2xl p-6 shadow-2xl mx-4 max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <button onClick={() => setShowRiskInfo(false)} className="absolute top-3 right-4 text-[#555] hover:text-white text-lg leading-none">×</button>
            <div className="flex items-center gap-2 mb-4">
              <span className="flex items-center justify-center w-7 h-7 rounded-full bg-[#ff000022] border border-[#ff444466] text-[#ff4444] text-[15px] font-black" style={{ fontStyle: 'italic' }}>i</span>
              <h2 className="text-white font-bold text-sm">Risk Disclosure & Operational Guidelines</h2>
            </div>
            <div className="space-y-4 text-[11px] leading-relaxed text-[#999]">
              <p>Trading with automated systems involves significant risk, as these bots typically follow rigid algorithms for market entry and exit. It is critical to recognize that historical backtesting results are not a guarantee of future performance. For a more comprehensive strategy, utilize the real-time open positions of these bots as a supplementary data point for your own technical analysis.</p>
              <div>
                <p className="text-[#f59e0b] font-bold mb-2">System-Specific Protocols</p>
                <p className="text-[#777] mb-3">To ensure optimal risk management, please adhere to the following guidelines based on the tool you are utilizing:</p>
                <div className="space-y-3">
                  <div>
                    <p className="text-[#3b82f6] font-bold mb-1">⟢ NOVA</p>
                    <ul className="space-y-1 pl-2">
                      <li><span className="text-white font-semibold">Leverage Limits:</span> Do not exceed 5x leverage if positions are left unattended overnight or if you are not actively monitoring the market.</li>
                      <li><span className="text-white font-semibold">Manual Oversight:</span> Whenever possible, prioritize closing positions manually to ensure execution aligns with current market conditions.</li>
                    </ul>
                  </div>
                  <div>
                    <p className="text-[#7c3aed] font-bold mb-1">👧 SIA</p>
                    <ul className="space-y-1 pl-2">
                      <li><span className="text-white font-semibold">Duration & Volatility:</span> SIA may maintain open positions for up to three days. Given the inherent volatility of the cryptocurrency market, exercise caution and ensure your risk tolerance accounts for multi-day price fluctuations.</li>
                    </ul>
                  </div>
                  <div>
                    <p className="text-[#10b981] font-bold mb-1">👧🏻 EVA</p>
                    <ul className="space-y-1 pl-2">
                      <li><span className="text-white font-semibold">Long-Term Stability:</span> When properly optimized with the best settings for a specific asset, EVA is designed to be more resilient over extended periods, making it suitable for a "set and forget" approach.</li>
                    </ul>
                  </div>
                </div>
              </div>
              <div>
                <p className="text-[#ff4444] font-bold mb-2">⚠ API Rate Limits</p>
                <p>To mitigate rate limit risks when running multiple bots, distribute traffic across unique API keys. The most effective strategy is to utilize Bybit sub-accounts, assigning a dedicated account to each bot. Or have one bot running on Bybit and one on Binance.</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {showEasterEgg && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80" onClick={() => setShowEasterEgg(false)}>
          <div className="relative w-[90vw] max-w-lg bg-[#111] border border-[#333] rounded-2xl p-6 shadow-2xl mx-4 max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <button onClick={() => setShowEasterEgg(false)} className="absolute top-3 right-4 text-[#555] hover:text-white text-lg leading-none">×</button>
            <div className="flex items-center gap-2 mb-4">
              <span className="text-xl">📖</span>
              <h2 className="text-white font-bold text-sm">$100 to a Million</h2>
            </div>
            <div className="space-y-3 text-[11px] leading-relaxed text-[#999]">
              <p>It goes like this...</p>
              <p><span className="text-white font-semibold">The First Month:</span> You invest 100 EUR... by the end of the current month, you must make a 12% profit on the invested 100 EUR so that you have 112 EUR at the end of the month.</p>
              <p><span className="text-white font-semibold">The Second Month:</span> You invest another 100 EUR and, by the end of the month, make a new 12% profit based on the previous profit/investment, so that you have 237 EUR at the end of the month.</p>
              <p><span className="text-white font-semibold">The Third Month:</span> You repeat this so that at the end of the month you have a total of 337.9 EUR.</p>
              <p>You do the same for the fifth, sixth, and twelfth months so that at the end of the first year, you have 2,702 EUR.</p>
              <p>At the beginning of the sixth year, from your monthly investments and profits of 100 EUR, we would have 1,049,949 EUR.</p>
              <p>If you can afford to invest 1,000 EUR. You would reach a million by the middle of the fourth year.</p>
              <p>For many 100 EUR a month is a lot of money, but even if you invested only 50 EUR every month, you would still reach a million within six years... but <span className="text-white italic">"One Hundred to a Million"</span> just sounds better.</p>
              <p className="text-white font-semibold mt-2">Now for the main question...</p>
              <p className="text-white font-bold">HOW DO I GET A GUARANTEED 12% PER MONTH?</p>
              <p className="text-white font-semibold">To be honest...</p>
              <p>Nothing is guaranteed.</p>
              <p>The market is unpredictable; you don't have time to monitor it; you have children, friends, a job, etc.</p>
              <p>Personally... I am not a financial advisor with the right to advise anyone on where to invest your hard-earned money. I am a realist: when something sounds too good to be true, it usually is.</p>
              <p>However, I know that this is the BEST and ONLY way that offers you the possibility of REAL EARNINGS wherever you are... at home, on holiday, in bed, and without the need for prior education or knowledge. Trading enables immediate earning -large earnings - regardless of who you are.</p>
              <p className="text-white font-semibold">If you are ready for this journey.</p>
              <p className="text-white font-bold">Welcome to PulseTrend</p>
            </div>
            <div className="mt-5 text-center">
              <a
                href="https://a.co/d/0ehUumXo"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block bg-[#f59e0b] hover:bg-[#fbbf24] text-black font-bold text-xs px-5 py-2.5 rounded-xl transition-colors duration-200"
              >
                Get the Book on Amazon →
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function SkeletonCard() {
  return (
    <div className="bg-[#141414] border border-[#1e1e1e] rounded-2xl p-5 animate-pulse">
      <div className="flex gap-3 mb-4">
        <div className="w-8 h-8 rounded-full bg-[#222]" />
        <div className="flex-1 space-y-2">
          <div className="h-3 bg-[#222] rounded w-2/3" />
          <div className="h-2 bg-[#1a1a1a] rounded w-1/3" />
        </div>
      </div>
      <div className="h-7 bg-[#222] rounded w-3/4 mb-2" />
      <div className="h-3 bg-[#1a1a1a] rounded w-1/3 mb-4" />
      <div className="grid grid-cols-2 gap-2">
        {[0,1,2,3].map(i => <div key={i} className="h-12 bg-[#0d0d0d] rounded-xl" />)}
      </div>
    </div>
  )
}
