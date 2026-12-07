import { getMarketRetryAt, isRetryableMarketError } from './marketRetry.js'

// Keep unfinished symbols queued while a public feed is temporarily unavailable.
// Only read-only scan workers use this helper; never pass an order operation.
export async function mapScanQueue(items, concurrency, worker, onSettled, isCancelled, onWaiting, options = {}) {
  const { now = Date.now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), maxAttempts = 3 } = options
  const results = new Array(items.length)
  let nextIndex = 0
  let settled = 0
  let pauseUntil = 0
  let waitingSeconds = 0

  async function resume() {
    while (now() < pauseUntil && !isCancelled?.()) {
      const seconds = Math.ceil((pauseUntil - now()) / 1000)
      if (seconds !== waitingSeconds) {
        waitingSeconds = seconds
        onWaiting?.({ retryInSeconds: seconds, remaining: items.length - settled })
      }
      await wait(Math.min(1000, pauseUntil - now()))
    }
    if (waitingSeconds && !isCancelled?.()) {
      waitingSeconds = 0
      onWaiting?.({ retryInSeconds: 0, remaining: items.length - settled })
    }
  }

  async function runWorker() {
    while (!isCancelled?.()) {
      await resume()
      if (isCancelled?.()) return
      const index = nextIndex++
      if (index >= items.length) return
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        await resume()
        if (isCancelled?.()) return
        try {
          results[index] = await worker(items[index], index)
          break
        } catch (error) {
          if (isCancelled?.()) return
          const retryable = isRetryableMarketError(error)
          // Even if this symbol exhausts its retries, do not drain the rest of
          // the queue into the same provider cooldown.
          if (retryable) pauseUntil = Math.max(pauseUntil, getMarketRetryAt(error, attempt, now()))
          if (!retryable || attempt === maxAttempts) {
            results[index] = { error }
            break
          }
        }
      }
      if (isCancelled?.()) return
      settled += 1
      onSettled?.(results[index], index)
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runWorker()))
  return results
}

export function firstScanFailure(results) {
  return results.find(result => result?.error)?.error || null
}
