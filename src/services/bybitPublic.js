import { throwIfMarketCancelled } from './marketCancellation.js'

// Public GETs only. Never replay a signed request or a trading order.
// Contract: https://bybit-exchange.github.io/docs/v5/rate-limit
export function createBybitPublicGet({
  fetchFn = (...args) => fetch(...args), now = Date.now,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), spacing = 125,
} = {}) {
  let nextAt = 0
  let pauseUntil = 0
  let rateFailures = 0
  let pausedError
  return async function get(path, params = {}, options = {}) {
    throwIfMarketCancelled(options.isCancelled)
    if (now() < pauseUntil) throw pausedError
    const scheduled = Math.max(now(), nextAt)
    nextAt = scheduled + spacing
    if (scheduled > now()) await wait(scheduled - now())
    throwIfMarketCancelled(options.isCancelled)
    // Other requests can discover a limit while this request is queued.
    if (now() < pauseUntil) throw pausedError
    const url = new URL('https://api.bybit.com' + path)
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value))
    const response = await fetchFn(url.toString(), { signal: AbortSignal.timeout(20_000) })
    const text = await response.text()
    let body
    try { body = JSON.parse(text) } catch { /* Region/IP blocks may return HTML. */ }
    const ipLimited = body?.retCode === 10018 || response.status === 403 && /access too frequent/i.test(text)
    const limited = ipLimited || response.status === 429 || body?.retCode === 10006
    if (limited) {
      rateFailures += 1
      const backoff = ipLimited ? 600_000 : Math.min(120_000, 30_000 * 2 ** Math.min(rateFailures - 1, 2))
      const reset = Number(response.headers.get('X-Bapi-Limit-Reset-Timestamp')) || 0
      const retryAfter = response.headers.get('Retry-After')
      const retryAfterAt = retryAfter == null ? 0 : /^\d+(\.\d+)?$/.test(retryAfter)
        ? now() + Number(retryAfter) * 1000 : Date.parse(retryAfter) || 0
      pauseUntil = Math.max(pauseUntil, now() + backoff, reset + (reset ? 1000 : 0), retryAfterAt)
      pausedError = Object.assign(new Error(`Bybit error: ${body?.retMsg || 'Market data rate limit reached.'}`), {
        retryAt: pauseUntil, retryable: true, code: body?.retCode || response.status,
      })
      throw pausedError
    }
    if (!response.ok) throw Object.assign(new Error(`Bybit API error: ${response.status}`), { retryable: response.status >= 500 })
    if (!body || body.retCode !== 0) {
      throw Object.assign(new Error(`Bybit error: ${body?.retMsg || 'Invalid public response'}`), {
        retryable: body?.retCode === 10000 || body?.retCode === 10016,
      })
    }
    if (now() >= pauseUntil) rateFailures = 0
    return body.result
  }
}
