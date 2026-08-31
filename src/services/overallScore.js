const BULLISH_SCORE_MIN = 7
const BEARISH_SCORE_MAX = 3

/**
 * Calculate the same four-indicator score displayed by CoinCard.
 *
 * Each indicator contributes equally: +2.5 bullish, -2.5 bearish, 0 neutral.
 * The resulting -10…+10 point range is normalized to a 0…10 score.
 */
export function calculateOverallScore(signal) {
  if (!signal) {
    return {
      score: 5,
      classification: 'neutral',
      status: 'neutral',
      overbought: false,
      priceAction: 'neutral',
    }
  }

  const currentTrend = signal.candleGreen
  const sentiment = signal.htfCandleGreen
  const rsi = signal.rsiMod ?? 50
  const status = rsi > 60 ? 'overbought' : rsi < 40 ? 'oversold' : 'neutral'
  const overbought = status === 'overbought'
  const priceActionDuration = signal.priceAction
  const priceActionMinutes = priceActionDuration ? priceActionDuration.durationMs / 60_000 : 0
  const priceActionBullish = Boolean(
    priceActionDuration && priceActionDuration.above && currentTrend === true && priceActionMinutes >= 15,
  )
  const priceActionBearish = Boolean(
    priceActionDuration && !priceActionDuration.above && currentTrend === false && priceActionMinutes >= 15,
  )

  let points = 0
  if (currentTrend === true) points += 2.5
  else if (currentTrend === false) points -= 2.5

  if (sentiment === true) points += 2.5
  else if (sentiment === false) points -= 2.5

  if (status === 'oversold') points += 2.5
  else if (status === 'overbought') points -= 2.5

  if (priceActionBullish) points += 2.5
  else if (priceActionBearish) points -= 2.5

  const rawScore = Math.max(0, Math.min(10, ((points + 10) / 20) * 10))
  const score = Math.round(rawScore * 10) / 10
  // A directional Overall Score must agree with Current Trend. This keeps a
  // stale or conflicting secondary indicator from labelling a red trend bullish
  // (or a green trend bearish).
  const classification = score >= BULLISH_SCORE_MIN && currentTrend === true
    ? 'bullish'
    : score <= BEARISH_SCORE_MAX && currentTrend === false
      ? 'bearish'
      : 'neutral'

  return {
    score,
    classification,
    status,
    overbought,
    priceAction: priceActionBullish ? 'bullish' : priceActionBearish ? 'bearish' : 'neutral',
  }
}

export function isDirectionalOverallScore(result) {
  return result.classification === 'bullish' || result.classification === 'bearish'
}
