import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import type { Chat, ChatRequest, ToolCall } from '../src/main/agent/ollamaClient'
import { parsePageRange } from '../src/main/agent/tools'
import { buildContentReport } from '../src/main/content'
import { createDocumentLibrary, type DocumentLibrary } from '../src/main/docs/docLibrary'
import { startDocServer, type DocServer } from '../src/main/docs/docServer'
import { normalise, type Embedder } from '../src/main/docs/embedder'
import { indexPending } from '../src/main/docs/indexer'
import { openDocumentStore, type DocumentStore } from '../src/main/docs/store'
import { isLibraryUrl } from '../src/main/guestWindows'
import { add } from '../src/setup/commands/add'
import { createHarness, type Harness } from './helpers'

const FIXTURE_PDF = path.resolve('tests/fixtures/fixture-notes.pdf')
/** A stand-in embedding model with three meanings: splinting, water, and everything else. */
const embedder: Embedder = async (texts) =>
  texts.map((text) => {
    const splint = /splint/i.test(text) ? 1 : 0
    const water = /snow|boil|water/i.test(text) ? 1 : 0
    return normalise([splint, water, splint + water === 0 ? 1 : 0])
  })
const call = (name: string, args: Record<string, unknown>): ToolCall => ({ function: { name, arguments: args } })

describe('added documents in the app', () => {
  let h: Harness
  let store: DocumentStore
  let server: DocServer
  let documents: DocumentLibrary

  beforeEach(async () => {
    h = await createHarness()
    store = openDocumentStore(path.join(h.dataDir, 'index.db'))
    await add(h.ctx, FIXTURE_PDF, 'first-aid')
    const notes = path.join(h.dataDir, 'camp.md')
    await fs.writeFile(notes, '# Camp notes\nIntro.\n\n## Fire\nUse birch bark as tinder.\n')
    await add(h.ctx, notes, 'fire-heat')
    await indexPending({ dataDir: h.dataDir, store, embedder, embeddingModel: 'fake' })
    server = await startDocServer(h.dataDir, store)
    documents = createDocumentLibrary(store, embedder, server)
  })
  afterEach(async () => {
    await server.close()
    store.close()
    await h.cleanup()
  })

  /** Runs one question against a scripted model that has the added documents and no ZIM library. */
  async function ask(steps: { content?: string; toolCalls?: ToolCall[] }[], question: string, numCtx?: number) {
    const requests: ChatRequest[] = []
    const chat: Chat = async (request, onDelta) => {
      if (request.format) throw new Error('not scripted')
      requests.push(structuredClone({ ...request }))
      const step = steps[requests.length - 1]!
      if (step.content) onDelta(step.content)
      return { content: step.content ?? '', toolCalls: step.toolCalls ?? [] }
    }
    const emptyLibrary = { baseUrl: 'http://127.0.0.1:1', listBooks: async () => [], search: async (query: string) => ({ query, groups: [], slowBooks: [], tookMs: 0 }), articleUrl: () => '' }
    const conversation = createConversation({ chat, library: emptyLibrary, documents, model: 'm', ...(numCtx ? { numCtx } : {}) })
    const activity: string[] = []
    const answer = await conversation.send(question, (event) => event.type === 'activity' && activity.push(event.text), new AbortController().signal)
    const toolResults = requests.at(-1)!.messages.filter((message) => message.role === 'tool').map((message) => message.content)
    return { answer, activity, requests, toolResults }
  }

  it('REQ-LIB-3 a question answered from an added PDF cites the page it came from', async () => {
    const { answer, activity, toolResults, requests } = await ask(
      [{ toolCalls: [call('search_documents', { query: 'melting snow', topic: 'first-aid' })] }, { content: 'Boil it for one minute [1].' }],
      'Is melted snow safe to drink?',
    )

    const results = JSON.parse(toolResults[0]!).results
    expect(results[0]).toMatchObject({ ref: 1, document: 'Fixture Field Notes', id: 'pdf:fixture-notes.pdf', page: 2 })
    expect(results[0].text).toContain('Bring the water to a rolling boil for one minute')
    expect(activity).toEqual(['Searched your documents for “melting snow”: 1 passage'])
    expect(answer.grounded).toBe(true)
    expect(answer.sources).toEqual([
      expect.objectContaining({ ref: 1, book: 'doc:pdf:fixture-notes.pdf', path: 'page/2', page: 2, title: 'Fixture Field Notes, page 2', bookTitle: 'Fixture Field Notes', topic: 'first-aid' }),
    ])
    // The model was told which documents exist and how to search them.
    expect(requests[0]!.messages[0]!.content).toContain('- pdf:fixture-notes.pdf — Fixture Field Notes (topic: first-aid, 2 pages)')
  })

  it('REQ-AI-2 search_documents can be limited to a topic, and says so when nothing matches', async () => {
    const { toolResults, answer } = await ask([{ toolCalls: [call('search_documents', { query: 'tinder', topic: 'first-aid' })] }, { content: 'Nothing.' }], 'tinder?')
    expect(JSON.parse(toolResults[0]!)).toEqual({ results: [], note: 'Nothing in the added documents matched.' })
    expect(answer.grounded).toBe(false)
    const fire = await ask([{ toolCalls: [call('search_documents', { query: 'tinder', topic: 'fire-heat' })] }, { content: 'Bark [1].' }], 'tinder?')
    expect(fire.answer.sources[0]).toMatchObject({ book: 'doc:md:camp.md', page: 2, title: 'Camp notes, fire (part 2)' })
  })

  it('REQ-AI-2 read_document returns whole pages, each with its own citation number', async () => {
    const { toolResults, answer, activity } = await ask([{ toolCalls: [call('read_document', { id: 'pdf:fixture-notes.pdf', page_range: '1-2' })] }, { content: 'Pad it [1]. Boil it [2].' }], 'summarise')
    expect(toolResults[0]).toMatch(/^document: Fixture Field Notes\n\n--- page 1 \[ref 1\] ---\nFixture Field Notes\nPage one: Splinting a forearm/)
    expect(toolResults[0]).toContain('--- page 2 [ref 2] ---\nPage two: Melting snow for water')
    expect(activity).toEqual(['Read 2 pages of “Fixture Field Notes”'])
    expect(answer.sources.map((source) => [source.ref, source.page])).toEqual([[1, 1], [2, 2]])
  })

  it('REQ-AI-4 read_document leaves out pages that do not fit, whole, and names them', async () => {
    const long = (word: string) => Array.from({ length: 60 }, () => word).join(' ')
    store.put({ id: 'md:long.md', file: 'docs/long.md', kind: 'md', topic: 'repair', title: 'Long', pageCount: 2, textFound: true, embeddingModel: null }, [{ page: 1, label: '', text: long('alpha') }, { page: 2, label: '', text: long('beta') }], null)
    const { toolResults } = await ask([{ toolCalls: [call('read_document', { id: 'md:long.md', page_range: '1-2' })] }, { content: 'ok [1]' }], 'q', 1_600)
    expect(toolResults[0]).toContain('--- page 1 [ref 1] ---')
    expect(toolResults[0]).toContain(long('alpha'))
    expect(toolResults[0]).not.toContain('--- page 2')
    expect(toolResults[0]).toMatch(/\[Truncated to fit: not shown: page 2; call read_document again for those pages\.\]$/)
  })

  it('REQ-AI-4 read_document cuts a first page that is too long by itself, at the end of a sentence', async () => {
    const chapter = Array.from({ length: 400 }, (_, n) => `Sentence ${n} of the chapter.`).join(' ')
    store.put({ id: 'epub:long', file: 'docs/long.epub', kind: 'epub', topic: 'repair', title: 'Long book', pageCount: 1, textFound: true, embeddingModel: null }, [], null, [{ page: 1, label: 'One', text: chapter }])
    const { toolResults, answer } = await ask([{ toolCalls: [call('read_document', { id: 'epub:long', page_range: '1' })] }, { content: 'ok [1]' }], 'q', 2_000)
    expect(chapter.length).toBeGreaterThan(9_000)
    expect(toolResults[0]!.length).toBeLessThan(1_800)
    expect(toolResults[0]).toMatch(/of the chapter\.\n\n\[Truncated to fit: page 1 is too long to show whole and was cut short\.\]$/)
    expect(answer.sources[0]!.passage.length).toBeLessThan(1_800)
  })

  it('REQ-AI-2 with added documents but no library server, the assistant still gets its tools', async () => {
    const requests: ChatRequest[] = []
    const chat: Chat = async (request) => {
      requests.push(structuredClone({ ...request }))
      return requests.length === 1 ? { content: '', toolCalls: [call('search_documents', { query: 'rolling boil' })] } : { content: 'Boil it [1].', toolCalls: [] }
    }
    const answer = await createConversation({ chat, library: null, documents, model: 'm' }).send('Is snow safe?', () => {}, new AbortController().signal)
    expect(requests[0]!.tools?.map((tool) => tool.function.name)).toContain('search_documents')
    expect(answer.sources[0]).toMatchObject({ book: 'doc:pdf:fixture-notes.pdf', page: 2 })
  })

  it('REQ-AI-2 read_document explains a bad id or page range to the model', async () => {
    const { toolResults } = await ask(
      [{ toolCalls: [call('read_document', { id: 'nope', page_range: '1' }), call('read_document', { id: 'pdf:fixture-notes.pdf', page_range: 'all' }), call('read_document', { id: 'pdf:fixture-notes.pdf', page_range: '9' })] }, { content: 'x' }],
      'q',
    )
    expect(toolResults[0]).toMatch(/No added document with id "nope"/)
    expect(toolResults[1]).toMatch(/"all" is not a page range/)
    expect(toolResults[2]).toMatch(/has no text on pages 9-9; it has 2 pages/)
    expect([parsePageRange('7'), parsePageRange(' 3 - 5 '), parsePageRange(4)]).toEqual([{ first: 7, last: 7 }, { first: 3, last: 5 }, { first: 4, last: 4 }])
    expect(() => parsePageRange('5-3')).toThrow(/not a valid page range/)
  })

  it('REQ-LIB-2 added documents appear in the Library as sources, with results grouped per document', async () => {
    expect(documents.books().map((book) => [book.id, book.title, book.kind, book.topic, book.articleCount])).toEqual([
      ['doc:md:camp.md', 'Camp notes', 'document', 'fire-heat', 2],
      ['doc:pdf:fixture-notes.pdf', 'Fixture Field Notes', 'document', 'first-aid', 2],
    ])
    const groups = await documents.search('rolling boil')
    expect(groups).toHaveLength(1)
    expect(groups[0]!.book.id).toBe('doc:pdf:fixture-notes.pdf')
    expect(groups[0]!.hits[0]).toMatchObject({ bookId: 'doc:pdf:fixture-notes.pdf', title: 'Page 2', path: 'page/2', page: 2, kind: 'text' })
    expect(await documents.search('   ')).toEqual([])
  })

  it('REQ-LIB-4 a citation of a PDF opens that page of the file, and of other documents the cited part of the text', async () => {
    const pdfUrl = documents.url({ book: 'doc:pdf:fixture-notes.pdf', path: 'page/2' })!
    expect(pdfUrl).toBe(`${server.baseUrl}/file/pdf%3Afixture-notes.pdf#page=2`)
    const pdf = await fetch(pdfUrl)
    expect(pdf.headers.get('content-type')).toBe('application/pdf')
    expect(Buffer.from(await pdf.arrayBuffer()).equals(await fs.readFile(FIXTURE_PDF))).toBe(true)

    const textUrl = documents.url({ book: 'doc:md:camp.md', path: '', page: 2 })!
    expect(textUrl).toBe(`${server.baseUrl}/text/md%3Acamp.md#page-2`)
    const html = await (await fetch(textUrl)).text()
    expect(html).toContain('<section id="page-2"><h2>Fire</h2><p>Use birch bark as tinder.</p></section>')
    expect(documents.url({ book: 'doc:gone', path: '' })).toBeNull()
    expect(isLibraryUrl(pdfUrl, ['http://127.0.0.1:1', server.baseUrl])).toBe(true)
  })

  it('REQ-LIB-4 the document server serves only indexed documents inside the documents folder, on loopback', async () => {
    expect(server.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    for (const route of ['/file/nope', '/file/..%2F..%2Fstate.json', '/other/pdf%3Afixture-notes.pdf', '/']) {
      expect((await fetch(server.baseUrl + route)).status, route).toBe(404)
    }
    expect((await fetch(`${server.baseUrl}/file/pdf%3Afixture-notes.pdf`, { method: 'POST' })).status).toBe(404)
    // A record that points outside the documents folder is refused even though it is in the index.
    store.put({ id: 'pdf:evil', file: 'state.json', kind: 'pdf', topic: 'repair', title: 'Evil', pageCount: 1, textFound: true, embeddingModel: null }, [], null)
    expect((await fetch(`${server.baseUrl}/file/pdf%3Aevil`)).status).toBe(403)
  })

  it('REQ-LIB-4 the document server answers only requests addressed to its own loopback address', async () => {
    const port = new URL(server.baseUrl).port
    const raw = await new Promise<number>((resolve, reject) => {
      const request = http.request({ host: '127.0.0.1', port, path: '/file/pdf%3Afixture-notes.pdf', headers: { Host: 'evil.example' } }, (response) => resolve(response.statusCode ?? 0))
      request.on('error', reject)
      request.end()
    })
    expect(raw).toBe(403)
  })

  it('REQ-LIB-4 text from a document is escaped before it is shown', async () => {
    store.put({ id: 'md:x', file: 'docs/x.md', kind: 'md', topic: 'repair', title: '<script>alert(1)</script>', pageCount: 1, textFound: true, embeddingModel: null }, [{ page: 1, label: '<b>L</b>', text: '<img src=x onerror=alert(1)>' }], null)
    const response = await fetch(`${server.baseUrl}/text/md%3Ax`)
    const html = await response.text()
    expect(html).not.toMatch(/<script>|<img|<b>/)
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'")
  })

  it('REQ-LIB-3 the Content report lists each added document with its indexing status', async () => {
    const waiting = path.join(h.dataDir, 'later.md')
    await fs.writeFile(waiting, '# Later\nNot indexed yet.\n')
    await add(h.ctx, waiting, 'water')
    store.put({ id: 'pdf:scan.pdf', file: 'docs/scan.pdf', kind: 'pdf', topic: 'repair', title: 'Scan', pageCount: 3, textFound: false, embeddingModel: null }, [], null)
    await fs.writeFile(path.join(h.dataDir, 'scan.pdf'), 'x')
    const report = await buildContentReport(h.dataDir, h.manifest, store)
    expect(report.documents.map((document) => [document.id, document.title, document.pages, document.status])).toEqual([
      ['pdf:fixture-notes.pdf', 'Fixture Field Notes', 2, 'indexed'],
      ['md:camp.md', 'Camp notes', 2, 'indexed'],
      ['md:later.md', path.join('docs', 'later.md'), 0, 'waiting'],
    ])
  })
})
