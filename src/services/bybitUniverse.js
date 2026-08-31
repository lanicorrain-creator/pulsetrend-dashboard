// Bybit classifies non-crypto linear products through `symbolType`.
// Current documented non-crypto values include commodity, stock, forex, and ETF.
// Fail closed: only standard crypto contracts (empty type) and crypto contracts
// in Bybit's innovation category are allowed into PulseTrend market discovery.
const CRYPTO_LINEAR_SYMBOL_TYPES = new Set(['', 'innovation'])

export function isCryptoLinearInstrument(instrument) {
  if (!instrument || typeof instrument !== 'object') return false

  const symbol = String(instrument.symbol || '').toUpperCase()
  const symbolType = String(instrument.symbolType || '').trim().toLowerCase()

  return symbol.endsWith('USDT')
    && instrument.status === 'Trading'
    && instrument.contractType === 'LinearPerpetual'
    && instrument.quoteCoin === 'USDT'
    && instrument.settleCoin === 'USDT'
    && CRYPTO_LINEAR_SYMBOL_TYPES.has(symbolType)
}

export function getCryptoLinearSymbols(instruments) {
  return new Set((instruments || [])
    .filter(isCryptoLinearInstrument)
    .map(instrument => instrument.symbol))
}
