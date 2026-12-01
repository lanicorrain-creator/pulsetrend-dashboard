import { archive } from './archive.js'

async function openPart(env, part) {
  const response = await env.ASSETS.fetch(new Request(`https://assets.local${part.path}`, {
    headers: { 'Accept-Encoding': 'identity' },
  }))
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error('Application download is unavailable. Please try again later.')
  }
  return response.body.getReader()
}

export async function downloadArchive(request, env, ctx, metadata = archive) {
  const headers = {
    'Content-Type': 'application/x-tar',
    'Content-Disposition': `attachment; filename="${metadata.name}"`,
    'Content-Length': String(metadata.size),
    'ETag': `"${metadata.sha256}"`,
    'Cache-Control': 'public, max-age=3600, no-transform',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'none',
  }
  if (request.method === 'HEAD') return new Response(null, { headers })
  if (request.method !== 'GET') {
    return new Response('Use GET to download the Mac applications.', {
      status: 405, headers: { Allow: 'GET, HEAD' },
    })
  }

  let reader
  try {
    reader = await openPart(env, metadata.parts[0])
  } catch {
    return new Response('The download is temporarily unavailable. Please try again.', { status: 503 })
  }
  let partIndex = 0
  let partBytes = 0
  const source = new ReadableStream({
    async pull(controller) {
      try {
        while (reader) {
          const { done, value } = await reader.read()
          if (!done) {
            partBytes += value.byteLength
            if (partBytes > metadata.parts[partIndex].size) throw new Error('Invalid download part size')
            controller.enqueue(value)
            return
          }
          if (partBytes !== metadata.parts[partIndex].size) throw new Error('Incomplete download part')
          reader.releaseLock()
          reader = null
          partIndex += 1
          partBytes = 0
          if (partIndex === metadata.parts.length) {
            controller.close()
            return
          }
          reader = await openPart(env, metadata.parts[partIndex])
        }
      } catch (error) {
        await reader?.cancel(error).catch(() => {})
        controller.error(error)
      }
    },
    async cancel(reason) {
      await reader?.cancel(reason).catch(() => {})
      reader = null
    },
  })
  // Workers derives Content-Length from this stream and enforces the exact byte count.
  // Each part is read sequentially, so the full application is never held in memory.
  const stream = new globalThis.FixedLengthStream(metadata.size)
  ctx.waitUntil(source.pipeTo(stream.writable).catch(() => {}))
  return new Response(stream.readable, { headers, encodeBody: 'manual' })
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (url.pathname === `/download/${archive.name}`) {
      return downloadArchive(request, env, ctx)
    }
    if (url.pathname === '/') {
      return new Response(`PulseTrend for Mac\nIntel and Apple Silicon applications\n\nDownload: ${url.origin}/download/${archive.name}\n\nThese builds are not Apple-signed or notarized. Follow the included setup instructions. Mac installation and launch still need testing on your Mac.\n`, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }
    return new Response('Not found', { status: 404 })
  },
}
