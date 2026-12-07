export function isRetryableMarketError(error) {
  if (typeof error?.retryable === 'boolean') return error.retryable
  return /too many visits|rate limit|50011|429|fetch|network|timeout|timed out|public market data unavailable/i.test(error?.message || '')
}

export function getMarketRetryAt(error, attempt = 1, now = Date.now()) {
  return Math.max(now + Math.min(120_000, 30_000 * 2 ** Math.min(Math.max(0, attempt - 1), 2)), error?.retryAt || 0)
}
