import type { Request } from '@cloudflare/workers-types'
import { check } from './protocol'
import { MAX_WIRE } from './vaultProtocol'
import { Busy } from './publicStore'

// V2 contains only fixed field names, counters, protocol labels and base64url.
// Bound object and array allocation before parsing even a well-sized request.
const STRUCTURE_LIMIT = 512
const UPLOAD_TIMEOUT = 15_000
const IN_FLIGHT = 2 * MAX_WIRE

export function parsePublicBody(bytes: Uint8Array) {
  let tokens = 0
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]
    if (byte === 44 || byte === 58 || byte === 91 || byte === 93 || byte === 123 || byte === 125) {
      check(++tokens <= STRUCTURE_LIMIT, 'Packet complexity exceeded')
    }
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}

async function read(request: Request, size: number) {
  const reader = request.body?.getReader()
  check(reader, 'Missing body')
  const data = new Uint8Array(size)
  const deadline = setTimeout(() => {
    void reader.cancel().catch(() => console.warn('Upload cancellation failed'))
  }, UPLOAD_TIMEOUT)
  try {
    let offset = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      data.set(value, offset)
      offset += value.length
    }
    check(offset === size, 'Invalid length')
    return parsePublicBody(data)
  } finally {
    clearTimeout(deadline)
    reader.releaseLock()
  }
}

export class BodyBudget {
  private pending = 0
  async withBody<T>(request: Request, consume: (body: ReturnType<typeof parsePublicBody>) => T | Promise<T>): Promise<T> {
    const length = Number(request.headers.get('Content-Length'))
    check(Number.isSafeInteger(length) && length > 0 && length <= MAX_WIRE, 'Invalid size')
    const reserve = Math.max(length, 128 * 1024)
    if (this.pending + reserve > IN_FLIGHT) throw new Busy()
    this.pending += reserve
    try {
      return await consume(await read(request, length))
    } finally {
      this.pending -= reserve
    }
  }
}
