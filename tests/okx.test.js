import test from 'node:test'
import assert from 'node:assert/strict'
import { isOkxCryptoInstrument, normalizeOkxTicker } from '../src/services/okx.js'
const instrument = { instId: 'BTC-USDT-SWAP', instType: 'SWAP', state: 'live', ctType: 'linear', settleCcy: 'USDT', instCategory: '1' }

test('OKX crypto-only filtering excludes non-crypto, inverse and inactive contracts', () => {
  assert.equal(isOkxCryptoInstrument(instrument), true)
  for (const change of [{ instCategory: '3' }, { instCategory: '4' }, { instCategory: '' },
    { state: 'suspend' }, { settleCcy: 'BTC' }, { ctType: 'inverse' }, { instType: 'SPOT' }]) {
    assert.equal(isOkxCryptoInstrument({ ...instrument, ...change }), false)
  }
})

test('OKX normalized ticker labels quote-turnover estimates and does not fabricate funding/OI', () => {
  const ticker = normalizeOkxTicker({ instId: instrument.instId, last: '120', open24h: '100', volCcy24h: '50', high24h: '125', low24h: '90' })
  assert.equal(ticker.symbol, 'BTCUSDT')
  assert.equal(ticker.source, 'OKX')
  assert.ok(Math.abs(ticker.change24h - 20) < 1e-9)
  assert.equal(ticker.volume24h, 6000)
  assert.equal(ticker.volumeEstimated, true)
  assert.equal(ticker.openInterest, null)
  assert.equal(ticker.fundingRate, null)
})

test('OKX paginates public history at 300, uses base volume, and aggregates 3h/8h', async () => {
  const original = globalThis.fetch
  const requests = []
  const hour = 3600000
  const now = Math.floor(Date.now() / hour) * hour
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input)); requests.push(url)
    assert.equal(options?.headers?.Authorization, undefined)
    let data = []
    if (url.pathname.endsWith('/instruments')) data = [instrument, { ...instrument, instId: 'AAPL-USDT-SWAP', instCategory: '3' }]
    else if (/\/.*candles$/.test(url.pathname)) {
      const limit = Number(url.searchParams.get('limit')); assert.ok(limit <= 300)
      assert.match(url.searchParams.get('bar'), /^(1H|4H|5m)$/)
      const step = url.searchParams.get('bar') === '4H' ? 4 * hour : url.searchParams.get('bar') === '5m' ? 300000 : hour
      const latest = Math.floor(now / step) * step
      const before = Number(url.searchParams.get('after') || latest + 1)
      data = Array.from({ length: 2000 }, (_, i) => [String(latest - i * step), '10', '12', '9', '11', '100', '2', '22', i === 0 ? '0' : '1'])
        .filter(row => Number(row[0]) < before).slice(0, limit)
    } else throw new Error(`Unexpected endpoint ${url}`)
    return new Response(JSON.stringify({ code: '0', msg: '', data }), { headers: { 'content-type': 'application/json' } })
  }
  try {
    const { getKlines } = await import('../src/services/okx.js?paging')
    const candles = await getKlines('btcusdt', '5', 1000)
    assert.equal(candles.length, 1000)
    assert.equal(candles[0].volume, 2, 'volume is base coin, not contracts')
    assert.ok(candles.every((c, i) => i === 0 || c.time > candles[i - 1].time))
    assert.equal(requests.filter(r => r.pathname.endsWith('/history-candles')).length, 3)
    const count = requests.length
    await getKlines('BTCUSDT', '5', 1000)
    assert.equal(requests.length, count)
    const h3 = await getKlines('BTCUSDT', '180', 200)
    assert.equal(h3.length, 200)
    assert.ok(h3.every(c => c.time % (3 * hour) === 0))
    const h8 = await getKlines('BTCUSDT', '480', 200)
    assert.equal(h8.length, 200)
    assert.ok(h8.every(c => c.time % (8 * hour) === 0))
    await assert.rejects(getKlines('AAPLUSDT'), /not an active OKX crypto/)
  } finally { globalThis.fetch = original }
})

test('OKX final rate-limit error preserves its code and retry deadline for resumable scanners', async () => {
  const original = globalThis.fetch
  let candles = 0
  globalThis.fetch = async input => {
    const url = new URL(input)
    if (url.pathname.endsWith('/instruments')) return new Response(JSON.stringify({ code: '0', data: [instrument] }))
    candles++
    return new Response(JSON.stringify({ code: '50011', msg: 'Requests too frequent.', data: [] }), { headers: { 'Retry-After': '45' } })
  }
  try {
    const api = await import('../src/services/okx.js?scan-rate-test')
    await assert.rejects(api.getKlines('BTCUSDT', '5', 260), error => error.code === '50011' && error.retryable === true && error.retryAt >= Date.now() + 44000)
    assert.equal(candles, 3)
  } finally { globalThis.fetch = original }
})
