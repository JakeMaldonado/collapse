import fs from 'node:fs/promises'
import path from 'node:path'
import { dataPaths } from '../../shared/paths'
import { readState, updateState, type UserFile } from '../../shared/state'
import { chunkPages } from './chunk'
import type { Embedder } from './embedder'
import { extractDocument, type DocumentKind } from './extract'
import type { DocumentStore } from './store'

const INDEXABLE: readonly string[] = ['pdf', 'epub', 'md']

export interface IndexerOptions {
  readonly dataDir: string
  readonly store: DocumentStore
  readonly embedder: Embedder
  readonly embeddingModel: string
  readonly log?: (line: string) => void
}

export interface IndexSummary {
  readonly indexed: string[]
  /** Documents that could not be read, with the reason. */
  readonly failed: { file: string; reason: string }[]
  /** Documents indexed by their words only, because no embedding model answered. */
  readonly withoutVectors: string[]
  /** Documents with no text layer, such as scans. */
  readonly withoutText: string[]
}

const markIndexed = (dataDir: string, id: string) =>
  updateState(dataPaths(dataDir).state, (state) => ({ ...state, userFiles: state.userFiles.map((file) => (file.id === id ? { ...file, indexed: true } : file)) }))

async function indexOne(options: IndexerOptions, file: UserFile, summary: IndexSummary): Promise<void> {
  const { dataDir, store, embedder, embeddingModel } = options
  const folder = await fs.realpath(dataPaths(dataDir).docs)
  const source = await fs.realpath(path.resolve(dataDir, file.file))
  if (path.dirname(source) !== folder) throw new Error('Document is outside the documents folder.')
  const extracted = await extractDocument(source, file.kind as DocumentKind)
  const chunks = chunkPages(extracted.pages)
  const vectors = chunks.length > 0 ? await embedder(chunks.map((chunk) => chunk.text), 'document') : null
  store.put(
    { id: file.id, file: file.file, kind: file.kind as DocumentKind, topic: file.topic, title: extracted.title, pageCount: extracted.pages.length, textFound: chunks.length > 0, embeddingModel },
    chunks,
    vectors,
    extracted.pages,
  )
  if (!file.indexed) await markIndexed(dataDir, file.id)
  summary.indexed.push(file.file)
  if (chunks.length === 0) summary.withoutText.push(file.file)
  else if (!vectors) summary.withoutVectors.push(file.file)
}

/** Indexes every added document that is still waiting, and fills in vectors that could not be made earlier. */
export async function indexPending(options: IndexerOptions): Promise<IndexSummary> {
  const { dataDir, store, embedder, embeddingModel, log = () => {} } = options
  const summary: IndexSummary = { indexed: [], failed: [], withoutVectors: [], withoutText: [] }
  const state = await readState(dataPaths(dataDir).state)
  for (const file of state.userFiles.filter((candidate) => INDEXABLE.includes(candidate.kind) && (!candidate.indexed || !store.get(candidate.id)))) {
    try {
      log(`Indexing ${file.file}`)
      await indexOne(options, file, summary)
    } catch (error) {
      // One unreadable file must not stop the rest; it stays queued and is reported.
      summary.failed.push({ file: file.file, reason: (error as Error).message })
    }
  }
  // Also re-embeds documents whose vectors came from a different embedding model.
  for (const missing of store.missingVectors(embeddingModel)) {
    const vectors = await embedder(missing.texts, 'document')
    if (!vectors) break
    store.setVectors(missing.documentId, missing.chunkIds, vectors, embeddingModel)
  }
  return summary
}
