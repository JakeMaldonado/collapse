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
import { indexPackFiles, PACK_PREFIX } from '../src/main/docs/packFiles'
import { openDocumentStore, type DocumentStore } from '../src/main/docs/store'
import type { Book } from '../src/shared/types'

const FIXTURE_PDF = path.resolve('tests/fixtures/fixture-notes.pdf')
const BASE = 'http://library.test'
const KNOTS = 'zimgit-knots_en_2024-08'
const DATABASE = "var DATABASE = [\n{'_id': '00000', 'ti': 'Encyclopedia of Knots', 'dsc': '', 'aut': 'Various', 'fp': ['Knots (1).pdf']},\n];\n"
const embedder: Embedder = async (texts) => texts.map(() => normalise([1, 1]))
const knots: Book = { id: KNOTS, title: 'Knots', summary: '', language: 'eng', articleCount: 1, hasFullText: false, topic: 'shelter', kind: 'zim' }
const docServer = { baseUrl: 'http://127.0.0.1:2', fileUrl: () => 'x', textUrl: () => 'x', close: async () => {} } as unknown as DocServer
const library: Library = { baseUrl: BASE, listBooks: async () => [knots], search: async (query) => ({ query, groups: [], slowBooks: [], tookMs: 0 }), articleUrl: () => '' }

const fetchImpl = (async (input: string | URL | Request) => {
  const url = String(input)
  if (url.endsWith('/database.js')) return new Response(DATABASE)
  return new Response(await fs.readFile(FIXTURE_PDF))
}) as typeof fetch

describe('pack PDF pages read by their source id', () => {
  let dir: string
  let store: DocumentStore
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lbc-packread-'))
    store = openDocumentStore(path.join(dir, 'index.db'))
    await indexPackFiles({ store, embedder, embeddingModel: 'fake', baseUrl: BASE, books: [knots], fetchImpl })
  })
  afterEach(async () => {
    store.close()
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('REQ-LIB-6 read_article reads a page of a pack PDF given its doc: source id and page path', async () => {
    const documents = createDocumentLibrary(store, embedder, docServer, () => BASE)
    const source = `doc:${PACK_PREFIX}${KNOTS}:00000`
    let turn = 0
    const results: string[] = []
    const chat: Chat = async (request) => {
      results.push(...request.messages.filter((message) => message.role === 'tool').map((message) => message.content))
      const call: ToolCall = { function: { name: 'read_article', arguments: { source, path: 'page/2' } } }
      return turn++ === 0 ? { content: '', toolCalls: [call] } : { content: 'Done.', toolCalls: [] }
    }
    await createConversation({ chat, library, documents, model: 'm' }).send('Read it', () => {}, new AbortController().signal)
    expect(results.at(-1)).toContain('Bring the water to a rolling boil')
  })
})
