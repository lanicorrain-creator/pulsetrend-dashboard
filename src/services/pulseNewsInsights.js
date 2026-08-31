const FRESH_TREND_MAX_MS = 15 * 60 * 1000

function percent(part, total) {
  return total > 0 ? Math.round((part / total) * 100) : 0
}

export function summarizePulseSnapshot(snapshot) {
  if (!snapshot) return null
  return {
    generatedAt: snapshot.generatedAt,
    bias: snapshot.bias,
    successfulPairs: snapshot.successfulPairs,
    bullishPairs: snapshot.bullishRows?.length || 0,
    bearishPairs: snapshot.bearishRows?.length || 0,
    neutralPairs: snapshot.neutralRows?.length || 0,
    advancingPairs: snapshot.advancingRows?.length || 0,
    decliningPairs: snapshot.decliningRows?.length || 0,
    advancingTurnoverShare: snapshot.advancingTurnoverShare ?? 0.5,
    freshSymbols: (snapshot.freshRows || []).map(row => row.ticker.symbol),
  }
}

export function comparePulseSnapshots(current, previous) {
  if (!current || !previous || current.generatedAt === previous.generatedAt) return null

  const currentSummary = summarizePulseSnapshot(current)
  const previousSymbols = new Set(previous.freshSymbols || [])

  return {
    previousGeneratedAt: previous.generatedAt,
    biasChanged: currentSummary.bias !== previous.bias,
    previousBias: previous.bias,
    currentBias: currentSummary.bias,
    bullishDelta: currentSummary.bullishPairs - (previous.bullishPairs || 0),
    bearishDelta: currentSummary.bearishPairs - (previous.bearishPairs || 0),
    advancingDelta: currentSummary.advancingPairs - (previous.advancingPairs || 0),
    turnoverShareDelta: Math.round(
      (currentSummary.advancingTurnoverShare - (previous.advancingTurnoverShare ?? 0.5)) * 100,
    ),
    newFreshSymbols: currentSummary.freshSymbols.filter(symbol => !previousSymbols.has(symbol)),
  }
}

export function getMarketBreadth(snapshot) {
  const total = snapshot?.successfulPairs || snapshot?.rows?.length || 0
  const advancing = snapshot?.advancingRows?.length || 0
  const declining = snapshot?.decliningRows?.length || 0
  const flat = Math.max(0, total - advancing - declining)
  const bullish = snapshot?.bullishRows?.length || 0
  const bearish = snapshot?.bearishRows?.length || 0
  const neutral = snapshot?.neutralRows?.length || 0
  const advancingTurnover = Math.round((snapshot?.advancingTurnoverShare ?? 0.5) * 100)

  return {
    total,
    advancing,
    declining,
    flat,
    bullish,
    bearish,
    neutral,
    advancingPct: percent(advancing, total),
    decliningPct: percent(declining, total),
    flatPct: percent(flat, total),
    bullishPct: percent(bullish, total),
    bearishPct: percent(bearish, total),
    neutralPct: percent(neutral, total),
    advancingTurnoverPct: advancingTurnover,
    decliningTurnoverPct: 100 - advancingTurnover,
  }
}

export function hasFearGreedConflict(snapshot) {
  const bias = snapshot?.bias
  const fearGreed = snapshot?.fearGreed?.classificationKey
  const bullishMarket = bias === 'bullish' || bias === 'strongBullish'
  const bearishMarket = bias === 'bearish' || bias === 'strongBearish'
  const fearful = fearGreed === 'fear' || fearGreed === 'extremeFear'
  const greedy = fearGreed === 'greed' || fearGreed === 'extremeGreed'
  return (bullishMarket && fearful) || (bearishMarket && greedy)
}

export function getPulseWatchReasonKeys(row) {
  if (!row?.signal) return []
  const reasons = []
  if (Number.isFinite(row.trendDurationMs) && row.trendDurationMs < FRESH_TREND_MAX_MS) {
    reasons.push('freshTrend')
  }
  if (row.signal.candleGreen === true) reasons.push('greenTrend')
  if (row.signal.htfCandleGreen === true) reasons.push('bullishSentiment')
  if (row.scorePriceAction === 'bullish') reasons.push('confirmedPriceAction')
  if ((row.signal.rsiMod ?? 50) < 40) reasons.push('oversoldStatus')
  else if ((row.signal.rsiMod ?? 50) <= 60) reasons.push('neutralStatus')
  return reasons.slice(0, 3)
}

export function getHeatmapRows(snapshot, limit = 36) {
  return [...(snapshot?.rows || [])]
    .sort((a, b) => (b.ticker.volume24h || 0) - (a.ticker.volume24h || 0))
    .slice(0, limit)
}
