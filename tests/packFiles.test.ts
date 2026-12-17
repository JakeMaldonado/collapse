import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import type { Chat, ToolCall } from '../src/main/agent/ollamaClient'
import type { Library } from '../src/main/library'
import { createDocumentLibrary } from '../src/main/docs/docLibrary'
import type { DocServer } from '../src/main/docs/docServer'
import { normalise, type Embedder } from '../src/main/docs/embedder'
import { indexPackFiles, isPackDocument, PACK_PREFIX, packIndexReport, parseNautilusDatabase } from '../src/main/docs/packFiles'
import { openDocumentStore, type DocumentStore } from '../src/main/docs/store'
import type { Book } from '../src/shared/types'

const FIXTURE_PDF = path.resolve('tests/fixtures/fixture-notes.pdf')
const BASE = 'http://library.test'
const KNOTS = 'zimgit-knots_en_2024-08'
const DATABASE = `var DATABASE = [
{'_id': '00000', 'ti': 'Encyclopedia of Knots', 'dsc': 'Knots and sutures for medical use', 'aut': 'Various', 'fp': ['Knots (1).pdf']},
{'_id': '00001', 'ti': "Rope worker's guide", 'dsc': "Knots you need to know, it's short", 'aut': 'Various', 'fp': ['Knots (2).pdf', 'Knots (3).pdf', 'clip.mp4']},
{'_id': '00002', 'ti': 'Take me fishing', 'dsc': '', 'aut': 'Various', 'fp': ['clip.webm']},
];
`
const book = (over: Partial<Book> = {}): Book => ({ id: KNOTS, title: 'Knots', summary: '', language: 'eng', articleCount: 1, hasFullText: false, topic: 'shelter', kind: 'zim', ...over })
const embedder: Embedder = async (texts) => texts.map((text) => normalise([/boil|snow|water/i.test(text) ? 1 : 0, 1]))
const noEmbedder: Embedder = async () => null

/** A fake library server: database.js for file-collection packs, the fixture PDF for every PDF, 404 otherwise. */
function fakeServer(over: { failing?: string[] } = {}) {
  const requests: string[] = []
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input)
    requests.push(url)
    if (url === `${BASE}/content/${KNOTS}/database.js`) return new Response(DATABASE)
    if (url.startsWith(`${BASE}/content/${KNOTS}/files/`)) {
      if (over.failing?.some((name) => url.endsWith(encodeURIComponent(name)))) return new Response('boom', { status: 500 })
      return new Response(await fs.readFile(FIXTURE_PDF))
    }
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  return { fetchImpl, requests }
}

describe('PDFs inside file-collection packs', () => {
  let dir: string
  let store: DocumentStore
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lbc-pack-'))
    store = openDocumentStore(path.join(dir, 'index.db'))
  })
  afterEach(async () => {
    store.close()
    await fs.rm(dir, { recursive: true, force: true })
  })
  const options = (over: Record<string, unknown> = {}) => ({ store, embedder, embeddingModel: 'fake', baseUrl: BASE, books: [book()], fetchImpl: fakeServer().fetchImpl, ...over })

  it('REQ-LIB-5 reads the pack file list in both quote styles and ignores anything that is not data', () => {
    const entries = parseNautilusDatabase(DATABASE)
    expect(entries).toEqual([
      { id: '00000', title: 'Encyclopedia of Knots', description: 'Knots and sutures for medical use', author: 'Various', files: ['Knots (1).pdf'] },
      { id: '00001', title: "Rope worker's guide", description: "Knots you need to know, it's short", author: 'Various', files: ['Knots (2).pdf', 'Knots (3).pdf', 'clip.mp4'] },
      { id: '00002', title: 'Take me fishing', description: '', author: 'Various', files: ['clip.webm'] },
    ])
    // Code in the file is never run: it either throws or yields nothing, and the marker stays unset.
    const hostile = "var DATABASE = [{'_id': (globalThis.__ran = 1), 'ti': 'x', 'fp': []}];"
    let parsed: unknown[] = []
    try { parsed = parseNautilusDatabase(hostile) } catch { /* refusing is fine */ }
    expect(parsed).toEqual([])
    expect((globalThis as Record<string, unknown>).__ran).toBeUndefined()
  })

  it('REQ-LIB-5 indexes each PDF of a pack that has no full-text index, titled from the list and filed under the pack topic', async () => {
    const result = await indexPackFiles(options())
    expect(result).toEqual({ indexed: [`${PACK_PREFIX}${KNOTS}:00000`, `${PACK_PREFIX}${KNOTS}:00001:1`, `${PACK_PREFIX}${KNOTS}:00001:2`], skipped: 0, failed: [] })
    expect(result.indexed.every(isPackDocument)).toBe(true)
    expect(isPackDocument('pdf:fixture-notes.pdf')).toBe(false)
    expect(store.get(`${PACK_PREFIX}${KNOTS}:00000`)).toMatchObject({ kind: 'pdf', title: 'Encyclopedia of Knots', topic: 'shelter', file: 'files/Knots (1).pdf', pageCount: 2, textFound: true })
    const hits = store.search('rolling boil', null, { topic: 'shelter' })
    expect(hits[0]).toMatchObject({ page: 2 })
    expect(hits[0]!.text).toContain('Bring the water to a rolling boil for one minute')
    expect(await fs.readdir(os.tmpdir()).then((names) => names.filter((name) => name.includes('Knots')))).toEqual([])
  })

  it('REQ-LIB-5 only looks at ZIM packs without a full-text index, and a 404 for the file list means it is not a file collection', async () => {
    const { fetchImpl, requests } = fakeServer()
    const books = [book({ id: 'wikipedia', hasFullText: true }), book({ id: 'plain-pack' }), book({ id: 'doc:pdf:mine.pdf', kind: 'document' })]
    const result = await indexPackFiles(options({ books, fetchImpl }))
    expect(result).toEqual({ indexed: [], skipped: 0, failed: [] })
    expect(requests).toEqual([`${BASE}/content/plain-pack/database.js`])
  })

  it('REQ-LIB-5 an embedder failure still indexes the PDF by its words', async () => {
    await indexPackFiles(options({ embedder: noEmbedder }))
    expect(store.get(`${PACK_PREFIX}${KNOTS}:00000`)).toMatchObject({ embeddingModel: null, textFound: true })
    expect(store.search('rolling boil', null, {})[0]).toMatchObject({ page: 2 })
  })

  it('REQ-LIB-5 a PDF that cannot be fetched is reported and the others are still indexed', async () => {
    const result = await indexPackFiles(options({ fetchImpl: fakeServer({ failing: ['Knots (2).pdf'] }).fetchImpl }))
    expect(result.indexed).toEqual([`${PACK_PREFIX}${KNOTS}:00000`, `${PACK_PREFIX}${KNOTS}:00001:2`])
    expect(result.failed).toEqual([{ file: 'Knots (2).pdf', reason: expect.any(String) }])
  })

  it('REQ-LIB-7 a second run skips PDFs already indexed without fetching them again', async () => {
    const first = fakeServer()
    await indexPackFiles(options({ fetchImpl: first.fetchImpl }))
    const second = fakeServer()
    const result = await indexPackFiles(options({ fetchImpl: second.fetchImpl }))
    expect(result).toEqual({ indexed: [], skipped: 3, failed: [] })
    expect(second.requests.filter((url) => url.includes('/files/'))).toEqual([])
  })

  it('REQ-LIB-7 reports progress as done of total while it runs', async () => {
    const seen: [number, number][] = []
    await indexPackFiles(options({ onProgress: (done: number, total: number) => seen.push([done, total]) }))
    expect(seen.at(-1)).toEqual([3, 3])
    expect(seen.every(([done, total]) => total === 3 && done <= total)).toBe(true)
    expect(seen.map(([done]) => done)).toEqual([...seen.map(([done]) => done)].sort((a, b) => a - b))
  })

  describe('in the Library and the assistant', () => {
    const docServer = { baseUrl: 'http://127.0.0.1:2', fileUrl: () => 'wrong', textUrl: () => 'wrong', close: async () => {} } as unknown as DocServer
    beforeEach(async () => {
      await indexPackFiles(options())
      store.put({ id: 'pdf:mine.pdf', file: 'docs/mine.pdf', kind: 'pdf', topic: 'repair', title: 'Mine', pageCount: 1, textFound: true, embeddingModel: null }, [], null)
    })

    it('REQ-LIB-6 pack files are not shelved as the person’s own documents, and a citation opens the PDF in the pack at the cited page', () => {
      const documents = createDocumentLibrary(store, embedder, docServer, () => BASE)
      expect(documents.books().map((entry) => entry.id)).toEqual(['doc:pdf:mine.pdf'])
      expect(documents.url({ book: `doc:${PACK_PREFIX}${KNOTS}:00000`, path: 'page/2' })).toBe(`${BASE}/content/${KNOTS}/files/Knots%20(1).pdf#page=2`)
      expect(documents.url({ book: `doc:${PACK_PREFIX}${KNOTS}:00001:1`, path: '', page: 1 })).toBe(`${BASE}/content/${KNOTS}/files/Knots%20(2).pdf#page=1`)
    })

    const library: Library = {
      baseUrl: BASE,
      listBooks: async () => [book()],
      search: async (query) => ({ query, groups: [], slowBooks: [], tookMs: 0 }),
      articleUrl: () => '',
    }
    async function searchLibrary(args: Record<string, unknown>) {
      const documents = createDocumentLibrary(store, embedder, docServer, () => BASE)
      const tool = (query: string): ToolCall => ({ function: { name: 'search_library', arguments: { query, ...args } } })
      let n = 0
      const results: string[] = []
      const chat: Chat = async (request) => {
        results.push(...request.messages.filter((message) => message.role === 'tool').map((message) => message.content))
        return n++ === 0 ? { content: '', toolCalls: [tool('rolling boil')] } : { content: 'Boil it [1].', toolCalls: [] }
      }
      const answer = await createConversation({ chat, library, documents, model: 'm' }).send('How long to boil?', () => {}, new AbortController().signal)
      return { results: JSON.parse(results.at(-1)!).results as Record<string, unknown>[], answer }
    }

    it('REQ-LIB-6 search_library includes passages from pack PDFs, cited to the pack and page', async () => {
      const { results, answer } = await searchLibrary({})
      expect(results[0]).toMatchObject({ source: `doc:${PACK_PREFIX}${KNOTS}:00000`, source_title: 'Encyclopedia of Knots', topic: 'shelter', page: 2 })
      expect(answer.sources[0]).toMatchObject({ book: `doc:${PACK_PREFIX}${KNOTS}:00000`, page: 2, bookTitle: 'Encyclopedia of Knots' })
    })

    it('REQ-LIB-6 a search limited to the pack, by its id or its topic, gets the pack PDF passages', async () => {
      for (const sources of [[KNOTS], ['shelter']]) {
        const { results } = await searchLibrary({ sources })
        expect(results.map((result) => result.source), String(sources)).toContain(`doc:${PACK_PREFIX}${KNOTS}:00000`)
      }
    })
  })

  it('REQ-LIB-7 the Content screen shows pack file indexing progress, then the outcome', () => {
    expect(packIndexReport({ done: 3, total: 40, indexed: [], failed: [] })).toEqual({ name: 'Pack files', state: 'starting', detail: 'Indexing pack files: 3 of 40' })
    const finished = packIndexReport({ done: 3, total: 3, indexed: [`${PACK_PREFIX}a:1`, `${PACK_PREFIX}a:2`, `${PACK_PREFIX}b:1`], failed: [] })
    expect(finished).toMatchObject({ name: 'Pack files', state: 'healthy' })
    expect(finished.detail).toMatch(/3 PDFs from 2 packs/)
    const failed = packIndexReport({ done: 3, total: 3, indexed: [`${PACK_PREFIX}a:1`], failed: [{ file: 'Knots (2).pdf', reason: 'HTTP 500' }] })
    expect(failed.state).toBe('failed')
    expect(failed.detail).toContain('Knots (2).pdf')
    expect(packIndexReport(null).state).toBe('idle')
    expect(packIndexReport({ done: 0, total: 0, indexed: [], failed: [] }).state).toBe('idle')
  })
})
