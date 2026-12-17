import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { parseManifest, type Manifest } from '../src/shared/manifest'
import type { Pack } from '../src/shared/types'
import type { ResolvedPack } from '../src/setup/catalog'
import type { SetupContext } from '../src/setup/context'

export const tempDir = (): Promise<string> => fs.mkdtemp(path.join(os.tmpdir(), 'lbc-test-'))

export const TEST_MANIFEST = `
model: {chat: "chat-model:1b", embedding: embed-model}
tiers:
  lean:
    - {kiwix: alpha, size: 0.0003, topic: water}
    - {kiwix: beta, flavour: nopic, size: 0.0003, topic: medical}
  core:
    - {kiwix: gamma, size: 0.0003, topic: repair}
  extended:
    - {kiwix: beta, flavour: maxi, size: 0.0003, topic: medical, replaces: beta/nopic}
maps:
  default_regions: ["on"]
  overview: {id: canada-overview, bbox: [-141.01, 41.67, -52.61, 83.12], maxzoom: 8, size: 0.0001}
  regions:
    - {id: "on", name: Ontario, bbox: [-95.16, 41.68, -74.34, 56.86], maxzoom: 15, size: 0.0002}
    - {id: "pe", name: Prince Edward Island, bbox: [-64.42, 45.95, -61.97, 47.06], maxzoom: 15}
`

export interface FileServer {
  readonly url: (name: string) => string
  /** One entry per request: the file name and the Range header, if any. */
  readonly requests: { name: string; range: string | undefined }[]
  readonly files: Map<string, Buffer>
  readonly close: () => Promise<void>
}

/** A local HTTP server that honours Range requests, standing in for a download mirror. */
export async function startFileServer(): Promise<FileServer> {
  const files = new Map<string, Buffer>()
  const requests: FileServer['requests'] = []
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent((req.url ?? '/').slice(1))
    const body = files.get(name)
    requests.push({ name, range: req.headers.range })
    if (!body) return void res.writeHead(404).end()
    const match = /^bytes=(\d+)-$/.exec(req.headers.range ?? '')
    if (!match) return void res.writeHead(200, { 'Content-Length': body.length }).end(body)
    const start = Number(match[1])
    res.writeHead(206, { 'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}` }).end(body.subarray(start))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    files,
    requests,
    url: (name) => `http://127.0.0.1:${port}/${encodeURIComponent(name)}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

export const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
export const fileNameFor = (pack: Pack): string => `${pack.id.replace('/', '_')}_2026-01.zim`

export interface Harness {
  readonly ctx: SetupContext
  readonly dataDir: string
  readonly server: FileServer
  readonly logs: string[]
  readonly pulled: string[]
  readonly manifest: Manifest
  /** Overrides what the resolver reports for one pack, e.g. a wrong checksum. */
  readonly override: (packId: string, change: Partial<ResolvedPack>) => void
  readonly cleanup: () => Promise<void>
}

export interface HarnessOptions {
  readonly freeBytes?: number
  readonly installedModels?: readonly string[] | null
  readonly fileBytes?: number
}

export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const dataDir = await tempDir()
  const server = await startFileServer()
  const manifest = parseManifest(TEST_MANIFEST)
  const logs: string[] = []
  const pulled: string[] = []
  const overrides = new Map<string, Partial<ResolvedPack>>()
  for (const pack of manifest.packs) server.files.set(fileNameFor(pack), randomBytes(options.fileBytes ?? 300_000))
  const models = options.installedModels === undefined ? ['chat-model:1b', 'embed-model:latest'] : options.installedModels

  const ctx: SetupContext = {
    dataDir,
    manifest,
    resolve: async (pack) => {
      const fileName = fileNameFor(pack)
      const bytes = server.files.get(fileName)!
      return {
        fileName,
        url: server.url(fileName),
        metalinkUrl: `${server.url(fileName)}.meta4`,
        bytes: bytes.length,
        sha256: sha256(bytes),
        issued: '2026-01-01T00:00:00Z',
        ...overrides.get(pack.id),
      }
    },
    fetchImpl: fetch,
    freeBytes: async () => options.freeBytes ?? 500e9,
    ollamaStatus: async () => (models === null ? { reachable: false } : { reachable: true, models }),
    pullModel: async (model) => void pulled.push(model),
    ensureTools: async () => [],
    installDatasets: async () => null,
    rememberDataDir: () => {},
    log: (line) => void logs.push(line),
    now: () => new Date('2026-11-18T12:00:00Z'),
  }
  return {
    ctx,
    dataDir,
    server,
    logs,
    pulled,
    manifest,
    override: (packId, change) => void overrides.set(packId, change),
    cleanup: async () => {
      await server.close()
      await fs.rm(dataDir, { recursive: true, force: true })
    },
  }
}
