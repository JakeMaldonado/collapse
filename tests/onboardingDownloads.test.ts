import fs from 'node:fs/promises'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { downloadSelection, localEndpoint } from '../src/main/onboardingDownloads'
import * as disk from '../src/setup/disk'
import * as tools from '../src/setup/tools'
import * as places from '../src/setup/datasets/places'
import * as climate from '../src/setup/datasets/climate'
import * as maps from '../src/setup/commands/maps'
import * as mapPacks from '../src/shared/mapPacks'
import { parseManifest } from '../src/shared/manifest'
import { dataPaths } from '../src/shared/paths'
import { readState } from '../src/shared/state'
import { TEST_MANIFEST, sha256, tempDir } from './helpers'

const manifest = parseManifest(TEST_MANIFEST)
const libraryOnly = { tier: 'lean', regions: [], ai: false } as const
const mapsOnly = { ...libraryOnly, tier: null, regions: ['pe'] }
let dataDir: string
beforeEach(async () => {
  dataDir = await tempDir()
  vi.spyOn(disk, 'freeBytes').mockResolvedValue(50e9)
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await fs.rm(dataDir, { recursive: true, force: true })
})

function catalog() {
  const bytes = Buffer.from('test fixture only')
  return vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input))
    if (url.hostname === 'library.kiwix.org') {
      const id = url.searchParams.get('name')
      const flavour = id === 'beta' ? 'nopic' : ''
      return new Response(`<feed><entry><name>${id}</name><flavour>${flavour}</flavour>
        <link type="application/x-zim" href="https://fixture.invalid/${id}.zim.meta4"/></entry></feed>`)
    }
    if (url.hostname !== 'fixture.invalid') throw new Error('Unexpected connection')
    if (url.pathname.endsWith('.meta4')) {
      const filename = url.pathname.slice(1, -6)
      return new Response(`<metalink><file name="${filename}"><size>${bytes.length}</size>
        <hash type="sha-256">${sha256(bytes)}</hash></file></metalink>`)
    }
    return new Response(bytes.toString())
  })
}

test('the desktop library installs only requested packs and helper, verifies checksums and skips completed files', async () => {
  const fetchImpl = catalog()
  const ensure = vi.spyOn(tools, 'ensureKiwixTools').mockResolvedValue([])
  const log = vi.fn()
  const install = () => downloadSelection({ dataDir, manifest, fetchImpl }, libraryOnly, log)
  expect(await install()).toBeNull()
  expect(ensure).toHaveBeenCalledWith(dataDir, manifest.kiwixTools, fetchImpl)
  const state = await readState(dataPaths(dataDir).state)
  expect(Object.keys(state.packs)).toEqual(['alpha', 'beta/nopic'])
  expect(state.packs.alpha?.status).toBe('verified')
  expect(log).toHaveBeenCalledWith(expect.stringContaining('Downloading alpha'))
  fetchImpl.mockClear()
  expect(await install()).toBeNull()
  expect(fetchImpl).not.toHaveBeenCalled()
})

test('map setup passes only selected IDs, adds datasets, and does not install Kiwix or local AI', async () => {
  const fetchImpl = catalog()
  const options = { dataDir, manifest, fetchImpl }
  const pmtiles = vi.spyOn(mapPacks, 'findPmtiles').mockResolvedValue(null)
  const install = vi.spyOn(maps, 'installMaps').mockResolvedValue(0)
  const names = vi.spyOn(places, 'installPlaces').mockResolvedValue(null)
  const normals = vi.spyOn(climate, 'installClimate').mockResolvedValue(null)
  expect(await downloadSelection(options, mapsOnly, vi.fn())).toMatch(/PMTiles/)
  expect(install).not.toHaveBeenCalled()
  pmtiles.mockResolvedValue('/mock/pmtiles')
  expect(await downloadSelection(options, mapsOnly, vi.fn())).toBeNull()
  expect(install).toHaveBeenCalledWith(expect.objectContaining({ dataDir }), ['pe'])
  expect(names).toHaveBeenCalledOnce()
  expect(normals).toHaveBeenCalledOnce()
  expect(fetchImpl).not.toHaveBeenCalled()
})

test('insufficient free space prevents any library and map requests', async () => {
  vi.mocked(disk.freeBytes).mockResolvedValue(9e9)
  const fetchImpl = catalog()
  for (const choice of [libraryOnly, mapsOnly]) {
    expect(await downloadSelection({ dataDir, manifest, fetchImpl }, choice, vi.fn())).toMatch(/10 GB/)
  }
  expect(fetchImpl).not.toHaveBeenCalled()
})

test('Ollama setup honors only local HTTP endpoints, excluding credentials and file URLs', () => {
  vi.stubEnv('OLLAMA_HOST_URL', 'https://outside.invalid')
  expect(localEndpoint()).toBe('http://127.0.0.1:11434')
  for (const value of ['file:///tmp/placeholder', 'http://test:example@localhost', 'http://localhost/api']) {
    vi.stubEnv('OLLAMA_HOST_URL', value)
    expect(() => localEndpoint()).toThrow()
  }
})

test('an imported library file with the same name survives a catalog collision', async () => {
  vi.spyOn(tools, 'ensureKiwixTools').mockResolvedValue([])
  const { zim } = dataPaths(dataDir)
  await fs.mkdir(zim)
  const file = zim + '/alpha.zim'
  await fs.writeFile(file, 'existing private import')
  expect(await downloadSelection({ dataDir, manifest, fetchImpl: catalog() }, libraryOnly, vi.fn())).toBeTruthy()
  expect(await fs.readFile(file, 'utf8')).toBe('existing private import')
})
