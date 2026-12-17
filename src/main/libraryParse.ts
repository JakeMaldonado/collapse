import { XMLParser } from 'fast-xml-parser'
import type { SearchHit, SnippetPart } from '../shared/types'

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  // Search snippets contain literal <b> tags; keep them as text and split them ourselves.
  stopNodes: ['*.description'],
})
const asArray = <T>(value: T | T[] | undefined): T[] => (value === undefined ? [] : Array.isArray(value) ? value : [value])

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'" }
const decodeEntities = (text: string): string => text.replace(/&(?:amp|lt|gt|quot|apos|#39);/g, (entity) => ENTITIES[entity] ?? entity)

export interface CatalogBook {
  readonly id: string
  readonly title: string
  readonly summary: string
  readonly language: string
  readonly articleCount: number
  readonly hasFullText: boolean
}

const CONTENT_PREFIX = '/content/'

/** Reads the book list that kiwix-serve publishes at /catalog/v2/entries. */
export function parseBooks(feedXml: string): CatalogBook[] {
  const feed = xml.parse(feedXml)?.feed
  return asArray<Record<string, unknown>>(feed?.entry).flatMap((entry) => {
    const link = asArray<Record<string, string>>(entry.link as never).find((candidate) => candidate['@_type'] === 'text/html')
    const href = link?.['@_href'] ?? ''
    const at = href.indexOf(CONTENT_PREFIX)
    if (at < 0) return []
    const tags = String(entry.tags ?? '').split(';')
    return [
      {
        id: decodeURIComponent(href.slice(at + CONTENT_PREFIX.length).replace(/\/$/, '')),
        title: decodeEntities(String(entry.title ?? '')),
        summary: decodeEntities(String(entry.summary ?? '')),
        language: String(entry.language ?? ''),
        articleCount: Number(entry.articleCount ?? 0) || 0,
        hasFullText: !tags.includes('_ftindex:no'),
      },
    ]
  })
}

/** Splits a kiwix snippet ("...text <b>match</b> text...") into plain and matched parts. */
export function parseSnippet(raw: string): SnippetPart[] {
  return raw
    .split(/(<b>.*?<\/b>)/s)
    .filter((part) => part !== '')
    .map((part) => {
      const match = /^<b>(.*)<\/b>$/s.exec(part)
      return { text: decodeEntities((match ? match[1]! : part).replace(/<[^>]*>/g, '')), match: Boolean(match) }
    })
}

/** Turns "/content/<book>/<path>" into its two decoded parts. */
export function splitContentLink(link: string): { bookId: string; path: string } | null {
  const at = link.indexOf(CONTENT_PREFIX)
  if (at < 0) return null
  const rest = link.slice(at + CONTENT_PREFIX.length)
  const slash = rest.indexOf('/')
  if (slash <= 0) return null
  try {
    return { bookId: decodeURIComponent(rest.slice(0, slash)), path: decodeURIComponent(rest.slice(slash + 1)) }
  } catch {
    return null
  }
}

export function parseSearch(rssXml: string): { total: number; hits: SearchHit[] } {
  const channel = xml.parse(rssXml)?.rss?.channel
  const hits = asArray<Record<string, unknown>>(channel?.item).flatMap((item): SearchHit[] => {
    const place = splitContentLink(String(item.link ?? ''))
    if (!place) return []
    return [{ ...place, title: decodeEntities(String(item.title ?? place.path)), snippet: parseSnippet(String(item.description ?? '')), kind: 'text' }]
  })
  return { total: Number(String(channel?.['opensearch:totalResults'] ?? hits.length).replace(/,/g, '')) || hits.length, hits }
}

export function parseSuggestions(json: string, bookId: string): SearchHit[] {
  const items = JSON.parse(json) as { value?: string; kind?: string; path?: string }[]
  return items.flatMap((item): SearchHit[] =>
    item.kind === 'path' && item.path && item.value
      ? [{ bookId, title: decodeEntities(item.value), path: item.path, snippet: [], kind: 'title' }]
      : [],
  )
}
