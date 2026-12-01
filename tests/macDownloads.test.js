import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import worker, { downloadArchive } from '../mac-downloads/worker.js'

const metadata = {
  name: 'PulseTrend-Mac-Applications.tar', size: 6, sha256: 'fixture',
  parts: [{ path: '/first', size: 3 }, { path: '/second', size: 3 }],
}
const original = globalThis.FixedLengthStream
before(() => {
  globalThis.FixedLengthStream = class extends TransformStream {
    constructor(length) {
      let bytes = 0
      super({
        transform(chunk, controller) {
          bytes += chunk.byteLength
          if (bytes > length) throw new Error('Too many bytes')
          controller.enqueue(chunk)
        },
        flush() { if (bytes !== length) throw new Error('Incomplete download') },
      })
    }
  }
})
after(() => {
  if (original) globalThis.FixedLengthStream = original
  else delete globalThis.FixedLengthStream
})

function fixture(second = 'def') {
  const calls = []
  const pending = []
  return {
    calls, pending,
    env: { ASSETS: { async fetch(request) {
      calls.push(new URL(request.url).pathname)
      assert.equal(request.headers.get('Accept-Encoding'), 'identity')
      if (calls.at(-1) === '/first') return new Response('abc')
      return second === null ? new Response('Missing', { status: 404 }) : new Response(second)
    } } },
    ctx: { waitUntil(promise) { pending.push(promise) } },
  }
}

test('Mac download streams all parts in order with attachment headers', async () => {
  const f = fixture()
  const response = await downloadArchive(new Request('https://example.test/download'), f.env, f.ctx, metadata)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Content-Disposition'), 'attachment; filename="PulseTrend-Mac-Applications.tar"')
  assert.equal(response.headers.get('Content-Length'), '6')
  assert.equal(await response.text(), 'abcdef')
  assert.deepEqual(f.calls, ['/first', '/second'])
  await Promise.all(f.pending)
})

test('HEAD exposes download metadata without fetching application parts', async () => {
  const f = fixture()
  const response = await downloadArchive(new Request('https://example.test/download', { method: 'HEAD' }), f.env, f.ctx, metadata)
  assert.equal(response.headers.get('Content-Length'), '6')
  assert.equal(await response.text(), '')
  assert.deepEqual(f.calls, [])
})

test('missing or truncated parts fail instead of returning a corrupt complete download', async () => {
  for (const second of [null, 'de']) {
    const f = fixture(second)
    const response = await downloadArchive(new Request('https://example.test/download'), f.env, f.ctx, metadata)
    await assert.rejects(response.text())
    await Promise.all(f.pending)
  }
})

test('first missing part returns a clear retry response before starting download', async () => {
  const f = fixture()
  f.env.ASSETS.fetch = async () => new Response('Missing', { status: 404 })
  const response = await downloadArchive(new Request('https://example.test/download'), f.env, f.ctx, metadata)
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('Content-Disposition'), null)
})

test('unrelated paths cannot expose application part assets', async () => {
  const response = await worker.fetch(new Request('https://example.test/parts/mac-000.bin'), {}, {})
  assert.equal(response.status, 404)
})
