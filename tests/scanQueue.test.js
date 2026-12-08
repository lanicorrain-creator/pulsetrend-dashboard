import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mapScanQueue } from '../src/services/scanQueue.js'

const limitError = retryAt => Object.assign(new Error('Too many visits. Exceeded the API Rate Limit.'), { retryable: true, retryAt, code: 10006 })

test('250-symbol scan keeps the other 249 queued and recovers instead of discarding them', async () => {
  let now = 0, limited = false, until = 0
  const attempted = [], progress = [], settled = []
  const symbols = Array.from({ length: 250 }, (_, i) => i)
  const rows = await mapScanQueue(symbols, 6, async symbol => {
    attempted.push({ symbol, at: now })
    if (symbol === 1 && !limited) { limited = true; until = now + 45000; throw limitError(until) }
    if (limited && now < until) throw limitError(until)
    return { symbol }
  }, row => settled.push(row), undefined, state => progress.push(state), {
    now: () => now, wait: async ms => { now += ms },
  })
  assert.equal(rows.length, 250)
  assert.ok(rows.every(row => !row.error))
  assert.equal(new Set(rows.map(row => row.symbol)).size, 250)
  assert.equal(settled.length, 250, 'count each symbol once, not once per failed attempt')
  assert.ok(progress.some(p => p.retryInSeconds > 0 && p.remaining >= 244))
  assert.ok(attempted.filter(a => a.symbol >= 6).every(a => a.at >= until), 'untouched symbols must wait, not fall into the cooldown')
})

test('network failures retry the unfinished symbol, permanent failures are counted without retry', async () => {
  let now = 0
  const counts = new Map()
  const rows = await mapScanQueue([0, 1, 2], 1, async symbol => {
    const count = (counts.get(symbol) || 0) + 1; counts.set(symbol, count)
    if (symbol === 0 && count === 1) throw new Error('Failed to fetch')
    if (symbol === 1) throw Object.assign(new Error('Not enough candle history'), { retryable: false })
    return { symbol }
  }, undefined, undefined, undefined, { now: () => now, wait: async ms => { now += ms } })
  assert.equal(counts.get(0), 2)
  assert.equal(counts.get(1), 1)
  assert.ok(rows[1].error)
  assert.equal(rows[2].symbol, 2)
})

test('exhausting one symbol does not drain new symbols into the same cooldown', async () => {
  let now = 0
  const attempts = []
  const rows = await mapScanQueue([0, 1], 1, async symbol => {
    attempts.push({ symbol, at: now })
    if (symbol === 0) throw limitError(now + 600000)
    return { symbol }
  }, undefined, undefined, undefined, { now: () => now, wait: async ms => { now += ms } })
  assert.equal(attempts.filter(a => a.symbol === 0).length, 3)
  assert.equal(attempts.find(a => a.symbol === 1).at, 1800000)
  assert.ok(rows[0].error)
  assert.equal(rows[1].symbol, 1)
})

test('changing views during a cooldown cancels queued symbols and progress updates', async () => {
  let now = 0, cancelled = false, calls = 0, settled = 0
  await mapScanQueue([0, 1, 2], 1, async () => { calls++; throw limitError(30000) },
    () => settled++, () => cancelled, undefined, { now: () => now, wait: async ms => { now += ms; cancelled = true } })
  assert.equal(calls, 1)
  assert.equal(settled, 0)
})

test('both scanners share the resumable queue, fresh scans support cancellation, partial score scans are not cached', () => {
  const fresh = fs.readFileSync('src/services/freshTrend.js', 'utf8')
  const score = fs.readFileSync('src/services/scoreScan.js', 'utf8')
  assert.match(fresh, /scanFreshTrends\(onProgress, isCancelled, options = \{\}\)/)
  assert.equal((fresh.match(/await mapScanQueue\(/g) || []).length, 2)
  assert.match(score, /await mapScanQueue\(/)
  assert.match(score, /if \(!failures\) cachedSnapshot = snapshot/)
})

test('switching scan views clears incompatible rows before the new list renders', () => {
  const app = fs.readFileSync('src/App.jsx', 'utf8')
  const handler = app.slice(app.indexOf('// Different views use different row shapes.'), app.indexOf('setDropOpen(false)', app.indexOf('// Different views use different row shapes.')))
  assert.match(handler, /opt\.key !== sortMode/)
  assert.match(handler, /mode === 'freshtrend' \|\| mode === 'scorescan'/)
  assert.ok(handler.indexOf('setCoinData([])') < handler.indexOf('setSortMode(opt.key)'))
  assert.ok(handler.indexOf('setScanProgress(null)') < handler.indexOf('setSortMode(opt.key)'))
})

test('completed results are published during scanning and refresh does not clear the current results', () => {
  const app = fs.readFileSync('src/App.jsx', 'utf8')
  const scores = fs.readFileSync('src/services/scoreScan.js', 'utf8')
  const fresh = fs.readFileSync('src/services/freshTrend.js', 'utf8')
  assert.match(scores, /onResults\?\.\(sortDirectionalRows\(directionalRows\)\)/)
  assert.match(fresh, /options\.onResults\?\./)
  const scanBranches = app.slice(app.indexOf("if (sortMode === 'freshtrend')"), app.indexOf('setScanProgress(null)', app.indexOf("if (sortMode === 'freshtrend')")))
  assert.doesNotMatch(scanBranches, /setCoinData\(\[\]\)/)
  assert.match(scanBranches, /onResults: rows =>/)
  assert.match(app, /getKlines\(symbol, interval, limit, \{ isCancelled \}\)/)
})
