import { registration } from './registration'
import { vaultHeaders } from '../../../relay/src/vaultHeaders'
import type { Send } from '../../../relay/src/vault'

const MAX_BYTES = 6 * 1024 * 1024
export class RelayError extends Error {
  constructor(readonly status: number) {
    super('Relay unavailable')
  }
}
export function endpoint(value: string): string {
  const url = new URL(value)
  if (
    !/^https:\/\/[a-z0-9.-]+\/?$/i.test(value) ||
    !/^(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,63}$/.test(url.hostname) ||
    /\.(?:localhost|local|internal|home|lan)$/.test(url.hostname)
  )
    throw new Error('Invalid relay')
  return url.origin
}

async function readLimited(response: Response): Promise<unknown> {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body?.cancel()
    throw new RelayError(response.status)
  }
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_BYTES) {
      await reader.cancel()
      throw new RelayError(413)
    }
    parts.push(value)
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)))
}

export const transport =
  (origin: string): Send =>
  async (group, body, setup) => {
    if (!/^[a-zA-Z0-9_-]{43}$/.test(group)) throw new Error('Invalid group')
    const url = endpoint(origin) + '/' + group
    const text = JSON.stringify(body)
    if (Buffer.byteLength(text) > MAX_BYTES) throw new RelayError(413)
    const meta = (body as { meta?: { kind?: string; sequence?: number } } | null)?.meta
    const initial = !setup && meta?.kind === 'vault-meta-2' && meta.sequence === 1
    const headers = {
      ...(initial ? { 'X-Collapse-Work': await registration(group) } : {}),
      'Content-Type': 'application/json',
      ...vaultHeaders(body),
      ...(setup ? { Authorization: 'Bearer ' + setup } : {}),
    }
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: text,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    }).catch(() => {
      throw new RelayError(0)
    })
    return readLimited(response)
  }
