import fs from 'node:fs/promises'
import path from 'node:path'
import { selectTier, type Manifest } from './manifest'
import { dataPaths } from './paths'
import type { State } from './state'
import type { Pack, PackReport, Tier } from './types'

export const PART_SUFFIX = '.part'
export const partFileFor = (dataDir: string, pack: Pack): string =>
  path.join(dataPaths(dataDir).zim, `${pack.id.replace('/', '_')}${PART_SUFFIX}`)

async function sizeOf(file: string): Promise<number | null> {
  try {
    return (await fs.stat(file)).size
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** Reports one pack from the state file and what is actually on disk. Never touches the network. */
export async function reportPack(dataDir: string, state: State, pack: Pack): Promise<PackReport> {
  const recorded = state.packs[pack.id]
  if (recorded) {
    const bytes = await sizeOf(path.join(dataPaths(dataDir).zim, recorded.file))
    if (recorded.status === 'failed-checksum') return { pack, status: 'failed-checksum', bytesOnDisk: bytes ?? 0 }
    if (bytes === recorded.bytes) return { pack, status: 'installed', bytesOnDisk: bytes }
    if (bytes !== null) return { pack, status: 'failed-checksum', bytesOnDisk: bytes }
  }
  const partial = await sizeOf(partFileFor(dataDir, pack))
  return partial ? { pack, status: 'partial', bytesOnDisk: partial } : { pack, status: 'missing', bytesOnDisk: 0 }
}

export async function reportTier(dataDir: string, manifest: Manifest, state: State, tier: Tier): Promise<PackReport[]> {
  return Promise.all(selectTier(manifest, tier).wanted.map((pack) => reportPack(dataDir, state, pack)))
}

export async function reportAll(dataDir: string, manifest: Manifest, state: State): Promise<PackReport[]> {
  return Promise.all(manifest.packs.map((pack) => reportPack(dataDir, state, pack)))
}
