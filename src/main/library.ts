import path from 'node:path'
import type { Manifest } from '../shared/manifest'
import type { State } from '../shared/state'
import type { Book, Citation, SearchGroup, SearchResponse } from '../shared/types'
import { parseBooks, parseSearch, parseSuggestions } from './libraryParse'

export const SEARCH_BUDGET_MS = 1_800
const CATALOG_TIMEOUT_MS = SEARCH_BUDGET_MS

/** A library with nothing in it, for when only added documents are available. */
export const EMPTY_LIBRARY: Library = {
  baseUrl: 'http://127.0.0.1',
  listBooks: async () => [],
  search: async (query) => ({ query, groups: [], slowBooks: [], tookMs: 0 }),
  articleUrl: () => '',
}
const HITS_PER_BOOK = 5
const DEFAULT_TOPIC = 'general'

export interface LibraryOptions {
  readonly baseUrl: string
  /** Maps a book id to its topic. */
  readonly topicOf: (bookId: string) => string
  readonly fetchImpl?: typeof fetch
  readonly budgetMs?: number
  readonly hitsPerBook?: number
  readonly bookAllowed?: (bookId: string) => boolean
}

export interface Library {
  listBooks(): Promise<Book[]>
  search(query: string, bookIds?: readonly string[]): Promise<SearchResponse>
  articleUrl(citation: Citation): string
  readonly baseUrl: string
}

const zimId = (file: string): string => path.basename(file, '.zim')

/** Topic of each installed ZIM, from the manifest for packs and from the state for files the user added. */
export function topicLookup(manifest: Manifest, state: State): (bookId: string) => string {
  const topics = new Map<string, string>()
  for (const pack of manifest.packs) {
    const installed = state.packs[pack.id]
    if (installed) topics.set(zimId(installed.file), pack.topic)
  }
  for (const file of state.userFiles) {
    if (file.kind === 'zim') topics.set(zimId(file.file), file.topic)
  }
  return (bookId) => topics.get(bookId) ?? DEFAULT_TOPIC
}

const encodePath = (articlePath: string): string => articlePath.split('/').map(encodeURIComponent).join('/')

export function createLibrary(options: LibraryOptions): Library & { catalog: () => Promise<Book[]> } {
  const bookAllowed = options.bookAllowed ?? (() => true)
  const { baseUrl, topicOf, fetchImpl = fetch, budgetMs = SEARCH_BUDGET_MS, hitsPerBook = HITS_PER_BOOK } = options
  let books: Book[] | null = null

  const getText = async (url: string, signal?: AbortSignal): Promise<string> => {
    const response = await fetchImpl(url, { signal, redirect: 'error' })
    if (!response.ok) throw new Error(`The library server answered ${response.status}`)
    return response.text()
  }

  const catalog = async (): Promise<Book[]> => {
    if (!books) {
      const parsed = parseBooks(await getText(`${baseUrl}/catalog/v2/entries?count=-1`, AbortSignal.timeout(CATALOG_TIMEOUT_MS)))
      books = parsed
        .map((book): Book => ({ ...book, topic: topicOf(book.id), kind: 'zim' }))
        .sort((a, b) => a.title.localeCompare(b.title))
    }
    return books
  }

  const listBooks = async () => (await catalog()).filter((book) => bookAllowed(book.id))

  const searchBook = async (book: Book, query: string, signal: AbortSignal): Promise<SearchGroup & { failed?: boolean }> => {
    try {
      if (book.hasFullText) {
        const url = `${baseUrl}/search?pattern=${encodeURIComponent(query)}&books.name=${encodeURIComponent(book.id)}&format=xml&pageLength=${hitsPerBook}`
        const { total, hits } = parseSearch(await getText(url, signal))
        return { book, hits, total, timedOut: false }
      }
      const url = `${baseUrl}/suggest?content=${encodeURIComponent(book.id)}&term=${encodeURIComponent(query)}&count=${hitsPerBook}`
      const hits = parseSuggestions(await getText(url, signal), book.id)
      return { book, hits, total: hits.length, timedOut: false }
    } catch (error) {
      if (!signal.aborted) console.warn('Book search failed', book.id, error)
      return { book, hits: [], total: 0, timedOut: signal.aborted, failed: !signal.aborted }
    }
  }

  const search = async (rawQuery: string, bookIds?: readonly string[]): Promise<SearchResponse> => {
    const query = rawQuery.trim()
    const started = Date.now()
    if (query === '') return { query, groups: [], slowBooks: [], tookMs: 0 }
    const all = await listBooks()
    const wanted = bookIds ? all.filter((book) => bookIds.includes(book.id)) : all
    const signal = AbortSignal.timeout(budgetMs)
    const searched = await Promise.all(wanted.map((book) => searchBook(book, query, signal)))
    const groups = searched.filter((group) => bookAllowed(group.book.id))
    return {
      query,
      groups: groups.filter((group) => group.hits.length > 0),
      failedBooks: groups.filter((group) => !group.timedOut && group.failed).map((group) => group.book.title),
      slowBooks: groups.filter((group) => group.timedOut).map((group) => group.book.title),
      tookMs: Date.now() - started,
    }
  }

  const articleUrl = (citation: Citation): string => {
    if (!bookAllowed(citation.book)) throw new Error('This book is unavailable. Restore it and check Content again.')
    const anchor = citation.anchor ? `#${encodeURIComponent(citation.anchor)}` : ''
    return `${baseUrl}/content/${encodeURIComponent(citation.book)}/${encodePath(citation.path)}${anchor}`
  }

  return { catalog, listBooks, search, articleUrl, baseUrl }
}
