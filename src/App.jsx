import { useState, useEffect, useCallback, useRef, Component } from 'react'
import { RefreshCw, WifiOff, Key, Plus, X, Volume2, VolumeX, Sun, Moon, Bell, Megaphone, Trash2 } from 'lucide-react'
import ApiKeyModal from './components/ApiKeyModal'
import CoinCard from './components/CoinCard'
import FreshTrendMenu from './components/FreshTrendMenu'
import ScoreScanMenu from './components/ScoreScanMenu'
import MarketPulse from './components/MarketPulse'
import SentimentBar from './components/SentimentBar'
import SearchPanel from './components/SearchPanel'
import HitRunBot from './components/HitRunBot'
import { ChevronDown } from 'lucide-react'
import { getTopCoins, getTopCoinsByVolume, getBiggestGainers, getBiggestLosers, getKlines, searchFutures, getTicker, getMarketSource, subscribeMarketSource } from './services/marketData'
import { scanFreshTrends } from './services/freshTrend'
import { scanOverallScores } from './services/scoreScan'
import { calcSignals, calcVwap, calcCurrentTrendEmas, calcRocketRegime, calcTrendDuration, calcPriceActionDuration } from './services/signals'
import { calculateOverallScore } from './services/overallScore'
import { getSignalAlertType, getSignalKey, isSignalGlowActive, resolveAudioContext, scheduleSignalSound, SIGNAL_GLOW_WINDOW_MS, signalTimeMs } from './services/signalAlerts'
import { T } from './i18n'
import { isRetryableMarketError } from './services/marketRetry.js'
import { useMarketRetry } from './hooks/useMarketRetry.js'

const TF_BASE = '5'   // 5m — main signals on cards
const TF_HTF  = '60'  // 1h — structure reference

class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error } }
  render() {
    const language = typeof window !== 'undefined' ? localStorage.getItem('lang') : 'en'
    const t = T[language] || T.en
    if (this.state.error) {
      return (
        <div style={{ background: 'var(--bg-app)', minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem' }}>
          <div style={{ background: '#1a0000', border: '1px solid #ff000044', borderRadius: '12px', padding: '2rem', maxWidth: '600px', width: '100%' }}>
            <p style={{ color: '#ff4444', fontWeight: 'bold', marginBottom: '1rem', fontFamily: 'monospace' }}>{t.runtimeError}</p>
            <pre style={{ color: '#ff8888', fontSize: '12px', whiteSpace: 'pre-wrap', fontFamily: 'monospace', marginBottom: '1rem' }}>{this.state.error?.message}</pre>
            <pre style={{ color: 'var(--text-dim)', fontSize: '10px', whiteSpace: 'pre-wrap', fontFamily: 'monospace', maxHeight: '200px', overflow: 'auto' }}>{this.state.error?.stack}</pre>
            <button onClick={() => this.setState({ error: null })} style={{ marginTop: '1rem', background: 'var(--bg-inner)', border: '1px solid var(--border-xhi)', color: 'var(--text-main)', padding: '0.5rem 1rem', borderRadius: '8px', cursor: 'pointer' }}>{t.retry}</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

export default function App() {
  return <ErrorBoundary><Dashboard /></ErrorBoundary>
}

function Dashboard() {
  const [showModal,  setShowModal]  = useState(false)
  const [coinData,   setCoinData]   = useState([])
  const [loading,    setLoading]    = useState(false)
  const [lastUpdate, setLastUpdate] = useState(null)
  const [error,      setError]      = useState(null)
  const [connected,  setConnected]  = useState(false)
  const [marketSource, setMarketSource] = useState(getMarketSource)
  useEffect(() => subscribeMarketSource(() => setMarketSource(getMarketSource())), [])
  const [historyProgress, setHistoryProgress] = useState(null)
  const [marketRetryFailure, setMarketRetryFailure] = useState(null)
  const [watchRetryFailure, setWatchRetryFailure] = useState(null)
  const marketRetryRef = useRef(null)
  const watchRetryRef = useRef(null)
  useEffect(() => { marketRetryRef.current = marketRetryFailure }, [marketRetryFailure])
  useEffect(() => { watchRetryRef.current = watchRetryFailure }, [watchRetryFailure])
  const [sortMode,   setSortMode]   = useState('marketcap') // marketcap | volume | gainers | losers | freshtrend | scorescan | watchlist
  const [dropOpen,   setDropOpen]   = useState(false)
  const [scanProgress, setScanProgress] = useState(null)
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
    } catch {
      // Non-critical action; keep the dashboard responsive.
    }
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
    } catch {
      // Non-critical action; keep the dashboard responsive.
    }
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
    } catch {
      // Non-critical action; keep the dashboard responsive.
    }
  }
  const [hitrunBotPairsByExchange, setHitrunBotPairsByExchange] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('hitrun_bot_pairs_by_exchange') || 'null')
      if (stored && (stored.bybit || stored.binance)) {
        return { bybit: stored.bybit || [], binance: stored.binance || [] }
      }
      return { bybit: [], binance: [] }
    } catch { return { bybit: [], binance: [] } }
  })
  const [hitrunBotActiveTab, setHitrunBotActiveTab] = useState('bybit')
  const [hitrunBotOpen, setHitrunBotOpen] = useState(false)
  const [lang, setLang] = useState(() => localStorage.getItem('lang') || 'en')
  const t = T[lang]
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'dark')

  useEffect(() => {
    localStorage.setItem('lang', lang)
    document.documentElement.lang = lang
  }, [lang])
  useEffect(() => {
    localStorage.setItem('theme', theme)
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])
  const prevSignalKeysRef = useRef(new Set())
  const audioContextRef = useRef(null)
  const nextSoundAtRef = useRef(0)
  const pendingSignalAlertsRef = useRef([])
  const soundEnabledRef = useRef(soundEnabled)
  const watchSearchRef = useRef(null)
  const intervalRef = useRef(null)
  const marketFetchIdRef = useRef(0)
  const marketRunningRef = useRef(0)
  const watchRunningRef = useRef(false)
  const watchFetchIdRef = useRef(0)
  const marketCapDataRef = useRef([])
  const coinDataRef = useRef([])
  useEffect(() => { coinDataRef.current = coinData }, [coinData])
  const watchIntervalRef = useRef(null)

  // On startup: restore keys from file backup if localStorage is missing them (e.g. after reinstall)
  useEffect(() => {
    const isElectron = typeof window.electronAPI?.loadKeys === 'function'
    if (isElectron && !localStorage.getItem('bybit_key_set')) {
      window.electronAPI.loadKeys().then(saved => {
        if (saved?.bybit_key) {
          localStorage.setItem('bybit_key',     saved.bybit_key)
          localStorage.setItem('bybit_secret',  saved.bybit_secret || '')
          localStorage.setItem('bybit_key_set', '1')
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
        bnb_key:         localStorage.getItem('bnb_key')         || '',
        bnb_secret:      localStorage.getItem('bnb_secret')      || '',
      })
    }
    setShowModal(false)
  }

  // ── Sound alerts ─────────────────────────────────────────────────────────
  const getAudioContext = useCallback(() => {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext
    const context = resolveAudioContext(audioContextRef.current, AudioContextClass)
    if (context !== audioContextRef.current) nextSoundAtRef.current = 0
    audioContextRef.current = context
    return context
  }, [])

  const scheduleAlert = useCallback((context, type) => {
    const startAt = Math.max(context.currentTime + 0.02, nextSoundAtRef.current)
    nextSoundAtRef.current = scheduleSignalSound(context, type, startAt) + 0.08
  }, [])

  const flushPendingAlerts = useCallback((context) => {
    if (!soundEnabledRef.current || context?.state !== 'running') return
    const now = Date.now()
    const pending = pendingSignalAlertsRef.current
    pendingSignalAlertsRef.current = []
    pending
      .filter(alert => alert.expiresAt > now)
      .forEach(alert => scheduleAlert(context, alert.type))
  }, [scheduleAlert])

  const unlockAudio = useCallback(() => {
    if (!soundEnabledRef.current) return
    try {
      const context = getAudioContext()
      if (!context) return
      if (context.state === 'running') {
        flushPendingAlerts(context)
      } else if (context.state === 'suspended') {
        context.resume().then(() => flushPendingAlerts(context)).catch(() => {})
      }
    } catch {
      // Browsers can decline audio until a direct user interaction.
    }
  }, [flushPendingAlerts, getAudioContext])

  const playSignalAlert = useCallback((type, signalAt) => {
    if (!soundEnabledRef.current) return
    const context = audioContextRef.current

    if (!context || context.state !== 'running') {
      pendingSignalAlertsRef.current.push({
        type,
        expiresAt: signalAt + SIGNAL_GLOW_WINDOW_MS,
      })
      pendingSignalAlertsRef.current = pendingSignalAlertsRef.current.slice(-100)
      return
    }

    try {
      scheduleAlert(context, type)
    } catch {
      // Sound is optional; alert failures must not interrupt market updates.
    }
  }, [scheduleAlert])

  const toggleSound = useCallback(() => {
    const nextEnabled = !soundEnabledRef.current
    soundEnabledRef.current = nextEnabled
    setSoundEnabled(nextEnabled)

    if (nextEnabled) {
      unlockAudio()
    } else {
      const context = audioContextRef.current
      audioContextRef.current = null
      nextSoundAtRef.current = 0
      pendingSignalAlertsRef.current = []
      context?.close().catch(() => {})
    }
  }, [unlockAudio])

  useEffect(() => {
    const handleInteraction = () => unlockAudio()
    window.addEventListener('pointerdown', handleInteraction, { capture: true })
    window.addEventListener('keydown', handleInteraction, { capture: true })
    return () => {
      window.removeEventListener('pointerdown', handleInteraction, { capture: true })
      window.removeEventListener('keydown', handleInteraction, { capture: true })
      const context = audioContextRef.current
      audioContextRef.current = null
      pendingSignalAlertsRef.current = []
      context?.close().catch(() => {})
    }
  }, [unlockAudio])

  // Detect the newest signal on each card using the same five-minute condition as its glow.
  const detectNewSignals = useCallback((allData) => {
    const newEntries = []

    for (const data of allData) {
      const symbol = data.ticker?.symbol || data.signal?.symbol
      const signal = data.signal?.recentSignals?.[0]
      const key = getSignalKey(symbol, signal)
      if (!key || prevSignalKeysRef.current.has(key)) continue

      prevSignalKeysRef.current.add(key)
      if (isSignalGlowActive(signal)) {
        newEntries.push({ type: getSignalAlertType(signal), time: signalTimeMs(signal) })
      }
    }

    // Keep duplicate protection bounded during long-running dashboard sessions.
    if (prevSignalKeysRef.current.size > 5000) {
      prevSignalKeysRef.current = new Set([...prevSignalKeysRef.current].slice(-2500))
    }

    newEntries
      .sort((a, b) => a.time - b.time)
      .forEach(entry => playSignalAlert(entry.type, entry.time))
  }, [playSignalAlert])

  useEffect(() => {
    soundEnabledRef.current = soundEnabled
    localStorage.setItem('sound_alerts', soundEnabled ? 'on' : 'off')
  }, [soundEnabled])

  const fetchAll = useCallback(async () => {
    const fetchId = ++marketFetchIdRef.current
    const isCancelled = () => marketFetchIdRef.current !== fetchId
    const getViewKlines = (symbol, interval, limit) => getKlines(symbol, interval, limit, { isCancelled })
    if (sortMode === 'watchlist') { marketRunningRef.current = 0; setLoading(false); setError(null); setMarketRetryFailure(null); return }
    marketRunningRef.current = fetchId
    setHistoryProgress(null)
    setLoading(true)
    setError(null)

    try {
      if (sortMode === 'freshtrend') {
        setScanProgress({ phase: 'starting', scanned: 0, total: 0, matches: 0, failures: 0 })
        const freshCards = await scanFreshTrends((progress) => {
          if (marketFetchIdRef.current === fetchId) setScanProgress(progress)
        }, isCancelled, { onResults: cards => {
          if (!isCancelled()) { setCoinData(cards); detectNewSignals(cards) }
        } })
        if (marketFetchIdRef.current !== fetchId) return

        setCoinData(freshCards)
        detectNewSignals(freshCards)
        setConnected(true)
        setLastUpdate(new Date())
        setMarketRetryFailure(null)
        return
      }

      if (sortMode === 'scorescan') {
        setScanProgress({ phase: 'starting', scanned: 0, total: 0, matches: 0, bullish: 0, bearish: 0, failures: 0 })
        const scoreRows = await scanOverallScores(
          (progress) => {
            if (marketFetchIdRef.current === fetchId) setScanProgress(progress)
          },
          isCancelled,
          { onResults: rows => { if (!isCancelled()) setCoinData(rows) } },
        )
        if (marketFetchIdRef.current !== fetchId) return

        setCoinData(scoreRows)
        setConnected(true)
        setLastUpdate(new Date())
        setMarketRetryFailure(null)
        return
      }

      setScanProgress(null)
      const fetchMap = { marketcap: getTopCoins, volume: getTopCoinsByVolume, gainers: getBiggestGainers, losers: getBiggestLosers }
      const tickers = await (fetchMap[sortMode] || getTopCoins)(10)
      if (marketFetchIdRef.current !== fetchId) return
      // Show prices immediately; each completed history replaces its own card.
      const previousCards = new Map(coinDataRef.current.map(d => [d.ticker?.symbol, d]))
      const progressive = tickers.map(ticker => {
        const previous = previousCards.get(ticker.symbol)
        return previous?.ticker?.source === ticker.source ? { ...previous, ticker } : { ticker, signal: null }
      })
      setCoinData([...progressive])
      setHistoryProgress({ loaded: 0, total: tickers.length })
      let completed = 0
      let nextTicker = 0
      let btcRocket = 0

      const buildCard = async (ticker) => {
          try {
            // Fetch all required timeframes in parallel (including 1m for candle color)
            // k3m at 17280 retains the existing Kite+Goose backtest window. k1m at 2880 for EMA200 warmup.
            // k5m at 17280 = 60 days. HTF bars scaled to match 60-day window.
            const [klines1m, klines3m, klines5m, klines15m, klines30m, klines1h, klines3h, klines4h, klines8h, klines1d] = await Promise.all([
              getViewKlines(ticker.symbol, '1',    2880),
              getViewKlines(ticker.symbol, '3',    17280),
              getViewKlines(ticker.symbol, '5',    17280), // 60 days of 5m bars
              getViewKlines(ticker.symbol, '15',   5760),  // 60 days of 15m bars
              getViewKlines(ticker.symbol, '30',   2880),  // 60 days of 30m bars
              getViewKlines(ticker.symbol, '60',   1440),  // 60 days of 1h bars
              getViewKlines(ticker.symbol, '180',  480),   // 60 days of 3h bars (480 × 3h = 60d)
              getViewKlines(ticker.symbol, '240',  360),   // 60 days of 4h bars (360 × 4h = 60d)
              getViewKlines(ticker.symbol, '480',  200),
              getViewKlines(ticker.symbol, 'D',    200),
            ])
            const k8hData = klines8h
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
            const crossEmas = calcCurrentTrendEmas(klines1m, klines5m)
            const sig1h = calcSignals(klines1h, TF_HTF,  htfVwaps)
            const sig   = calcSignals(klines5m, TF_BASE, htfVwaps, crossEmas, { k30m: klines30m, k1h: klines1h, k3h: klines3h, k4h: klines4h })
            // Rocket regime: scan 1H bars with per-bar aligned VWAP+EMA data
            const rocket = calcRocketRegime({
              k1m: klines1m, k5m: klines5m, k30m: klines30m, k1h: klines1h,
              k3h: klines3h, k4h: klines4h, k8h: k8hData, k1d: klines1d,
            })
            if (!sig || !sig1h) throw new Error(`Unable to calculate signals for ${ticker.symbol}`)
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
          } catch (signalError) {
            return { ticker, signal: null, signalError: signalError.message, signalFailure: signalError }
          }
      }
      // Bound downloads so the first cards finish instead of ten long histories competing.
      const withSignals = new Array(tickers.length)
      await Promise.all(Array.from({ length: Math.min(3, tickers.length) }, async () => {
        while (marketFetchIdRef.current === fetchId) {
          const index = nextTicker++
          if (index >= tickers.length) return
          const card = await buildCard(tickers[index])
          withSignals[index] = card
          if (marketFetchIdRef.current !== fetchId) return
          progressive[index] = card
          completed += 1
          setCoinData([...progressive])
          setHistoryProgress({ loaded: completed, total: tickers.length })
          if (card.signal) { setConnected(true); detectNewSignals([card]) }
        }
      }))

      if (marketFetchIdRef.current !== fetchId) return

      // If BTC is in the coin list, prefer its already-computed rocket regime
      const btcInList = withSignals.find(d => d.ticker?.symbol === 'BTCUSDT' && d.signal?.rocketRegime != null)
      if (btcInList) btcRocket = btcInList.signal.rocketRegime
      // Persist non-zero value so rocket never flashes grey between refreshes
      if (btcRocket !== 0) setBtcRocketState(btcRocket)
      if (!withSignals.some(d => d.signal)) throw withSignals[0]?.signalFailure || new Error('No signals could be loaded')
      const finalData = withSignals.map(d => ({ ...d, btcRocket }))
      setCoinData(finalData)
      if (sortMode === 'marketcap') marketCapDataRef.current = finalData
      detectNewSignals(finalData)
      setLastUpdate(new Date())
      const failedCard = withSignals.find(d => d.signalFailure && isRetryableMarketError(d.signalFailure))
      setMarketRetryFailure(failedCard?.signalFailure || null)
      if (failedCard) setError(failedCard.signalError)
    } catch (e) {
      if (marketFetchIdRef.current === fetchId) {
        setError(e.message)
        setMarketRetryFailure(isRetryableMarketError(e) ? e : null)
        setConnected(false)
      }
    } finally {
      if (marketFetchIdRef.current === fetchId) { setLoading(false); marketRunningRef.current = 0 }
    }
  }, [sortMode, detectNewSignals])

  const marketRetrySeconds = useMarketRetry(marketRetryFailure, loading, fetchAll, sortMode)

  useEffect(() => {
    fetchAll()
    const refreshInterval = sortMode === 'freshtrend' || sortMode === 'scorescan' ? 5 * 60_000 : 60_000
    intervalRef.current = setInterval(() => { if (!marketRunningRef.current && !marketRetryRef.current) fetchAll() }, refreshInterval)
    return () => {
      clearInterval(intervalRef.current)
      // Stop paginated public history for a departed view immediately.
      marketFetchIdRef.current += 1
    }
  }, [fetchAll, sortMode])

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
    const k8hData = klines8h
    const htfVwaps = { v30: calcVwap(klines30m), v60: calcVwap(klines1h), v180: calcVwap(klines3h), v240: calcVwap(klines4h), v480: calcVwap(k8hData), v1440: calcVwap(klines1d) }
    const crossEmas = calcCurrentTrendEmas(klines1m, klines5m)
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
    const requestId = ++watchFetchIdRef.current
    if (watchlist.length === 0) { setWatchRetryFailure(null); setWatchlistData([]); watchRunningRef.current = false; setWatchlistLoading(false); return }
    watchRunningRef.current = true
    setWatchlistLoading(true)
    try {
      const results = await Promise.all(watchlist.map(sym => fetchCoinSignal(sym).catch(error => ({ ticker: { symbol: sym, source: getMarketSource(), price: 0 }, signal: null, signalError: error.message, signalFailure: error }))))
      if (watchFetchIdRef.current !== requestId) return
      const filtered = results.filter(Boolean)
      setWatchlistData(filtered)
      const failedCard = filtered.find(d => d.signalFailure && isRetryableMarketError(d.signalFailure))
      setWatchRetryFailure(failedCard?.signalFailure || null)
      detectNewSignals(filtered)
    } finally {
      if (watchFetchIdRef.current === requestId) { setWatchlistLoading(false); watchRunningRef.current = false }
    }
  }, [watchlist, fetchCoinSignal, detectNewSignals])

  const watchRetrySeconds = useMarketRetry(watchRetryFailure, watchlistLoading, fetchWatchlist, watchlist.join('|'))

  useEffect(() => {
    fetchWatchlist()
    clearInterval(watchIntervalRef.current)
    watchIntervalRef.current = setInterval(() => { if (!watchRunningRef.current && !watchRetryRef.current) fetchWatchlist() }, 60_000)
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

  // ── Hit & Run Bot pairs ─────────────────────────────────────────────────────
  useEffect(() => {
    localStorage.setItem('hitrun_bot_pairs_by_exchange', JSON.stringify(hitrunBotPairsByExchange))
  }, [hitrunBotPairsByExchange])

  const allHitrunBotPairs = [
    ...(hitrunBotPairsByExchange.bybit || []),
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

  return (
    <div className="min-h-screen bg-[#0d0d0d] text-white" data-theme={theme} onClick={() => { if (dropOpen) setDropOpen(false) }}>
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
            <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="PulseTrend" className="w-8 h-8" />
            <h1 className="text-white font-bold text-lg leading-tight">PulseTrend</h1>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-[#141414] border border-[#222] rounded-full text-xs">
              <span className={`w-2 h-2 rounded-full ${connected ? 'bg-[#05a70a] live-dot' : 'bg-[#ff0000]'}`} />
              <span className={connected ? 'text-[#05a70a]' : 'text-[#ff0000]'}>
                {connected ? t.live : loading ? t.connecting : t.offline}
                {marketSource && <span className="ml-1 text-[#888]">· {marketSource}</span>}
              </span>
            </div>

            <MarketPulse
              key={lang}
              t={t}
              lang={lang}
              onLoadPair={fetchCoinSignal}
              onAddToWatchlist={addToWatchlist}
              watchlist={watchlist}
              onAddToHitrunBot={addHitrunBotPair}
              novaPairs={allHitrunBotPairs}
            />

            {lastUpdate && (
              <span className="text-[#333] text-xs hidden sm:block">
                {lastUpdate.toLocaleTimeString()}
              </span>
            )}

            <button
              onClick={fetchAll}
              disabled={loading}
              title={t.refreshData}
              aria-label={t.refreshData}
              className="p-2 rounded-xl bg-[#141414] border border-[#222] hover:border-[#444] transition-colors disabled:opacity-50"
            >
              <RefreshCw size={15} className={`text-[#888] ${loading ? 'spin' : ''}`} />
            </button>

            <button
              onClick={toggleSound}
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
                title={t.announcements}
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
                      <span className="text-white font-bold text-[13px] select-none cursor-default" onClick={(e) => { if (e.detail === 3) setLanicorShowAdmin(v => !v) }}>{t.announcements}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {lanicorAdmin && (
                        <button onClick={() => setLanicorShowAdmin(v => !v)} className={`text-[10px] font-bold px-2 py-0.5 rounded-md transition-colors ${lanicorShowAdmin ? 'bg-[#f59e0b22] text-[#f59e0b]' : 'text-[#333] hover:text-[#888]'}`}>
                          {t.admin}
                        </button>
                      )}
                      <button onClick={() => setLanicorOpen(false)} title={t.close} aria-label={t.close} className="text-[#444] hover:text-[#888] transition-colors">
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
                        placeholder={t.writeMessage}
                        className="w-full bg-[#141414] border border-[#222] rounded-lg px-3 py-2 text-[12px] text-white placeholder-[#333] resize-none focus:outline-none focus:border-[#f59e0b44]"
                        rows={3}
                      />
                      <div className="flex items-center justify-between mt-2">
                        <div className="flex gap-1.5">
                          {[['info', '#3b82f6'], ['warning', '#f59e0b'], ['success', '#05a70a']].map(([kind, c]) => (
                            <button
                              key={kind}
                              onClick={() => setLanicorType(kind)}
                              className="w-5 h-5 rounded-full border-2 transition-all flex items-center justify-center"
                              style={{ borderColor: lanicorType === kind ? c : '#222', background: lanicorType === kind ? c + '22' : 'transparent' }}
                              title={kind === 'warning' ? t.announcementWarning : kind === 'success' ? t.announcementSuccess : t.announcementInfo}
                            >
                              <span className="w-2 h-2 rounded-full" style={{ background: c }} />
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-2">
                          <button onClick={handleLanicorLogout} className="text-[9px] text-[#333] hover:text-[#666]">{t.logout}</button>
                          <button
                            onClick={handleLanicorSend}
                            disabled={!lanicorMsg.trim() || lanicorSending}
                            className="px-3 py-1 rounded-lg bg-[#f59e0b] text-black text-[11px] font-bold hover:bg-[#d97706] transition-colors disabled:opacity-30"
                          >
                            {lanicorSending ? t.sending : t.send}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Admin login (hidden, triple-tap the announcements heading to reveal) */}
                  {!lanicorAdmin && lanicorShowAdmin && (
                    <div className="px-3 py-3 border-b border-[#1a1a1a] bg-[#0a0a0a]">
                      <div className="flex gap-2">
                        <input
                          type="password"
                          value={lanicorAdminInput}
                          onChange={e => setLanicorAdminInput(e.target.value)}
                          onKeyDown={e => e.key === 'Enter' && handleLanicorLogin()}
                          placeholder={t.adminPassword}
                          className="flex-1 bg-[#141414] border border-[#222] rounded-lg px-3 py-1.5 text-[11px] text-white placeholder-[#333] focus:outline-none focus:border-[#f59e0b44]"
                        />
                        <button onClick={handleLanicorLogin} className="px-3 py-1.5 rounded-lg bg-[#f59e0b] text-black text-[11px] font-bold hover:bg-[#d97706]">
                          {t.login}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Feed */}
                  <div className="max-h-[360px] overflow-y-auto">
                    {lanicorAnnouncements.length === 0 ? (
                      <div className="px-4 py-8 text-center text-[#333] text-[11px]">{t.noAnnouncements}</div>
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
                                <button onClick={() => handleLanicorDelete(a.id)} title={t.deleteAnnouncement} aria-label={t.deleteAnnouncement} className="opacity-0 group-hover:opacity-100 text-[#333] hover:text-[#f66] transition-all mt-0.5">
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
              title={t.openApiSettings}
              aria-label={t.openApiSettings}
              className="p-2 rounded-xl bg-[#141414] border border-[#222] hover:border-[#444] transition-colors"
            >
              <Key size={15} className="text-[#888]" />
            </button>
          </div>
        </div>

      </div>

      {/* Content */}
      <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">

        {error && (
          <div className="bg-[#ff000011] border border-[#ff000033] rounded-xl p-4 text-[#ff6666] text-sm flex items-center gap-2">
            <WifiOff size={16} /> {error}{marketRetrySeconds == null ? ` — ${t.checkConnection}` : ''}
          </div>
        )}

        {(sortMode === 'watchlist' ? watchRetrySeconds : marketRetrySeconds) != null && (
          <p role="status" className="rounded-xl border border-[#f59e0b33] bg-[#f59e0b0a] px-4 py-3 text-sm text-[#d99a2b]">
            {t.marketAutoRetry(sortMode === 'watchlist' ? watchRetrySeconds : marketRetrySeconds)}
          </p>
        )}

        {(marketCapDataRef.current.length > 0 || (sortMode === 'watchlist' && watchlistData.length > 0)) && (
          <SentimentBar coinData={marketCapDataRef.current} watchlistData={watchlistData} sortMode={sortMode} btcRocket={btcRocketState} btcSignal={(marketCapDataRef.current.find(d => d.ticker?.symbol === 'BTCUSDT') || watchlistData.find(d => d.ticker?.symbol === 'BTCUSDT'))?.signal ?? null} t={t} />
        )}

        {/* Top 10 */}
        <div>
          <div className="flex items-center justify-between mb-4">
            <div className="flex flex-wrap items-center gap-2">
            {/* ── Crypto sort dropdown ── */}
              <div className="relative">
                <button
                  onClick={() => setDropOpen(o => !o)}
                  className="flex items-center gap-2 text-white font-bold text-base bg-[#141414] border border-[#222] hover:border-[#444] rounded-xl px-3 py-2 transition-colors"
                >
                  {{ marketcap: t.topByMarketCap, volume: t.topByVolume, gainers: t.biggestGainers, losers: t.biggestLosers, freshtrend: t.freshTrend, scorescan: t.scoreScan, watchlist: t.myWatchlist }[sortMode]}
                  <ChevronDown size={14} className={`text-[#888] transition-transform ${dropOpen ? 'rotate-180' : ''}`} />
                </button>
                {dropOpen && (
                  <div className="absolute top-full left-0 mt-1 bg-[#141414] border border-[#222] rounded-xl overflow-hidden z-50 min-w-[200px]">
                    {[
                      { key: 'marketcap',   label: t.topByMarketCap },
                      { key: 'volume',      label: t.topByVolume },
                      { key: 'gainers',     label: t.biggestGainers },
                      { key: 'losers',      label: t.biggestLosers },
                      { key: 'freshtrend',  label: t.freshTrend },
                      { key: 'scorescan',   label: t.scoreScan },
                      { key: 'watchlist',   label: t.myWatchlist },
                    ].map(opt => (
                      <button
                        key={opt.key}
                        onClick={() => {
                          // Different views use different row shapes. Clear scan rows
                          // in the same render as the view change, not in a later effect.
                          if (opt.key !== sortMode && [opt.key, sortMode].some(mode => mode === 'freshtrend' || mode === 'scorescan')) {
                            setCoinData([])
                            setScanProgress(null)
                            setLoading(true)
                          }
                          setSortMode(opt.key)
                          setDropOpen(false)
                        }}
                        className={`w-full text-left px-4 py-2.5 text-sm transition-colors ${sortMode === opt.key ? 'text-[#05a70a] bg-[#05a70a11]' : 'text-[#888] hover:text-white hover:bg-[#1a1a1a]'}`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>


            {/* NOVA bot */}
            <HitRunBot
              hitrunBotPairsByExchange={hitrunBotPairsByExchange}
              onRemovePair={removeHitrunBotPair}
              open={hitrunBotOpen}
              onToggleOpen={setHitrunBotOpen}
              activeTab={hitrunBotActiveTab}
              onTabChange={setHitrunBotActiveTab}
              t={t}
            />

            </div>
            {(loading || (sortMode === 'watchlist' && watchlistLoading)) && <div className="w-4 h-4 border-2 border-[#05a70a] border-t-transparent rounded-full spin" />}
          </div>

          {loading && historyProgress && (
            <p role="status" className="text-xs text-[#888]">{t.loadingMarketHistory(historyProgress.loaded, historyProgress.total)}</p>
          )}

          {(sortMode === 'freshtrend' || sortMode === 'scorescan') && scanProgress && (
            <div className="mb-4 rounded-xl border border-[#222] bg-[#111] px-4 py-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-bold text-white">{sortMode === 'scorescan' ? t.scoreScan : t.freshTrend}</p>
                  <p className="mt-0.5 text-[10px] text-[#666]">{sortMode === 'scorescan' ? t.scoreScanDescription : t.freshTrendDescription}</p>
                </div>
                <p className="shrink-0 text-[10px] font-semibold text-[#05a70a]">
                  {sortMode === 'scorescan'
                    ? scanProgress.phase === 'starting'
                      ? t.scoreScanStarting
                      : scanProgress.phase === 'scanning'
                        ? t.scoreScanScanning(scanProgress.scanned, scanProgress.total, scanProgress.bullish, scanProgress.bearish)
                        : t.scoreScanComplete(scanProgress.total, scanProgress.bullish, scanProgress.bearish, scanProgress.failures)
                    : scanProgress.phase === 'starting'
                      ? t.freshTrendStarting
                      : scanProgress.phase === 'scanning'
                        ? t.freshTrendScanning(scanProgress.scanned, scanProgress.total, scanProgress.matches)
                        : scanProgress.phase === 'loading'
                          ? t.freshTrendLoading(scanProgress.loaded, scanProgress.matches)
                          : t.freshTrendComplete(scanProgress.total, scanProgress.matches, scanProgress.failures)}
                </p>
              </div>
              {scanProgress.retryInSeconds > 0 && (
                <p role="status" className="mt-2 text-xs text-[#d99a2b]">{t.scanQueueRetry(scanProgress.retryInSeconds, scanProgress.remaining)}</p>
              )}
              {scanProgress.phase !== 'complete' && (
                <div className="mt-3 h-1 overflow-hidden rounded-full bg-[#1d1d1d]">
                  <div
                    className="h-full rounded-full bg-[#05a70a] transition-[width] duration-300"
                    style={{
                      width: `${scanProgress.phase === 'loading'
                        ? (scanProgress.matches ? (scanProgress.loaded / scanProgress.matches) * 100 : 100)
                        : (scanProgress.total ? (scanProgress.scanned / scanProgress.total) * 100 : 0)}%`,
                    }}
                  />
                </div>
              )}
              {scanProgress.failureReason && (
                <p className="mt-2 text-[9px] text-[#a66]">{t.scanFailureReason(scanProgress.failureReason)}</p>
              )}
              {(scanProgress.failures > 0 || scanProgress.cardFailures > 0) && (
                <p className="mt-2 text-[9px] text-[#a66]">
                  {sortMode === 'scorescan'
                    ? t.scoreScanFailures(scanProgress.failures || 0)
                    : t.freshTrendFailures(scanProgress.failures || 0, scanProgress.cardFailures || 0)}
                </p>
              )}
            </div>
          )}

          {sortMode === 'watchlist' ? (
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
                        return calculateOverallScore(b.signal).score - calculateOverallScore(a.signal).score
                      }
                      if (watchSort === 'change') return (b.ticker?.change24h ?? 0) - (a.ticker?.change24h ?? 0)
                      if (watchSort === 'name') return (a.ticker?.symbol ?? '').localeCompare(b.ticker?.symbol ?? '')
                      return 0
                    }).map((d) => (
                      <CoinCard key={d.ticker?.symbol} data={d} rank={null} onAddToHitrunBot={addHitrunBotPair} hitrunBotPairs={allHitrunBotPairs} t={t} />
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
                {coinData.length === 0 && loading && sortMode !== 'freshtrend' && sortMode !== 'scorescan' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {Array.from({ length: 10 }).map((_, i) => <SkeletonCard key={i} />)}
                  </div>
                )}

                {coinData.length > 0 && sortMode === 'freshtrend' && (
                  <FreshTrendMenu
                    coinData={coinData}
                    onAddToHitrunBot={addHitrunBotPair}
                    t={t}
                  />
                )}

                {coinData.length > 0 && sortMode === 'scorescan' && (
                  <ScoreScanMenu coinData={coinData} t={t} />
                )}

                {coinData.length > 0 && sortMode !== 'freshtrend' && sortMode !== 'scorescan' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {coinData.map((d, i) => (
                      <CoinCard key={d.ticker?.symbol || i} data={d} rank={i + 1} onAddToHitrunBot={addHitrunBotPair} hitrunBotPairs={allHitrunBotPairs} t={t} />
                    ))}
                  </div>
                )}

                {sortMode === 'freshtrend' && !loading && !error && coinData.length === 0 && scanProgress?.phase === 'complete' && (
                  <div className="rounded-2xl border border-dashed border-[#222] py-10 text-center text-sm text-[#555]">
                    {t.freshTrendEmpty}
                  </div>
                )}

                {sortMode === 'scorescan' && !loading && !error && coinData.length === 0 && scanProgress?.phase === 'complete' && (
                  <div className="rounded-2xl border border-dashed border-[#222] py-10 text-center text-sm text-[#555]">
                    {t.scoreScanEmpty}
                  </div>
                )}
              </>
            )}
        </div>

        <SearchPanel t={t} />


        <p className="text-center text-[#222] text-xs pb-2">
          {t.footerMain} {marketSource ? `· ${marketSource}` : ''}
        </p>
        <p className="text-center pb-2">
          <button onClick={() => setShowEasterEgg(true)} className="text-[#1a1a1a] hover:text-[#444] text-[9px] transition-colors duration-300 bg-transparent border-none cursor-pointer">📖</button>
        </p>
        <p className="text-center text-[#222] text-[10px] pb-4 max-w-xl mx-auto leading-relaxed">
          {t.footerDisclaimer}
        </p>
      </div>


      {showEasterEgg && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80" onClick={() => setShowEasterEgg(false)}>
          <div className="relative w-[90vw] max-w-lg bg-[#111] border border-[#333] rounded-2xl p-6 shadow-2xl mx-4 max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <button onClick={() => setShowEasterEgg(false)} title={t.close} aria-label={t.close} className="absolute top-3 right-4 text-[#555] hover:text-white text-lg leading-none">×</button>
            <div className="flex items-center gap-2 mb-4">
              <span className="text-xl">📖</span>
              <h2 className="text-white font-bold text-sm">{t.bookTitle}</h2>
            </div>
            <div className="space-y-3 text-[11px] leading-relaxed text-[#999]">
              <p>{t.bookIntro}</p>
              <p><span className="text-white font-semibold">{t.bookMonthOneTitle}</span> {t.bookMonthOne}</p>
              <p><span className="text-white font-semibold">{t.bookMonthTwoTitle}</span> {t.bookMonthTwo}</p>
              <p><span className="text-white font-semibold">{t.bookMonthThreeTitle}</span> {t.bookMonthThree}</p>
              <p>{t.bookYearOne}</p>
              <p>{t.bookYearSix}</p>
              <p>{t.bookThousand}</p>
              <p>{t.bookFifty}</p>
              <p className="text-white font-semibold mt-2">{t.bookMainQuestion}</p>
              <p className="text-white font-bold">{t.bookGuaranteedQuestion}</p>
              <p className="text-white font-semibold">{t.bookHonest}</p>
              <p>{t.bookNothingGuaranteed}</p>
              <p>{t.bookReality}</p>
              <p>{t.bookDisclaimer}</p>
              <p>{t.bookOpportunity}</p>
              <p className="text-white font-semibold">{t.bookReady}</p>
              <p className="text-white font-bold">{t.bookWelcome}</p>
            </div>
            <div className="mt-5 text-center">
              <a
                href="https://a.co/d/0ehUumXo"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block bg-[#f59e0b] hover:bg-[#fbbf24] text-black font-bold text-xs px-5 py-2.5 rounded-xl transition-colors duration-200"
              >
                {t.bookAmazon}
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
