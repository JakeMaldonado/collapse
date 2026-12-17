import { privateFolder } from '../shared/privateFolder'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import type { HomeLocation } from '../shared/types'
import { defaultDeviceName, deviceNameSchema } from '../shared/planSchema'
import { UNITS } from '../shared/units'
import { writeFileAtomic } from './atomicWrite'

const homeSchema = z.object({
  name: z.string().trim().min(1).max(120),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  // Worked out when the home is set, and kept so they are known even if the climate data is later removed.
  station: z.string().nullable().default(null),
  ecozone: z.string().nullable().default(null),
})
const sharedFolderSchema = z.string().max(1024).refine((folder) => path.isAbsolute(folder), 'The shared plans folder must be an absolute path.')
const unitsSchema = z.enum(UNITS)
const settingsSchema = z.object({
  home: homeSchema.nullable().default(null),
  deviceName: deviceNameSchema.default(() => defaultDeviceName(os.hostname())),
  sharedPlansFolder: sharedFolderSchema.nullable().default(null),
  units: z.enum(UNITS).default('metric'),
})
export type Settings = z.infer<typeof settingsSchema>

export const homeInput = homeSchema.pick({ name: true, lat: true, lon: true })

export interface SettingsStore {
  read(): Promise<Settings>
  setHome(home: HomeLocation | null): Promise<Settings>
  setDeviceName(name: unknown): Promise<Settings>
  setSharedPlansFolder(folder: string | null): Promise<Settings>
  setUnits(units: unknown): Promise<Settings>
}

/** The few things the app remembers about the person and this computer, in one small JSON file. */
export function createSettingsStore(file: string): SettingsStore {
  const read = async (): Promise<Settings> => {
    try {
      return settingsSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return settingsSchema.parse({})
      throw new Error(`The settings file could not be read: ${(error as Error).message}`)
    }
  }
  const write = async (next: Settings): Promise<Settings> => {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`)
    return next
  }
  return {
    read,
    async setHome(home) {
      return write({ ...(await read()), home })
    },
    async setDeviceName(name) {
      return write({ ...(await read()), deviceName: deviceNameSchema.parse(name) })
    },
    async setSharedPlansFolder(folder) {
      return write({ ...(await read()), sharedPlansFolder: folder === null ? null : privateFolder(sharedFolderSchema.parse(folder)) })
    },
    async setUnits(units) {
      return write({ ...(await read()), units: unitsSchema.parse(units) })
    },
  }
}
