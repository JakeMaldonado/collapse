import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createDocumentLibrary } from '../src/main/docs/docLibrary'
import { openDocumentStore } from '../src/main/docs/store'
import { createLibrary } from '../src/main/library'
import { createSourceRegistry } from '../src/main/agent/sources'
import { createPackAccess } from '../src/main/packAccess'
import { damagedPacks } from '../src/main/offline'
import { dataPaths } from '../src/shared/paths'
import { emptyState } from '../src/shared/state'
import { sha256, tempDir } from './helpers'

let root: string
beforeEach(async () => { root = await tempDir() })
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

const baseUrl = 'http://127.0.0.1:9000'
const bookId = 'alpha_2026-12'
const pack = { file: bookId + '.zim', sha256: sha256(Buffer.from('book')), bytes: 4, url: '', installedAt: '', status: 'verified' as const }
const state = { ...emptyState(), packs: { 'alpha/maxi': pack } }
const pdf = 'pack:' + bookId + ':1'
const catalog = '<feed>' + [bookId, 'beta'].map((id) =>
  '<entry><title>' + id + '</title><tags>_ftindex:no</tags><link type="text/html" href="/content/' + id + '" /></entry>').join('') + '</feed>'
const fetchImpl: typeof fetch = async (url) => String(url).includes('/catalog/')
  ? new Response(catalog)
  : Response.json([{ value: 'rope', label: 'Rope', kind: 'path', path: 'Rope' }])

it('REQ-LIB-4 removes a same-size failed pack from existing search and citation handles until a good recheck', async () => {
  const paths = dataPaths(root)
  await fs.mkdir(paths.zim)
  const file = path.join(paths.zim, pack.file)
  await fs.writeFile(file, 'book')
  let bad = await damagedPacks(root, state)
  const access = createPackAccess()
  const { bookAllowed } = access
  const library = createLibrary({ baseUrl, fetchImpl, topicOf: () => 'general', bookAllowed })
  const books = await library.catalog()
  access.update(state, books, bad)
  const store = openDocumentStore(paths.index, access.documentAllowed)
  const server = { baseUrl, fileUrl: () => '', textUrl: () => '', close: async () => undefined }
  const docs = createDocumentLibrary(store, async () => null, server, () => baseUrl)
  const citation = { book: 'doc:' + pdf, path: 'page/1' }
  try {
    for (const id of [pdf, 'pack:beta:2']) {
      store.put({ id, file: 'files/a.pdf', kind: 'pdf', title: id, topic: 'general', pageCount: 1, textFound: true, embeddingModel: null },
        [{ page: 1, label: '', text: 'rope' }], null)
    }
    expect(await library.listBooks()).toHaveLength(2)
    expect(await docs.find('rope')).toHaveLength(2)
    await fs.writeFile(file, 'junk')
    bad = await damagedPacks(root, state)
    access.update(state, books, bad)
    expect(bad).toEqual(['alpha/maxi'])
    expect((await library.listBooks()).map((book) => book.id)).toEqual(['beta'])
    expect((await library.search('rope')).groups.map((group) => group.book.id)).toEqual(['beta'])
    expect(() => library.articleUrl({ book: bookId, path: 'Rope' })).toThrow()
    expect((await docs.find('rope')).map((hit) => hit.document.id)).toEqual(['pack:beta:2'])
    expect(docs.url(citation)).toBeNull()
    expect(store.get(pdf)).toBeUndefined()
    expect(store.pages(pdf, 1, 1)).toEqual([])
    await fs.writeFile(file, 'book')
    bad = await damagedPacks(root, state)
    access.update(state, books, bad)
    expect(await library.listBooks()).toHaveLength(2)
    expect(await docs.find('rope')).toHaveLength(2)
    expect(docs.url(citation)).toContain(bookId)
  } finally {
    store.close()
  }
})

it('REQ-LIB-4 excludes stale links and citations already registered in a conversation', () => {
  const access = createPackAccess()
  const books = [{ id: bookId }, { id: 'beta' }]
  const booksWithPdfs = [bookId, 'doc:' + pdf, 'beta', 'doc:pack:beta:2', 'doc:md:test.md']
  const sources = createSourceRegistry([], access.citationAllowed)
  const refs = booksWithPdfs.map((book) => sources.add({ book, path: 'Rope', passage: 'rope', title: 'Rope', bookTitle: book, topic: 'general' }))
  const available = () => refs.filter((ref) => sources.get(ref))
  access.update(state, books, [])
  expect(available()).toEqual(refs)
  access.update(state, books, ['alpha/maxi'])
  expect(available()).toEqual(refs.slice(2))
  expect(access.requestAllowed(baseUrl + '/content/' + bookId + '/Rope', baseUrl)).toBe(false)
  expect(access.requestAllowed(baseUrl + '/content/beta/Rope', baseUrl)).toBe(true)
  access.update(state, books, [])
  expect(available()).toEqual(refs)
})

it('REQ-LIB-2 filters quarantined records before applying lexical and vector search limits', () => {
  const access = createPackAccess()
  const store = openDocumentStore(dataPaths(root).index, access.documentAllowed)
  try {
    const vector = Float32Array.of(1)
    for (const id of [pdf, 'pack:beta:2']) {
      const chunks = Array.from({ length: id === pdf ? 40 : 1 }, (_, i) => ({ page: i + 1, label: '', text: 'rope' }))
      store.put({ id, file: 'files/a.pdf', kind: 'pdf', title: id, topic: 'general', pageCount: chunks.length, textFound: true, embeddingModel: 'tiny' },
        chunks, chunks.map(() => vector))
    }
    access.update(state, [{ id: bookId }, { id: 'beta' }], ['alpha/maxi'])
    expect(store.search('rope', null, { limit: 1 })[0]?.document.id).toBe('pack:beta:2')
    expect(store.search('thread', vector, { limit: 1 })[0]?.document.id).toBe('pack:beta:2')
  } finally {
    store.close()
  }
})
