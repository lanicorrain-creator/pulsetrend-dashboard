import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Clock3,
  Eye,
  LineChart,
  Newspaper,
  RefreshCw,
  Sparkles,
  Star,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react'
import { getFearAndGreed } from '../services/fearGreed'
import { getPulseNewsWatchlist, isPulseNewsCandidate } from '../services/pulseNews'
import { scanMarketSnapshot } from '../services/scoreScan'
import { getRandomTradingQuote } from '../services/tradingQuotes'
import {
  comparePulseSnapshots,
  getHeatmapRows,
  getMarketBreadth,
  getPulseWatchReasonKeys,
  hasFearGreedConflict,
  summarizePulseSnapshot,
} from '../services/pulseNewsInsights'
import CoinCard from './CoinCard'
import TradingViewChart from './TradingViewChart'

function pairName(row) {
  return row?.ticker?.symbol?.replace('USDT', '') || '—'
}

function formatPercent(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return `${number >= 0 ? '+' : ''}${number.toFixed(2)}%`
}

function formatAge(ms) {
  if (!Number.isFinite(ms)) return '—'
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  return minutes < 1 ? '<1m' : `${minutes}m`
}

function formatDelta(value, suffix = '') {
  return `${value > 0 ? '+' : ''}${value}${suffix}`
}

const PREVIOUS_SNAPSHOT_KEY = 'pulse_news_last_snapshot'

function readPreviousSnapshot() {
  try {
    return JSON.parse(localStorage.getItem(PREVIOUS_SNAPSHOT_KEY) || 'null')
  } catch {
    return null
  }
}

function storeSnapshot(snapshot) {
  try {
    localStorage.setItem(PREVIOUS_SNAPSHOT_KEY, JSON.stringify(summarizePulseSnapshot(snapshot)))
  } catch {
    // PulseNews remains usable when browser storage is unavailable.
  }
}

function containsScoreLanguage(text) {
  return /\b(?:scores?|scoring)\b|\b\d{1,3}\s*\/\s*100\b|\b(?:ocen\w*|točk\w*)\b/i.test(text)
}

function mentionsExcludedPair(text, snapshot) {
  const excludedSymbols = snapshot.rows
    .filter(row => !isPulseNewsCandidate(row))
    .flatMap(row => [row.ticker.symbol, pairName(row)])
    .filter(symbol => symbol.length >= 3)
  return excludedSymbols.some(symbol => text.includes(symbol))
}

function getFearGreedLabel(fearGreed, t) {
  if (!fearGreed) return t.marketPulseFearGreedUnavailable
  return t.marketPulseFearGreedLabels[fearGreed.classificationKey] || fearGreed.classification
}

function getFearGreedColor(fearGreed) {
  if (!fearGreed) return '#666'
  if (fearGreed.value <= 25) return '#ef4444'
  if (fearGreed.value <= 45) return '#f97316'
  if (fearGreed.value < 55) return '#f59e0b'
  if (fearGreed.value < 75) return '#84cc16'
  return '#22c55e'
}

function getWorthWatchingLine(snapshot, t) {
  const pairs = getPulseNewsWatchlist(snapshot.bullishRows).map(pairName)
  return pairs.length
    ? t.marketPulseWorthWatching(pairs.join(', '))
    : t.marketPulseWorthWatchingNone
}

function normalizeGeneratedBriefing(text) {
  return text
    .replace(/^```(?:text|markdown)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*/g, '')
    .trim()
}

function stripGeneratedWatchList(text) {
  return text
    .replace(/\n\s*(?:[-*]\s*)?(?:worth watching|vredno spremljati)\s*:.*$/is, '')
    .trim()
}

function getBriefingSections(text) {
  const sections = text.split(/\n\s*\n/).map(section => section.trim()).filter(Boolean)
  const watchIndex = sections.findIndex(section => /^(?:worth watching|vredno spremljati)\s*:/i.test(section))

  return {
    headline: sections[0] || '',
    paragraphs: sections.slice(1, watchIndex === -1 ? sections.length : watchIndex),
    watchlist: watchIndex === -1 ? '' : sections[watchIndex],
  }
}

function hasPulseNewsStructure(text) {
  const { headline, paragraphs } = getBriefingSections(text)
  return Boolean(headline) && headline.length <= 160 && paragraphs.length === 2
}

function BriefingArticle({ text }) {
  const { headline, paragraphs, watchlist } = getBriefingSections(text)
  const watchlistMatch = watchlist.match(/^([^:]+:)(.*)$/s)

  return (
    <div className="space-y-3.5">
      <h3 className="text-[15px] font-black leading-snug text-white">{headline}</h3>
      {paragraphs.map((paragraph, index) => (
        <p key={`${index}-${paragraph.slice(0, 24)}`} className="text-[13px] leading-6 text-[#ccc]">
          {paragraph}
        </p>
      ))}
      {watchlist && (
        <p className="rounded-xl border border-[#f59e0b22] bg-[#f59e0b0a] px-3.5 py-3 text-[12px] leading-5 text-[#aaa]">
          {watchlistMatch ? (
            <>
              <strong className="font-black text-[#d99a2b]">{watchlistMatch[1]}</strong>
              {watchlistMatch[2]}
            </>
          ) : watchlist}
        </p>
      )}
    </div>
  )
}

function getLocalBriefing(snapshot, t) {
  const eligibleRows = snapshot.rows.filter(isPulseNewsCandidate)
  const eligibleBulls = snapshot.bullishRows.filter(isPulseNewsCandidate)
  const eligibleBears = snapshot.bearishRows.filter(isPulseNewsCandidate)
  const eligibleFresh = snapshot.freshRows.filter(isPulseNewsCandidate)
  const leadingBulls = eligibleBulls.slice(0, 3).map(pairName).join(', ')
  const leadingBears = eligibleBears.slice(0, 3).map(pairName).join(', ')
  const eligibleBtc = snapshot.btc && isPulseNewsCandidate(snapshot.btc) ? snapshot.btc : null
  const btcDirection = eligibleBtc?.scoreClassification || 'neutral'
  const sortedMovers = [...eligibleRows].sort((a, b) => b.ticker.change24h - a.ticker.change24h)
  const topGainer = sortedMovers[0]
  const topLoser = sortedMovers.at(-1)

  const openingParagraph = [
    snapshot.fearGreed
      ? t.marketPulseLocalFearGreed(getFearGreedLabel(snapshot.fearGreed, t))
      : '',
    t.marketPulseLocalLead(
      snapshot.bullishRows.length,
      snapshot.bearishRows.length,
      snapshot.neutralRows.length,
      snapshot.successfulPairs,
    ),
    t.marketPulseLocalFlow(
      Math.round(snapshot.advancingTurnoverShare * 100),
      snapshot.advancingRows.length,
      snapshot.decliningRows.length,
    ),
  ].filter(Boolean).join(' ')

  const detailParagraph = [
    t.marketPulseLocalFresh(
      eligibleFresh.length,
      eligibleFresh.filter(row => row.signal.candleGreen === true).length,
      eligibleFresh.filter(row => row.signal.candleGreen === false).length,
    ),
    t.marketPulseLocalLeaders(leadingBulls, leadingBears),
    eligibleRows.length > 1 && topGainer && topLoser
      ? t.marketPulseLocalMovers(
          pairName(topGainer),
          formatPercent(topGainer.ticker.change24h),
          pairName(topLoser),
          formatPercent(topLoser.ticker.change24h),
        )
      : '',
    eligibleBtc
      ? t.marketPulseLocalBtc(
          t.marketPulseBiasLabels[btcDirection],
          formatPercent(eligibleBtc.ticker.change24h),
        )
      : '',
    t.marketPulseLocalCaution,
  ].filter(Boolean).join(' ')

  return [
    t.marketPulseLocalHeadline(snapshot.bias),
    openingParagraph,
    detailParagraph,
    getWorthWatchingLine(snapshot, t),
  ].filter(Boolean).join('\n\n')
}

function getPulseNewsLanguageInstructions(lang) {
  if (lang === 'sl') {
    return `OUTPUT LANGUAGE AND STYLE:
- Piši izključno v naravni, knjižni slovenščini. Besedilo mora zveneti kot izvirno slovensko finančno poročilo, ne kot dobesedni prevod iz angleščine.
- Ohraniti moraš popolnoma enako zgradbo kot angleška različica: ena kratka naslovna vrstica, prazna vrstica, nato dva kratka odstavka.
- Uporabljaj kratke, slovnično pravilne povedi in dosledno pravilne oblike izrazov bikovski, medvedji in mešani glede na spol ter število samostalnika.
- Simbolov trgovalnih parov in imena PulseNews ne prevajaj.
- Stanje Fear & Greed prevedi naravno: Extreme Fear = skrajni strah, Fear = strah, Neutral = nevtralno, Greed = pohlep, Extreme Greed = skrajni pohlep.
- Tako kot v angleški različici zaključi drugi odstavek z eno kratko povedjo, da gre za trenutni posnetek in da se lahko razmere hitro spremenijo. Ne dodajaj splošnega pravnega opozorila.`
  }

  return `OUTPUT LANGUAGE AND STYLE:
- Write entirely in polished, natural English.
- Use one short headline followed by exactly two short paragraphs.
- End the second paragraph with one brief sentence explaining that this is a current snapshot and conditions can change quickly. Do not add a generic legal disclaimer.`
}

function buildPrompt(snapshot, lang) {
  const eligibleRows = snapshot.rows.filter(isPulseNewsCandidate)
  const compactRows = rows => rows.filter(isPulseNewsCandidate).slice(0, 5).map(row => ({
    pair: row.ticker.symbol,
    change24h: Number(row.ticker.change24h.toFixed(2)),
  }))
  const fresh = snapshot.freshRows.filter(isPulseNewsCandidate).slice(0, 10).map(row => ({
    pair: row.ticker.symbol,
    direction: row.signal.candleGreen ? 'bullish' : 'bearish',
    ageMinutes: Math.max(0, Math.floor(row.trendDurationMs / 60_000)),
  }))

  const sortedEligible = [...eligibleRows].sort((a, b) => b.ticker.change24h - a.ticker.change24h)

  const facts = {
    measuredAt: new Date(snapshot.generatedAt).toISOString(),
    pairsSuccessfullyScanned: snapshot.successfulPairs,
    failedPairs: snapshot.failures,
    marketCondition: snapshot.bias,
    bullishPairs: snapshot.bullishRows.length,
    bearishPairs: snapshot.bearishRows.length,
    neutralPairs: snapshot.neutralRows.length,
    advancingPairs: snapshot.advancingRows.length,
    decliningPairs: snapshot.decliningRows.length,
    percentOfDirectionalTurnoverInAdvancingPairs: Math.round(snapshot.advancingTurnoverShare * 100),
    freshTrendsUnder15Minutes: fresh,
    bullishStandouts: compactRows(snapshot.bullishRows),
    verifiedWorthWatchingHighestOverallBullish: compactRows(getPulseNewsWatchlist(snapshot.bullishRows)),
    bearishStandouts: compactRows(snapshot.bearishRows),
    top24hGainersWithinLimit: compactRows(sortedEligible),
    top24hLosersWithinLimit: compactRows([...sortedEligible].reverse()),
    btc: snapshot.btc && isPulseNewsCandidate(snapshot.btc) ? compactRows([snapshot.btc])[0] : null,
    fearAndGreedStatus: snapshot.fearGreed?.classification || null,
    namedPairMoveLimit: 'Only pairs between -5% and +5% over 24 hours may be named.',
  }

  return `You are the PulseTrend PulseNews desk. Write a concise, engaging current-market wire briefing using ONLY the measured facts below.

This is technical market-flow commentary, not an external news feed. Write for a complete beginner using short sentences and ordinary language. Never mention scores, scoring systems, indicator names, formulas, or unexplained trading jargon. Explain the market as broadly bullish, bearish, or mixed; say whether more pairs are rising or falling; include the Fear & Greed status when available; and identify fresh moves and notable pairs.

Do not invent events, catalysts, reasons for price movement, quotes, forecasts, probabilities, or data. Do not say that a move was caused by something. Clearly describe mixed or conflicting evidence. Mention that conditions can change. Do not tell the reader to buy, sell, long, or short. Never name, feature, or suggest watching a pair that moved more than 5% up or down during the last 24 hours; all named-pair lists below are already filtered to that limit.

Format and content order (identical in every language):
- Line 1: one clear news-style headline.
- Paragraph 1: summarize the overall market condition, directional pair counts, and Fear & Greed status.
- Paragraph 2: summarize rising versus falling participation, fresh moves, and notable pairs, then end with the brief changing-conditions caution.
- Separate the headline and each paragraph with one blank line, producing exactly three sections.
- Do not add a "Worth watching" section; the app adds a verified list after your commentary.
- Use plain text only: no Markdown headings, bold text, labels, or bullet points.
- Keep the complete response between 75 and 110 words.

${getPulseNewsLanguageInstructions(lang)}

MEASURED FACTS:
${JSON.stringify(facts, null, 2)}`
}

export default function MarketPulse({
  t,
  lang = 'en',
  onLoadPair,
  onAddToWatchlist,
  watchlist = [],
  onAddToHitrunBot,
  novaPairs = [],
}) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState(null)
  const [snapshot, setSnapshot] = useState(null)
  const [previousSnapshot, setPreviousSnapshot] = useState(null)
  const [selectedRow, setSelectedRow] = useState(null)
  const [chartSymbol, setChartSymbol] = useState(null)
  const [pairCardData, setPairCardData] = useState(null)
  const [pairCardLoading, setPairCardLoading] = useState(false)
  const [pairCardError, setPairCardError] = useState('')
  const [briefing, setBriefing] = useState('')
  const [usedFallback, setUsedFallback] = useState(false)
  const [error, setError] = useState('')
  const [loadingQuote, setLoadingQuote] = useState(() => getRandomTradingQuote('en'))
  const requestIdRef = useRef(0)

  useEffect(() => {
    if (!loading || snapshot) return undefined

    setLoadingQuote(previous => getRandomTradingQuote('en', previous))
    const quoteInterval = window.setInterval(() => {
      setLoadingQuote(previous => getRandomTradingQuote('en', previous))
    }, 7000)

    return () => window.clearInterval(quoteInterval)
  }, [loading, snapshot])

  const generateBriefing = useCallback(async (marketSnapshot, requestId) => {
    setProgress(previous => ({ ...previous, phase: 'writing' }))
    const fallback = getLocalBriefing(marketSnapshot, t)

    try {
      const Nxcode = window.Nxcode
      if (!Nxcode?.ai?.generate) throw new Error('AI gateway unavailable')
      const response = await Nxcode.ai.generate({
        prompt: buildPrompt(marketSnapshot, lang),
        model: 'fast',
      })
      if (requestIdRef.current !== requestId) return
      const text = stripGeneratedWatchList(normalizeGeneratedBriefing(response?.text || ''))
      const acceptedText = text
        && hasPulseNewsStructure(text)
        && !containsScoreLanguage(text)
        && !mentionsExcludedPair(text, marketSnapshot)
        ? `${text}\n\n${getWorthWatchingLine(marketSnapshot, t)}`
        : ''
      setBriefing(acceptedText || fallback)
      setUsedFallback(!acceptedText)
    } catch {
      if (requestIdRef.current !== requestId) return
      setBriefing(fallback)
      setUsedFallback(true)
    }
  }, [lang, t])

  const loadPulse = useCallback(async (force = false) => {
    const requestId = ++requestIdRef.current
    setLoading(true)
    setError('')
    setBriefing('')
    setUsedFallback(false)
    setProgress({ phase: 'starting', scanned: 0, total: 0 })

    try {
      const [marketSnapshot, fearGreed] = await Promise.all([
        scanMarketSnapshot(
          nextProgress => {
            if (requestIdRef.current === requestId) setProgress(nextProgress)
          },
          () => requestIdRef.current !== requestId,
          { force },
        ),
        getFearAndGreed({ force }).catch(() => null),
      ])
      if (!marketSnapshot || requestIdRef.current !== requestId) return
      const completeSnapshot = { ...marketSnapshot, fearGreed }
      const priorSnapshot = snapshot
        ? summarizePulseSnapshot(snapshot)
        : readPreviousSnapshot()
      setPreviousSnapshot(
        priorSnapshot?.generatedAt !== completeSnapshot.generatedAt ? priorSnapshot : null,
      )
      setSnapshot(completeSnapshot)
      storeSnapshot(completeSnapshot)
      await generateBriefing(completeSnapshot, requestId)
    } catch (scanError) {
      if (requestIdRef.current !== requestId) return
      setError(scanError?.message || t.marketPulseUnknownError)
    } finally {
      if (requestIdRef.current === requestId) setLoading(false)
    }
  }, [generateBriefing, snapshot, t])

  const handleOpenPairCard = async (row) => {
    if (!onLoadPair || !row?.ticker?.symbol) return
    setPairCardLoading(true)
    setPairCardError('')
    setPairCardData(null)
    try {
      const data = await onLoadPair(row.ticker.symbol)
      setPairCardData(data)
    } catch (pairError) {
      setPairCardError(pairError?.message || t.marketPulsePairLoadFailed)
    } finally {
      setPairCardLoading(false)
    }
  }

  const handleOpen = () => {
    setOpen(true)
    if (!snapshot && !loading) loadPulse()
  }

  const handleClose = () => {
    setOpen(false)
    setSelectedRow(null)
    setPairCardData(null)
    setPairCardError('')
  }

  const handleOpenChart = (symbol) => {
    setChartSymbol(symbol)
    handleClose()
  }

  const normalizedBias = snapshot?.bias?.toLowerCase() || ''
  const biasColor = normalizedBias.includes('bullish')
    ? 'var(--green)'
    : normalizedBias.includes('bearish')
      ? 'var(--red)'
      : 'var(--amber)'
  const dateLocale = lang === 'sl' ? 'sl-SI' : 'en-GB'
  const reportBullishRows = snapshot?.bullishRows.filter(isPulseNewsCandidate) || []
  const reportBearishRows = snapshot?.bearishRows.filter(isPulseNewsCandidate) || []
  const reportFreshRows = snapshot?.freshRows.filter(isPulseNewsCandidate) || []
  const comparison = comparePulseSnapshots(snapshot, previousSnapshot)
  const breadth = getMarketBreadth(snapshot)
  const watchRows = snapshot ? getPulseNewsWatchlist(reportBullishRows) : []
  const heatmapRows = snapshot ? getHeatmapRows(snapshot) : []
  const fearGreedConflict = hasFearGreedConflict(snapshot)
  const selectedSymbol = selectedRow?.ticker?.symbol
  const selectedOnWatchlist = selectedSymbol ? watchlist.includes(selectedSymbol) : false
  const selectedInNova = selectedSymbol ? novaPairs.some(pair => pair.symbol === selectedSymbol) : false

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        className="relative flex items-center gap-1.5 rounded-xl border border-[#2b261c] bg-[#f59e0b0a] px-3 py-1.5 text-xs font-bold text-[#d99a2b] transition-all hover:border-[#f59e0b55] hover:bg-[#f59e0b12] hover:text-[#f5b84b]"
        title={t.marketPulseButtonTitle}
      >
        <Newspaper size={13} />
        <span>{t.pulseNews}</span>
        {loading && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#f59e0b]" />}
      </button>

      {open && createPortal(
        <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm" onClick={handleClose}>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="market-pulse-title"
            className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#2a2a2a] bg-[#0b0b0b] shadow-2xl"
            onClick={event => event.stopPropagation()}
          >
            <header className="flex items-start justify-between gap-4 border-b border-[#1d1d1d] px-5 py-4">
              <div className="flex min-w-0 items-start gap-3">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#f59e0b33] bg-[#f59e0b12]">
                  <Newspaper size={17} className="text-[#f59e0b]" />
                </div>
                <div className="min-w-0">
                  <p className="text-[9px] font-black uppercase tracking-[0.22em] text-[#8a682d]">{t.marketPulseDesk}</p>
                  <h2 id="market-pulse-title" className="truncate text-base font-bold text-white">{t.marketPulseTitle}</h2>
                  <p className="mt-0.5 text-[10px] text-[#555]">{t.marketPulseSubtitle}</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {snapshot && (
                  <button
                    type="button"
                    onClick={() => loadPulse(true)}
                    disabled={loading}
                    title={t.marketPulseRefresh}
                    aria-label={t.marketPulseRefresh}
                    className="rounded-lg border border-[#222] p-2 text-[#555] transition-colors hover:border-[#333] hover:text-white disabled:opacity-40"
                  >
                    <RefreshCw size={14} className={loading ? 'spin' : ''} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleClose}
                  title={t.close}
                  aria-label={t.close}
                  className="rounded-lg border border-[#222] p-2 text-[#555] transition-colors hover:border-[#333] hover:text-white"
                >
                  <X size={14} />
                </button>
              </div>
            </header>

            <div className="overflow-y-auto p-5">
              {loading && !snapshot && (
                <div className="flex min-h-72 flex-col items-center justify-center text-center">
                  <div className="relative mb-5 flex h-16 w-16 items-center justify-center rounded-full border border-[#f59e0b33] bg-[#f59e0b0a]">
                    <Activity size={24} className="animate-pulse text-[#f59e0b]" />
                    <span className="absolute inset-0 animate-ping rounded-full border border-[#f59e0b22]" />
                  </div>
                  <p className="text-sm font-bold text-white">
                    {progress?.phase === 'writing'
                      ? t.marketPulseWriting
                      : t.marketPulseScanning}
                  </p>
                  <p className="mt-1 max-w-md text-[11px] leading-relaxed text-[#555]">{t.marketPulseScanningHint}</p>
                  {progress?.phase !== 'writing' && loadingQuote && (
                    <blockquote className="mt-5 max-w-lg border-l-2 border-[#f59e0b55] pl-4 text-left text-xs italic leading-relaxed text-[#8a8a8a]">
                      “{loadingQuote}”
                    </blockquote>
                  )}
                  {progress?.total > 0 && progress.phase !== 'writing' && (
                    <div className="mt-5 h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-[#1c1c1c]">
                      <div
                        className="h-full rounded-full bg-[#f59e0b] transition-[width] duration-300"
                        style={{ width: `${Math.min(100, (progress.scanned / progress.total) * 100)}%` }}
                      />
                    </div>
                  )}
                </div>
              )}

              {error && !snapshot && (
                <div className="flex min-h-64 flex-col items-center justify-center text-center">
                  <AlertTriangle size={28} className="mb-3 text-[#f66]" />
                  <p className="text-sm font-bold text-white">{t.marketPulseFailed}</p>
                  <p className="mt-1 max-w-md text-xs text-[#666]">{error}</p>
                  <button type="button" onClick={() => loadPulse(true)} className="mt-4 rounded-xl bg-[#f59e0b] px-4 py-2 text-xs font-bold text-black">
                    {t.retry}
                  </button>
                </div>
              )}

              {snapshot && (
                <div className="space-y-5">
                  <div className="flex flex-col gap-4 rounded-2xl border border-[#222] bg-[#111] p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-[9px] font-bold uppercase tracking-widest text-[#555]">{t.marketPulseCurrentRead}</p>
                      <p className="mt-1 text-xl font-black" style={{ color: biasColor }}>
                        {t.marketPulseBiasLabels[snapshot.bias]}
                      </p>
                    </div>
                    <div className="sm:border-l sm:border-[#262626] sm:pl-5">
                      <p className="text-[9px] font-bold uppercase tracking-widest text-[#555]">{t.marketPulseFearGreed}</p>
                      <p className="mt-1 text-sm font-black" style={{ color: getFearGreedColor(snapshot.fearGreed) }}>
                        {getFearGreedLabel(snapshot.fearGreed, t)}
                      </p>
                      {snapshot.fearGreed && (
                        <a
                          href="https://alternative.me/crypto/fear-and-greed-index/"
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 block text-[8px] text-[#555] underline decoration-[#333] underline-offset-2 hover:text-[#888]"
                        >
                          {t.marketPulseFearGreedSource}
                        </a>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[10px] text-[#555]">
                      <Clock3 size={12} />
                      {new Date(snapshot.generatedAt).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' })}
                    </div>
                  </div>

                  {fearGreedConflict && (
                    <div className="flex items-start gap-3 rounded-xl border border-[#f59e0b44] bg-[#f59e0b0a] px-4 py-3">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[#f59e0b]" />
                      <div>
                        <p className="text-[11px] font-black text-[#e7a72f]">{t.marketPulseConflictTitle}</p>
                        <p className="mt-0.5 text-[10px] leading-relaxed text-[#8b754e]">{t.marketPulseConflictDescription}</p>
                      </div>
                    </div>
                  )}

                  <SinceLastUpdate comparison={comparison} t={t} dateLocale={dateLocale} />
                  <BreadthPanel breadth={breadth} t={t} />

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Metric icon={<BarChart3 size={13} />} label={t.marketPulseCoverage} value={`${snapshot.successfulPairs}/${snapshot.totalPairs}`} color="#aaa" />
                    <Metric icon={<TrendingUp size={13} />} label={t.marketPulseBullishPairs} value={snapshot.bullishRows.length} color="var(--green)" />
                    <Metric icon={<TrendingDown size={13} />} label={t.marketPulseBearishPairs} value={snapshot.bearishRows.length} color="var(--red)" />
                    <Metric icon={<Sparkles size={13} />} label={t.marketPulseFreshTrends} value={reportFreshRows.length} color="#f59e0b" />
                  </div>

                  <article className="rounded-2xl border border-[#222] bg-[#0e0e0e] p-5">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#777]">{t.marketPulseBriefing}</p>
                      {loading && <span className="text-[9px] text-[#8a682d]">{t.marketPulseUpdating}</span>}
                    </div>
                    {briefing ? (
                      <BriefingArticle text={briefing} />
                    ) : (
                      <div className="flex items-center gap-2 py-5 text-xs text-[#555]">
                        <RefreshCw size={13} className="spin text-[#f59e0b]" /> {t.marketPulseWriting}
                      </div>
                    )}
                    {usedFallback && <p className="mt-3 text-[9px] text-[#444]">{t.marketPulseLocalVersion}</p>}
                  </article>

                  <WorthWatching rows={watchRows} t={t} onSelect={setSelectedRow} />

                  <div className="grid gap-3 md:grid-cols-2">
                    <LeaderList title={t.marketPulseStrongestBulls} rows={reportBullishRows.slice(0, 5)} emptyLabel={t.marketPulseNoEligibleStandouts} bullish onSelect={setSelectedRow} />
                    <LeaderList title={t.marketPulseStrongestBears} rows={reportBearishRows.slice(0, 5)} emptyLabel={t.marketPulseNoEligibleStandouts} onSelect={setSelectedRow} />
                  </div>

                  <MarketHeatmap rows={heatmapRows} t={t} onSelect={setSelectedRow} />

                  <div className="rounded-2xl border border-[#222] bg-[#0e0e0e] p-4">
                    <div className="mb-3">
                      <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#777]">{t.marketPulseFreshTape}</p>
                    </div>
                    {reportFreshRows.length ? (
                      <div className="flex flex-wrap gap-2">
                        {reportFreshRows.slice(0, 12).map(row => {
                          const bullish = row.signal.candleGreen === true
                          return (
                            <button
                              type="button"
                              key={row.ticker.symbol}
                              onClick={() => setSelectedRow(row)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#222] bg-[#141414] px-2.5 py-1.5 text-[10px] transition-colors hover:border-[#444] hover:bg-[#181818]"
                            >
                              {bullish ? <TrendingUp size={11} className="text-[var(--green)]" /> : <TrendingDown size={11} className="text-[var(--red)]" />}
                              <strong className="text-white">{pairName(row)}</strong>
                              <span className="text-[#555]">{formatAge(row.trendDurationMs)}</span>
                            </button>
                          )
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-[#555]">{t.marketPulseNoFresh}</p>
                    )}
                  </div>

                  {snapshot.failures > 0 && (
                    <p className="text-[9px] text-[#865]">{t.marketPulsePairFailures(snapshot.failures)}</p>
                  )}
                  <p className="border-t border-[#1a1a1a] pt-4 text-[9px] leading-relaxed text-[#444]">{t.marketPulseDisclaimer}</p>
                </div>
              )}
            </div>
          </section>

          {selectedRow && (
            <PairActions
              row={selectedRow}
              t={t}
              loading={pairCardLoading}
              error={pairCardError}
              cardData={pairCardData}
              onClose={() => {
                setSelectedRow(null)
                setPairCardData(null)
                setPairCardError('')
              }}
              onOpenCard={() => handleOpenPairCard(selectedRow)}
              onOpenChart={() => handleOpenChart(selectedSymbol)}
              onAddWatchlist={() => onAddToWatchlist?.(selectedSymbol)}
              onAddNova={() => onAddToHitrunBot?.(selectedSymbol, '15', '15m')}
              onAddToHitrunBot={onAddToHitrunBot}
              onWatchlist={selectedOnWatchlist}
              inNova={selectedInNova}
            />
          )}
        </div>,
        document.body,
      )}

      {chartSymbol && (
        <TradingViewChart symbol={chartSymbol} onClose={() => setChartSymbol(null)} t={t} lowered />
      )}
    </>
  )
}

function Metric({ icon, label, value, color }) {
  return (
    <div className="rounded-xl border border-[#202020] bg-[#101010] p-3">
      <div className="mb-2 flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-wide text-[#555]">{icon}{label}</div>
      <p className="text-lg font-black" style={{ color }}>{value}</p>
    </div>
  )
}

function SinceLastUpdate({ comparison, t, dateLocale }) {
  return (
    <section className="rounded-2xl border border-[#222] bg-[#0e0e0e] p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#777]">{t.marketPulseSinceLastUpdate}</p>
        {comparison && (
          <span className="text-[9px] text-[#444]">
            {new Date(comparison.previousGeneratedAt).toLocaleString(dateLocale, { dateStyle: 'short', timeStyle: 'short' })}
          </span>
        )}
      </div>

      {!comparison ? (
        <p className="text-xs text-[#555]">{t.marketPulseNoPreviousUpdate}</p>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-[#aaa]">
            {comparison.biasChanged
              ? t.marketPulseDirectionChanged(
                  t.marketPulseBiasLabels[comparison.previousBias],
                  t.marketPulseBiasLabels[comparison.currentBias],
                )
              : t.marketPulseDirectionUnchanged(t.marketPulseBiasLabels[comparison.currentBias])}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <ChangeMetric label={t.marketPulseBullishChange} value={comparison.bullishDelta} />
            <ChangeMetric label={t.marketPulseBearishChange} value={comparison.bearishDelta} inverse />
            <ChangeMetric label={t.marketPulseAdvancingChange} value={comparison.advancingDelta} />
            <ChangeMetric label={t.marketPulseTurnoverChange} value={comparison.turnoverShareDelta} suffix=" pp" />
          </div>
          <p className="text-[10px] text-[#555]">
            {comparison.newFreshSymbols.length
              ? t.marketPulseNewFreshPairs(comparison.newFreshSymbols.slice(0, 8).map(symbol => symbol.replace('USDT', '')).join(', '))
              : t.marketPulseNoNewFreshPairs}
          </p>
        </div>
      )}
    </section>
  )
}

function ChangeMetric({ label, value, suffix = '', inverse = false }) {
  const positive = inverse ? value < 0 : value > 0
  const negative = inverse ? value > 0 : value < 0
  const color = positive ? 'var(--green)' : negative ? 'var(--red)' : '#777'
  return (
    <div className="rounded-xl border border-[#202020] bg-[#111] p-2.5">
      <p className="text-[8px] font-bold uppercase tracking-wide text-[#444]">{label}</p>
      <p className="mt-1 text-sm font-black" style={{ color }}>{formatDelta(value, suffix)}</p>
    </div>
  )
}

function BreadthPanel({ breadth, t }) {
  const priceParts = [
    { label: t.marketPulseAdvancing, count: breadth.advancing, pct: breadth.advancingPct, color: 'var(--green)' },
    { label: t.marketPulseDeclining, count: breadth.declining, pct: breadth.decliningPct, color: 'var(--red)' },
    { label: t.marketPulseUnchanged, count: breadth.flat, pct: breadth.flatPct, color: '#666' },
  ]
  const technicalParts = [
    { label: t.bullish, count: breadth.bullish, pct: breadth.bullishPct, color: 'var(--green)' },
    { label: t.bearish, count: breadth.bearish, pct: breadth.bearishPct, color: 'var(--red)' },
    { label: t.neutralLabel, count: breadth.neutral, pct: breadth.neutralPct, color: 'var(--amber)' },
  ]

  return (
    <section className="rounded-2xl border border-[#222] bg-[#0e0e0e] p-4">
      <p className="mb-4 text-[10px] font-black uppercase tracking-[0.16em] text-[#777]">{t.marketPulseMarketBreadth}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <BreadthGroup title={t.marketPulsePriceBreadth} parts={priceParts} />
        <BreadthGroup title={t.marketPulseTechnicalBreadth} parts={technicalParts} />
      </div>
      <div className="mt-4 border-t border-[#1d1d1d] pt-3">
        <div className="mb-1.5 flex justify-between text-[9px] text-[#555]">
          <span>{t.marketPulseAdvancingTurnover}: {breadth.advancingTurnoverPct}%</span>
          <span>{t.marketPulseDecliningTurnover}: {breadth.decliningTurnoverPct}%</span>
        </div>
        <div className="flex h-2 overflow-hidden rounded-full bg-[#161616]">
          <span className="h-full bg-[var(--green)]" style={{ width: `${breadth.advancingTurnoverPct}%` }} />
          <span className="h-full bg-[var(--red)]" style={{ width: `${breadth.decliningTurnoverPct}%` }} />
        </div>
      </div>
    </section>
  )
}

function BreadthGroup({ title, parts }) {
  return (
    <div>
      <p className="mb-2 text-[9px] font-bold uppercase tracking-wide text-[#555]">{title}</p>
      <div className="mb-2 flex h-2 overflow-hidden rounded-full bg-[#161616]">
        {parts.map(part => (
          <span key={part.label} className="h-full" style={{ width: `${part.pct}%`, backgroundColor: part.color }} />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {parts.map(part => (
          <div key={part.label} className="rounded-lg border border-[#1e1e1e] bg-[#111] px-2 py-1.5">
            <p className="truncate text-[8px] text-[#555]">{part.label}</p>
            <p className="text-[11px] font-black" style={{ color: part.color }}>{part.pct}% <span className="text-[8px] font-normal text-[#444]">({part.count})</span></p>
          </div>
        ))}
      </div>
    </div>
  )
}

function WorthWatching({ rows, t, onSelect }) {
  return (
    <section className="rounded-2xl border border-[#f59e0b22] bg-[#f59e0b06] p-4">
      <div className="mb-3 flex items-center gap-2">
        <Eye size={13} className="text-[#d99a2b]" />
        <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#9b742f]">{t.marketPulseWhyWatch}</p>
      </div>
      {rows.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {rows.slice(0, 6).map(row => (
            <button
              type="button"
              key={row.ticker.symbol}
              onClick={() => onSelect(row)}
              className="rounded-xl border border-[#29251d] bg-[#111] p-3 text-left transition-colors hover:border-[#f59e0b55] hover:bg-[#15130f]"
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="text-xs text-white">{pairName(row)}</strong>
                <span className={row.ticker.change24h >= 0 ? 'text-[10px] text-[var(--green)]' : 'text-[10px] text-[var(--red)]'}>
                  {formatPercent(row.ticker.change24h)}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {getPulseWatchReasonKeys(row).map(reason => (
                  <span key={reason} className="rounded-md bg-[#f59e0b0d] px-1.5 py-1 text-[8px] font-semibold text-[#9a783c]">
                    {t.marketPulseWatchReasons[reason]}
                  </span>
                ))}
              </div>
            </button>
          ))}
        </div>
      ) : <p className="text-xs text-[#555]">{t.marketPulseWorthWatchingNone}</p>}
    </section>
  )
}

function MarketHeatmap({ rows, t, onSelect }) {
  const colors = {
    bullish: { border: 'border-[#05a70a33]', bg: 'bg-[#05a70a12]', text: 'text-[var(--green)]' },
    bearish: { border: 'border-[#ff000033]', bg: 'bg-[#ff000012]', text: 'text-[var(--red)]' },
    neutral: { border: 'border-[#f59e0b33]', bg: 'bg-[#f59e0b0d]', text: 'text-[var(--amber)]' },
  }

  return (
    <section className="rounded-2xl border border-[#222] bg-[#0e0e0e] p-4">
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#777]">{t.marketPulseHeatmap}</p>
          <p className="mt-0.5 text-[9px] text-[#444]">{t.marketPulseHeatmapHint}</p>
        </div>
        <div className="flex gap-3 text-[8px] text-[#555]">
          <HeatLegend color="bg-[var(--green)]" label={t.bullish} />
          <HeatLegend color="bg-[var(--amber)]" label={t.neutralLabel} />
          <HeatLegend color="bg-[var(--red)]" label={t.bearish} />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
        {rows.map(row => {
          const style = colors[row.scoreClassification] || colors.neutral
          return (
            <button
              type="button"
              key={row.ticker.symbol}
              onClick={() => onSelect(row)}
              title={`${row.ticker.symbol} ${formatPercent(row.ticker.change24h)}`}
              className={`min-w-0 rounded-lg border px-2 py-2 text-left transition-all hover:brightness-125 ${style.border} ${style.bg}`}
            >
              <span className="block truncate text-[9px] font-black text-white">{pairName(row)}</span>
              <span className={`block text-[8px] font-bold ${style.text}`}>{formatPercent(row.ticker.change24h)}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

function HeatLegend({ color, label }) {
  return <span className="flex items-center gap-1"><span className={`h-1.5 w-1.5 rounded-full ${color}`} />{label}</span>
}

function PairActions({
  row,
  t,
  loading,
  error,
  cardData,
  onClose,
  onOpenCard,
  onOpenChart,
  onAddWatchlist,
  onAddNova,
  onAddToHitrunBot,
  onWatchlist,
  inNova,
}) {
  return (
    <div className="fixed inset-0 z-[10] flex items-center justify-center bg-black/80 p-3" onClick={event => { event.stopPropagation(); onClose() }}>
      <div className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#303030] bg-[#0b0b0b] p-4 shadow-2xl" onClick={event => event.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <p className="text-[9px] font-black uppercase tracking-widest text-[#555]">{t.marketPulsePairActions}</p>
            <p className="mt-1 text-lg font-black text-white">{row.ticker.symbol}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-[#222] p-2 text-[#555] hover:text-white" title={t.close} aria-label={t.close}>
            <X size={13} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <PairActionButton icon={<Eye size={13} />} label={t.marketPulseOpenCard} onClick={onOpenCard} disabled={loading} />
          <PairActionButton icon={<LineChart size={13} />} label={t.marketPulseOpenChart} onClick={onOpenChart} />
          <PairActionButton icon={<Star size={13} />} label={onWatchlist ? t.marketPulseOnWatchlist : t.marketPulseAddWatchlist} onClick={onAddWatchlist} disabled={onWatchlist} />
          <PairActionButton icon={<Bot size={13} />} label={inNova ? t.marketPulseInNova : t.marketPulseAddNova} onClick={onAddNova} disabled={inNova} />
        </div>

        {loading && (
          <div className="mt-4 flex items-center justify-center gap-2 rounded-xl border border-[#222] py-8 text-xs text-[#666]">
            <RefreshCw size={13} className="spin text-[#f59e0b]" /> {t.marketPulseLoadingCard}
          </div>
        )}
        {error && <p className="mt-4 rounded-xl border border-[#ff444433] bg-[#ff00000a] p-3 text-xs text-[#ff7777]">{error}</p>}
        {cardData && (
          <div className="mx-auto mt-4 max-w-md">
            <CoinCard data={cardData} rank={null} onAddToHitrunBot={onAddToHitrunBot} t={t} />
          </div>
        )}
      </div>
    </div>
  )
}

function PairActionButton({ icon, label, onClick, disabled = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center justify-center gap-1.5 rounded-xl border border-[#262626] bg-[#111] px-2 py-2.5 text-[9px] font-bold text-[#aaa] transition-colors hover:border-[#444] hover:text-white disabled:cursor-default disabled:opacity-40"
    >
      {icon}{label}
    </button>
  )
}

function LeaderList({ title, rows, emptyLabel, bullish = false, onSelect }) {
  const color = bullish ? 'var(--green)' : 'var(--red)'
  return (
    <div className="rounded-2xl border border-[#222] bg-[#0e0e0e] p-4">
      <p className="mb-3 text-[10px] font-black uppercase tracking-[0.14em] text-[#666]">{title}</p>
      <div className="space-y-2">
        {rows.length ? rows.map((row, index) => (
          <button
            type="button"
            key={row.ticker.symbol}
            onClick={() => onSelect(row)}
            className="flex w-full items-center justify-between gap-3 rounded-lg px-1 py-0.5 text-left text-xs transition-colors hover:bg-[#171717]"
          >
            <span className="min-w-0 truncate text-[#bbb]">{index + 1}. {pairName(row)}</span>
            <span className="flex shrink-0 items-center gap-2">
              <span className={row.ticker.change24h >= 0 ? 'text-[var(--green)]' : 'text-[var(--red)]'}>{formatPercent(row.ticker.change24h)}</span>
              {bullish ? <TrendingUp size={12} style={{ color }} /> : <TrendingDown size={12} style={{ color }} />}
            </span>
          </button>
        )) : <p className="text-xs text-[#444]">{emptyLabel}</p>}
      </div>
    </div>
  )
}
