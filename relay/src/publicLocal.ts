import { hash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { check } from './protocol'
import { vaultHeaders } from './vaultHeaders'
import type { Send } from './vault'

/** Test harness only. Generate real work for the public registration protocol. */
export function testWork(group: string, minute = Math.floor(Date.now() / 60_000)) {
  const prefix = 'collapse-registration-v1:' + group + ':' + minute + '.'
  for (let n = 0; n < 10_000_000; n++) {
    const digest = hash('sha256', prefix + n, 'buffer')
    if (digest.readUIntBE(0, 3) < 64) return minute + '.' + n
  }
  throw new Error('Test stamp search exhausted')
}

export async function localPublic(entry = new URL('./publicWorker.ts', import.meta.url)) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(entry)], bundle: true, platform: 'browser',
    target: 'es2022', write: false, format: 'esm',
  })
  const output = outputFiles[0]
  check(output, 'Missing Worker bundle')
  const server = new Miniflare(convertV4MiniflareOptions({
    host: '127.0.0.1', port: 0, modules: true, script: output.text,
    compatibilityDate: '2026-11-01', durableObjects: { PILOT: { className: 'PublicVault', useSQLite: true } },
    ratelimits: {
      TRAFFIC: { namespace_id: '912018', simple: { limit: 60, period: 10 } },
      REGISTRATION: { namespace_id: '912019', simple: { limit: 4, period: 60 } },
      REGION: { namespace_id: '912020', simple: { limit: 24, period: 60 } },
    },
    durableObjectsPersist: false, log: new Log(LogLevel.NONE),
    outboundService: () => new Response('Offline', { status: 503 }),
  }))
  const send: Send = async (group, body) => {
    const first = (body as { meta?: { sequence?: number } })?.meta?.sequence === 1
    const result = await server.dispatchFetch('http://127.0.0.1/' + group, {
      method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
      headers: { ...vaultHeaders(body), ...(first ? { 'X-Collapse-Work': testWork(group) } : {}) },
    })
    if (!result.ok) throw Object.assign(new Error('Vault rejected request (' + result.status + ')'), { status: result.status })
    return result.json()
  }
  return { send, close: () => server.dispose(), server }
}
