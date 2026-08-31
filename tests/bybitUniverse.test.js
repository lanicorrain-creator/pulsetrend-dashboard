import test from 'node:test'
import assert from 'node:assert/strict'
import { getCryptoLinearSymbols, isCryptoLinearInstrument } from '../src/services/bybitUniverse.js'

const crypto = {
  symbol: 'BTCUSDT',
  symbolType: '',
  status: 'Trading',
  contractType: 'LinearPerpetual',
  quoteCoin: 'USDT',
  settleCoin: 'USDT',
}

test('allows active standard and innovation crypto USDT perpetuals', () => {
  assert.equal(isCryptoLinearInstrument(crypto), true)
  assert.equal(isCryptoLinearInstrument({ ...crypto, symbol: 'NEWUSDT', symbolType: 'innovation' }), true)
})

test('rejects every documented Bybit TradFi linear symbol type', () => {
  for (const symbolType of ['commodity', 'stock', 'forex', 'ETF']) {
    assert.equal(
      isCryptoLinearInstrument({ ...crypto, symbol: `${symbolType.toUpperCase()}USDT`, symbolType }),
      false,
      symbolType,
    )
  }
})

test('fails closed for unknown classes and non-USDT or inactive contracts', () => {
  assert.equal(isCryptoLinearInstrument({ ...crypto, symbolType: 'future-asset-class' }), false)
  assert.equal(isCryptoLinearInstrument({ ...crypto, quoteCoin: 'USDC', settleCoin: 'USDC', symbol: 'BTCUSDC' }), false)
  assert.equal(isCryptoLinearInstrument({ ...crypto, status: 'PreLaunch' }), false)
  assert.equal(isCryptoLinearInstrument({ ...crypto, contractType: 'LinearFutures' }), false)
})

test('builds a crypto-only symbol set', () => {
  const symbols = getCryptoLinearSymbols([
    crypto,
    { ...crypto, symbol: 'ALTUSDT', symbolType: 'innovation' },
    { ...crypto, symbol: 'XAUUSDT', symbolType: 'commodity' },
    { ...crypto, symbol: 'AAPLUSDT', symbolType: 'stock' },
    { ...crypto, symbol: 'EURUSDT', symbolType: 'forex' },
    { ...crypto, symbol: 'SPYUSDT', symbolType: 'ETF' },
  ])

  assert.deepEqual([...symbols], ['BTCUSDT', 'ALTUSDT'])
})
