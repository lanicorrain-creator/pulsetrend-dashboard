export const PULSE_NEWS_MOVE_LIMIT = 5

/**
 * PulseNews only highlights pairs that have not already made an unusually
 * extended 24-hour move. Exactly +/-5% remains eligible; anything beyond it
 * is excluded from named recommendations and watch lists.
 */
export function isPulseNewsCandidate(row) {
  const change24h = Number(row?.ticker?.change24h)
  return Number.isFinite(change24h) && Math.abs(change24h) <= PULSE_NEWS_MOVE_LIMIT
}

export function getPulseNewsWatchlist(rows, limit = 4) {
  return rows
    .filter(row => row?.scoreClassification === 'bullish' && isPulseNewsCandidate(row))
    .sort((a, b) => b.overallScore - a.overallScore || b.ticker.volume24h - a.ticker.volume24h)
    .slice(0, limit)
}
