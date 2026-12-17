import { XMLParser } from 'fast-xml-parser'
import { isSafeZimName } from '../shared/state'
import type { Pack } from '../shared/types'

export const KIWIX_CATALOG_URL = 'https://library.kiwix.org/catalog/v2/entries'
const ZIM_MIME = 'application/x-zim'
const METALINK_SUFFIX = '.meta4'

export interface ResolvedPack {
  readonly fileName: string
  readonly url: string
  readonly metalinkUrl: string
  readonly bytes: number
  readonly sha256: string
  readonly issued: string
}

export type FetchText = (url: string) => Promise<string>

export const fetchText: FetchText = async (url) => {
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`)
  return response.text()
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false })
const asArray = <T>(value: T | T[] | undefined): T[] => (value === undefined ? [] : Array.isArray(value) ? value : [value])

interface CatalogEntry {
  readonly name: string
  readonly flavour: string
  readonly issued: string
  readonly metalinkUrl: string
}

export function parseCatalog(feedXml: string): CatalogEntry[] {
  const feed = xml.parse(feedXml)?.feed
  return asArray<Record<string, unknown>>(feed?.entry).flatMap((entry) => {
    const link = asArray<Record<string, string>>(entry.link as never).find((candidate) => candidate['@_type'] === ZIM_MIME)
    const href = link?.['@_href']
    if (typeof entry.name !== 'string' || !href) return []
    return [
      {
        name: entry.name,
        flavour: typeof entry.flavour === 'string' ? entry.flavour : '',
        issued: String(entry['dc:issued'] ?? entry.updated ?? ''),
        metalinkUrl: href,
      },
    ]
  })
}

/** The newest catalog entry whose name and flavour both match exactly. */
export function pickNewest(entries: readonly CatalogEntry[], pack: Pick<Pack, 'kiwix' | 'flavour'>): CatalogEntry | null {
  const matches = entries.filter((entry) => entry.name === pack.kiwix && entry.flavour === pack.flavour)
  return matches.reduce<CatalogEntry | null>((best, entry) => (best && best.issued >= entry.issued ? best : entry), null)
}

export function parseMetalink(metalinkXml: string): { fileName: string; bytes: number; sha256: string } {
  const file = xml.parse(metalinkXml)?.metalink?.file
  const hash = asArray<Record<string, string>>(file?.hash).find((candidate) => candidate['@_type'] === 'sha-256')
  const bytes = Number(file?.size)
  if (!file?.['@_name'] || !hash?.['#text'] || !Number.isFinite(bytes)) {
    throw new Error('Kiwix metalink file has no name, size or sha-256')
  }
  // The name comes from a remote file and becomes a path on disk, so it must be a plain file name.
  if (!isSafeZimName(file['@_name'])) throw new Error(`Kiwix metalink names an unsafe file: ${JSON.stringify(file['@_name'])}`)
  return { fileName: file['@_name'], bytes, sha256: hash['#text'].toLowerCase() }
}

export type ResolvePack = (pack: Pack) => Promise<ResolvedPack>

export const createResolver =
  (get: FetchText = fetchText, catalogUrl: string = KIWIX_CATALOG_URL): ResolvePack =>
  async (pack) => {
    const feed = await get(`${catalogUrl}?name=${encodeURIComponent(pack.kiwix)}&count=100`)
    const entry = pickNewest(parseCatalog(feed), pack)
    if (!entry) throw new Error(`The Kiwix catalog has no entry for "${pack.id}"`)
    const meta = parseMetalink(await get(entry.metalinkUrl))
    return {
      ...meta,
      url: entry.metalinkUrl.endsWith(METALINK_SUFFIX) ? entry.metalinkUrl.slice(0, -METALINK_SUFFIX.length) : entry.metalinkUrl,
      metalinkUrl: entry.metalinkUrl,
      issued: entry.issued,
    }
  }
