import { useState, useEffect, useCallback, useRef } from 'react'
import { RefreshCw, WifiOff, Key, Plus, X, Volume2, VolumeX, Sun, Moon } from 'lucide-react'
import ApiKeyModal from './components/ApiKeyModal'
import CoinCard from './components/CoinCard'
import SentimentBar from './components/SentimentBar'
import SearchPanel from './components/SearchPanel'
import TradingBot from './components/TradingBot'
import EvaBot from './components/EvaBot'
import { ChevronDown } from 'lucide-react'
import { getTopCoins, getTopCoinsByVolume, getBiggestGainers, getBiggestLosers, getKlines, searchFutures, getTicker } from './services/bybit'
import * as TD from './services/twelvedata'
import { getBatchKlines as tdGetBatchKlines } from './services/twelvedata'
import { calcSignals, calcVwap, calcEma200, calcRocketRegime, calcTrendDuration, calcPriceActionDuration } from './services/signals'
import { T } from './i18n'

const TF_BASE = '5'   // 5m — main signals on cards
const TF_HTF  = '60'  // 1h — structure reference

export default function App() {
  const [showModal,  setShowModal]  = useState(false)
  const [coinData,   setCoinData]   = useState([])
  const [loading,    setLoading]    = useState(false)
  const [lastUpdate, setLastUpdate] = useState(null)
  const [error,      setError]      = useState(null)
  const [connected,  setConnected]  = useState(false)
  const [sortMode,   setSortMode]   = useState('marketcap') // 'marketcap' | 'volume' | 'gainers' | 'losers' | 'watchlist'
  const [dropOpen,   setDropOpen]   = useState(false)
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
  const [botPairsByExchange, setBotPairsByExchange] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('bot_pairs_by_exchange') || 'null')
      if (stored && (stored.bybit || stored.okx || stored.binance)) return stored
      // Migrate legacy flat bot_pairs into bybit bucket
      const legacy = JSON.parse(localStorage.getItem('bot_pairs') || '[]')
      return { bybit: legacy, okx: [], binance: [] }
    } catch { return { bybit: [], okx: [], binance: [] } }
  })
  const [botActiveTab, setBotActiveTab] = useState('bybit') // which exchange tab is active in TradingBot
  const [lang, setLang] = useState(() => localStorage.getItem('lang') || 'en')
  const t = T[lang]
  const [botOpen, setBotOpen] = useState(false)
  const [evaPairs, setEvaPairs] = useState(() => {
    try { return JSON.parse(localStorage.getItem('eva_pairs') || '[]') } catch { return [] }
  })
  const [evaOpen, setEvaOpen] = useState(false)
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
  const watchIntervalRef = useRef(null)
  const mtIntervalRef = useRef(null)
  const mtWatchIntervalRef = useRef(null)
  const mtWatchSearchRef = useRef(null)

  useEffect(() => {
    if (!localStorage.getItem('bybit_key_set')) setShowModal(true)
  }, [])

  const handleSave = (key, secret) => {
    if (key) {
      localStorage.setItem('bybit_key', key)
      localStorage.setItem('bybit_secret', secret)
    }
    localStorage.setItem('bybit_key_set', '1')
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
            const [klines1m, klines3m, klines5m, klines15m, klines30m, klines1h, klines3h, klines4h, klines8h, klines1d] = await Promise.all([
              getKlines(ticker.symbol, '1',    3000),
              getKlines(ticker.symbol, '3',    3000),
              getKlines(ticker.symbol, '5',    3000),
              getKlines(ticker.symbol, '15',   3000),
              getKlines(ticker.symbol, '30',   3000),
              getKlines(ticker.symbol, '60',   200),
              getKlines(ticker.symbol, '180',  200),
              getKlines(ticker.symbol, '240',  200),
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
            const sig   = calcSignals(klines5m, TF_BASE, htfVwaps, crossEmas)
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
            return { ticker, signal: sig, klines: { k1m: klines1m, k3m: klines3m, k5m: klines5m, k15m: klines15m, k30m: klines30m }, htfVwaps, crossEmas }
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
      getKlines(symbol, '1',   3000),
      getKlines(symbol, '3',   3000),
      getKlines(symbol, '5',   3000),
      getKlines(symbol, '15',  3000),
      getKlines(symbol, '30',  3000),
      getKlines(symbol, '60',  200),
      getKlines(symbol, '180', 200),
      getKlines(symbol, '240', 200),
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
    const sig   = calcSignals(klines5m, TF_BASE, htfVwaps, crossEmas)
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
    return { ticker, signal: sig, klines: { k1m: klines1m, k3m: klines3m, k5m: klines5m, k15m: klines15m, k30m: klines30m }, htfVwaps, crossEmas }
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
    const sig = calcSignals(klines5m, TF_BASE, htfVwaps, crossEmas)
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
    return { ticker, signal: sig, klines: { k1m: klines1m, k3m: null, k5m: klines5m, k15m: klines15m, k30m: klines30m }, htfVwaps, crossEmas }
  }, [])

  // Single-symbol fetch (for watchlist)
  const fetchMTCoinSignal = useCallback(async (symbol) => {
    const ticker = await TD.getTicker(symbol)
    // Fetch intervals sequentially (respects rate limit queue)
    const intervals = [
      ['1',   5000], ['5',   5000], ['15',  1000], ['30',  500],
      ['60',  500],  ['240', 300],  ['D',   300],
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
      // Total = 8 calls (vs. 1 + 7×N before)
      // 5m: 5000 candles = ~17 days history for rich signal stats
      // 1m: 5000 candles = ~3.5 days for trend/price-action indicators
      const intervals = [
        ['1',   5000], ['5',   5000], ['15',  1000], ['30',  500],
        ['60',  500],  ['240', 300],  ['D',   300],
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

  const handleSaveTdKey = () => {
    if (tdKeyInput.trim()) {
      TD.setApiKey(tdKeyInput.trim())
      setTdKeyInput('')
      setTdKeySet(true)
      setMtError(null)
      setMtCoinData([])
      fetchMT()
    }
  }

  // ── Bot pairs ──────────────────────────────────────────────────────────────
  useEffect(() => {
    localStorage.setItem('bot_pairs_by_exchange', JSON.stringify(botPairsByExchange))
  }, [botPairsByExchange])

  // Flat list of all bot pairs across all exchanges (for CoinCard duplicate detection)
  const allBotPairs = [
    ...(botPairsByExchange.bybit || []),
    ...(botPairsByExchange.okx || []),
    ...(botPairsByExchange.binance || []),
  ]

  const addBotPair = (symbol, tf, tfLabel) => {
    const ex = botActiveTab // add to whichever exchange tab is currently active in TradingBot
    setBotPairsByExchange(prev => {
      const list = prev[ex] || []
      if (list.some(p => p.symbol === symbol && p.tf === tf)) return prev // exact same already added
      return { ...prev, [ex]: [...list.filter(p => p.symbol !== symbol), { symbol, tf, tfLabel }] }
    })
  }

  const removeBotPair = (exchange, pairKey) => {
    setBotPairsByExchange(prev => ({
      ...prev,
      [exchange]: (prev[exchange] || []).filter(p => `${p.symbol}_${p.tf}` !== pairKey)
    }))
  }

  const clearBotPairs = (exchange) => {
    setBotPairsByExchange(prev => ({ ...prev, [exchange]: [] }))
  }

  // ── EVA pairs ─────────────────────────────────────────────────────────────
  useEffect(() => {
    localStorage.setItem('eva_pairs', JSON.stringify(evaPairs))
  }, [evaPairs])

  const addEvaPair = (symbol, tf, tfLabel) => {
    if (evaPairs.some(p => p.symbol === symbol && p.tf === tf)) return
    setEvaPairs(prev => [...prev.filter(p => p.symbol !== symbol), { symbol, tf, tfLabel }])
  }

  const removeEvaPair = (pairKey) => {
    setEvaPairs(prev => prev.filter(p => `${p.symbol}_${p.tf}` !== pairKey))
  }

  const clearEvaPairs = () => {
    setEvaPairs([])
  }

  return (
    <div className="min-h-screen bg-[#0d0d0d] text-white" data-theme={theme} onClick={() => { dropOpen && setDropOpen(false); mtDropOpen && setMtDropOpen(false) }}>
      {showModal && (
        <ApiKeyModal
          onSave={handleSave}
          onSkip={() => { localStorage.setItem('bybit_key_set', '1'); setShowModal(false) }}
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
              title={soundEnabled ? 'Sound alerts ON' : 'Sound alerts OFF'}
            >
              {soundEnabled ? <Volume2 size={15} className="text-[#05a70a]" /> : <VolumeX size={15} className="text-[#555]" />}
            </button>

            {/* Theme toggle */}
            <button
              onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}
              className="p-2 rounded-xl bg-[#141414] border border-[#222] hover:border-[#444] transition-colors"
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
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
              title={lang === 'en' ? 'Switch to Slovenian' : 'Switch to English'}
            >
              {lang === 'en' ? '🇸🇮 SL' : '🇬🇧 EN'}
            </button>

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
            <WifiOff size={16} /> {error} — Check connection or refresh.
          </div>
        )}

        {(sortMode === 'watchlist' ? watchlistData.length > 0 : coinData.length > 0) && (
          <SentimentBar coinData={coinData} watchlistData={watchlistData} sortMode={sortMode} btcRocket={btcRocketState} btcSignal={(coinData.find(d => d.ticker?.symbol === 'BTCUSDT') || watchlistData.find(d => d.ticker?.symbol === 'BTCUSDT'))?.signal ?? null} t={t} />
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
                      { key: 'marketcap', label: t.topByMarketCap },
                      { key: 'volume',    label: t.topByVolume },
                      { key: 'gainers',   label: t.biggestGainers },
                      { key: 'losers',    label: t.biggestLosers },
                      { key: 'watchlist', label: t.myWatchlist },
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

            {/* Bot button — SIA for crypto, EVA for metatrader */}
            {mode === 'crypto' && (
              <button
                onClick={() => setBotOpen(o => !o)}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-sm font-bold transition-all ${
                  botOpen
                    ? 'bg-[#05a70a22] border-[#05a70a44] text-[#05a70a]'
                    : 'bg-[#141414] border-[#222] text-[#888] hover:border-[#444] hover:text-white'
                }`}
              >
                <span className={`text-base leading-none ${botOpen ? 'animate-pulse' : ''}`}>👩</span>
                SIA
                {allBotPairs.length > 0 && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${botOpen ? 'bg-[#05a70a33] text-[#05a70a]' : 'bg-[#222] text-[#555]'}`}>
                    {allBotPairs.length}
                  </span>
                )}
              </button>
            )}

            {mode === 'metatrader' && (
              <button
                onClick={() => setEvaOpen(o => !o)}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-sm font-bold transition-all ${
                  evaOpen
                    ? 'bg-[#818cf822] border-[#818cf844] text-[#818cf8]'
                    : 'bg-[#141414] border-[#222] text-[#888] hover:border-[#444] hover:text-white'
                }`}
              >
                <span className={`text-base leading-none ${evaOpen ? 'animate-pulse' : ''}`}>👩‍💼</span>
                EVA
                {evaPairs.length > 0 && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${evaOpen ? 'bg-[#818cf833] text-[#818cf8]' : 'bg-[#222] text-[#555]'}`}>
                    {evaPairs.length}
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
                      <CoinCard key={d.ticker?.symbol} data={d} rank={null} onAddToBot={addBotPair} botPairs={allBotPairs} t={t} />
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
                      <CoinCard key={d.ticker?.symbol || i} data={d} rank={i + 1} onAddToBot={addBotPair} botPairs={allBotPairs} t={t} />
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
                  placeholder="Paste your API key..."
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
                  <p className="text-[#818cf8] text-xs font-semibold mb-0.5">⚡ Grow Subscription Required</p>
                  <p className="text-[#666] text-xs">A <span className="text-[#818cf8]">Grow</span> subscription on Twelve Data is required to access the Forex/MT UI correctly.</p>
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
                      <CoinCard key={d.ticker?.symbol} data={d} rank={null} onAddToBot={addEvaPair} botPairs={evaPairs} t={t} mode="metatrader" />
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
                      <CoinCard key={d.ticker?.symbol || i} data={d} rank={i + 1} onAddToBot={addEvaPair} botPairs={evaPairs} t={t} mode="metatrader" />
                    ))}
                  </div>
                )}

                {mtCoinData.length === 0 && !mtLoading && tdKeySet && (
                  <div className="bg-[#141414] border border-[#ff000033] rounded-2xl p-6 text-center max-w-md mx-auto">
                    <p className="text-[#ff6666] font-bold text-sm mb-1">No data received</p>
                    <p className="text-[#666] text-xs mb-4">
                      {mtError ? mtError : 'The API key may be invalid or expired. Please re-enter it below.'}
                    </p>
                    <input
                      type="text"
                      value={tdKeyInput}
                      onChange={e => setTdKeyInput(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && handleSaveTdKey()}
                      placeholder="Paste your Twelve Data API key..."
                      className="w-full bg-[#0d0d0d] border border-[#222] focus:border-[#818cf8] rounded-xl px-4 py-2.5 text-sm text-white placeholder-[#444] outline-none transition-colors mb-3"
                    />
                    <div className="flex gap-2 justify-center">
                      <button
                        onClick={handleSaveTdKey}
                        disabled={!tdKeyInput.trim()}
                        className="px-6 py-2 bg-[#818cf8] hover:bg-[#6366f1] disabled:opacity-40 text-white text-sm font-bold rounded-xl transition-colors"
                      >
                        Save & Retry
                      </button>
                      <button
                        onClick={fetchMT}
                        className="px-6 py-2 bg-[#141414] border border-[#333] hover:border-[#555] text-[#888] hover:text-white text-sm font-bold rounded-xl transition-colors"
                      >
                        Retry
                      </button>
                    </div>
                  </div>
                )}
              </>
            )
          )}
        </div>

        {mode === 'crypto' && <SearchPanel />}


        <p className="text-center text-[#222] text-xs pb-2">
          {t.footerMain}
        </p>
        <p className="text-center text-[#222] text-[10px] pb-4 max-w-xl mx-auto leading-relaxed">
          {t.footerDisclaimer}
        </p>
      </div>

      <TradingBot botPairsByExchange={botPairsByExchange} onRemovePair={removeBotPair} onClearPairs={clearBotPairs} open={botOpen} onToggleOpen={setBotOpen} activeTab={botActiveTab} onTabChange={setBotActiveTab} t={t} />
      <EvaBot evaPairs={evaPairs} onAddPair={addEvaPair} onRemovePair={removeEvaPair} onClearPairs={clearEvaPairs} open={evaOpen} onToggleOpen={setEvaOpen} t={t} />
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
