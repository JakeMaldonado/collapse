import path from 'node:path'
import type { State } from '../shared/state'
import type { Book } from '../shared/types'
import { DOC_PREFIX, isDocumentBook } from './docs/docLibrary'
import { isPackDocument, packBookId } from './docs/packFiles'

/** Every cached conversation, SQLite search and reader consults the current catalog at use time. */
export function createPackAccess() {
  let visible: ReadonlySet<string> = new Set()
  const update = (state: State, catalog: readonly Pick<Book, 'id'>[], damaged: readonly string[]) => {
    const blocked = new Set(Object.entries(state.packs)
      .filter(([id, record]) => record.status === 'failed-checksum' || damaged.includes(id))
      .map(([, record]) => path.basename(record.file, '.zim')))
    visible = new Set(catalog.map((book) => book.id).filter((id) => !blocked.has(id)))
  }
  const bookAllowed = (id: string): boolean => visible.has(id)
  const documentAllowed = (id: string): boolean => !isPackDocument(id) || bookAllowed(packBookId(id))
  const citationAllowed = (book: string): boolean => isDocumentBook(book)
    ? documentAllowed(book.slice(DOC_PREFIX.length)) : bookAllowed(book)

  // Old hyperlinks and cross-book links in an open reader bypass the article URL IPC.
  const requestAllowed = (url: string, origin: string | null): boolean => {
    if (!origin || !url.startsWith(origin + '/')) return true
    try {
      const pathname = decodeURIComponent(new URL(url).pathname)
      const match = /^\/content\/([^/]+)/.exec(pathname)
      return !match || bookAllowed(match[1]!)
    } catch (error) {
      console.warn('Malformed local library URL', error)
      return false
    }
  }
  const clear = () => { visible = new Set() }
  return { update, clear, bookAllowed, documentAllowed, citationAllowed, requestAllowed }
}
