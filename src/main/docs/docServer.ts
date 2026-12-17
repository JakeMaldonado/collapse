import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { pipeline } from 'node:stream'
import { dataPaths } from '../../shared/paths'
import type { DocumentStore } from './store'

const LOOPBACK = '127.0.0.1'
const CONTENT_TYPES: Record<string, string> = { pdf: 'application/pdf', epub: 'application/epub+zip', md: 'text/markdown; charset=utf-8' }

export interface DocServer {
  readonly baseUrl: string
  /** The original file, for the built-in PDF viewer. */
  fileUrl(documentId: string, page?: number): string
  /** The extracted text as a plain page, for EPUB and Markdown. */
  textUrl(documentId: string, page?: number): string
  close(): Promise<void>
}

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

function textPage(title: string, pages: { page: number; label: string; text: string }[]): string {
  const body = pages
    .map((page) => `<section id="page-${page.page}"><h2>${escapeHtml(page.label || `Page ${page.page}`)}</h2>${page.text.split(/\n{2,}/).map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('')}</section>`)
    .join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    body{font:16px/1.6 -apple-system,system-ui,sans-serif;max-width:720px;margin:0 auto;padding:24px;color:#1c211e}
    h1{font-size:24px}h2{font-size:14px;color:#667069;border-top:1px solid #e2ded4;padding-top:14px;margin-top:28px}p{white-space:pre-wrap}
  </style></head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`
}

/** Serves added documents to the reader, on the loopback address only, and nothing outside the documents folder. */
export async function startDocServer(dataDir: string, store: DocumentStore): Promise<DocServer> {
  const docsRoot = path.resolve(dataPaths(dataDir).docs) + path.sep

  const expectedHost = (): string => `${LOOPBACK}:${(server.address() as AddressInfo).port}`
  const server: http.Server = http.createServer((request, response) => {
    void (async () => {
      // Only requests addressed to this server by its loopback address are answered.
      if (request.headers.host !== expectedHost()) {
        response.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden')
        return
      }
      const url = new URL(request.url ?? '/', `http://${LOOPBACK}`)
      const [, route, encodedId] = url.pathname.split('/')
      const document = encodedId ? store.get(decodeURIComponent(encodedId)) : undefined
      if (request.method !== 'GET' || !document || (route !== 'file' && route !== 'text')) {
        response.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found')
        return
      }
      const headers = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
      if (route === 'text') {
        response
          .writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" })
          .end(textPage(document.title, store.pages(document.id, 1, Number.MAX_SAFE_INTEGER)))
        return
      }
      const file = path.resolve(dataDir, document.file)
      // The index names the file, but it is still checked to be inside the documents folder.
      if (!file.startsWith(docsRoot)) {
        response.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden')
        return
      }
      const stats = await fs.stat(file)
      response.writeHead(200, { ...headers, 'Content-Type': CONTENT_TYPES[document.kind] ?? 'application/octet-stream', 'Content-Length': stats.size })
      // A read error ends the response instead of crashing the app.
      pipeline(createReadStream(file), response, () => {})
    })().catch(() => {
      if (!response.headersSent) response.writeHead(500, { 'Content-Type': 'text/plain' })
      response.end('The document could not be read')
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, LOOPBACK, resolve)
  })
  const baseUrl = `http://${LOOPBACK}:${(server.address() as AddressInfo).port}`
  return {
    baseUrl,
    fileUrl: (id, page) => `${baseUrl}/file/${encodeURIComponent(id)}${page ? `#page=${page}` : ''}`,
    textUrl: (id, page) => `${baseUrl}/text/${encodeURIComponent(id)}${page ? `#page-${page}` : ''}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
