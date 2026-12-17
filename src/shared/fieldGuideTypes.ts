export const REGION_IDS = ['bc', 'ab', 'sk', 'mb', 'on', 'qc', 'nb', 'ns', 'pe', 'nl', 'yt', 'nt', 'nu'] as const
export const REGION_LABELS: Record<(typeof REGION_IDS)[number], string> = {
  bc: 'British Columbia', ab: 'Alberta', sk: 'Saskatchewan', mb: 'Manitoba', on: 'Ontario', qc: 'Quebec', nb: 'New Brunswick',
  ns: 'Nova Scotia', pe: 'Prince Edward Island', nl: 'Newfoundland and Labrador', yt: 'Yukon', nt: 'Northwest Territories', nu: 'Nunavut',
}
export const SEASON_IDS = ['winter', 'spring', 'summer', 'fall'] as const

/** One Field Guide card. */
export interface FieldCard {
  /** Path of the card under content/field-guide, without ".md". */
  readonly id: string
  readonly title: string
  readonly topic: string
  /** Province and territory ids, or "all". */
  readonly regions: readonly string[]
  /** Seasons, or "all". */
  readonly seasons: readonly string[]
  readonly sources: readonly string[]
  readonly status: 'draft' | 'reviewed'
  /** The card's text, as markdown. */
  readonly body: string
}

/** A library pack or an added document filed under a topic. */
export interface TopicSource {
  readonly title: string
  readonly kind: 'pack' | 'document'
  readonly installed: boolean
}

export interface FieldGuideTopic {
  readonly id: string
  readonly label: string
  readonly cards: readonly FieldCard[]
  readonly sources: readonly TopicSource[]
}

/** True when a card applies to the chosen region and season; an empty choice means "any". */
export const cardMatches = (card: Pick<FieldCard, 'regions' | 'seasons'>, region: string, season: string): boolean =>
  (region === '' || card.regions.includes('all') || card.regions.includes(region)) && (season === '' || card.seasons.includes('all') || card.seasons.includes(season))

/** A note the person wrote. */
export interface Note {
  readonly id: string
  readonly title: string
  /** The note's text, as markdown, without its title line. */
  readonly body: string
  readonly updatedAt: string
}
