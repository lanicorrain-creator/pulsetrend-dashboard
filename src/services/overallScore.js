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
      overbought: false,
      priceAction: 'neutral',
    }
  }

  const currentTrend = signal.candleGreen
  const sentiment = signal.htfCandleGreen
  const overbought = (signal.rsiMod ?? 50) > 60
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

  points += overbought ? -2.5 : 2.5

  if (priceActionBullish) points += 2.5
  else if (priceActionBearish) points -= 2.5

  const rawScore = Math.max(0, Math.min(10, ((points + 10) / 20) * 10))
  const score = Math.round(rawScore * 10) / 10
  const classification = score >= BULLISH_SCORE_MIN
    ? 'bullish'
    : score <= BEARISH_SCORE_MAX
      ? 'bearish'
      : 'neutral'

  return {
    score,
    classification,
    overbought,
    priceAction: priceActionBullish ? 'bullish' : priceActionBearish ? 'bearish' : 'neutral',
  }
}

export function isDirectionalOverallScore(result) {
  return result.classification === 'bullish' || result.classification === 'bearish'
}
