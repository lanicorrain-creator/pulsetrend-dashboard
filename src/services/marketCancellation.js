// Cancellation applies only to public market reads, never to trading orders.
export function throwIfMarketCancelled(isCancelled) {
  if (isCancelled?.()) {
    throw Object.assign(new Error('Market view changed; unused history download stopped.'), {
      name: 'AbortError', retryable: false,
    })
  }
}
