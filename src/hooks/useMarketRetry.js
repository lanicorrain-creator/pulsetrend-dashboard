import { useEffect, useRef, useState } from 'react'
import { getMarketRetryAt } from '../services/marketRetry.js'

// Retry the data workflow, not the page; clean up on view changes/unmount.
export function useMarketRetry(failure, loading, onRetry, scope) {
  const attempts = useRef(0)
  const [countdown, setCountdown] = useState(null)
  useEffect(() => {
    if (loading) return
    if (!failure) { attempts.current = 0; return }
    attempts.current += 1
    const retryAt = getMarketRetryAt(failure, attempts.current)
    const update = () => setCountdown({ failure, seconds: Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)) })
    const firstTick = setTimeout(update, 0)
    const tick = setInterval(update, 1000)
    const timer = setTimeout(onRetry, Math.max(0, retryAt - Date.now()))
    return () => { clearTimeout(firstTick); clearInterval(tick); clearTimeout(timer) }
  }, [failure, loading, onRetry, scope])
  return !loading && failure && countdown?.failure === failure ? countdown.seconds : null
}
