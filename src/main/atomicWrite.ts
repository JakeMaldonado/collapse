import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'

let writes = 0

/** Writes through a temp file beside the target, so a crash never leaves half a file behind. Each call has its own temp name. */
export async function writeFileAtomic(file: string, text: string): Promise<void> {
  const temp = `${file}.${process.pid}.${(writes++).toString(36)}.${randomBytes(4).toString('hex')}.tmp`
  try {
    await fs.writeFile(temp, text)
    await fs.rename(temp, file)
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => undefined)
    throw error
  }
}
