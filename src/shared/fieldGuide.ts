import fs from 'node:fs/promises'
import path from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { REGION_IDS, SEASON_IDS, type FieldCard, type FieldGuideTopic, type TopicSource } from './fieldGuideTypes'
import { TOPIC_IDS, TOPIC_LABELS } from './topics'

const frontMatter = z.strictObject({
  title: z.string().trim().min(1).max(120),
  topic: z.enum(TOPIC_IDS),
  regions: z.array(z.enum(['all', ...REGION_IDS])).min(1),
  seasons: z.array(z.enum(['all', ...SEASON_IDS])).min(1),
  // A card always says where its content comes from.
  sources: z.array(z.string().trim().min(1).max(300)).min(1),
  status: z.enum(['draft', 'reviewed']),
})

/** Reads one card: YAML front matter between "---" lines, then the markdown text. */
export function parseCard(id: string, text: string): FieldCard {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!match) throw new Error('The card has no front matter (it must start with a "---" line).')
  const result = frontMatter.safeParse(parse(match[1]!))
  if (!result.success) throw new Error(`Invalid front matter: ${z.prettifyError(result.error)}`)
  const body = match[2]!.trim()
  if (body === '') throw new Error('The card has no text.')
  return { id, ...result.data, body }
}

/** Loads every card under a folder. A card that cannot be read is skipped and reported. */
export async function loadCards(dir: string): Promise<{ cards: FieldCard[]; problems: string[] }> {
  const names = await fs.readdir(dir, { recursive: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [] as string[]
    throw error
  })
  const cards: FieldCard[] = []
  const problems: string[] = []
  for (const name of names.filter((file) => file.endsWith('.md')).sort()) {
    const id = name.slice(0, -3).split(path.sep).join('/')
    try {
      cards.push(parseCard(id, await fs.readFile(path.join(dir, name), 'utf8')))
    } catch (error) {
      problems.push(`${name}: ${(error as Error).message}`)
    }
  }
  return { cards, problems }
}

/** The topic tree of the spec, each topic with its cards and the library sources filed under it. */
export function buildTopicTree(cards: readonly FieldCard[], sources: readonly (TopicSource & { topic: string })[]): FieldGuideTopic[] {
  return TOPIC_IDS.filter((id) => id !== 'general').map((id) => ({
    id,
    label: TOPIC_LABELS[id],
    cards: cards.filter((card) => card.topic === id).sort((a, b) => a.title.localeCompare(b.title)),
    sources: sources.filter((source) => source.topic === id).map(({ title, kind, installed }) => ({ title, kind, installed })),
  }))
}

/** The card as one markdown document for the search index, with its label, so a draft is never quoted as settled. */
export const cardAsDocument = (card: FieldCard): string =>
  [`# Field Guide: ${card.title}${card.status === 'draft' ? ' (unreviewed draft)' : ''}`, card.status === 'draft' ? 'Unreviewed draft Field Guide card. Check its sources before relying on it.' : 'Field Guide card.', card.body, `## Sources\n${card.sources.map((source) => `- ${source}`).join('\n')}`].join('\n\n')
