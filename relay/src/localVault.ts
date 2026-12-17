import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { base64urlnopad as base } from '@scure/base'
import { check, random } from './protocol'
import { vaultHeaders } from './vaultHeaders'
import type { Send } from './vault'

/** Ephemeral loopback vault for automated checks. No credentials, dashboard or network egress. */
export async function localVault(rateLimit = 60) {
  const setup = base.encode(random(32))
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('./vaultWorker.ts', import.meta.url))],
    bundle: true, platform: 'browser', target: 'es2022', write: false, format: 'esm',
  })
  const output = outputFiles[0]
  check(output, 'Missing Worker bundle')
  const server = new Miniflare(convertV4MiniflareOptions({
    host: '127.0.0.1', port: 0, modules: true, script: output.text,
    compatibilityDate: '2026-11-01', durableObjects: { VAULT: { className: 'Vault', useSQLite: true } },
    ratelimits: { VAULT_LIMIT: { namespace_id: '912017', simple: { limit: rateLimit, period: 10 } } },
    bindings: { VAULT_SETUP: setup }, durableObjectsPersist: false, log: new Log(LogLevel.NONE),
    outboundService: () => new Response('Offline', { status: 503 }),
  }))
  const send: Send = async (group, body, token) => {
    const result = await server.dispatchFetch('http://127.0.0.1/' + group, {
      method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
      headers: { ...vaultHeaders(body), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    })
    if (result.status === 409) throw Object.assign(new Error('Stale write'), { status: 409 })
    check(result.ok, 'Vault rejected request (' + result.status + ')')
    return result.json()
  }
  return { setup, send, close: () => server.dispose() }
}
