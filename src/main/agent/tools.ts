import { z } from 'zod'
import { usableCondition } from './evidence'
import type { Block } from '../../shared/blocks/types'
import { ITEM_CATEGORIES, matches, type InventoryItem } from '../../shared/inventory'
import { PIN_KINDS, type Book, type PlaceResult, type Route } from '../../shared/types'
import { legLengthsKm, totalKm } from '../../shared/routes'
import { distance, type Units } from '../../shared/units'
import { findLocationProfile, searchPlanFromProfile, type LocationProfile } from '../../shared/locations'
import { diffPlans, keepProgress, summarise, type Plan } from '../../shared/plan'
import { breakdownFor, findObjectClass, whatCanBeMade, type ObjectClass, type Recipe } from '../../shared/salvage'
import type { OwnedObject } from '../../shared/salvageTypes'
import type { ProposalChange } from '../../shared/blocks/types'
import { CAPACITY_LABELS, capacityLabel, type Person } from '../../shared/people'
import { peopleChange, type PeopleChange } from '../../shared/peopleSchema'
import { planInput } from '../../shared/planSchema'
import { itemChange } from '../inventory'
import { planFromInput } from '../plans'
import type { ProposalBook } from '../proposals'
import { inventoryForModel, proposeItemChanges } from './supplies'
import { DOC_PREFIX, hitTitle, isDocumentBook, type DocumentLibrary } from '../docs/docLibrary'
import { isPackDocument, packBookId } from '../docs/packFiles'
import type { DocumentHit } from '../docs/store'
import type { Library } from '../library'
import { articleFromHtml, fitSections, type ArticleImage } from './articleText'
import type { ImageRegistry } from './blocks'
import type { ToolDefinition } from './ollamaClient'
import type { SourceRegistry } from './sources'

const HITS_PER_SOURCE = 3
const MAX_RESULTS = 12
const MAX_PACK_RESULTS = 4
const PACK_CANDIDATES = 40
const MIN_ARTICLE_CHARS = 500
const FETCH_TIMEOUT_MS = 20_000

/** Cuts text at the end of a paragraph or sentence at or before `limit`. */
export function cutAtBoundary(text: string, limit: number): string {
  if (text.length <= limit) return text
  const slice = text.slice(0, Math.max(limit, 0))
  const cut = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('. ') + 1)
  return (cut > 0 ? slice.slice(0, cut) : slice).trimEnd()
}
const MAX_IMAGES_PER_ARTICLE = 6
const MIN_IMAGE_PIXELS = 60

export interface ToolContext {
  readonly library: Library
  /** Documents the user added; null when none can be searched. */
  readonly documents: DocumentLibrary | null
  readonly sources: SourceRegistry
  readonly images: ImageRegistry
  /** Characters of tool output the conversation still has room for. */
  readonly remainingChars: () => number
  readonly fetchImpl?: typeof fetch
  /** Offline place-name search; null when the place index is not installed. */
  readonly places?: { search(query: string, limit?: number): PlaceResult[] } | null
  /** Climate and daylight for a point and date; null when the climate data is not installed. */
  readonly conditions?: ((lat: number, lon: number, date: Date, units?: Units) => string) | null
  /** The person's home location, used when a question gives no coordinates. */
  readonly home?: { readonly name: string; readonly lat: number; readonly lon: number } | null
  /** What the installed map shows near a point, as text; null when no map covers it. */
  readonly nearby?: ((lat: number, lon: number, radiusKm: number, kinds?: readonly string[], units?: Units) => Promise<string | null>) | null
  /** The units the person chose, which the figures in tool results are given in. */
  readonly units?: Units
  /** Catalogue profiles of kinds of places to search. */
  readonly locations?: readonly LocationProfile[] | null
  /** Catalogue classes of objects, the recipes, and the objects the person owns. */
  readonly salvage?: { readonly classes: readonly ObjectClass[]; readonly recipes: readonly Recipe[]; readonly owned: () => Promise<OwnedObject[]> } | null
  /** The person's supplies; null when the inventory is not available. */
  readonly inventory?: (() => Promise<InventoryItem[]>) | null
  /** The people in the group; null when the list is not available. */
  readonly people?: readonly Person[] | null
  /** Routes saved on the map; null when they are not available. */
  readonly routes?: { list(): Promise<Route[]> } | null
  /** Saved plans; null when plans are not available. */
  readonly plans?: { get(id: unknown): Promise<Plan>; newId(): string } | null
  /** Where the assistant's suggested changes wait for the person's decision. */
  readonly proposals?: ProposalBook | null
  /** Aborted when the person stops the answer. */
  readonly signal?: AbortSignal
}

export interface ToolOutcome {
  /** What the model reads. */
  readonly content: string
  /** A short line for the person watching. */
  readonly activity: string
  /** True when the call gave the model library material to work from. */
  readonly foundMaterial: boolean
  /** Blocks to show in the answer, such as a suggestion waiting to be accepted. */
  readonly blocks?: readonly Block[]
}

export interface Tool {
  readonly definition: ToolDefinition
  run(args: unknown, context: ToolContext): Promise<ToolOutcome>
}

/** A path that stays inside its book: no "." or ".." parts. */
export const hasNoDotSegments = (articlePath: string): boolean => !articlePath.split(/[\\/]/).some((part) => part === '.' || part === '..')

const searchArgs = z.object({
  query: z.string().min(1).max(300),
  sources: z.array(z.string().max(200)).max(20).optional(),
})

const readArgs = z.object({
  source: z.string().min(1).max(300),
  path: z.string().max(2000).refine(hasNoDotSegments, 'must not contain . or .. segments'),
  max_chars: z.number().int().positive().optional(),
  section: z.string().max(300).optional(),
})

/** Lets the model name sources by book id or by topic. */
const pickBooks = (books: readonly Book[], wanted: readonly string[] | undefined): string[] | undefined => {
  if (!wanted || wanted.length === 0) return undefined
  const lower = wanted.map((entry) => entry.toLowerCase())
  const ids = books.filter((book) => lower.includes(book.id.toLowerCase()) || lower.includes(book.topic)).map((book) => book.id)
  return ids.length > 0 ? ids : undefined
}

/** Passages from the PDFs of installed packs. When the model named sources, only the packs it named (by book id or topic) are searched. */
async function searchPacks(documents: DocumentLibrary | null, query: string, wanted: readonly string[] | undefined): Promise<DocumentHit[]> {
  if (!documents) return []
  const lower = wanted?.map((entry) => entry.toLowerCase())
  const hits = await documents.find(query, { limit: PACK_CANDIDATES })
  return hits
    .filter((hit) => isPackDocument(hit.document.id))
    .filter((hit) => !lower || lower.includes(packBookId(hit.document.id).toLowerCase()) || lower.includes(hit.document.topic.toLowerCase()))
    .slice(0, MAX_PACK_RESULTS)
}

function packResult(hit: DocumentHit, sources: SourceRegistry) {
  const snippet = hit.snippet.map((part) => part.text).join('').trim()
  const book = `${DOC_PREFIX}${hit.document.id}`
  const path = `page/${hit.page}`
  const ref = sources.add({ book, bookTitle: hit.document.title, topic: hit.document.topic, path, title: `${hit.document.title}, ${hitTitle(hit).toLowerCase()}`, passage: snippet, page: hit.page })
  return { ref, title: hitTitle(hit), source: book, source_title: hit.document.title, topic: hit.document.topic, path, page: hit.page, snippet }
}

const searchLibrary: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'search_library',
      description:
        'Search the offline library (encyclopedias, medical references, manuals). Returns numbered results with a snippet. Use short keyword queries. Search before answering any factual question.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Keywords to search for, e.g. "frostbite treatment".' },
          sources: { type: 'array', items: { type: 'string' }, description: 'Optional: limit to these source ids or topics, e.g. ["medical"].' },
        },
        required: ['query'],
      },
    },
  },
  async run(rawArgs, { library, sources, documents }) {
    const args = searchArgs.parse(rawArgs)
    const books = await library.listBooks()
    const picked = pickBooks(books, args.sources)
    const packSources = picked === undefined ? undefined : args.sources
    const first = await library.search(args.query, picked)
    const firstPacks = await searchPacks(documents, args.query, packSources)
    // The model often limits a search to one source; when that finds nothing, look everywhere before saying so.
    const widened = picked !== undefined && first.groups.length === 0 && firstPacks.length === 0
    const response = widened ? await library.search(args.query) : first
    const packHits = widened ? await searchPacks(documents, args.query, undefined) : firstPacks
    const bookResults = response.groups
      .flatMap(group => group.hits.slice(0, HITS_PER_SOURCE).map(hit => ({ hit, book: group.book })))
      .slice(0, MAX_RESULTS - packHits.length)
      .map(({ hit, book }) => {
        const snippet = hit.snippet.map(part => part.text).join('').trim()
        const ref = sources.add({ book: book.id, bookTitle: book.title, topic: book.topic, path: hit.path, title: hit.title, passage: snippet }, 'snippet')
        return { ref, title: hit.title, source: book.id, source_title: book.title, topic: book.topic, path: hit.path, snippet }
      })
    const results = [...bookResults, ...packHits.map((hit) => packResult(hit, sources))]
    const activity = `Searched the library for “${args.query}”: ${results.length} result${results.length === 1 ? '' : 's'}`
    const unavailable = [...response.slowBooks, ...(response.failedBooks ?? [])]
    if (unavailable.length) {
      const note = 'Search incomplete. Do not infer missing information from unavailable sources. Cite available sources by [ref].'
      return { content: JSON.stringify({ results, unavailable, note }), activity: activity + ' (partial search)', foundMaterial: results.length > 0 }
    }
    if (results.length === 0) {
      return { content: JSON.stringify({ results: [], note: 'Nothing in the library matched. Try different or fewer keywords.' }), activity, foundMaterial: false }
    }
    return {
      content: JSON.stringify({
        results,
        note: `${widened ? 'Nothing matched in the sources you picked, so the whole library was searched. ' : ''}Cite a result as [ref]. Call read_article with its source and path to read the full text before relying on it.`,
      }),
      activity,
      foundMaterial: true,
    }
  },
}

const readArticle: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'read_article',
      description: 'Read the text of one library article found with search_library. Long articles are cut at a section boundary; pass `section` to continue from a later section.',
      parameters: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'The source id from a search result.' },
          path: { type: 'string', description: 'The path from a search result.' },
          max_chars: { type: 'integer', description: 'Optional: read at most this many characters.' },
          section: { type: 'string', description: 'Optional: start reading at this section heading.' },
        },
        required: ['source', 'path'],
      },
    },
  },
  async run(rawArgs, context) {
    const args = readArgs.parse(rawArgs)
    // Pages of an added document or of a pack's PDF are read from the document index, by their "doc:" source id.
    if (isDocumentBook(args.source)) return readDocument.run({ id: args.source.slice(DOC_PREFIX.length), page_range: args.path.replace(/^page\//, '') }, context)
    const { library, sources, images, remainingChars, fetchImpl = fetch, signal } = context
    const book = (await library.listBooks()).find((candidate) => candidate.id === args.source)
    if (!book) throw new Error(`No source with id "${args.source}". Use a source id from search_library.`)
    const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS)
    const response = await fetchImpl(library.articleUrl({ book: book.id, path: args.path }), { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'error' })
    if (!response.ok) throw new Error(`"${args.path}" was not found in ${book.title}. Use a path from search_library.`)
    const article = articleFromHtml(await response.text())

    const room = Math.max(MIN_ARTICLE_CHARS, Math.min(remainingChars(), args.max_chars ?? Number.MAX_SAFE_INTEGER))
    const fitted = fitSections(article.sections, room, args.section)
    const title = article.title || args.path
    const articleUrl = library.articleUrl({ book: book.id, path: args.path })
    const usable = usableImages(article.images, articleUrl, library.baseUrl)
    const ref = sources.add({
      book: book.id,
      bookTitle: book.title,
      topic: book.topic,
      path: args.path,
      title,
      passage: fitted.text,
      ...(usable[0] ? { thumbnail: usable[0].url } : {}),
    }, 'article')
    const listed = usable.map((image) => `[image ${images.add({ ...image, sourceRef: ref })}] ${image.caption || image.alt || 'no description'}`)
    const imageNote = listed.length > 0 ? `\n\nImages in this article that you may show, by id:\n${listed.join('\n')}` : ''
    const notice = !fitted.truncated
      ? ''
      : fitted.omitted.length > 0
        ? `\n\n[Truncated to fit. Not shown: the sections ${fitted.omitted.join('; ')}. Call read_article again with "section" to read one of them.]`
        : '\n\n[Truncated to fit. The rest of this section is not shown.]'
    return {
      content: `ref: ${ref}\ntitle: ${title}\nsource: ${book.title}\n\n${fitted.text}${notice}${imageNote}`,
      activity: `Read “${title}” in ${book.title}${fitted.truncated ? ' (part)' : ''}`,
      foundMaterial: fitted.text.trim() !== '',
    }
  },
}

const MAX_DOCUMENT_RESULTS = 6
const NO_DOCUMENTS = 'No documents have been added to the library. Use search_library instead.'

const searchDocumentsArgs = z.object({ query: z.string().min(1).max(300), topic: z.string().max(100).optional() })
const readDocumentArgs = z.object({ id: z.string().min(1).max(400), page_range: z.union([z.string().max(40), z.number().int().positive()]) })

/** Reads "7", "3-5" or 7 as an inclusive page range. */
export function parsePageRange(range: string | number): { first: number; last: number } {
  const match = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(String(range))
  if (!match) throw new Error(`"${range}" is not a page range. Use a page number like 7 or a range like 3-5.`)
  const first = Number(match[1])
  const last = match[2] ? Number(match[2]) : first
  if (first < 1 || last < first) throw new Error(`"${range}" is not a valid page range.`)
  return { first, last }
}

const searchDocuments: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'search_documents',
      description: 'Search the documents the person added themselves (PDF manuals, EPUB books, notes files). Returns numbered passages with their page. Finds passages by meaning as well as by words.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'What to look for, e.g. "splinting a broken forearm".' },
          topic: { type: 'string', description: 'Optional: only documents filed under this topic, e.g. "first-aid".' },
        },
        required: ['query'],
      },
    },
  },
  async run(rawArgs, { documents, sources }) {
    const args = searchDocumentsArgs.parse(rawArgs)
    if (!documents || documents.store.list().length === 0) return { content: NO_DOCUMENTS, activity: 'No added documents to search', foundMaterial: false }
    const hits = await documents.find(args.query, { limit: MAX_DOCUMENT_RESULTS, ...(args.topic ? { topic: args.topic } : {}) })
    const results = hits.map((hit) => {
      const ref = sources.add({
        book: `${DOC_PREFIX}${hit.document.id}`,
        bookTitle: hit.document.title,
        topic: hit.document.topic,
        path: `page/${hit.page}`,
        title: `${hit.document.title}, ${hitTitle(hit).toLowerCase()}`,
        passage: hit.text,
        page: hit.page,
      })
      return { ref, document: hit.document.title, id: hit.document.id, page: hit.page, text: hit.text }
    })
    const activity = `Searched your documents for “${args.query}”: ${results.length} passage${results.length === 1 ? '' : 's'}`
    if (results.length === 0) return { content: JSON.stringify({ results: [], note: 'Nothing in the added documents matched.' }), activity, foundMaterial: false }
    return { content: JSON.stringify({ results, note: 'Cite a passage as [ref]. Call read_document with the id and a page range to read more around it.' }), activity, foundMaterial: true }
  },
}

const readDocument: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'read_document',
      description: 'Read whole pages of a document the person added. Use the id from search_documents.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'The document id from a search_documents result.' },
          page_range: { type: 'string', description: 'A page number like "7" or a range like "3-5".' },
        },
        required: ['id', 'page_range'],
      },
    },
  },
  async run(rawArgs, { documents, sources, remainingChars }) {
    const args = readDocumentArgs.parse(rawArgs)
    const document = documents?.store.get(args.id)
    if (!documents || !document) throw new Error(`No added document with id "${args.id}". Use an id from search_documents.`)
    const { first, last } = parsePageRange(args.page_range)
    const pages = documents.store.pages(document.id, first, last)
    if (pages.length === 0) throw new Error(`${document.title} has no text on pages ${first}-${last}; it has ${document.pageCount} pages.`)

    const room = Math.max(MIN_ARTICLE_CHARS, remainingChars())
    const shown: string[] = []
    const left: number[] = []
    let used = 0
    let cutPage: number | null = null
    for (const page of pages) {
      // Later pages are kept whole or left out and named. Only a first page that is too long by
      // itself (an EPUB chapter can be very long) is cut, at the end of a paragraph or sentence.
      if (shown.length > 0 && used + page.text.length > room) {
        left.push(page.page)
        continue
      }
      const text = cutAtBoundary(page.text, room)
      if (text.length < page.text.length) cutPage = page.page
      const ref = sources.add({ book: `${DOC_PREFIX}${document.id}`, bookTitle: document.title, topic: document.topic, path: `page/${page.page}`, title: `${document.title}, ${hitTitle({ ...page, document }).toLowerCase()}`, passage: text, page: page.page })
      shown.push(`--- page ${page.page} [ref ${ref}] ---\n${text}`)
      used += text.length
    }
    const notes = [
      ...(cutPage !== null ? [`page ${cutPage} is too long to show whole and was cut short`] : []),
      ...(left.length > 0 ? [`not shown: page${left.length === 1 ? '' : 's'} ${left.join(', ')}; call read_document again for those pages`] : []),
    ]
    const notice = notes.length > 0 ? `\n\n[Truncated to fit: ${notes.join('; ')}.]` : ''
    return {
      content: `document: ${document.title}\n\n${shown.join('\n\n')}${notice}`,
      activity: `Read ${shown.length === 1 ? `page ${pages[0]!.page}` : `${shown.length} pages`} of “${document.title}”${notes.length > 0 ? ' (part)' : ''}`,
      foundMaterial: true,
    }
  },
}

const findPlaceArgs = z.object({ name: z.string().min(1).max(200) })
const MAX_PLACES = 6

const findPlace: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'find_place',
      description: 'Look up a Canadian or US place by name (town, lake, river, park) in the offline place-name index. Returns its province or state and coordinates. Use it before putting a named place on a map.',
      parameters: { type: 'object', properties: { name: { type: 'string', description: 'The place name, e.g. "Moosonee".' } }, required: ['name'] },
    },
  },
  async run(rawArgs, { places }) {
    const args = findPlaceArgs.parse(rawArgs)
    if (!places) return { content: 'The place-name index is not installed, so places cannot be looked up. Ask the person for coordinates instead.', activity: 'Place names are not installed', foundMaterial: false }
    const found = places.search(args.name, MAX_PLACES).map((place) => ({ name: place.name, kind: place.kind, province: place.province, lat: Number(place.lat.toFixed(5)), lon: Number(place.lon.toFixed(5)) }))
    const activity = `Looked up “${args.name}”: ${found.length} place${found.length === 1 ? '' : 's'}`
    if (found.length === 0) return { content: JSON.stringify({ places: [], note: 'No Canadian or US place has that name. Check the spelling or ask the person for coordinates.' }), activity, foundMaterial: false }
    // Coordinates from the offline place index are looked-up data, not the model's memory.
    return { content: JSON.stringify({ places: found, note: 'Several places can share a name; say which one you mean, with its province or state.' }), activity, foundMaterial: true }
  },
}

const conditionsArgs = z.object({
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD').optional(),
})

const getLocalConditions: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_local_conditions',
      description: 'Climate normals for the month at the nearest station (temperatures, snow, frost dates), the ecozone, and hours of daylight, for a point and date in Canada or, when US maps are installed, the United States. Call it whenever the person gives coordinates or asks about a place, a season, cold, growing, or daylight. With no arguments it uses the person\'s home location and today.',
      parameters: {
        type: 'object',
        properties: {
          lat: { type: 'number', description: 'Latitude in decimal degrees.' },
          lon: { type: 'number', description: 'Longitude in decimal degrees; west is negative.' },
          date: { type: 'string', description: 'The date to describe, as YYYY-MM-DD. Defaults to today.' },
        },
      },
    },
  },
  async run(rawArgs, { conditions, home, units }) {
    const args = conditionsArgs.parse(rawArgs)
    if (!conditions) return { content: 'Climate data is not installed. Ask the person about the conditions where they are.', activity: 'Climate data is not installed', foundMaterial: false }
    const lat = args.lat ?? home?.lat
    const lon = args.lon ?? home?.lon
    if (lat === undefined || lon === undefined) throw new Error('No coordinates were given and no home location is set. Ask the person where they are, or use find_place.')
    const date = args.date ? new Date(`${args.date}T12:00:00Z`) : new Date()
    if (Number.isNaN(date.getTime())) throw new Error(`"${args.date}" is not a real date.`)
    const where = args.lat === undefined && home ? home.name : `${lat.toFixed(2)}, ${lon.toFixed(2)}`
    // Measured normals are looked-up data, so an answer built on them is not from the model's memory.
    const content = conditions(lat, lon, date, units)
    if (!usableCondition(content)) return { content, activity: 'No local conditions available', foundMaterial: false }
    return { content, activity: `Checked conditions at ${where} for ${date.toISOString().slice(0, 10)}`, foundMaterial: true }
  },
}

const nearbyArgs = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  radius_km: z.number().positive().max(10).optional(),
  kinds: z.array(z.enum(['water', 'forest', 'buildings', 'roads', 'places'])).max(5).optional(),
})

const nearbyFeaturesTool: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'nearby_features',
      description: 'What the offline map shows around a point: water (lakes, rivers), forest, buildings, roads and named places, each with distance and direction. Use it when planning at given coordinates: for water, firewood, shelter sites, and places to search.',
      parameters: {
        type: 'object',
        properties: {
          lat: { type: 'number' },
          lon: { type: 'number', description: 'West is negative.' },
          radius_km: { type: 'number', description: 'How far to look, up to 10. Default 2.' },
          kinds: { type: 'array', items: { type: 'string', enum: ['water', 'forest', 'buildings', 'roads', 'places'] } },
        },
        required: ['lat', 'lon'],
      },
    },
  },
  async run(rawArgs, { nearby, units }) {
    const args = nearbyArgs.parse(rawArgs)
    if (!nearby) return { content: 'No map is installed, so nearby features cannot be listed. Ask the person what is around them.', activity: 'No map is installed', foundMaterial: false }
    const radius = args.radius_km ?? 2
    const text = await nearby(args.lat, args.lon, radius, args.kinds, units)
    const activity = `Looked at the map within ${radius} km of ${args.lat.toFixed(2)}, ${args.lon.toFixed(2)}`
    if (!text) return { content: 'No installed map covers that point. Ask the person what is around them.', activity, foundMaterial: false }
    // What the map shows is looked-up data, not the model's memory.
    return { content: text, activity, foundMaterial: true }
  },
}

const locationProfile: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_location_profile',
      description: 'For a kind of building the person is at or will search (a pharmacy, a grocery store, a hardware store…): the zones of the building, what is usually in each, what each item is for, what to take first, shelf-life notes and hazards. The app shows the search plan to the person; you add what applies to their situation.',
      parameters: { type: 'object', properties: { type: { type: 'string', description: 'The kind of place, e.g. "pharmacy".' } }, required: ['type'] },
    },
  },
  async run(rawArgs, { locations }) {
    const args = z.object({ type: z.string().min(1).max(120) }).parse(rawArgs)
    const profile = locations ? findLocationProfile(locations, args.type) : null
    if (!profile) {
      const known = (locations ?? []).map((entry) => entry.name.toLowerCase()).join(', ')
      return { content: `There is no profile for "${args.type}"${known ? ` (profiles exist for: ${known})` : ''}. Search the library for what such a place holds and write a search_plan block yourself; it will be shown as generated and unverified.`, activity: `No profile for “${args.type}”`, foundMaterial: false }
    }
    const block = searchPlanFromProfile(profile)
    return {
      content: `${JSON.stringify(profile)}\n\nThe app is showing this search plan to the person as a checklist${profile.status === 'draft' ? ', marked as an unreviewed draft' : ''}. Do not repeat it. Say what matters most for their situation, and what to do first.`,
      activity: `Used the ${profile.name.toLowerCase()} search profile`,
      // A catalogue profile is recorded material, not the model's memory.
      foundMaterial: true,
      blocks: [block],
    }
  },
}

const objectBreakdown: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_object_breakdown',
      description: 'For a whole object (a vehicle, a laptop, a generator…): its parts, the material and amount of each, what each can be used for, the tools needed to remove it, how hard that is, and the dangers. Name it as the person did, e.g. "RAV4 hybrid". The app shows the breakdown to the person.',
      parameters: { type: 'object', properties: { object: { type: 'string' } }, required: ['object'] },
    },
  },
  async run(rawArgs, { salvage }) {
    const args = z.object({ object: z.string().min(1).max(120) }).parse(rawArgs)
    const entry = salvage ? findObjectClass(salvage.classes, args.object) : null
    if (!entry) {
      const known = (salvage?.classes ?? []).map((item) => item.name.toLowerCase()).join(', ')
      return { content: `There is no catalogue entry for "${args.object}"${known ? ` (entries exist for: ${known})` : ''}. Search the library for how it is built and write a salvage block yourself; it will be shown as generated and unverified.`, activity: `No catalogue entry for “${args.object}”`, foundMaterial: false }
    }
    const breakdown = breakdownFor(entry, args.object)
    return {
      content: `${JSON.stringify(breakdown)}\n\nThe app is showing this breakdown to the person${entry.status === 'draft' ? ', marked as an unreviewed draft' : ''}. Do not repeat it. Say which parts matter most for what they are trying to do, and repeat the dangers that apply.`,
      activity: `Looked up what a ${entry.name.toLowerCase()} can be broken down into`,
      foundMaterial: true,
      blocks: [{ type: 'salvage', breakdown }],
    }
  },
}

const whatCanIMake: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'what_can_i_make',
      description: 'Which catalogue recipes the person can make from their supplies and from the parts of objects they own: each is possible, possible with a substitute, or missing named inputs. The matching is done by the app. Optionally give a goal word to narrow it, e.g. "light".',
      parameters: { type: 'object', properties: { goal: { type: 'string' } } },
    },
  },
  async run(rawArgs, { salvage, inventory }) {
    const args = z.object({ goal: z.string().max(120).optional() }).parse(rawArgs)
    if (!salvage || !inventory) return { content: 'The recipe catalogue is not available.', activity: 'Recipes are not available', foundMaterial: false }
    const all = whatCanBeMade(salvage.recipes, await inventory(), await salvage.owned(), salvage.classes, new Date())
    const goal = args.goal?.trim().toLowerCase()
    const recipes = goal ? all.filter((recipe) => `${recipe.name} ${recipe.makes}`.toLowerCase().includes(goal)) : all
    const possible = recipes.filter((recipe) => recipe.status !== 'missing-inputs').length
    return {
      content: `${JSON.stringify(recipes)}\n\nThe app is showing these to the person. Do not repeat the list. Say which ones are worth doing for their situation, and repeat the dangers.`,
      activity: `Checked what you can make: ${possible} of ${recipes.length} recipe${recipes.length === 1 ? '' : 's'} possible`,
      foundMaterial: recipes.length > 0,
      blocks: recipes.length > 0 ? [{ type: 'recipes', recipes }] : [],
    }
  },
}

const listInventoryArgs = z.object({ category: z.string().max(40).optional(), query: z.string().max(120).optional() })
const proposeInventoryArgs = z.object({ summary: z.string().min(1).max(300), changes: z.array(itemChange).min(1).max(100) })

const listInventory: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'list_inventory',
      description: `List the supplies the person has recorded: name, quantity, condition, where it is kept, expiry. Call it before planning or advising what to use, so you work from what they actually have. Optional filters: category (${ITEM_CATEGORIES.join(', ')}) or a query word.`,
      parameters: { type: 'object', properties: { category: { type: 'string' }, query: { type: 'string', description: 'Only items whose name matches, e.g. "stove".' } } },
    },
  },
  async run(rawArgs, { inventory }) {
    const args = listInventoryArgs.parse(rawArgs)
    if (!inventory) return { content: 'The inventory is not available.', activity: 'The inventory is not available', foundMaterial: false }
    const all = await inventory()
    const category = args.category?.trim().toLowerCase()
    const items = all.filter((item) => (!category || item.category === category) && (!args.query || matches(item.name, args.query) || item.name.toLowerCase().includes(args.query.toLowerCase())))
    const activity = `Checked your supplies: ${items.length} item${items.length === 1 ? '' : 's'}${args.category || args.query ? ` matching ${[args.category, args.query].filter(Boolean).join(', ')}` : ''}`
    if (all.length === 0) return { content: JSON.stringify({ items: [], note: 'The person has not recorded any supplies. Do not assume they have anything; ask, or list what is needed in a supplies block.' }), activity, foundMaterial: false }
    // What the person owns is recorded data, not the model's memory.
    return { content: JSON.stringify({ items: inventoryForModel(items, new Date()), note: 'Items flagged EXPIRED or with condition "damaged" should not be relied on.' }), activity, foundMaterial: items.length > 0 }
  },
}

const proposeInventoryChange: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'propose_inventory_change',
      description: 'Suggest changes to the person\'s recorded supplies: add items they said they found or have, change a quantity they used, or remove something. Nothing changes until the person accepts the suggestion on screen. Use ids from list_inventory for "update" and "remove".',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'One line saying what the changes are for, e.g. "Add what you found at the pharmacy".' },
          changes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                op: { type: 'string', enum: ['add', 'update', 'remove'] },
                id: { type: 'string', description: 'For update and remove: the item id.' },
                item: { type: 'object', description: 'For add and update: name, category, quantity, unit, condition, location, expiry (YYYY-MM-DD or ""), notes.' },
              },
              required: ['op'],
            },
          },
        },
        required: ['summary', 'changes'],
      },
    },
  },
  async run(rawArgs, { inventory, proposals }) {
    const args = proposeInventoryArgs.parse(rawArgs)
    if (!inventory || !proposals) return { content: 'The inventory is not available, so nothing can be suggested.', activity: 'The inventory is not available', foundMaterial: false }
    const proposal = proposeItemChanges(proposals, args.summary, args.changes, await inventory())
    return {
      content: `Suggested ${proposal.changes.length} change${proposal.changes.length === 1 ? '' : 's'} to the person. They are NOT applied yet: the person must accept them on screen. Tell them the suggestion is waiting; do not say the inventory was updated.`,
      activity: `Suggested ${proposal.changes.length} change${proposal.changes.length === 1 ? '' : 's'} to your supplies`,
      foundMaterial: false,
      blocks: [{ type: 'proposal', proposal }],
    }
  },
}

const proposeNoteArgs = z.object({ title: z.string().trim().min(1).max(120), markdown: z.string().trim().min(1).max(20_000) })
const proposeNote: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'propose_note',
      description: 'Suggest saving a note for the person: something worth keeping from this conversation, such as a procedure, a list or a decision. It is only saved if the person accepts.',
      parameters: { type: 'object', properties: { title: { type: 'string' }, markdown: { type: 'string', description: 'The text of the note, as markdown.' } }, required: ['title', 'markdown'] },
    },
  },
  async run(rawArgs, { proposals }) {
    const args = proposeNoteArgs.parse(rawArgs)
    if (!proposals) return { content: 'Notes cannot be suggested here.', activity: 'Notes are not available', foundMaterial: false }
    const preview = args.markdown.replace(/\s+/g, ' ').slice(0, 160)
    const proposal = proposals.create('note', `Save the note “${args.title}”`, [{ label: `Add note: ${args.title}`, detail: preview + (args.markdown.length > 160 ? '…' : ''), payload: { title: args.title, body: args.markdown } }])
    return {
      content: 'Suggested the note to the person. It is NOT saved yet: they must accept it on screen. Do not say it was saved.',
      activity: `Suggested a note: ${args.title}`,
      foundMaterial: false,
      blocks: [{ type: 'proposal', proposal }],
    }
  },
}

const describePerson = (person: Partial<Person>): string =>
  [
    person.age !== undefined && person.age !== null ? `${person.age} years` : null,
    person.role || null,
    person.capacity ? CAPACITY_LABELS[person.capacity] : null,
    person.skills?.length ? `skills: ${person.skills.join(', ')}` : null,
    person.conditions?.length ? `conditions: ${person.conditions.join(', ')}` : null,
    person.needs?.length ? `needs: ${person.needs.join(', ')}` : null,
    person.notes || null,
  ]
    .filter(Boolean)
    .join(' · ')

/** What each suggested change to the people would do, in words, for the person to accept or reject. */
export function describePeopleChanges(changes: readonly PeopleChange[], people: readonly Person[]): ProposalChange[] {
  return changes.map((change): ProposalChange => {
    if (change.op === 'add') return { label: `Add ${change.person.name}`, detail: describePerson(change.person), payload: change }
    const existing = people.find((person) => person.id === change.id)
    if (!existing) throw new Error(`There is no person with id "${change.id}". Use an id from the list of people.`)
    if (change.op === 'remove') return { label: `Remove ${existing.name}`, detail: describePerson(existing), payload: change }
    return { label: `Change ${existing.name}`, detail: describePerson(change.person as Partial<Person>) || 'no change', payload: change }
  })
}

const listPeople: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'list_people',
      description: 'List the people in the group: name, age, role, skills, health conditions, what they depend on, and what work they can do. Call it before assigning work, sizing food, water or medicine, or answering who should do something.',
      parameters: { type: 'object', properties: {} },
    },
  },
  async run(_rawArgs, { people }) {
    if (!people) return { content: 'The list of people is not available.', activity: 'People are not available', foundMaterial: false }
    const activity = `Checked your people: ${people.length} recorded`
    if (people.length === 0) return { content: JSON.stringify({ people: [], note: 'Nobody is recorded. Ask who is in the group.' }), activity, foundMaterial: false }
    const rows = people.map((person) => ({ id: person.id, name: person.name, age: person.age, role: person.role, work: capacityLabel(person), skills: person.skills, conditions: person.conditions, needs: person.needs, notes: person.notes }))
    // Who is in the group is recorded data, not the model's memory.
    return { content: JSON.stringify({ people: rows, note: 'Give no heavy or risky work to someone on light duties, and none to someone who needs care.' }), activity, foundMaterial: true }
  },
}

const PERSON_KEYS = ['name', 'age', 'role', 'skills', 'conditions', 'needs', 'capacity', 'notes'] as const
const asList = (value: unknown): unknown => (typeof value === 'string' ? value.split(/[,;\n]+/).map((entry) => entry.trim()).filter(Boolean) : value)
/**
 * Tidies a change the way models tend to write it: the person's fields beside "op" instead of
 * inside "person", a list given as one comma-separated string, an age given as text. The result
 * is still checked in full.
 */
export function tidyPeopleChange(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const change = raw as Record<string, unknown>
  const nested = change.person && typeof change.person === 'object' && !Array.isArray(change.person) ? (change.person as Record<string, unknown>) : {}
  const fields: Record<string, unknown> = { ...Object.fromEntries(PERSON_KEYS.filter((key) => key in change).map((key) => [key, change[key]])), ...nested }
  for (const key of ['skills', 'conditions', 'needs'] as const) if (key in fields) fields[key] = asList(fields[key])
  if (typeof fields.age === 'string' && /^\d{1,3}$/.test(fields.age.trim())) fields.age = Number(fields.age)
  for (const key of PERSON_KEYS) if (fields[key] === null && key !== 'age') delete fields[key]
  return change.op === 'remove' ? { op: 'remove', id: change.id } : { op: change.op, ...(change.id !== undefined ? { id: change.id } : {}), person: fields }
}
export const proposePeopleArgs = z.object({ summary: z.string().min(1).max(300), changes: z.array(z.preprocess(tidyPeopleChange, peopleChange)).min(1).max(30) })
const PERSON_PARAMETERS = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    age: { type: 'number' },
    role: { type: 'string' },
    skills: { type: 'array', items: { type: 'string' } },
    conditions: { type: 'array', items: { type: 'string' }, description: 'Illnesses, injuries, allergies.' },
    needs: { type: 'array', items: { type: 'string' }, description: 'What they depend on: medication, glasses, a diet.' },
    capacity: { type: 'string', enum: ['full', 'light', 'care'], description: 'full: any work; light: light duties only; care: needs care.' },
    notes: { type: 'string' },
  },
}
const PEOPLE_CHANGE_ITEMS = { type: 'object', properties: { op: { type: 'string', enum: ['add', 'update', 'remove'] }, id: { type: 'string', description: 'For update and remove: the id of the person.' }, person: PERSON_PARAMETERS }, required: ['op'] }
/** JSON Schema of a set of changes to the people, for asking the model for output in that shape. */
export const PEOPLE_CHANGES_SCHEMA: Record<string, unknown> = { type: 'object', properties: { summary: { type: 'string' }, changes: { type: 'array', items: PEOPLE_CHANGE_ITEMS } }, required: ['summary', 'changes'] }

const proposePeopleChange: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'propose_people_change',
      description: 'Suggest changes to the list of people in the group: someone joining or leaving, or a change in their skills, conditions, needs or what work they can do. Nothing changes until the person accepts. Each change is {op: "add", person: {name, age, role, skills[], conditions[], needs[], capacity ("full", "light" or "care"), notes}}, {op: "update", id, person: {only the fields that change}} or {op: "remove", id}. Ids are given with the list of people.',
      parameters: { type: 'object', properties: { summary: { type: 'string', description: 'One line saying what the changes are.' }, changes: { type: 'array', items: { type: 'object', properties: { op: { type: 'string', enum: ['add', 'update', 'remove'] }, id: { type: 'string', description: 'For update and remove: the id of the person.' }, person: PERSON_PARAMETERS }, required: ['op'] } } }, required: ['summary', 'changes'] },
    },
  },
  async run(rawArgs, { proposals, people }) {
    const args = proposePeopleArgs.parse(rawArgs)
    if (!proposals || !people) return { content: 'The list of people cannot be changed here.', activity: 'People are not available', foundMaterial: false }
    const proposal = proposals.create('people', args.summary, describePeopleChanges(args.changes, people))
    return {
      content: 'Suggested the changes to the person. They are NOT made yet: the person must accept them on screen. Do not say they were made.',
      activity: `Suggested ${args.changes.length} change${args.changes.length === 1 ? '' : 's'} to your people`,
      foundMaterial: false,
      blocks: [{ type: 'proposal', proposal }],
    }
  },
}

const proposePinArgs = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  name: z.string().trim().min(1).max(120),
  note: z.string().max(2000).optional(),
  kind: z.enum(PIN_KINDS).optional(),
})

const proposePin: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'propose_pin',
      description: 'Suggest saving a place as a pin on the person\'s map (a cache, a water source, a hazard, a place they searched). It is only saved if the person accepts. Use coordinates they gave or that find_place returned.',
      parameters: {
        type: 'object',
        properties: {
          lat: { type: 'number' },
          lon: { type: 'number', description: 'West is negative.' },
          name: { type: 'string' },
          note: { type: 'string' },
          kind: { type: 'string', enum: [...PIN_KINDS] },
        },
        required: ['lat', 'lon', 'name'],
      },
    },
  },
  async run(rawArgs, { proposals }) {
    const args = proposePinArgs.parse(rawArgs)
    if (!proposals) return { content: 'Pins cannot be suggested here.', activity: 'Pins are not available', foundMaterial: false }
    const pin = { name: args.name, kind: args.kind ?? 'other', note: args.note ?? '', lat: args.lat, lon: args.lon }
    const proposal = proposals.create('pin', `Save “${args.name}” on your map`, [{ label: `Add pin: ${args.name}`, detail: `${args.lat.toFixed(5)}, ${args.lon.toFixed(5)}${pin.note ? ` · ${pin.note}` : ''}`, payload: pin }])
    return {
      content: 'Suggested the pin to the person. It is NOT saved yet: they must accept it on screen. Do not say it was saved.',
      activity: `Suggested a pin: ${args.name}`,
      foundMaterial: false,
      blocks: [{ type: 'proposal', proposal }],
    }
  },
}

const describePlan = (plan: Plan): { label: string; detail: string; payload: null }[] => {
  const tasks = plan.phases.flatMap((phase) => phase.tasks)
  return [
    { label: `${plan.phases.length} phase${plan.phases.length === 1 ? '' : 's'}, ${tasks.length} task${tasks.length === 1 ? '' : 's'}`, detail: plan.phases.map((phase) => phase.title).join(' → '), payload: null },
    ...(plan.supplies.length > 0 ? [{ label: `${plan.supplies.length} supplies listed`, detail: 'checked against your inventory when you open the plan', payload: null }] : []),
    ...(plan.risks.length > 0 ? [{ label: `${plan.risks.length} risk${plan.risks.length === 1 ? '' : 's'} noted`, detail: '', payload: null }] : []),
  ]
}

const PLAN_PARAMETERS = {
  type: 'object',
  description: 'title; situation {place, lat, lon, date (YYYY-MM-DD), duration_days, people, constraints[]}; objectives[]; phases[{title, tasks[{title, why, minutes, who[] (names of the people in the group who do it), supplies[], hazards[], cite[]}]}] in the order they are done; supplies[{name, quantity, unit, priority, why, substitutes[]}] listing everything needed; risks[{risk, mitigation}]; map {markers[{lat, lon, label}], lines, areas}.',
}

const proposePlan: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'propose_plan',
      description: 'Suggest a plan for a situation the person described: phases of ordered tasks (each with why it matters, a time estimate, the supplies it uses, its hazards and source numbers), the supplies needed, risks, and map markers. Before calling it: check the conditions with get_local_conditions if there are coordinates, look at what is nearby with nearby_features, read the inventory with list_inventory, and search the library for the method. The plan is only saved if the person accepts it.',
      parameters: { type: 'object', properties: { plan: PLAN_PARAMETERS }, required: ['plan'] },
    },
  },
  async run(rawArgs, { plans, proposals, sources, people }) {
    const args = z.object({ plan: planInput }).parse(rawArgs)
    if (!plans || !proposals) return { content: 'Plans are not available here. Give the plan in your answer instead.', activity: 'Plans are not available', foundMaterial: false }
    const plan = planFromInput(args.plan, plans.newId(), new Date(), (ref) => sources.get(ref), (people ?? []).map((person) => person.name))
    const proposal = proposals.create('plan', plan.title, describePlan(plan), { payload: { op: 'save', plan }, planId: plan.id })
    return {
      content: 'Suggested the plan to the person. It is NOT saved yet: they must accept it on screen. In your answer, summarise the plan in a few lines and say it is waiting for them to save; do not repeat every task.',
      activity: `Suggested a plan: ${plan.title}`,
      foundMaterial: false,
      blocks: [{ type: 'proposal', proposal }],
    }
  },
}

const proposePlanUpdate: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'propose_plan_update',
      description: 'Suggest a new version of a saved plan when something has changed. Give the whole revised plan; the person is shown what was added, removed and changed before accepting. Tasks that keep their title keep their done state. Read the current plan with get_plan first.',
      parameters: { type: 'object', properties: { id: { type: 'string', description: 'The id of the saved plan.' }, plan: PLAN_PARAMETERS }, required: ['id', 'plan'] },
    },
  },
  async run(rawArgs, { plans, proposals, sources, people }) {
    const args = z.object({ id: z.string().min(1).max(100), plan: planInput }).parse(rawArgs)
    if (!plans || !proposals) return { content: 'Plans are not available here.', activity: 'Plans are not available', foundMaterial: false }
    const before = await plans.get(args.id)
    const revised = planFromInput(args.plan, before.id, new Date(), (ref) => sources.get(ref) ?? before.sources.find((source) => source.ref === ref), (people ?? []).map((person) => person.name))
    const after: Plan = { ...keepProgress(before, revised), createdAt: before.createdAt }
    const diff = diffPlans(before, after)
    const lines = [
      ...diff.added.map((entry) => ({ label: `Add ${entry}`, detail: '', payload: null })),
      ...diff.removed.map((entry) => ({ label: `Remove ${entry}`, detail: '', payload: null })),
      ...diff.changed.map((entry) => ({ label: `Change ${entry}`, detail: '', payload: null })),
    ]
    if (lines.length === 0) return { content: 'The revised plan is the same as the saved one, so nothing was suggested.', activity: 'No change to the plan', foundMaterial: false }
    const proposal = proposals.create('plan', `Update “${before.title}”`, lines, { payload: { op: 'save', plan: after }, planId: after.id })
    return {
      content: `Suggested ${lines.length} change${lines.length === 1 ? '' : 's'} to the plan. They are NOT applied yet: the person sees what would be added, removed and changed, and must accept. Say that briefly.`,
      activity: `Suggested an update to “${before.title}”`,
      foundMaterial: false,
      blocks: [{ type: 'proposal', proposal }],
    }
  },
}

const getPlan: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_plan',
      description: 'Read a saved plan, with which tasks are done. Use the plan ids listed in your instructions.',
      parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    },
  },
  async run(rawArgs, { plans }) {
    const args = z.object({ id: z.string().min(1).max(100) }).parse(rawArgs)
    if (!plans) return { content: 'Plans are not available here.', activity: 'Plans are not available', foundMaterial: false }
    const plan = await plans.get(args.id)
    const summary = summarise(plan)
    // The person's own saved plan is recorded data, not the model's memory.
    return { content: JSON.stringify({ ...plan, sources: plan.sources.map((source) => ({ ref: source.ref, title: source.title })) }), activity: `Read the plan “${plan.title}” (${summary.done} of ${summary.tasks} tasks done)`, foundMaterial: true }
  },
}

const ROUTE_FILLER_WORDS = new Set(['the', 'a', 'an', 'my', 'our', 'route'])
const formatDegrees = (value: number): string => String(Number(value.toFixed(5)))

/** Saved routes whose name contains the text asked for, or one of its words, ignoring case and filler words. */
export function matchRoutes(routes: readonly Route[], asked: string): Route[] {
  const text = asked.trim().toLowerCase()
  const words = text.split(/\s+/).filter((word) => word !== '' && !ROUTE_FILLER_WORDS.has(word))
  return routes.filter((route) => {
    const name = route.name.toLowerCase()
    return name.includes(text) || words.some((word) => name.includes(word))
  })
}

function describeRoute(route: Route, units: Units): string {
  const legs = legLengthsKm(route.waypoints)
  return [
    `Route "${route.name}"${route.note ? ` (note: ${route.note})` : ''}`,
    `Total ${distance(totalKm(route.waypoints), units)}`,
    ...route.waypoints.map((point, index) => `${index + 1}. ${formatDegrees(point.lat)}, ${formatDegrees(point.lon)}${index > 0 ? `, ${distance(legs[index - 1]!, units)} from waypoint ${index}` : ''}`),
  ].join('\n')
}

const noRouteMessage = (asked: string, routes: readonly Route[]): string =>
  routes.length === 0
    ? `No route matches "${asked}". No routes are saved yet.`
    : `No route matches "${asked}". Saved routes: ${routes.map((route) => route.name).join('; ')}.`

const getRoute: Tool = {
  definition: {
    type: 'function',
    function: {
      name: 'get_route',
      description: 'Look up a route the person saved on the map by its name. Returns its waypoints in order and the length of each leg and in total. Use it when a question mentions a saved route, such as "the north route".',
      parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    },
  },
  async run(rawArgs, { routes, units = 'metric' }) {
    const args = z.object({ name: z.string().min(1).max(120) }).parse(rawArgs)
    if (!routes) return { content: 'Routes are not available here.', activity: 'Routes are not available', foundMaterial: false }
    const saved = await routes.list()
    const found = matchRoutes(saved, args.name)
    // The person's own saved route is recorded data, not the model's memory.
    if (found.length === 0) return { content: noRouteMessage(args.name, saved), activity: `No saved route matches “${args.name}”`, foundMaterial: false }
    return { content: found.map((route) => describeRoute(route, units)).join('\n\n'), activity: `Read the route “${found[0]!.name}”`, foundMaterial: true }
  },
}

/** Images worth showing: on the local library server, and not icon-sized. */
function usableImages(found: readonly ArticleImage[], articleUrl: string, libraryUrl: string) {
  const origin = new URL(libraryUrl).origin
  return found
    .flatMap((image) => {
      try {
        const url = new URL(image.src, articleUrl)
        const tooSmall = [image.width, image.height].some((size) => size !== null && size < MIN_IMAGE_PIXELS)
        return url.origin === origin && !tooSmall ? [{ url: url.href, alt: image.alt, caption: image.caption }] : []
      } catch {
        return []
      }
    })
    .slice(0, MAX_IMAGES_PER_ARTICLE)
}

export const TOOLS: readonly Tool[] = [searchLibrary, readArticle, searchDocuments, readDocument, findPlace, getLocalConditions, nearbyFeaturesTool, locationProfile, objectBreakdown, whatCanIMake, listInventory, proposeInventoryChange, listPeople, proposePeopleChange, proposeNote, proposePin, proposePlan, proposePlanUpdate, getPlan, getRoute]
export const findTool = (name: string): Tool | undefined => TOOLS.find((tool) => tool.definition.function.name === name)
