import fs from 'node:fs/promises'
import path from 'node:path'

export const BYTES_PER_GB = 1e9
export const DISK_RESERVE_BYTES = 10 * BYTES_PER_GB

export type FreeBytes = (dir: string) => Promise<number>

/** Free space on the volume holding `dir`, walking up to the nearest folder that exists. */
export const freeBytes: FreeBytes = async (dir) => {
  let current = path.resolve(dir)
  for (;;) {
    try {
      const stats = await fs.statfs(current)
      return stats.bavail * stats.bsize
    } catch (error) {
      const parent = path.dirname(current)
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === current) throw error
      current = parent
    }
  }
}

export interface Sized {
  readonly bytes: number
}

export interface FitResult<T> {
  readonly fits: boolean
  readonly neededBytes: number
  readonly fitting: readonly T[]
  readonly notFitting: readonly T[]
}

/** Decides whether every item fits with the reserve left over; if not, which ones do, in order. */
export function planFit<T extends Sized>(items: readonly T[], free: number, reserve = DISK_RESERVE_BYTES): FitResult<T> {
  const neededBytes = items.reduce((sum, item) => sum + item.bytes, 0)
  const budget = free - reserve
  if (neededBytes <= budget) return { fits: true, neededBytes, fitting: items, notFitting: [] }
  const { fitting, notFitting } = items.reduce(
    (acc, item) =>
      acc.used + item.bytes <= budget
        ? { ...acc, used: acc.used + item.bytes, fitting: [...acc.fitting, item] }
        : { ...acc, notFitting: [...acc.notFitting, item] },
    { used: 0, fitting: [] as T[], notFitting: [] as T[] },
  )
  return { fits: false, neededBytes, fitting, notFitting }
}

export const formatGb = (bytes: number): string => `${(bytes / BYTES_PER_GB).toFixed(bytes < BYTES_PER_GB ? 2 : 1)} GB`
