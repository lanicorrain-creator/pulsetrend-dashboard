const FEAR_GREED_URL = 'https://api.alternative.me/fng/?limit=1&format=json'
const CACHE_MS = 5 * 60 * 1000

let cachedResult = null
let cachedAt = 0

function getClassificationKey(classification) {
  return classification
    .trim()
    .toLowerCase()
    .replace(/\s+(\w)/g, (_, letter) => letter.toUpperCase())
}

/**
 * Fetch the latest Crypto Fear & Greed Index from Alternative.me.
 * API contract: https://alternative.me/crypto/fear-and-greed-index/#api
 */
export async function getFearAndGreed(options = {}) {
  const { force = false, signal } = options
  if (!force && cachedResult && Date.now() - cachedAt < CACHE_MS) return cachedResult

  const response = await fetch(FEAR_GREED_URL, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!response.ok) throw new Error(`Fear & Greed request failed (${response.status})`)

  const payload = await response.json()
  const latest = payload?.data?.[0]
  const value = Number(latest?.value)
  const classification = latest?.value_classification
  const timestampSeconds = Number(latest?.timestamp)

  if (!Number.isFinite(value) || value < 0 || value > 100 || typeof classification !== 'string') {
    throw new Error('Fear & Greed response did not match the expected schema')
  }

  cachedResult = {
    value,
    classification,
    classificationKey: getClassificationKey(classification),
    timestamp: Number.isFinite(timestampSeconds) ? timestampSeconds * 1000 : null,
  }
  cachedAt = Date.now()
  return cachedResult
}
