import fs from 'node:fs/promises'
import path from 'node:path'
import { dataPaths } from './paths'

export const KIWIX_SERVE = 'kiwix-serve'

const isExecutable = (file: string): Promise<boolean> => fs.access(file, fs.constants.X_OK).then(() => true, () => false)

/** kiwix-serve from the data directory first, then from PATH. */
export async function findKiwixServe(dataDir: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const candidates = [
    path.join(dataPaths(dataDir).bin, KIWIX_SERVE),
    ...(env.PATH ?? '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, KIWIX_SERVE)),
  ]
  for (const candidate of candidates) {
    if (await isExecutable(candidate)) return candidate
  }
  return null
}
