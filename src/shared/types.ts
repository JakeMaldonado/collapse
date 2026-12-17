import type { Waypoint } from './routes'
import type { Block, ModelBlockKind } from './blocks/types'

export const TIERS = ['lean', 'core', 'extended'] as const
export type Tier = (typeof TIERS)[number]

export interface Pack {
  /** Stable id: the Kiwix name, plus "/flavour" when the pack has one. */
  readonly id: string
  readonly kiwix: string
  readonly flavour: string
  readonly sizeGb: number
  readonly topic: string
  readonly tier: Tier
  /** Id of a pack this one supersedes once it is installed. */
  readonly replaces?: string
}

export type PackStatus = 'installed' | 'partial' | 'missing' | 'failed-checksum'

export interface PackReport {
  readonly pack: Pack
  readonly status: PackStatus
  readonly bytesOnDisk: number
  /** The kiwix book id the installed file is served under; set only when the pack is installed. */
  readonly bookId?: string
}

export type HelperState = 'healthy' | 'failed' | 'starting' | 'idle'

export interface HelperReport {
  readonly name: string
  readonly state: HelperState
  readonly detail: string
  /** Exact command that fixes a failed helper, when one exists. */
  readonly fix?: string
}

/** A document the user added, as the Content screen lists it. */
export interface AddedDocument {
  readonly id: string
  readonly file: string
  readonly kind: string
  readonly topic: string
  readonly title: string
  readonly pages: number
  readonly status: 'indexed' | 'words-only' | 'no-text' | 'waiting'
}

export interface ContentReport {
  readonly problem?: string
  readonly documents: readonly AddedDocument[]
  readonly dataDir: string
  readonly installedTier: Tier | null
  readonly packs: readonly PackReport[]
  readonly freeBytes: number | null
  readonly usedBytes: number
}

export interface Book {
  /** The id kiwix-serve serves the book under: its file name without ".zim". */
  readonly id: string
  readonly title: string
  readonly summary: string
  readonly language: string
  readonly articleCount: number
  /** False for packs that ship without a full-text index; those match on titles only. */
  readonly hasFullText: boolean
  readonly topic: string
  /** An installed pack, or a document the user added. */
  readonly kind: 'zim' | 'document'
}

export interface SnippetPart {
  readonly text: string
  readonly match: boolean
}

export interface SearchHit {
  readonly bookId: string
  readonly title: string
  /** Article path inside the book, not URL-encoded. */
  readonly path: string
  readonly snippet: readonly SnippetPart[]
  readonly kind: 'text' | 'title'
  /** Page of an added document the hit is on. */
  readonly page?: number
}

export interface SearchGroup {
  readonly book: Book
  readonly hits: readonly SearchHit[]
  readonly total: number
  readonly timedOut: boolean
}

export interface SearchResponse {
  readonly query: string
  readonly groups: readonly SearchGroup[]
  /** Books that did not answer in time. */
  readonly slowBooks: readonly string[]
  readonly failedBooks?: readonly string[]
  readonly tookMs: number
}

/** A pointer to a place in the library that the reader can open. */
export interface Citation {
  readonly book: string
  readonly path: string
  /** Element id to scroll to, e.g. a section heading. */
  readonly anchor?: string
  /** Text to find and highlight once the page has loaded. */
  readonly highlight?: string
  /** Page to open, for an added document. */
  readonly page?: number
}

export type LibraryResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }

/** A numbered source the assistant was given and may cite as [ref]. */
export interface SourceRef {
  readonly ref: number
  readonly book: string
  readonly bookTitle: string
  readonly topic: string
  readonly path: string
  readonly title: string
  /** The text the assistant actually saw, taken from the tool result. */
  readonly passage: string
  /** An image from the source, when read_article found one. */
  readonly thumbnail?: string
  /** Page number, for a source that is an added document. */
  readonly page?: number
}

export interface Answer {
  /** Local provenance captured at answer time. Absent on cloud and legacy turns. */
  readonly evidence?: {
    readonly checkedAt: string
    readonly current: readonly number[]
    readonly archived: readonly number[]
    readonly missing: readonly number[]
    readonly unavailable: readonly string[]
    readonly failed: readonly string[]
  }
  readonly provider?: 'claude' | 'fallback'
  /** The answer exactly as the model wrote it. */
  readonly text: string
  /** The answer as rendered: prose, steps, warnings, images, and the sources list. */
  readonly blocks: readonly Block[]
  /** The sources the answer cites. */
  readonly sources: readonly SourceRef[]
  /** False when the answer was written without any library search succeeding. */
  readonly grounded: boolean
  /** True when the question was medical and no medical source is cited. */
  readonly medicalUnsourced: boolean
}

/** One question and the answer it got, as saved with a conversation. */
export interface ConversationTurn {
  readonly question: string
  readonly answer: Answer
}

export interface SavedConversation {
  readonly id: string
  readonly title: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly turns: readonly ConversationTurn[]
}

export interface ConversationSummary {
  readonly id: string
  readonly title: string
  readonly updatedAt: string
}

export interface ConversationListing {
  readonly conversations: readonly ConversationSummary[]
  /** Saved conversations that could not be read and so are not listed. */
  readonly skipped: number
}

export type AskEvent =
  | { readonly type: 'activity'; readonly text: string }
  /** More prose for the text block at `index`. */
  | { readonly type: 'text'; readonly index: number; readonly delta: string }
  /** The model has started writing a block at `index`. */
  | { readonly type: 'pending'; readonly index: number; readonly kind: ModelBlockKind }
  /** The finished block at `index`. */
  | { readonly type: 'block'; readonly index: number; readonly block: Block }
  /** Everything streamed so far was a lead-in to a tool call, not the answer. */
  | { readonly type: 'discard' }
  | { readonly type: 'done'; readonly answer: Answer }
  | { readonly type: 'error'; readonly message: string }
  | { readonly type: 'stopped' }

export const PIN_KINDS = ['home', 'cache', 'water', 'hazard', 'searched', 'other'] as const
export type PinKind = (typeof PIN_KINDS)[number]

export interface Pin {
  readonly id: string
  readonly name: string
  readonly kind: PinKind
  readonly note: string
  readonly lat: number
  readonly lon: number
  readonly createdAt: string
}

/** A walking or driving route the person drew on the map: waypoints in order. */
export interface Route {
  readonly id: string
  readonly name: string
  readonly note: string
  readonly waypoints: readonly Waypoint[]
  readonly createdAt: string
}

/** Canada (ca) or the United States (us). */
export type Country = 'ca' | 'us'

export interface PlaceResult {
  readonly name: string
  readonly kind: string
  /** The province or state. */
  readonly province: string
  /** Absent for coordinates typed in by the person. */
  readonly country?: Country
  readonly lat: number
  readonly lon: number
}

/** One map pack as the Map screen sees it. */
export interface MapRegionStatus {
  readonly id: string
  readonly name: string
  /** West, south, east, north. */
  readonly bbox: readonly [number, number, number, number]
  readonly maxzoom: number
  readonly overview: boolean
  readonly installed: boolean
  /** Size on disk when installed, else the expected size, else null. Absent country means Canada. */
  readonly bytes: number | null
  readonly country?: Country
}

export interface MapConfig {
  /** Address of the local server for tiles, fonts and sprites. */
  readonly serverUrl: string
  readonly regions: readonly MapRegionStatus[]
  /** False when place search has no index yet. */
  readonly placeSearch: boolean
  /** Overlays that can be switched on, each with the address of its GeoJSON on the local map server. */
  readonly overlays: readonly { readonly id: 'ecozones' | 'stations'; readonly label: string; readonly url: string }[]
  readonly home: HomeLocation | null
}

export type MapInstallEvent =
  | { readonly type: 'progress'; readonly regionId: string; readonly line: string }
  | { readonly type: 'done'; readonly regionId: string }
  | { readonly type: 'failed'; readonly regionId: string; readonly message: string }

/** Where the person is based. Advice is adapted to this place unless a question names another. */
/** This computer's name for shared plans, and the folder they are kept in (null until one is chosen). */
export interface SyncSettings {
  readonly deviceName: string
  readonly sharedPlansFolder: string | null
}

export interface HomeLocation {
  readonly name: string
  readonly lat: number
  readonly lon: number
  /** Nearest climate station, worked out when the home was set. */
  readonly station: string | null
  readonly ecozone: string | null
}
