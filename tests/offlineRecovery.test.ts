import { spawnSync } from 'node:child_process'
import { packIndexReport } from '../src/main/docs/packFiles'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createDocumentLibrary } from '../src/main/docs/docLibrary'
import { indexPending } from '../src/main/docs/indexer'
import { openDocumentStore } from '../src/main/docs/store'
import { startKiwix } from '../src/main/kiwix'
import { createLibrary } from '../src/main/library'
import { createSupervisor } from '../src/main/supervisor'
import { buildContentReport } from '../src/main/content'
import { ollamaReports } from '../src/main/health'
import { EMPTY_LIBRARY } from '../src/main/library'
import { checkBooks, damagedPacks, offlineReports, searchLocal, usableRegions } from '../src/main/offline'
import { offlineStatus } from '../src/renderer/src/offlineStatus'
import { add } from '../src/setup/commands/add'
import { parseManifest } from '../src/shared/manifest'
import { dataPaths } from '../src/shared/paths'
import { emptyState, writeState } from '../src/shared/state'
import { createHarness, sha256, tempDir, TEST_MANIFEST } from './helpers'

let root: string
beforeEach(async () => { root = await tempDir() })
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

it('REQ-APP-3 quarantines the library failure on malformed state without overwriting the file', async () => {
  const paths = dataPaths(root)
  await fs.mkdir(paths.zim)
  await fs.mkdir(paths.bin)
  await fs.writeFile(path.join(paths.bin, 'kiwix-serve'), '#!/bin/sh\nexit 1', { mode: 0o755 })
  await fs.writeFile(paths.state, '{')
  const result = await startKiwix(createSupervisor(), root)
  expect(result.report).toMatchObject({ state: 'failed', detail: expect.stringContaining('state.json') })
  expect(await fs.readFile(paths.state, 'utf8')).toBe('{')
})

it('REQ-LIB-3 restores an indexed file into a fresh index and supports word search', async () => {
  const paths = dataPaths(root)
  await fs.mkdir(paths.docs)
  await fs.writeFile(path.join(paths.docs, 'test.md'), 'A snowshoe repair guide')
  const file = { id: 'md:test.md', kind: 'md' as const, file: 'docs/test.md', indexed: true, addedAt: '', topic: 'general', source: '' }
  await writeState(paths.state, { ...emptyState(), userFiles: [file] })
  const store = openDocumentStore(paths.index)
  const options = { dataDir: root, store, embedder: async () => null, embeddingModel: 'absent' }
  try {
    expect((await indexPending(options)).indexed).toEqual([file.file])
    expect(store.search('snowshoe', null)).toHaveLength(1)
    expect((await indexPending(options)).indexed).toEqual([])
  } finally {
    store.close()
  }
})

it('REQ-LIB-2 names a failed book instead of silently reporting no matches', async () => {
  const catalog = '<feed><entry><title>Tools</title><tags>_ftindex:yes</tags><link type="text/html" href="/content/tools" /></entry></feed>'
  const fetchImpl: typeof fetch = async (url) => String(url).includes('/catalog/') ? new Response(catalog) : new Response('', { status: 500 })
  const lib = createLibrary({ baseUrl: 'http://127.0.0.1', topicOf: () => 'general', fetchImpl })
  expect(await lib.search('pliers')).toMatchObject({ failedBooks: ['Tools'], slowBooks: [] })
})

it('REQ-LIB-2 returns word hits even when a query embedding hangs', async () => {
  const store = openDocumentStore(dataPaths(root).index)
  try {
    const passage = { text: 'bring rope', page: 1, label: '' }
    store.put({ id: 'book', file: 'book.md', kind: 'md', title: 'Knots', topic: 'general', pageCount: 1, textFound: true, embeddingModel: 'model' }, [passage], [Float32Array.of(1)])
    const server = { baseUrl: 'http://127.0.0.1', fileUrl: () => '', textUrl: () => '', close: async () => undefined }
    const lib = createDocumentLibrary(store, () => new Promise(() => {}), server)
    expect(await lib.search('rope')).toHaveLength(1)
  } finally {
    store.close()
  }
}, 1800)

it('REQ-SETUP-4 refuses unusable local map imports before recording the file', async () => {
  const h = await createHarness()
  try {
    for (const name of ['on.pmtiles', 'region.pmtiles']) {
      const source = path.join(root, name)
      await fs.writeFile(source, 'x')
      expect(await add(h.ctx, source, 'navigation')).not.toBe(0)
      await expect(fs.stat(path.join(h.dataDir, 'maps', name))).rejects.toMatchObject({ code: 'ENOENT' })
    }
  } finally {
    await h.cleanup()
  }
})

const manifest = parseManifest(TEST_MANIFEST)

it('REQ-APP-3 shows recovery instructions and keeps the folder accessible when state is corrupt', async () => {
  const file = dataPaths(root).state
  await fs.writeFile(file, '{')
  expect(await buildContentReport(root, manifest)).toMatchObject({ dataDir: root, problem: expect.stringContaining('state.json') })
  expect(await fs.readFile(file, 'utf8')).toBe('{')
})

it('REQ-APP-3 cannot report complete readiness from the chat model alone', async () => {
  const chat = ollamaReports({ reachable: true, models: ['chat'] }, 'chat', 'embed')
  expect(chat).toContainEqual(expect.objectContaining({ state: 'failed', name: 'Document search' }))
  const idle = { name: 'Library server', state: 'idle' as const, detail: 'No books.' }
  const reports = await offlineReports(root, manifest)
  expect(offlineStatus([idle, ...chat])).toMatchObject({ state: 'failed' })
  expect(offlineStatus([idle, ...reports, ...chat])).toMatchObject({ state: 'failed' })
  expect(await checkBooks(root, manifest, emptyState(), [])).toMatchObject({ state: 'failed' })
  const ready = [...reports, ...chat, idle, { ...idle, name: 'Library packs' }].map((row) => ({ ...row, state: 'healthy' as const }))
  expect(offlineStatus(ready).state).toBe('healthy')
  expect(offlineStatus([...ready, { ...idle, name: 'Pack files', state: 'failed' }]).state).toBe('failed')
})

it('REQ-APP-3 catches a substituted equal-length ZIM during the explicit local recheck', async () => {
  const paths = dataPaths(root)
  const pack = { file: 'alpha.zim', sha256: sha256(Buffer.from('book')), bytes: 4, url: '', installedAt: '', status: 'verified' as const }
  const state = { ...emptyState(), packs: { alpha: pack } }
  await writeState(paths.state, state)
  await fs.mkdir(paths.zim)
  const file = path.join(paths.zim, pack.file)
  await fs.writeFile(file, 'book')
  expect(await damagedPacks(root, state)).toEqual([])
  await fs.writeFile(file, 'junk')
  const failures = await damagedPacks(root, state)
  expect(failures).toEqual(['alpha'])
  expect((await buildContentReport(root, manifest, null, failures)).packs[0]?.status).toBe('failed-checksum')
})

it('REQ-MAP-1 excludes a truncated map from the renderer and reports it for repair', async () => {
  await fs.mkdir(dataPaths(root).maps)
  await fs.writeFile(path.join(dataPaths(root).maps, 'on.pmtiles'), 'x')
  const status = { ...manifest.maps[1]!, installed: true, bytes: 1 }
  expect((await usableRegions(root, [status]))[0]?.installed).toBe(false)
  const rows = await offlineReports(root, manifest)
  expect(rows).toContainEqual(expect.objectContaining({ name: 'Offline maps', state: 'failed', detail: expect.stringContaining('Ontario') }))
})

it('REQ-LIB-2 preserves document matches during a complete Kiwix failure', async () => {
  const store = openDocumentStore(dataPaths(root).index)
  try {
    const server = { baseUrl: 'http://127.0.0.1', fileUrl: () => '', textUrl: () => '', close: async () => undefined }
    const lib = createDocumentLibrary(store, async () => null, server)
    const passage = { text: 'bring rope', page: 1, label: '' }
    store.put({ id: 'book', file: 'book.md', kind: 'md', title: 'Knots', topic: 'general', pageCount: 1, textFound: true, embeddingModel: null }, [passage], null)
    const broken = { ...EMPTY_LIBRARY, search: async () => { throw new Error('unavailable') } }
    const result = await searchLocal(broken, lib, 'rope')
    expect(result.failedBooks).toEqual(['Library packs'])
    expect(result.groups[0]?.book.title).toBe('Knots')
  } finally {
    store.close()
  }
})

it('REQ-APP-3 reports failure even if no pack PDF list could be read', () => {
  const failed = [{ file: 'alpha/database.js', reason: 'unreadable' }]
  expect(packIndexReport({ done: 0, total: 0, indexed: [], failed }).state).toBe('failed')
})

it('REQ-APP-3 lists and verifies local content without Homebrew or model tooling', async () => {
  await fs.symlink(process.execPath, path.join(root, 'node'))
  const env = { PATH: root + ':/usr/bin:/bin', HOME: root, LBC_DATA_DIR: root, LBC_OS_OVERRIDE: 'Darwin', LBC_BREW_CANDIDATES: '' }
  for (const args of [['map', 'list'], ['verify']]) {
    const result = spawnSync('bash', [path.resolve('scripts/setup'), ...args], { env, encoding: 'utf8', input: '' })
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).not.toContain('installing')
  }
})
