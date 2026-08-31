import test from 'node:test'
import assert from 'node:assert/strict'

const instrument = {
  status: 'Trading',
  contractType: 'LinearPerpetual',
  quoteCoin: 'USDT',
  settleCoin: 'USDT',
}

const instruments = [
  { ...instrument, symbol: 'BTCUSDT', baseCoin: 'BTC', symbolType: '' },
  { ...instrument, symbol: 'ALTUSDT', baseCoin: 'ALT', symbolType: 'innovation' },
  { ...instrument, symbol: 'XAUUSDT', baseCoin: 'XAU', symbolType: 'commodity' },
  { ...instrument, symbol: 'AAPLUSDT', baseCoin: 'AAPL', symbolType: 'stock' },
  { ...instrument, symbol: 'EURUSDT', baseCoin: 'EUR', symbolType: 'forex' },
  { ...instrument, symbol: 'SPYUSDT', baseCoin: 'SPY', symbolType: 'ETF' },
]

const tickers = instruments.map((item, index) => ({
  symbol: item.symbol,
  lastPrice: String(100 + index),
  price24hPcnt: '0.01',
  turnover24h: String(1000 - index),
  highPrice24h: '110',
  lowPrice24h: '90',
  openInterest: '10',
  openInterestValue: String(500 - index),
  fundingRate: '0.0001',
  markPrice: String(100 + index),
}))

function jsonResponse(result) {
  return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', result }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

test('Bybit discovery and direct market reads reject TradFi instruments', async () => {
  const originalFetch = globalThis.fetch
  let klineRequests = 0

  globalThis.fetch = async input => {
    const url = new URL(String(input))

    if (url.pathname === '/v5/market/instruments-info') {
      return jsonResponse({ list: instruments, nextPageCursor: '' })
    }

    if (url.pathname === '/v5/market/tickers') {
      const symbol = url.searchParams.get('symbol')
      return jsonResponse({ list: symbol ? tickers.filter(ticker => ticker.symbol === symbol) : tickers })
    }

    if (url.pathname === '/v5/market/kline') {
      klineRequests += 1
      return jsonResponse({ list: [] })
    }

    throw new Error(`Unexpected request: ${url}`)
  }

  try {
    const { getAllLinearTickers, getKlines, getTicker } = await import('../src/services/bybit.js')

    const discovered = await getAllLinearTickers()
    assert.deepEqual(discovered.map(ticker => ticker.symbol), ['BTCUSDT', 'ALTUSDT'])

    await assert.rejects(getTicker('XAUUSDT'), /not an active Bybit crypto USDT perpetual/)
    await assert.rejects(getTicker('AAPLUSDT'), /not an active Bybit crypto USDT perpetual/)
    await assert.rejects(getKlines('EURUSDT'), /not an active Bybit crypto USDT perpetual/)
    await assert.rejects(getKlines('SPYUSDT'), /not an active Bybit crypto USDT perpetual/)
    assert.equal(klineRequests, 0, 'blocked symbols must not reach the candle endpoint')

    const btcTicker = await getTicker('btcusdt')
    assert.equal(btcTicker.symbol, 'BTCUSDT')
  } finally {
    globalThis.fetch = originalFetch
  }
})
