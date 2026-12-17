import type { RecipeStatus, SalvageBreakdown } from '../salvageTypes'
import type { SourceRef } from '../types'

/** An image from an installed source, never generated and never remote. */
export interface ImageRef {
  /** Address on the local library server. */
  readonly url: string
  readonly alt: string
  readonly caption: string
  /** Number of the source the image comes from. */
  readonly sourceRef: number
}

export interface TextBlock {
  readonly type: 'text'
  readonly markdown: string
}

export interface WarningBlock {
  readonly type: 'warning'
  readonly title: string
  readonly text: string
}

export interface Step {
  readonly title: string
  readonly instruction: string
  readonly warning: string
  readonly time: string
  readonly image: ImageRef | null
  readonly cite: readonly number[]
}

export interface StepsBlock {
  readonly type: 'steps'
  readonly title: string
  readonly steps: readonly Step[]
}

export interface ImageBlock {
  readonly type: 'image'
  readonly image: ImageRef
  readonly caption: string
}

export interface SourcesBlock {
  readonly type: 'sources'
  readonly sources: readonly SourceRef[]
}

export interface MapPoint {
  readonly lat: number
  readonly lon: number
  readonly label: string
}

export interface MapPath {
  /** Latitude, longitude pairs. */
  readonly points: readonly (readonly [number, number])[]
  readonly label: string
}

export interface MapBlock {
  readonly type: 'map'
  readonly title: string
  readonly markers: readonly MapPoint[]
  readonly lines: readonly MapPath[]
  readonly areas: readonly MapPath[]
}

/** One line of a supplies list, with how far the inventory covers it. The cover is worked out by the app. */
export interface SupplyLine {
  /** Explicit allocation for the current list. Older conversations store only possible matches. */
  readonly check?: import('../inventory').Coverage & { readonly review: readonly string[] }
  readonly name: string
  readonly quantity: number | null
  readonly unit: string
  readonly priority: 'critical' | 'important' | 'useful'
  readonly why: string
  readonly substitutes: readonly string[]
  readonly status: 'have' | 'partial' | 'substitute' | 'missing'
  readonly haveQuantity: number | null
  readonly missingQuantity: number | null
  /** Inventory items that count toward this line. */
  readonly matched: readonly string[]
}

export interface SuppliesBlock {
  readonly type: 'supplies'
  readonly title: string
  /** Ranked: what is still to get first, most important first; then what is already covered. */
  readonly lines: readonly SupplyLine[]
}

export interface SearchPlanItem {
  readonly name: string
  /** What it is for. */
  readonly use: string
  readonly priority: 'critical' | 'important' | 'useful'
  /** Inventory category it would be filed under if found. */
  readonly category: string
  readonly shelfLife: string
  readonly hazards: string
}

/** How to search a kind of building: where to look, what is usually there, what it is for, what to take first. */
export interface SearchPlanBlock {
  readonly type: 'search_plan'
  readonly location: string
  /** "reviewed" or "draft" for a catalogue profile; "generated" when the assistant wrote it from the library. */
  readonly origin: 'reviewed' | 'draft' | 'generated'
  readonly hazards: readonly string[]
  readonly sources: readonly string[]
  readonly zones: readonly { readonly name: string; readonly where: string; readonly items: readonly SearchPlanItem[] }[]
}

/** What an object can be broken down into: its parts, what each is good for, the tools needed and the dangers. */
export interface SalvageBlock {
  readonly type: 'salvage'
  readonly breakdown: SalvageBreakdown
}

/** Things that can be made, each marked as possible, possible with a substitute, or missing named inputs. */
export interface RecipesBlock {
  readonly type: 'recipes'
  readonly recipes: readonly RecipeStatus[]
}

/** One change inside a proposal: a line the person can read, and the payload applied if they accept. */
export interface ProposalChange {
  readonly previous?: string
  readonly label: string
  readonly detail: string
  readonly payload: unknown
}

export interface Proposal {
  readonly id: string
  readonly kind: 'inventory' | 'pin' | 'plan' | 'note' | 'people'
  readonly summary: string
  readonly changes: readonly ProposalChange[]
  /**
   * When set, the suggestion is all or nothing: the changes are a description of what accepting
   * does, and they cannot be ticked off one by one.
   */
  readonly atomic?: boolean
  /** For a plan: the id it has, or will have, so it can be opened once saved. */
  readonly planId?: string
  readonly status: 'pending' | 'accepted' | 'rejected'
}

/** Something the assistant suggests changing. It takes effect only if the person accepts it. */
export interface ProposalBlock {
  readonly type: 'proposal'
  readonly proposal: Proposal
}

export type Block = TextBlock | WarningBlock | StepsBlock | ImageBlock | SourcesBlock | MapBlock | SuppliesBlock | ProposalBlock | SearchPlanBlock | SalvageBlock | RecipesBlock

/** The block kinds the model writes itself, as fenced sections of its answer. */
export const MODEL_BLOCK_KINDS = ['steps', 'warning', 'image', 'map', 'supplies', 'search_plan', 'salvage'] as const
export type ModelBlockKind = (typeof MODEL_BLOCK_KINDS)[number]

/** A block still being written by the model. */
export interface PendingBlock {
  readonly type: 'pending'
  readonly kind: ModelBlockKind
}
