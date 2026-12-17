import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { normalise, type Embedder } from '../src/main/docs/embedder'
import { indexPackFiles } from '../src/main/docs/packFiles'
import { openDocumentStore, type DocumentStore } from '../src/main/docs/store'
import type { Book } from '../src/shared/types'

const FIXTURE_PDF = path.resolve('tests/fixtures/fixture-notes.pdf')
const BASE = 'http://library.test'
const book = (id: string): Book => ({ id, title: id, summary: '', language: 'eng', articleCount: 1, hasFullText: false, topic: 'shelter', kind: 'zim' })
const embedder: Embedder = async (texts) => texts.map(() => normalise([1, 0]))
const LIST = `var DATABASE = [
{'_id': '1', 'ti': 'One', 'dsc': '', 'aut': '', 'fp': ['a.pdf']},
{'_id': '2', 'ti': 'Two', 'dsc': '', 'aut': '', 'fp': ['b.pdf']},
{'_id': '3', 'ti': 'Three', 'dsc': '', 'aut': '', 'fp': ['c.pdf']},
];`

describe('pack file indexing, stopping and broken lists', () => {
  let dir: string
  let store: DocumentStore
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lbc-test-'))
    store = openDocumentStore(path.join(dir, 'index.db'))
  })
  afterEach(async () => {
    store.close()
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('REQ-LIB-7 stops between files when the app quits, without fetching the rest', async () => {
    const controller = new AbortController()
    const requested: string[] = []
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input)
      requested.push(url)
      if (url.endsWith('/database.js')) return new Response(LIST)
      // The app starts quitting while the first PDF is being fetched.
      controller.abort()
      return new Response(await fs.readFile(FIXTURE_PDF))
    }) as typeof fetch
    const result = await indexPackFiles({ store, embedder, embeddingModel: 'm', baseUrl: BASE, books: [book('pack')], fetchImpl, signal: controller.signal })
    expect(requested.filter((url) => url.includes('/files/'))).toHaveLength(1)
    expect(result.failed).toEqual([])
  })

  it('REQ-LIB-7 a pack whose file list cannot be read is reported as failed, not skipped quietly', async () => {
    const fetchImpl = (async (input: string | URL | Request) =>
      String(input).endsWith('/database.js') ? new Response("var DATABASE = [{'_id': None}];") : new Response('missing', { status: 404 })) as typeof fetch
    const result = await indexPackFiles({ store, embedder, embeddingModel: 'm', baseUrl: BASE, books: [book('broken-pack')], fetchImpl })
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0]!.file).toContain('broken-pack')
  })
})
