import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { pipeline } from 'node:stream'
import { dataPaths } from '../../shared/paths'

const LOOPBACK = '127.0.0.1'
const SAFE_NAME = /^[\w@][\w@ .-]*$/
const TYPES: Record<string, string> = { '.pbf': 'application/x-protobuf', '.json': 'application/json', '.png': 'image/png', '.pmtiles': 'application/octet-stream', '.geojson': 'application/geo+json' }
// The window is a different origin from this server, so it has to be told it may read the answers.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length, ETag, Accept-Ranges' }

export interface MapServer {
  readonly baseUrl: string
  close(): Promise<void>
}

/** Parses "bytes=a-b" (or "bytes=a-") against a file size. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d+)-(\d*)$/.exec(header ?? '')
  if (!match) return null
  const start = Number(match[1])
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1)
  return start <= end && start < size ? { start, end } : null
}

/**
 * Serves map tiles from the data directory and the bundled fonts and sprites, on the loopback
 * address only. Tiles are read by byte range, which is how the PMTiles format is used.
 */
export async function startMapServer(dataDir: string, assetsDir: string): Promise<MapServer> {
  const roots: Record<string, string> = {
    tiles: dataPaths(dataDir).maps,
    fonts: path.join(assetsDir, 'fonts'),
    sprites: path.join(assetsDir, 'sprites'),
    // Overlay layers built by setup: ecozones and climate stations.
    climate: path.join(dataDir, 'climate'),
  }

  const expectedHost = (): string => `${LOOPBACK}:${(server.address() as AddressInfo).port}`
  const server: http.Server = http.createServer((request, response) => {
    void (async () => {
      if (request.headers.host !== expectedHost()) return void response.writeHead(403).end()
      if (request.method === 'OPTIONS') return void response.writeHead(204, CORS).end()
      const parts = new URL(request.url ?? '/', `http://${LOOPBACK}`).pathname.split('/').slice(1).map(decodeURIComponent)
      const [area, ...rest] = parts
      const root = roots[area ?? '']
      const expectedDepth = area === 'fonts' ? 2 : 1
      if (request.method !== 'GET' || !root || rest.length !== expectedDepth || !rest.every((part) => SAFE_NAME.test(part) && !part.includes('..'))) {
        return void response.writeHead(404, CORS).end()
      }
      const file = path.join(root, ...rest)
      const type = TYPES[path.extname(file)] ?? 'application/octet-stream'
      const stats = await fs.stat(file).catch(() => null)
      if (!stats?.isFile()) {
        // A glyph range that is not bundled is answered with an empty set, so the map still draws.
        if (area === 'fonts' && (await fs.stat(path.dirname(file)).catch(() => null))?.isDirectory()) {
          return void response.writeHead(200, { ...CORS, 'Content-Type': type, 'Content-Length': 0 }).end()
        }
        return void response.writeHead(404, CORS).end()
      }
      const etag = `"${stats.size}-${Math.round(stats.mtimeMs)}"`
      const common = { ...CORS, 'Content-Type': type, 'Accept-Ranges': 'bytes', ETag: etag, 'Cache-Control': 'no-cache' }
      const range = parseRange(request.headers.range, stats.size)
      if (request.headers.range && !range) return void response.writeHead(416, { ...CORS, 'Content-Range': `bytes */${stats.size}` }).end()
      if (range) {
        response.writeHead(206, { ...common, 'Content-Length': range.end - range.start + 1, 'Content-Range': `bytes ${range.start}-${range.end}/${stats.size}` })
        pipeline(createReadStream(file, range), response, () => {})
      } else {
        response.writeHead(200, { ...common, 'Content-Length': stats.size })
        pipeline(createReadStream(file), response, () => {})
      }
    })().catch(() => {
      if (!response.headersSent) response.writeHead(500, CORS)
      response.end()
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, LOOPBACK, resolve)
  })
  return {
    baseUrl: `http://${LOOPBACK}:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
