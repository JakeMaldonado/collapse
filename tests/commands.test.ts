import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { add } from '../src/setup/commands/add'
import { install } from '../src/setup/commands/install'
import { status } from '../src/setup/commands/status'
import { verify } from '../src/setup/commands/verify'
import { EXIT_INCOMPLETE, EXIT_OK, EXIT_USAGE } from '../src/setup/context'
import { partFileFor } from '../src/shared/report'
import { readState } from '../src/shared/state'
import { createHarness, type Harness } from './helpers'

describe('setup status, verify and add', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())
  const output = () => h.logs.join('\n')
  const stateOf = () => readState(path.join(h.dataDir, 'state.json'))

  it('REQ-SETUP-6 exits non-zero when nothing is installed', async () => {
    expect(await status(h.ctx)).toBe(EXIT_INCOMPLETE)
    expect(output()).toMatch(/No tier is installed/)
  })

  it('REQ-SETUP-6 prints every pack of the tier as installed with its size and exits zero', async () => {
    await install(h.ctx, 'lean')
    h.logs.length = 0
    expect(await status(h.ctx)).toBe(EXIT_OK)
    expect(output()).toMatch(/installed\s+alpha/)
    expect(output()).toMatch(/installed\s+beta\/nopic/)
    expect(output()).toMatch(/Library on disk: 0\.00 GB\. Free: 500\.0 GB\./)
  })

  it('REQ-SETUP-6 reports partial, missing and failed-checksum packs and exits non-zero', async () => {
    await install(h.ctx, 'lean')
    const state = await stateOf()
    await fs.writeFile(path.join(h.dataDir, 'zim', state.packs.alpha!.file), 'corrupted')
    await verify(h.ctx)
    await install({ ...h.ctx, resolve: async () => Promise.reject(new Error('offline')) }, 'core')
    await fs.writeFile(partFileFor(h.dataDir, h.manifest.packs.find((pack) => pack.id === 'gamma')!), 'half')
    h.logs.length = 0

    expect(await status(h.ctx)).toBe(EXIT_INCOMPLETE)

    expect(output()).toMatch(/failed checksum\s+alpha/)
    expect(output()).toMatch(/installed\s+beta\/nopic/)
    expect(output()).toMatch(/partial\s+gamma/)
    expect(output()).toMatch(/2 pack\(s\) of tier "core" are not installed/)
  })

  it('REQ-SETUP-6 a pack recorded in the state but deleted from disk shows as missing', async () => {
    await install(h.ctx, 'lean')
    await fs.rm(path.join(h.dataDir, 'zim', (await stateOf()).packs.alpha!.file))
    h.logs.length = 0
    expect(await status(h.ctx)).toBe(EXIT_INCOMPLETE)
    expect(output()).toMatch(/missing\s+alpha/)
  })

  it('REQ-SETUP-2 verify re-hashes installed packs, and install then downloads a failed one again', async () => {
    await install(h.ctx, 'lean')
    const file = path.join(h.dataDir, 'zim', (await stateOf()).packs.alpha!.file)
    const original = await fs.readFile(file)
    await fs.writeFile(file, Buffer.alloc(original.length, 1))

    expect(await verify(h.ctx)).toBe(EXIT_INCOMPLETE)
    expect((await stateOf()).packs.alpha!.status).toBe('failed-checksum')
    expect(await install(h.ctx, 'lean')).toBe(EXIT_OK)
    expect(await fs.readFile(file)).toEqual(original)
    expect(await verify(h.ctx)).toBe(EXIT_OK)
  })

  it('REQ-SETUP-6 verify forgets a pack whose file is gone, so status shows it as missing', async () => {
    await install(h.ctx, 'lean')
    await fs.rm(path.join(h.dataDir, 'zim', (await stateOf()).packs.alpha!.file))
    expect(await verify(h.ctx)).toBe(EXIT_INCOMPLETE)
    expect((await stateOf()).packs.alpha).toBeUndefined()
    h.logs.length = 0
    await status(h.ctx)
    expect(output()).toMatch(/missing\s+alpha/)
  })

  it('REQ-SETUP-4 records a file that is already in place but was never recorded', async () => {
    await fs.mkdir(path.join(h.dataDir, 'docs'), { recursive: true })
    await fs.writeFile(path.join(h.dataDir, 'docs', 'left-behind.pdf'), 'x')
    expect(await add(h.ctx, '/nowhere/left-behind.pdf', 'repair')).toBe(EXIT_OK)
    expect((await stateOf()).userFiles.map((file) => file.id)).toEqual(['pdf:left-behind.pdf'])
  })

  it('REQ-SETUP-4 keeps an added file in the state when an install is recording packs at the same time', async () => {
    const source = path.join(h.dataDir, 'guide.md')
    await fs.writeFile(source, '# guide')
    const slowResolve: typeof h.ctx.resolve = async (pack) => {
      if (pack.id === 'beta/nopic') await add(h.ctx, source, 'water')
      return h.ctx.resolve(pack)
    }
    const slowFetch: typeof fetch = async (...args) => {
      if (String(args[0]).includes('beta')) await add(h.ctx, source, 'water')
      return fetch(...args)
    }
    expect(await install({ ...h.ctx, resolve: slowResolve, fetchImpl: slowFetch }, 'lean')).toBe(EXIT_OK)
    const state = await stateOf()
    expect(state.userFiles.map((file) => file.id)).toEqual(['md:guide.md'])
    expect(Object.keys(state.packs)).toEqual(['alpha', 'beta/nopic'])
  })

  it('REQ-SETUP-4 copies a local file into the data directory, records it and queues it for indexing', async () => {
    const source = path.join(h.dataDir, 'incoming-manual.pdf')
    await fs.writeFile(source, '%PDF-1.4 fixture')

    expect(await add(h.ctx, source, 'first-aid')).toBe(EXIT_OK)

    expect(await fs.readFile(path.join(h.dataDir, 'docs', 'incoming-manual.pdf'), 'utf8')).toBe('%PDF-1.4 fixture')
    expect((await stateOf()).userFiles).toEqual([
      { id: 'pdf:incoming-manual.pdf', file: path.join('docs', 'incoming-manual.pdf'), kind: 'pdf', topic: 'first-aid', source, addedAt: '2026-11-18T12:00:00.000Z', indexed: false },
    ])
  })

  it('REQ-SETUP-4 downloads a URL, and puts each type in its own folder', async () => {
    h.server.files.set('region.pmtiles', Buffer.from('tiles'))
    h.server.files.set('extra.zim', Buffer.from('zim'))
    expect(await add(h.ctx, h.server.url('region.pmtiles'), 'navigation')).toBe(EXIT_OK)
    expect(await add(h.ctx, h.server.url('extra.zim'), 'repair')).toBe(EXIT_OK)
    expect(await fs.readFile(path.join(h.dataDir, 'maps', 'region.pmtiles'), 'utf8')).toBe('tiles')
    expect(await fs.readFile(path.join(h.dataDir, 'zim', 'extra.zim'), 'utf8')).toBe('zim')
    expect((await stateOf()).userFiles.map((file) => file.kind)).toEqual(['pmtiles', 'zim'])
  })

  it('REQ-SETUP-4 refuses an unknown topic, an unsupported type, a missing file and an overwrite', async () => {
    const source = path.join(h.dataDir, 'notes.md')
    await fs.writeFile(source, '# hi')
    expect(await add(h.ctx, source, 'not-a-topic')).toBe(EXIT_USAGE)
    expect(await add(h.ctx, path.join(h.dataDir, 'movie.mp4'), 'water')).toBe(EXIT_USAGE)
    expect(await add(h.ctx, path.join(h.dataDir, 'nope.pdf'), 'water')).toBe(EXIT_USAGE)
    expect(await add(h.ctx, source, 'water')).toBe(EXIT_OK)
    expect(await add(h.ctx, source, 'water')).toBe(EXIT_USAGE)
    expect(output()).toMatch(/already exists/)
    expect((await stateOf()).userFiles).toHaveLength(1)
  })
})
