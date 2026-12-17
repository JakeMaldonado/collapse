/** One part of an object and what it is good for. */
export interface SalvageComponent {
  readonly name: string
  readonly material: string
  readonly quantity: number
  readonly unit: string
  readonly uses: readonly string[]
  readonly tools: readonly string[]
  readonly difficulty: 'easy' | 'moderate' | 'hard'
  readonly hazards: string
  /** Inventory category the part is filed under once removed. */
  readonly category: string
  /** True once the person has taken this part out of the object. */
  readonly removed: boolean
}

/** What an object can be broken down into. */
export interface SalvageBreakdown {
  /** What the person called it, e.g. "RAV4 hybrid". */
  readonly object: string
  /** The catalogue class it was matched to, e.g. "Compact SUV"; empty for a generated breakdown. */
  readonly className: string
  /** "reviewed" or "draft" for a catalogue class; "generated" when the assistant wrote it. */
  readonly origin: 'reviewed' | 'draft' | 'generated'
  readonly hazards: readonly string[]
  /** Notes that apply to this particular version, e.g. a hybrid's high-voltage battery. */
  readonly variantNotes: readonly string[]
  readonly components: readonly SalvageComponent[]
  readonly sources: readonly string[]
}

/** An object the person owns, as kept in the inventory. */
export interface OwnedObject {
  readonly id: string
  readonly name: string
  readonly location: string
  readonly addedAt: string
  /** Names of components already taken out. */
  readonly removed: readonly string[]
  /** For an object with no catalogue class: the breakdown the person accepted. */
  readonly breakdown?: SalvageBreakdown
}

export interface RecipeInputStatus {
  readonly need: string
  readonly status: 'have' | 'substitute' | 'missing'
  /** What satisfies it: an inventory item, or a part still inside an owned object. */
  readonly from: readonly string[]
}

/** A thing that can be made, and whether the person has what it takes. */
export interface RecipeStatus {
  readonly id: string
  readonly name: string
  readonly makes: string
  readonly status: 'possible' | 'possible-with-substitute' | 'missing-inputs'
  readonly inputs: readonly RecipeInputStatus[]
  readonly tools: readonly string[]
  readonly summary: string
  readonly hazards: readonly string[]
  readonly origin: 'reviewed' | 'draft'
}
