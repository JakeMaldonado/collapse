import fs from 'node:fs/promises'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chunkPages } from '../src/main/docs/chunk'
import { createEmbedder, normalise, prefixFor, type Embedder } from '../src/main/docs/embedder'
import { extractDocument } from '../src/main/docs/extract'
import { indexPending } from '../src/main/docs/indexer'
import { ftsQuery, openDocumentStore, type DocumentStore } from '../src/main/docs/store'
import { add } from '../src/setup/commands/add'
import { readState } from '../src/shared/state'
import { createHarness, type Harness } from './helpers'

const FIXTURE_PDF = path.resolve('tests/fixtures/fixture-notes.pdf')

/** A stand-in embedding model: one dimension per topic word, so "meaning" is predictable. */
const AXES = ['splint', 'snow', 'boil', 'frost']
const SYNONYMS: Record<string, string> = { brace: 'splint', immobilise: 'splint', melt: 'snow', ice: 'snow', purify: 'boil', sterilise: 'boil' }
const fakeEmbedder: Embedder = async (texts) =>
  texts.map((text) => {
    const words = (text.toLowerCase().match(/[a-z]+/g) ?? []).map((word) => SYNONYMS[word] ?? word)
    return normalise(AXES.map((axis) => words.filter((word) => word.startsWith(axis)).length + 0.01))
  })
const noEmbedder: Embedder = async () => null

describe('document text', () => {
  it('REQ-LIB-3 extracts a PDF page by page, with its title', async () => {
    const document = await extractDocument(FIXTURE_PDF, 'pdf')
    expect(document.title).toBe('Fixture Field Notes')
    expect(document.pages.map((page) => page.page)).toEqual([1, 2])
    expect(document.pages[0]!.text).toContain('Pad the splint with soft cloth before binding it.')
    expect(document.pages[1]!.text).toContain('Bring the water to a rolling boil for one minute before drinking.')
    expect(document.pages[1]!.text).not.toContain('splint')
  })

  it('REQ-LIB-3 extracts an EPUB chapter by chapter, in reading order', async () => {
    const chapter = (title: string, body: string) => `<html><head><title>${title}</title></head><body><h1>${title}</h1><p>${body}</p></body></html>`
    const epub = zipSync({
      mimetype: strToU8('application/epub+zip'),
      'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>'),
      'OEBPS/book.opf': strToU8(
        '<package><metadata><dc:title>Trail Book</dc:title></metadata><manifest><item id="b" href="text/second.xhtml"/><item id="a" href="text/first.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
      ),
      'OEBPS/text/first.xhtml': strToU8(chapter('Fire', 'Gather dry tinder first.')),
      'OEBPS/text/second.xhtml': strToU8(chapter('Water', 'Boil it for one minute.')),
    })
    const dir = await fs.mkdtemp('/tmp/lbc-epub-')
    const file = path.join(dir, 'trail.epub')
    await fs.writeFile(file, epub)
    const document = await extractDocument(file, 'epub')
    await fs.rm(dir, { recursive: true })
    expect(document.title).toBe('Trail Book')
    expect(document.pages).toEqual([
      { page: 1, label: 'Fire', text: 'Gather dry tinder first.' },
      { page: 2, label: 'Water', text: 'Boil it for one minute.' },
    ])
  })

  it('REQ-LIB-3 an EPUB that hides a huge file is read without unpacking it', async () => {
    const bomb = new Uint8Array(60 * 1024 * 1024)
    const epub = zipSync({
      'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'),
      'book.opf': strToU8('<package><metadata><dc:title>Bomb</dc:title></metadata><manifest><item id="a" href="a.xhtml"/><item id="big" href="big.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="big"/></spine></package>'),
      'a.xhtml': strToU8('<html><body><p>Real chapter.</p></body></html>'),
      'big.xhtml': bomb,
      'cover.png': bomb,
    })
    expect(epub.length).toBeLessThan(1024 * 1024)
    const dir = await fs.mkdtemp('/tmp/lbc-bomb-')
    const file = path.join(dir, 'bomb.epub')
    await fs.writeFile(file, epub)
    const before = process.memoryUsage().rss
    const document = await extractDocument(file, 'epub')
    await fs.rm(dir, { recursive: true })
    expect(document.pages).toEqual([{ page: 1, label: '', text: 'Real chapter.' }])
    expect(process.memoryUsage().rss - before).toBeLessThan(40 * 1024 * 1024)
  })

  it('REQ-LIB-3 extracts a Markdown file section by section', async () => {
    const dir = await fs.mkdtemp('/tmp/lbc-md-')
    const file = path.join(dir, 'camp-notes.md')
    await fs.writeFile(file, '# Camp notes\nIntro line.\n\n## Fire\nUse birch bark.\n\n## Water\nBoil it.\n')
    const document = await extractDocument(file, 'md')
    await fs.rm(dir, { recursive: true })
    expect(document.title).toBe('Camp notes')
    expect(document.pages).toEqual([
      { page: 1, label: 'Camp notes', text: 'Intro line.' },
      { page: 2, label: 'Fire', text: 'Use birch bark.' },
      { page: 3, label: 'Water', text: 'Boil it.' },
    ])
  })

  it('REQ-LIB-3 chunks long pages at sentence ends with an overlap, and never mixes two pages', () => {
    const sentence = (n: number) => `Sentence number ${n} is here.`
    const long = Array.from({ length: 40 }, (_, index) => sentence(index)).join(' ')
    const chunks = chunkPages([{ page: 1, label: 'A', text: long }, { page: 2, label: 'B', text: 'Short page.' }], 300, 60)

    expect(chunks.filter((chunk) => chunk.page === 2)).toEqual([{ page: 2, label: 'B', text: 'Short page.' }])
    const first = chunks.filter((chunk) => chunk.page === 1)
    expect(first.length).toBeGreaterThan(3)
    for (const chunk of first) {
      expect(chunk.text.length).toBeLessThanOrEqual(300)
      expect(chunk.text.endsWith('.')).toBe(true)
    }
    // Every sentence survives whole in at least one chunk, and neighbouring chunks share some text.
    for (let n = 0; n < 40; n += 1) expect(first.some((chunk) => chunk.text.includes(sentence(n))), sentence(n)).toBe(true)
    expect(first[0]!.text.split(' ').slice(-3).join(' ')).toSatisfy((tail: string) => first[1]!.text.includes(tail))
  })
})

describe('document index', () => {
  let h: Harness
  let store: DocumentStore
  beforeEach(async () => {
    h = await createHarness()
    store = openDocumentStore(path.join(h.dataDir, 'index.db'))
  })
  afterEach(async () => {
    store.close()
    await h.cleanup()
  })
  const index = (embedder: Embedder = fakeEmbedder) => indexPending({ dataDir: h.dataDir, store, embedder, embeddingModel: 'fake-embed' })
  const stateOf = () => readState(path.join(h.dataDir, 'state.json'))

  it('REQ-LIB-3 REQ-SETUP-4 indexes an added PDF and makes it searchable with page-level citations', async () => {
    expect(await add(h.ctx, FIXTURE_PDF, 'first-aid')).toBe(0)
    expect((await stateOf()).userFiles[0]!.indexed).toBe(false)

    const summary = await index()

    expect(summary).toEqual({ indexed: [path.join('docs', 'fixture-notes.pdf')], failed: [], withoutVectors: [], withoutText: [] })
    expect((await stateOf()).userFiles[0]!.indexed).toBe(true)
    expect(store.list()).toEqual([
      { id: 'pdf:fixture-notes.pdf', file: path.join('docs', 'fixture-notes.pdf'), kind: 'pdf', topic: 'first-aid', title: 'Fixture Field Notes', pageCount: 2, chunkCount: 2, textFound: true, embeddingModel: 'fake-embed' },
    ])
    const hits = store.search('rolling boil', null)
    expect(hits[0]).toMatchObject({ page: 2, document: { id: 'pdf:fixture-notes.pdf', title: 'Fixture Field Notes' } })
    expect(hits[0]!.snippet.filter((part) => part.match).map((part) => part.text)).toEqual(['rolling', 'boil'])
    expect(store.search('splint', null)[0]!.page).toBe(1)
    // Common words in the question do not count as matches.
    expect(store.search('how to do the splint for it', null).map((hit) => hit.page)).toEqual([1])
  })

  it('REQ-LIB-3 finds a page by meaning when none of the words match', async () => {
    await add(h.ctx, FIXTURE_PDF, 'first-aid')
    await index()
    expect(store.search('immobilise brace', null)).toEqual([])
    const [queryVector] = (await fakeEmbedder(['immobilise brace'], 'query'))!
    expect(store.search('immobilise brace', queryVector!)[0]!.page).toBe(1)
    const [waterVector] = (await fakeEmbedder(['purify melt'], 'query'))!
    expect(store.search('purify melt', waterVector!)[0]!.page).toBe(2)
  })

  it('REQ-LIB-3 without an embedding model it indexes by words, then adds vectors on a later run', async () => {
    await add(h.ctx, FIXTURE_PDF, 'first-aid')
    const first = await index(noEmbedder)
    expect(first.withoutVectors).toEqual([path.join('docs', 'fixture-notes.pdf')])
    expect(store.list()[0]!.embeddingModel).toBeNull()
    expect(store.search('splint', null)[0]!.page).toBe(1)

    const second = await index()
    expect(second.indexed).toEqual([])
    expect(store.list()[0]!.embeddingModel).toBe('fake-embed')
    expect(store.missingVectors()).toEqual([])
  })

  it('REQ-LIB-3 an unreadable file is reported and left queued, and the rest are still indexed', async () => {
    const broken = path.join(h.dataDir, 'broken.pdf')
    await fs.writeFile(broken, 'this is not a pdf')
    await add(h.ctx, broken, 'repair')
    await add(h.ctx, FIXTURE_PDF, 'first-aid')

    const summary = await index()

    expect(summary.indexed).toEqual([path.join('docs', 'fixture-notes.pdf')])
    expect(summary.failed.map((failure) => failure.file)).toEqual([path.join('docs', 'broken.pdf')])
    expect((await stateOf()).userFiles.map((file) => [file.id, file.indexed])).toEqual([['pdf:broken.pdf', false], ['pdf:fixture-notes.pdf', true]])
  })

  it('REQ-LIB-3 filters by topic, returns whole pages for reading, and forgets a removed document', async () => {
    await add(h.ctx, FIXTURE_PDF, 'first-aid')
    const notes = path.join(h.dataDir, 'water.md')
    await fs.writeFile(notes, '# Water\nA rolling boil kills giardia.\n')
    await add(h.ctx, notes, 'water')
    await index()

    expect(store.search('rolling boil', null).map((hit) => hit.document.id).sort()).toEqual(['md:water.md', 'pdf:fixture-notes.pdf'])
    expect(store.search('rolling boil', null, { topic: 'water' }).map((hit) => hit.document.id)).toEqual(['md:water.md'])
    expect(store.pages('pdf:fixture-notes.pdf', 2, 2)).toEqual([{ page: 2, label: '', text: expect.stringContaining('Clear ice yields more water') }])
    expect(store.pages('pdf:fixture-notes.pdf', 1, 9).map((page) => page.page)).toEqual([1, 2])

    store.remove('md:water.md')
    expect(store.search('giardia', null)).toEqual([])
    expect(store.list().map((document) => document.id)).toEqual(['pdf:fixture-notes.pdf'])
  })

  it('REQ-LIB-3 a page read back is the page as extracted, with nothing repeated where chunks overlap', async () => {
    const pageText = Array.from({ length: 120 }, (_, n) => `Sentence ${n} stands alone.`).join(' ')
    const pages = [{ page: 1, label: '', text: pageText }]
    const chunks = chunkPages(pages)
    expect(chunks.length).toBeGreaterThan(2)
    store.put({ id: 'md:p', file: 'docs/p.md', kind: 'md', topic: 'repair', title: 'P', pageCount: 1, textFound: true, embeddingModel: null }, chunks, null, pages)
    expect(store.pages('md:p', 1, 1)).toEqual([{ page: 1, label: '', text: pageText }])
  })

  it('REQ-LIB-3 a topic filter is not crowded out by matches in other topics, and ignores letter case', async () => {
    const chunk = (n: number) => ({ page: n, label: '', text: `splint splint splint note ${n}` })
    store.put({ id: 'md:other', file: 'docs/o.md', kind: 'md', topic: 'repair', title: 'Other', pageCount: 120, textFound: true, embeddingModel: null }, Array.from({ length: 120 }, (_, n) => chunk(n + 1)), null)
    store.put({ id: 'md:aid', file: 'docs/a.md', kind: 'md', topic: 'first-aid', title: 'Aid', pageCount: 1, textFound: true, embeddingModel: null }, [{ page: 1, label: '', text: 'One mention of a splint among many other words about care.' }], null)
    expect(store.search('splint', null, { topic: 'First-Aid' }).map((hit) => hit.document.id)).toEqual(['md:aid'])
  })

  it('REQ-LIB-3 vectors made by a different embedding model are replaced on the next run', async () => {
    await add(h.ctx, FIXTURE_PDF, 'first-aid')
    await index()
    expect(store.missingVectors('fake-embed')).toEqual([])
    expect(store.missingVectors('new-model').map((missing) => missing.documentId)).toEqual(['pdf:fixture-notes.pdf'])
    await indexPending({ dataDir: h.dataDir, store, embedder: fakeEmbedder, embeddingModel: 'new-model' })
    expect(store.list()[0]!.embeddingModel).toBe('new-model')
    expect(store.missingVectors('new-model')).toEqual([])
  })

  it('REQ-LIB-3 re-indexing a document replaces it instead of duplicating it', async () => {
    await add(h.ctx, FIXTURE_PDF, 'first-aid')
    await index()
    const record = store.list()[0]!
    store.put(record, [{ page: 1, label: '', text: 'Only this now.' }], null)
    expect(store.list()[0]!.chunkCount).toBe(1)
    expect(store.search('splint', null)).toEqual([])
  })

  it('REQ-LIB-2 treats the search text as words, never as query syntax', () => {
    expect(ftsQuery('frostbite AND "treatment" NEAR(x) *')).toBe('"frostbite" OR "treatment" OR "near"')
    expect(ftsQuery('How do I splint a forearm?')).toBe('"splint" OR "forearm"')
    expect(ftsQuery('what is it')).toBe('"what" OR "is" OR "it"')
    expect(ftsQuery('  ! ? ')).toBeNull()
    expect(store.search('"); DROP TABLE chunks; --', null)).toEqual([])
    expect(store.search('', null)).toEqual([])
  })
})

describe('embedding client', () => {
  it('REQ-LIB-3 sends texts with the prefix the model expects and returns unit-length vectors', async () => {
    let sent: { model: string; input: string[] } | null = null
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body))
      return Response.json({ embeddings: sent!.input.map(() => [3, 4]) })
    }) as unknown as typeof fetch
    const vectors = await createEmbedder('http://127.0.0.1:1', 'embeddinggemma', fetchImpl)(['boil water'], 'query')
    expect(sent!.input).toEqual(['task: search result | query: boil water'])
    expect([...vectors![0]!].map((value) => Number(value.toFixed(2)))).toEqual([0.6, 0.8])
    expect(prefixFor('embeddinggemma:300m', 'document')).toBe('title: none | text: ')
    expect(prefixFor('some-other-model', 'query')).toBe('')
  })

  it('REQ-LIB-3 returns null, not an error, when Ollama is down or the model is missing', async () => {
    const down = (async () => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch
    const missing = (async () => new Response('{"error":"model not found"}', { status: 404 })) as unknown as typeof fetch
    expect(await createEmbedder('http://127.0.0.1:1', 'm', down)(['a'], 'document')).toBeNull()
    expect(await createEmbedder('http://127.0.0.1:1', 'm', missing)(['a'], 'document')).toBeNull()
  })
})
