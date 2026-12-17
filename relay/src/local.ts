import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { deliver } from './delivery'
import { check, type Packet, type ReadRequest } from './protocol'

/** No remote URL option, credentials, dashboard, telemetry or persisted group state. */
export async function localRelay() {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('./worker.ts', import.meta.url))],
    bundle: true, platform: 'browser', target: 'es2022', write: false, format: 'esm',
  })
  const output = outputFiles[0]
  check(output, 'Missing worker bundle')
  const server = new Miniflare(convertV4MiniflareOptions({
    host: '127.0.0.1', port: 0, modules: true, script: output.text,
    compatibilityDate: '2026-11-01', durableObjects: { ROOMS: { className: 'Room', useSQLite: true } },
    durableObjectsPersist: false, log: new Log(LogLevel.NONE),
    outboundService: () => new Response('Offline', { status: 503 }),
  }))
  const send = async (packet: Packet | ReadRequest): Promise<unknown> => {
    const result = await server.dispatchFetch('http://127.0.0.1/' + packet.body.group, {
      method: 'POST', body: JSON.stringify(packet), signal: AbortSignal.timeout(10_000),
    })
    check(result.ok, 'Relay rejected request (' + result.status + ')')
    return result.json()
  }
  return {
    send,
    async push(packet: Packet) {
      const result = await deliver(packet, send)
      if (result.status === 'pending') throw new Error(result.reason)
    },
    close: () => server.dispose(),
  }
}
