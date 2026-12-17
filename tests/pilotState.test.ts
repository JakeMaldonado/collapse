import fs from 'node:fs/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { downloadSelection } from '../src/main/onboardingDownloads'
import * as disk from '../src/setup/disk'
import * as tools from '../src/setup/tools'
import { parseManifest } from '../src/shared/manifest'
import { dataPaths } from '../src/shared/paths'
import { readState, updateState } from '../src/shared/state'
import { TEST_MANIFEST, tempDir } from './helpers'

let dataDir: string
beforeEach(async () => { dataDir = await tempDir() })
afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(dataDir, { recursive: true, force: true })
})

it('REQ-SETUP a catalog outage never upgrades the installed tier', async () => {
  vi.spyOn(disk, 'freeBytes').mockResolvedValue(500e9)
  vi.spyOn(tools, 'ensureKiwixTools').mockResolvedValue([])
  const fetchImpl = vi.fn(async () => new Response('', { status: 503 }))
  const plan = { tier: 'extended', regions: [], ai: false } as const
  const manifest = parseManifest(TEST_MANIFEST)
  const file = dataPaths(dataDir).state
  await updateState(file, state => ({ ...state, tier: 'lean' }))
  expect(await downloadSelection({ dataDir, manifest, fetchImpl }, plan, vi.fn())).toBeTruthy()
  expect(fetchImpl).toHaveBeenCalled()
  expect((await readState(file)).tier).toBe('lean')
})

it('REQ-SETUP concurrent index and download changes preserve both results', async () => {
  const file = dataPaths(dataDir).state
  const doc = { id:'1', file:'guide.md', kind:'md', topic:'', source:'', addedAt:'', indexed:true } as const
  await Promise.all([
    updateState(file, state => ({ ...state, userFiles: [doc] })),
    updateState(file, state => ({ ...state, tier: 'lean' })),
  ])
  expect(await readState(file)).toMatchObject({ tier:'lean', userFiles:[doc] })
})
