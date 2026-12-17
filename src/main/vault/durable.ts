import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

/** Flush the new ciphertext before replacement and the containing directory
 * after it. Neither a partial checkpoint nor an older backup is auto-trusted. */
export async function checkpoint(file: string, text: string): Promise<void> {
  const temporary = file + '.' + randomUUID() + '.tmp'
  const handle = await fs.open(temporary, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(text)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await fs.rename(temporary, file)
    const directory = await fs.open(path.dirname(file), 'r')
    try {
      await directory.sync()
    } finally {
      await directory.close()
    }
  } catch (error) {
    await fs.rm(temporary, { force: true })
    throw error
  }
}
