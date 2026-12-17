import path from 'node:path'
import { freeBytes } from '../setup/disk'
import type { Manifest } from '../shared/manifest'
import { dataPaths } from '../shared/paths'
import { reportAll } from '../shared/report'
import { readState, type State } from '../shared/state'
import type { AddedDocument, ContentReport, PackReport } from '../shared/types'
import type { DocumentStore } from './docs/store'

const INDEXABLE: readonly string[] = ['pdf', 'epub', 'md']

/** Adds the kiwix book id of an installed pack, which the Content screen matches to the library's titles. */
function withBookId(report: PackReport, state: State): PackReport {
  const installed = state.packs[report.pack.id]
  return installed ? { ...report, bookId: path.basename(installed.file, '.zim') } : report
}

/** What is installed, from the manifest, the state file, the document index and the disk. Works with no network. */
export async function buildContentReport(dataDir: string, manifest: Manifest, store: DocumentStore | null = null, damaged: readonly string[] = []): Promise<ContentReport> {
  const state = await readState(dataPaths(dataDir).state).catch((error) => {
    console.error('Cannot read the local content inventory', error)
    return null
  })
  if (!state) {
    const problem = 'Cannot read state.json. Restore it from a backup or choose another data folder, then check again. The original file was left untouched.'
    return { dataDir, problem, installedTier: null, packs: [], documents: [], usedBytes: 0, freeBytes: null }
  }
  const packs = (await reportAll(dataDir, manifest, state)).map((report) =>
    withBookId(damaged.includes(report.pack.id) ? { ...report, status: 'failed-checksum' } : report, state))
  const indexed = new Map((store?.list() ?? []).map((document) => [document.id, document]))
  const documents = state.userFiles
    .filter((file) => INDEXABLE.includes(file.kind))
    .map((file): AddedDocument => {
      const record = indexed.get(file.id)
      const status = !record ? 'waiting' : !record.textFound ? 'no-text' : record.embeddingModel ? 'indexed' : 'words-only'
      return { id: file.id, file: file.file, kind: file.kind, topic: file.topic, title: record?.title ?? file.file, pages: record?.pageCount ?? 0, status }
    })
  return {
    dataDir,
    installedTier: state.tier,
    packs,
    documents,
    freeBytes: await freeBytes(dataDir).catch(() => null),
    usedBytes: packs.reduce((sum, report) => sum + report.bytesOnDisk, 0),
  }
}
