import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Manifest, MapRegion } from './manifest'
import { dataPaths } from './paths'

export const PMTILES_BINARY = 'pmtiles'
export const BUILDS_URL = 'https://build-metadata.protomaps.dev/builds.json'
export const BUILD_BASE_URL = 'https://build.protomaps.com'
const BUILD_KEY = /^\d{8}\.pmtiles$/

export const mapFile = (dataDir: string, regionId: string): string => path.join(dataPaths(dataDir).maps, `${regionId}.pmtiles`)

export interface InstalledMap {
  readonly region: MapRegion
  readonly bytes: number
}

const sizeOf = (file: string): Promise<number | null> => fs.stat(file).then((stats) => stats.size, () => null)

/** Which of the manifest's maps are on disk. */
export async function installedMaps(dataDir: string, manifest: Manifest): Promise<InstalledMap[]> {
  const found = await Promise.all(manifest.maps.map(async (region) => ({ region, bytes: await sizeOf(mapFile(dataDir, region.id)) })))
  return found.flatMap((entry) => (entry.bytes ? [{ region: entry.region, bytes: entry.bytes }] : []))
}

export class MapOfflineError extends Error {
  constructor() {
    super('Downloading a map needs an internet connection. Nothing was changed.')
  }
}

/** The address of the newest daily map build. Throws MapOfflineError when it cannot be reached. */
export async function latestBuildUrl(fetchImpl: typeof fetch = fetch, buildsUrl = BUILDS_URL): Promise<string> {
  let builds: { key?: string }[]
  try {
    const response = await fetchImpl(buildsUrl, { signal: AbortSignal.timeout(15_000) })
    if (!response.ok) throw new Error(String(response.status))
    builds = (await response.json()) as { key?: string }[]
  } catch {
    throw new MapOfflineError()
  }
  const newest = builds.map((build) => build.key ?? '').filter((key) => BUILD_KEY.test(key)).sort().at(-1)
  if (!newest) throw new Error('The map build list has no usable build.')
  return `${BUILD_BASE_URL}/${newest}`
}

const isExecutable = (file: string): Promise<boolean> => fs.access(file, fs.constants.X_OK).then(() => true, () => false)

/** The pmtiles tool: from the data directory, then PATH, then where Homebrew puts it. */
export async function findPmtiles(dataDir: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const dirs = [dataPaths(dataDir).bin, ...(env.PATH ?? '').split(path.delimiter).filter(Boolean), '/opt/homebrew/bin', '/usr/local/bin']
  for (const dir of dirs) {
    const candidate = path.join(dir, PMTILES_BINARY)
    if (await isExecutable(candidate)) return candidate
  }
  return null
}

export interface ExtractOptions {
  readonly dataDir: string
  readonly region: MapRegion
  readonly binary: string
  readonly buildUrl: string
  /** Called with each line the tool prints, for showing progress. */
  readonly onProgress?: (line: string) => void
  readonly signal?: AbortSignal
}

/** Extracts one region from the build into the data directory. The file only appears once it is complete. */
export async function extractMap(options: ExtractOptions): Promise<InstalledMap> {
  const { dataDir, region, binary, buildUrl, onProgress, signal } = options
  const target = mapFile(dataDir, region.id)
  const partial = `${target}.part`
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.rm(partial, { force: true })
  const args = ['extract', buildUrl, partial, `--bbox=${region.bbox.join(',')}`, `--maxzoom=${region.maxzoom}`]
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], ...(signal ? { signal } : {}) })
      let tail = ''
      const onData = (chunk: Buffer): void => {
        const text = chunk.toString()
        tail = (tail + text).slice(-600)
        for (const line of text.split(/[\r\n]+/)) if (line.trim()) onProgress?.(line.trim())
      }
      child.stdout.on('data', onData)
      child.stderr.on('data', onData)
      child.on('error', reject)
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`The map tool stopped with code ${code}. ${tail.trim().split('\n').at(-1) ?? ''}`.trim()))))
    })
    const bytes = await sizeOf(partial)
    if (!bytes) throw new Error('The map tool finished but wrote no file.')
    await fs.rename(partial, target)
    return { region, bytes }
  } catch (error) {
    await fs.rm(partial, { force: true })
    throw error
  }
}

/** Deletes a province or state map. An overview is never removed. */
export async function removeMap(dataDir: string, region: MapRegion): Promise<void> {
  if (region.overview) throw new Error(`The ${region.name} map is always kept.`)
  await fs.rm(mapFile(dataDir, region.id), { force: true })
}

export const findRegion = (manifest: Manifest, id: string): MapRegion | undefined => manifest.maps.find((region) => region.id === id.toLowerCase())
