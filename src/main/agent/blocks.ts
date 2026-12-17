import { BLOCK_INPUTS, blockJsonSchema, howToInput, type ImageInput, type MapInput, type SalvageInput, type SearchPlanInput, type StepsInput, type SuppliesInput, type WarningInput } from '../../shared/blocks/schema'
import { ITEM_CATEGORIES, type InventoryItem } from '../../shared/inventory'
import { buildSupplies } from './supplies'
import type { Block, ImageRef, ModelBlockKind } from '../../shared/blocks/types'
import type { Chat } from './ollamaClient'
import type { SourceRegistry } from './sources'

/** Numbers the images that read_article found, so the model can ask for one by id and nothing else. */
export interface ImageRegistry {
  add(image: ImageRef): number
  get(id: number): ImageRef | undefined
}

export function createImageRegistry(): ImageRegistry {
  const byUrl = new Map<string, number>()
  const byId = new Map<number, ImageRef>()
  return {
    add(image) {
      const existing = byUrl.get(image.url)
      if (existing) return existing
      const id = byId.size + 1
      byUrl.set(image.url, id)
      byId.set(id, image)
      return id
    },
    get: (id) => byId.get(id),
  }
}

export interface BlockContext {
  readonly images: ImageRegistry
  readonly sources: SourceRegistry
  /** The inventory as it stood when the turn began; supplies lists are checked against it. */
  readonly inventory?: () => readonly InventoryItem[] | null
  readonly today?: () => Date
}

export type BuildResult = { readonly ok: true; readonly block: Block } | { readonly ok: false; readonly error: string }

const parseJson = (raw: string): unknown => JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))

/** Validates what the model wrote for a block and turns it into the block the screen renders. */
export function buildBlock(kind: ModelBlockKind, raw: string, context: BlockContext): BuildResult {
  let data: unknown
  try {
    data = parseJson(raw)
  } catch (error) {
    return { ok: false, error: `not valid JSON (${(error as Error).message})` }
  }
  const parsed = BLOCK_INPUTS[kind].safeParse(data)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: `${issue?.path.join('.') || 'block'}: ${issue?.message ?? 'does not match the schema'}` }
  }
  const knownRefs = (cite: readonly number[] | undefined): number[] => (cite ?? []).filter((ref) => context.sources.get(ref))

  if (kind === 'steps') {
    const input = parsed.data as StepsInput
    return {
      ok: true,
      block: {
        type: 'steps',
        title: input.title ?? '',
        steps: input.steps.map((step) => ({
          title: step.title,
          instruction: step.instruction,
          warning: step.warning ?? '',
          time: step.time ?? '',
          // An image id the tools never issued is dropped: only images from installed sources are shown.
          image: step.image ? (context.images.get(step.image) ?? null) : null,
          cite: knownRefs(step.cite),
        })),
      },
    }
  }
  if (kind === 'warning') {
    const input = parsed.data as WarningInput
    return { ok: true, block: { type: 'warning', title: input.title ?? '', text: input.text } }
  }
  if (kind === 'salvage') {
    const input = parsed.data as SalvageInput
    return {
      ok: true,
      block: {
        type: 'salvage',
        breakdown: {
          object: input.object,
          className: '',
          // Written by the model, not taken from the catalogue: always shown as generated and unverified.
          origin: 'generated',
          hazards: input.hazards ?? [],
          variantNotes: [],
          sources: [],
          components: input.components.map((component) => ({
            name: component.name,
            material: component.material ?? '',
            quantity: component.quantity ?? 1,
            unit: '',
            uses: component.uses,
            tools: component.tools ?? [],
            difficulty: component.difficulty ?? 'moderate',
            hazards: component.hazards ?? '',
            category: (ITEM_CATEGORIES as readonly string[]).includes(component.category ?? '') ? component.category! : 'materials',
            removed: false,
          })),
        },
      },
    }
  }
  if (kind === 'search_plan') {
    const input = parsed.data as SearchPlanInput
    const order = { critical: 0, important: 1, useful: 2 } as const
    return {
      ok: true,
      block: {
        type: 'search_plan',
        location: input.location,
        // Written by the model, not taken from the catalogue: always shown as generated and unverified.
        origin: 'generated',
        hazards: input.hazards ?? [],
        sources: [],
        zones: input.zones.map((zone) => ({
          name: zone.name,
          where: zone.where ?? '',
          items: zone.items
            .map((item) => ({ name: item.name, use: item.use, priority: item.priority ?? ('important' as const), category: (ITEM_CATEGORIES as readonly string[]).includes(item.category ?? '') ? item.category! : 'other', shelfLife: item.shelf_life ?? '', hazards: item.hazards ?? '' }))
            .sort((a, b) => order[a.priority] - order[b.priority]),
        })),
      },
    }
  }
  if (kind === 'supplies') {
    const available = context.inventory?.()
    if (available === null) return { ok: true, block: { type: 'warning', title: 'Supplies unavailable', text: 'Could not check your inventory. Review supplies manually.' } }
    return { ok: true, block: buildSupplies(parsed.data as SuppliesInput, available ?? [], context.today?.() ?? new Date()) }
  }
  if (kind === 'map') {
    const input = parsed.data as MapInput
    const path = (shape: { points: [number, number][]; label?: string | undefined }) => ({ points: shape.points, label: shape.label ?? '' })
    return { ok: true, block: { type: 'map', title: input.title ?? '', markers: input.markers ?? [], lines: (input.lines ?? []).map(path), areas: (input.areas ?? []).map(path) } }
  }
  const input = parsed.data as ImageInput
  const image = context.images.get(input.image)
  if (!image) return { ok: false, error: `there is no image with id ${input.image}; only ids listed by read_article can be shown` }
  return { ok: true, block: { type: 'image', image, caption: input.caption ?? image.caption } }
}

/** Turns a whole how-to answer, given in the fixed shape, into a summary, its warnings and a steps block. */
export function buildHowTo(raw: string, context: BlockContext): Block[] | null {
  let data: unknown
  try {
    data = parseJson(raw)
  } catch {
    return null
  }
  const parsed = howToInput.safeParse(data)
  if (!parsed.success) return null
  const steps = buildBlock('steps', JSON.stringify({ steps: parsed.data.steps }), context)
  if (!steps.ok) return null
  return [
    { type: 'text', markdown: parsed.data.summary },
    ...(parsed.data.warnings ?? []).map((text): Block => ({ type: 'warning', title: '', text })),
    steps.block,
  ]
}

const REPAIR_SYSTEM = 'You fix malformed JSON. Reply with only the corrected JSON object that fits the required schema. Keep the meaning; do not add new facts.'

/** Asks the model once, with output constrained to the block's schema, to correct a block that failed validation. */
export async function repairBlock(
  kind: ModelBlockKind,
  raw: string,
  problem: string,
  context: BlockContext,
  chat: Chat,
  model: string,
  numCtx: number,
  signal: AbortSignal,
): Promise<BuildResult> {
  try {
    const result = await chat(
      {
        model,
        numCtx,
        format: blockJsonSchema(kind),
        messages: [
          { role: 'system', content: REPAIR_SYSTEM },
          { role: 'user', content: `This "${kind}" block is invalid: ${problem}\n\nBlock:\n${raw}` },
        ],
      },
      () => {},
      signal,
    )
    return buildBlock(kind, result.content, context)
  } catch (error) {
    if (signal.aborted) throw error
    return { ok: false, error: (error as Error).message }
  }
}

const SUPPLIES_QUESTION = /\bwhat (am i|are we|do i|do we|should i|should we|would i|else do i)\b[^?]*\b(missing|need|pack|bring|lack|get|gather|acquire|buy|stock)\b|\b(supplies|supply|packing|gear|kit|shopping) list\b|\bwhat to (pack|bring|get|gather|acquire|stock)\b/i
/** True for a question about what to have or get, which is answered with a supplies list. */
export const isSuppliesQuestion = (question: string): boolean => SUPPLIES_QUESTION.test(question)

const PLAN_WORDS = /\b(make|create|write|give me|draw up|come up with|build|need|want)\b[^.?!]{0,40}\bplan\b|\bplan (for|to|how|my|our|this|the)\b/i
const DURATION = /\bfor (a|one|two|three|four|five|six|seven|\d+|several|a few) (night|day|week|month)s?\b|\b(tonight|overnight|this winter|until spring)\b/i
/**
 * True for a message that asks for a plan, or describes a situation to get through: a place given
 * by coordinates together with how long, such as "I'm at 49.8, -86.5 and need a shelter for a week".
 */
export const isPlanRequest = (question: string, hasCoordinates: boolean): boolean => PLAN_WORDS.test(question) || (hasCoordinates && DURATION.test(question))

const SALVAGE_WORDS = /\b(salvage|strip|scavenge|dismantle|take apart|break down|tear down|get out of|extract|harvest|reuse|repurpose)\b|\bwhat (parts? )?can i (get|use|take|pull)\b|\b(spare|useful|usable) parts?\b/i
/** True for a question about what can be taken out of something. */
export const isSalvageQuestion = (question: string): boolean => SALVAGE_WORDS.test(question)
const SALVAGE_REQUEST_WORDS = /\b(salvage|scavenge|dismantle|tear down|repurpose)\b|\bwhat (parts? )?can i (get|take|pull|extract|harvest)\b[^?]*\b(out of|off)\b/i
/** True only for a plain request to break an object down; narrower than isSalvageQuestion, because it makes the model write a breakdown. */
export const isSalvageRequest = (question: string): boolean => SALVAGE_REQUEST_WORDS.test(question)
const MAKE_WORDS = /\bwhat can (i|we) (make|build|construct|put together)\b|\bwhat could (i|we) (make|build)\b/i
const FOOD_WORDS = /\b(dinner|lunch|breakfast|supper|meal|eat|cook|recipe|food)\b/i
/** True for a question about what can be made from what is on hand; a question about a meal is not one. */
export const isMakeQuestion = (question: string): boolean => MAKE_WORDS.test(question) && !FOOD_WORDS.test(question)

const PEOPLE_CHANGE_WORDS = /\b(add|put|record|remove|take)\b[^.?!]*\b(to|on|in|from|off) (our|the|my) (people|group|team|list of people)\b|\b(has|have|just) joined (us|our group|the group)\b|\b(has|have) left (us|our group|the group)\b/i
/** True for a message that says someone has joined or left the group, or asks for the list of people to be changed. */
export const isPeopleChangeRequest = (message: string): boolean => PEOPLE_CHANGE_WORDS.test(message)

const HOW_TO = /\bhow (do|does|can|could|should|would|to)\b|\bsteps? (to|for|of)\b|\bprocedure\b|\binstructions?\b|\bwalk me through\b/i
export const isHowToQuestion = (question: string): boolean => HOW_TO.test(question)

/** The fenced-block syntax, explained to the model. */
export const BLOCK_INSTRUCTIONS = [
  'Answer format:',
  '- Write prose as plain Markdown.',
  '- When the answer is a procedure (the person asked how to do something), put the procedure in a steps block, in the order the steps are performed. A steps block is a fenced section whose first line is ```steps, followed by JSON, then a line with ``` :',
  '```steps',
  '{"title": "Rewarming frostbite", "steps": [{"title": "Get to shelter", "instruction": "Move out of the wind and remove wet clothing.", "warning": "Do not rewarm if the part could freeze again.", "time": "5 min", "cite": [1]}]}',
  '```',
  '  Each step needs "title" and "instruction". Optional: "warning" (a danger for that step), "time", "cite" (source numbers), "image" (an image id that read_article listed).',
  '- For a serious danger that applies to the whole answer, use a warning block: a fenced section starting ```warning containing {"title": "...", "text": "..."}.',
  '- To show a picture from an article, use an image block: a fenced section starting ```image containing {"image": <image id>, "caption": "..."}. Only use image ids that read_article listed. Never invent one.',
  '- To show places on the offline map, use a map block: a fenced section starting ```map containing {"title": "...", "markers": [{"lat": 49.8, "lon": -86.5, "label": "Camp"}]}. It may also have "lines" and "areas", each {"points": [[lat, lon], ...], "label": "..."}. Use coordinates the person gave you or that find_place returned; never guess coordinates.',
  '- When the person asks what to get, pack, or gather, list it in a supplies block: a fenced section starting ```supplies containing {"title": "...", "items": [{"name": "Sleeping bag rated to -30", "quantity": 1, "unit": "", "priority": "critical", "why": "...", "substitutes": ["two lighter sleeping bags"]}]}. "priority" is critical, important or useful. List everything that is needed; the app checks each item against the person\'s inventory and shows what is missing, so do not leave out things they already have and do not say yourself what they have or lack.',
  '- When the person is at, or going to search, a kind of building and get_location_profile has no profile for it, write a search_plan block: a fenced section starting ```search_plan containing {"location": "...", "hazards": ["..."], "zones": [{"name": "...", "where": "...", "items": [{"name": "...", "use": "...", "priority": "critical", "shelf_life": "...", "hazards": "..."}]}]}, built from what the library says. If get_location_profile returned a profile, do not write one: the app shows it.',
  '- When the person asks what can be got out of an object and get_object_breakdown has no entry for it, write a salvage block: a fenced section starting ```salvage containing {"object": "...", "hazards": ["..."], "components": [{"name": "...", "material": "...", "quantity": 1, "uses": ["..."], "tools": ["..."], "difficulty": "easy", "hazards": "..."}]}, built from what the library says. State every danger you know of for each part. If get_object_breakdown returned an entry, do not write one: the app shows it.',
  '- Do not write a list of sources; the app adds it.',
].join('\n')
