import fs from 'node:fs'
import path from 'node:path'

function checkAncestors(folder: string): void {
  let cursor = folder
  for (;;) {
    const git = path.join(cursor, '.git')
    const source = path.join(cursor, 'src', 'shared', 'paths.ts')
    if (fs.existsSync(git) || (fs.existsSync(source) && fs.existsSync(path.join(cursor, 'content', 'manifest.yaml')))) {
      throw new Error('Choose a private folder outside your Git checkout and Collapse source directory.')
    }
    const parent = path.dirname(cursor)
    if (parent === cursor) return
    cursor = parent
  }
}

/** Check the requested location and the real location of its nearest existing parent. */
export function privateFolder(file: string): string {
  const absolute = path.resolve(file)
  checkAncestors(absolute)
  let cursor = absolute
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor)
    if (parent === cursor) throw new Error('Cannot access the selected folder.')
    cursor = parent
  }
  checkAncestors(fs.realpathSync(cursor))
  return absolute
}
