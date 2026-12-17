import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startKiwix } from '../src/main/kiwix'
import { createLibrary, type Library } from '../src/main/library'
import { createSupervisor } from '../src/main/supervisor'
import { findKiwixServe } from '../src/shared/kiwixBinary'
import { tempDir } from './helpers'

// Runs against the real kiwix-serve when setup has installed it; skipped otherwise.
// Looked up without resolveDataDir, which may move the real data folder (REQ-NAME-2).
const findInstalled = async (): Promise<string | null> => {
  for (const dir of [process.env.LBC_DATA_DIR, path.join(os.homedir(), 'Collapse'), path.join(os.homedir(), 'LastBookCanada')]) {
    const found = dir ? await findKiwixServe(dir) : null
    if (found) return found
  }
  return null
}
const kiwixBinary = await findInstalled()
const FIXTURE_ZIM = path.resolve('tests/fixtures/fixture-manual.zim')

describe.skipIf(!kiwixBinary)('library, against the real kiwix-serve and the fixture ZIM', () => {
  const supervisor = createSupervisor()
  let dataDir: string
  let library: Library

  beforeAll(async () => {
    dataDir = await tempDir()
    await fs.mkdir(path.join(dataDir, 'zim'), { recursive: true })
    await fs.mkdir(path.join(dataDir, 'bin'), { recursive: true })
    await fs.copyFile(FIXTURE_ZIM, path.join(dataDir, 'zim', 'fixture-manual.zim'))
    await fs.symlink(kiwixBinary!, path.join(dataDir, 'bin', 'kiwix-serve'))
    const handle = await startKiwix(supervisor, dataDir)
    expect(handle.report.state, handle.report.detail).toBe('healthy')
    library = createLibrary({ baseUrl: handle.baseUrl!, topicOf: () => 'first-aid' })
  })
  afterAll(async () => {
    await supervisor.stopAll()
    await fs.rm(dataDir, { recursive: true, force: true })
  })

  it('REQ-LIB-1 lists the installed ZIM by title and topic', async () => {
    expect(await library.listBooks()).toEqual([
      { id: 'fixture-manual', title: 'Fixture Field Manual', summary: 'Tiny manual for tests', language: 'eng', articleCount: 6, hasFullText: true, topic: 'first-aid', kind: 'zim' },
    ])
  })

  it('REQ-LIB-2 finds an article by its text, grouped under its source, within 2 seconds', async () => {
    const started = Date.now()
    const response = await library.search('frostbite treatment')

    expect(Date.now() - started).toBeLessThan(2000)
    expect(response.groups).toHaveLength(1)
    expect(response.groups[0]!.book.id).toBe('fixture-manual')
    expect(response.groups[0]!.hits[0]).toMatchObject({ title: 'Frostbite', path: 'Frostbite.html', kind: 'text' })
    expect(response.groups[0]!.hits[0]!.snippet.some((part) => part.match)).toBe(true)
  })

  it('REQ-LIB-1 REQ-LIB-4 serves the cited article, including the section the citation points at', async () => {
    const url = library.articleUrl({ book: 'fixture-manual', path: 'Frostbite.html', anchor: 'Treatment' })
    expect(url.endsWith('/content/fixture-manual/Frostbite.html#Treatment')).toBe(true)
    const response = await fetch(url)
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('<h2 id="Treatment">Treatment</h2>')
    expect(html).toContain('Rewarm the injured part in warm water')
  })

  it('REQ-LIB-1 opens a book at its main page', async () => {
    const response = await fetch(library.articleUrl({ book: 'fixture-manual', path: '' }))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('A tiny manual used only for testing.')
  })
})
