import { blockJsonSchema, howToJsonSchema } from '../../shared/blocks/schema'
import { findCoordinates } from '../../shared/coordinates'
import type { Coverage } from '../../shared/coverage'
import { planInput, planJsonSchema } from '../../shared/planSchema'
import { planFromInput } from '../plans'
import { peopleForModel, type Person } from '../../shared/people'
import type { Block, ModelBlockKind, SalvageBlock } from '../../shared/blocks/types'
import type { InventoryItem } from '../../shared/inventory'
import type { Answer, AskEvent, SourceRef } from '../../shared/types'
import type { Units } from '../../shared/units'
import { findLocationProfile, searchPlanFromProfile } from '../../shared/locations'
import { breakdownFor, findObjectClasses, whatCanBeMade } from '../../shared/salvage'
import type { DocumentLibrary } from '../docs/docLibrary'
import { EMPTY_LIBRARY, type Library } from '../library'
import { buildBlock, buildHowTo, createImageRegistry, isHowToQuestion, isMakeQuestion, isPeopleChangeRequest, isPlanRequest, isSalvageQuestion, isSalvageRequest, isSuppliesQuestion, repairBlock, type BlockContext } from './blocks'
import { createBlockStream } from './blockStream'
import { assessCitations, readContext, usableCondition } from './evidence'
import type { PlanSummary } from '../../shared/plan'
import { isToolsUnsupported, type Chat, type ChatMessage, type ChatResult, type ToolCall } from './ollamaClient'
import { systemPrompt } from './prompt'
import { jsonToolInstructions, mightBeJsonToolCall, parseJsonToolCall, toolCallMessage, toolResultMessage, type ToolProtocol } from './protocol'
import { citedRefs, createSourceRegistry } from './sources'
import { describePeopleChanges, findTool, PEOPLE_CHANGES_SCHEMA, proposePeopleArgs, TOOLS, type ToolContext } from './tools'

export const DEFAULT_NUM_CTX = 16_384
const MAX_TOOL_ROUNDS = 6
/** Rough, deliberately pessimistic size of a token. */
const CHARS_PER_TOKEN = 3
const ANSWER_RESERVE_TOKENS = 1_500
/** No single tool result may take more than this share of the context. */
const MAX_RESULT_SHARE = 0.4
/** Earlier turns may use at most this share of the context; the oldest are dropped beyond it. */
const HISTORY_SHARE = 0.4
const STOPPED_NOTE = '(This answer was stopped before it was finished.)'
const ANSWER_NOW = 'You have used all your tool calls. Write your answer now, in plain text, from what you have. Do not call a tool.'
/** A numbered or bulleted list, which is what a procedure written as prose looks like. */
const LIST_LIKE = /^\s*(?:\d+[.)]|[-*•])\s+\S/m
const OMITTED = '(Earlier tool result omitted to save space. Its sources keep their numbers; call the tool again if you need the text.)'
const SUPPLIES_REQUEST =
  'Now list everything that is needed for what the person asked about, as "items": each with "name", and where it helps "quantity", "unit", "priority" (critical, important or useful), "why" (one short sentence) and "substitutes". List every needed thing, including things the person may already have: the app checks the list against their supplies. Reply with JSON only.'
const SALVAGE_REQUEST =
  'Now break the object the person asked about into the parts that can be taken out of it, as JSON: "object" (what it is), "hazards" (every danger of taking it apart), and "components", each with "name", "material", "quantity", "uses" (what it can be used for), "tools" (needed to remove it), "difficulty" (easy, moderate or hard) and "hazards" (its own dangers). Use what the library said where you looked it up. Reply with JSON only.'
const PEOPLE_REQUEST =
  'Now give the change to the list of people that the person just described, as JSON: "summary" (one line) and "changes". To add someone: {"op": "add", "person": {"name", "age", "role", "skills", "conditions", "needs", "capacity", "notes"}}, with only what the person told you; capacity is "full", "light" (light duties only) or "care" (needs care). To change or remove someone already listed, use {"op": "update", "id", "person": {only what changes}} or {"op": "remove", "id"} with their id from your instructions. Reply with JSON only.'
const PLAN_REQUEST =
  'Now write the plan for the situation the person described, as JSON: a title; the situation (place, lat, lon, date as YYYY-MM-DD, duration_days, people, constraints); objectives; phases in the order they are done, each with tasks that have a title, why it matters, minutes, the supplies it uses, its hazards, and cite (source numbers); supplies listing everything needed with quantity, unit, priority and why; risks with a mitigation; and map markers for places that matter. Use the conditions, the nearby features and the inventory you were given: the cold, the daylight, the water and wood nearby, and what the person already has. Reply with JSON only.'
const HOW_TO_REQUEST =
  'Now restate your answer in a fixed shape: "summary" (one or two sentences), "warnings" (dangers that apply to the whole procedure, if any), and "steps" (the procedure, in the order the steps are performed; put a danger that belongs to one step in that step\'s "warning"). Use only what you already said, and keep the source numbers in "cite". Reply with JSON only.'

export interface AgentOptions {
  readonly citationAllowed?: (book: string) => boolean
  readonly chat: Chat
  readonly library: Library | null
  /** Documents the user added, when the index is open. */
  readonly documents?: DocumentLibrary | null
  /** Offline place-name search, when its index is installed. */
  readonly places?: ToolContext['places']
  readonly conditions?: ToolContext['conditions']
  /** Read at the start of each turn, so a home set mid-conversation is picked up. */
  readonly home?: () => ToolContext['home']
  readonly nearby?: ToolContext['nearby']
  readonly locations?: ToolContext['locations']
  readonly salvage?: ToolContext['salvage']
  /** The people in the group; null when the list is not available. */
  readonly people?: (() => Promise<Person[]>) | null
  readonly inventory?: ToolContext['inventory']
  readonly proposals?: ToolContext['proposals']
  readonly readPlanList?: () => Promise<PlanSummary[]>
  readonly plans?: (NonNullable<ToolContext['plans']> & { list(): Promise<{ id: string; title: string; tasks: number; done: number }[]> }) | null
  /** Routes saved on the map, which the assistant can look up by name. */
  readonly routes?: ToolContext['routes']
  /** The place the assistant is told it covers, read at the start of each turn so an installed US state is picked up. */
  readonly coverage?: () => Promise<Coverage>
  /** The units the person chose, read at the start of each question. */
  readonly units?: () => Promise<Units>
  readonly model: string
  readonly numCtx?: number
  readonly now?: () => Date
  readonly protocol?: ToolProtocol
  readonly fetchImpl?: typeof fetch
}

/** What a conversation remembers between questions: its earlier turns for the model, and its numbered sources. */
export interface ConversationSnapshot {
  pastTurns: ChatMessage[][]
  sources: SourceRef[]
}

export interface Conversation {
  send(question: string, emit: (event: AskEvent) => void, signal: AbortSignal): Promise<Answer>
  /** Which way tools are being called; switches to "json" if the model has no native tool support. */
  readonly protocol: () => ToolProtocol
  rememberOnline(question: string, answer: string): void
  snapshot(): ConversationSnapshot
}

/** One piece of the answer as it was streamed: prose, or a block the model wrote. */
type Part =
  | { readonly kind: 'text'; markdown: string }
  | { readonly kind: 'block'; readonly blockKind: ModelBlockKind; readonly raw: string; block: Block | null; error: string }

const definitions = TOOLS.map((tool) => tool.definition)
const size = (messages: readonly ChatMessage[]): number => messages.reduce((sum, message) => sum + message.content.length, 0)

export function createConversation(options: AgentOptions, restored?: ConversationSnapshot): Conversation {
  const { chat, library, documents = null, places = null, conditions = null, home = () => null, nearby = null, locations = null, salvage = null, people = null, inventory = null, proposals = null, plans = null, routes = null, coverage = async () => ({ name: 'Canada', us: false }), units: readUnits = async () => 'metric', model, numCtx = DEFAULT_NUM_CTX, now = () => new Date(), fetchImpl } = options
  const sources = createSourceRegistry(restored?.sources, options.citationAllowed)
  const images = createImageRegistry()
  /** The inventory as read at the start of the current turn. */
  let stock: readonly InventoryItem[] | null = []
  let unavailable: readonly string[] = []
  const warn = (label: string) => { unavailable = [...new Set([...unavailable, label])] }
  let group: readonly Person[] = []
  /** The units read at the start of the current question. */
  let unitsNow: Units = 'metric'
  /** Added to a request for a plan or a supplies list, so that it is made for the people there are. */
  const forGroup = (): string =>
    group.length === 0 ? '' : ` There are ${group.length} people in the group (listed in your instructions): size every quantity for ${group.length} people and include what each of them depends on. In a plan, give each task a "who" list with the names of the people who do it, only if the user explicitly specified assignments. Otherwise leave who empty. Do not calculate doses.`
  const blockContext: BlockContext = { sources, images, inventory: () => stock, today: now }
  // Tools are offered when there is anything to search: installed packs, added documents, or both.
  const hasTools = [library, documents, places, conditions, nearby, locations, salvage, people, inventory, plans, routes].some((source) => source !== null)
  let protocol: ToolProtocol = options.protocol ?? 'native'
  /** Each remembered turn is kept whole, so the oldest can be dropped as a unit. */
  let pastTurns: ChatMessage[][] = restored?.pastTurns ?? []
  let history: ChatMessage[] = pastTurns.flat()

  /** The people with their ids, which the model needs to suggest a change to one of them. */
  const rosterWithIds = (): string => group.map((person) => `${peopleForModel([person])} [id: ${person.id}]`).join('\n')
  const system = async (): Promise<ChatMessage> => {
    const installed = await readContext(library && (() => library.listBooks()), 'Library', warn)
    const docs = await readContext(documents && (async () => documents.books()), 'Documents', warn)
    const books = [...(installed ?? []), ...(docs ?? [])]
    const where = home()
    // The person's home conditions are put in front of the model for every question.
    const local = where && conditions ? `${where.name}\n${conditions(where.lat, where.lon, now(), unitsNow)}` : where ? `${where.name} (${where.lat.toFixed(4)}, ${where.lon.toFixed(4)})` : null
    const saved = await readContext(options.readPlanList ?? (plans && (() => plans.list())), 'Plans', warn)
    const availablePeople = people && !unavailable.includes('People')
    const prompt = systemPrompt(books, now(), local, inventory && stock ? stock.length : null, saved, availablePeople ? rosterWithIds() : null, routes !== null, (await coverage()).name, unitsNow)
    const base = unavailable.length === 0 ? prompt : prompt + `\nUnavailable records: ${unavailable.join(', ')}. Do not infer quantities, availability, assignments or needs. Ask the user to verify offline.`
    return { role: 'system', content: protocol === 'json' && hasTools ? `${base}\n\n${jsonToolInstructions(definitions)}` : base }
  }

  /** Runs one model reply, streaming its prose and blocks out as they form. */
  const callModel = async (messages: readonly ChatMessage[], useTools: boolean, emit: (event: AskEvent) => void, signal: AbortSignal) => {
    const parts = new Map<number, Part>()
    const stream = createBlockStream((event) => {
      if (event.type === 'text') {
        const part = parts.get(event.index)
        if (part?.kind === 'text') part.markdown += event.delta
        else parts.set(event.index, { kind: 'text', markdown: event.delta })
        emit({ type: 'text', index: event.index, delta: event.delta })
      } else if (event.type === 'open') {
        emit({ type: 'pending', index: event.index, kind: event.kind })
      } else {
        // A block is validated, and shown, the moment its fence closes.
        const built = buildBlock(event.kind, event.raw, blockContext)
        parts.set(event.index, { kind: 'block', blockKind: event.kind, raw: event.raw, block: built.ok ? built.block : null, error: built.ok ? '' : built.error })
        if (built.ok) emit({ type: 'block', index: event.index, block: built.block })
      }
    })

    let held = ''
    let passing = !(protocol === 'json' && useTools)
    const onDelta = (text: string): void => {
      // In JSON mode a reply may be a tool call written as text; hold it back until that is ruled out.
      if (!passing) {
        held += text
        if (mightBeJsonToolCall(held)) return
        passing = true
        text = held
        held = ''
      }
      stream.feed(text)
    }
    const raw = await chat({ model, messages, numCtx, ...(useTools && protocol === 'native' ? { tools: definitions } : {}) }, onDelta, signal)
    let result: ChatResult = raw
    if (protocol === 'json' && useTools) {
      const call = parseJsonToolCall(raw.content)
      if (call) result = { content: '', toolCalls: [call] }
      else if (held !== '') stream.feed(held)
    }
    stream.end()
    return { result, parts: [...parts.entries()].sort(([a], [b]) => a - b) }
  }

  const runTool = async (call: ToolCall, context: ToolContext, emit: (event: AskEvent) => void) => {
    const name = call.function.name
    const tool = findTool(name)
    if (!tool) return { content: `There is no tool named "${name}". The tools are: ${definitions.map((d) => d.function.name).join(', ')}.`, foundMaterial: false }
    try {
      const outcome = await tool.run(call.function.arguments, context)
      emit({ type: 'activity', text: outcome.activity })
      return outcome
    } catch (error) {
      // The model gets the problem as a result so it can correct itself.
      return { content: `The call failed: ${(error as Error).message}`, foundMaterial: false }
    }
  }

  /** Blocks that failed validation get one repair attempt, then fall back to plain text. */
  const settleBlocks = async (parts: [number, Part][], emit: (event: AskEvent) => void, signal: AbortSignal): Promise<[number, Block][]> => {
    const settled: [number, Block][] = []
    for (const [index, part] of parts) {
      if (part.kind === 'text') {
        if (part.markdown.trim() !== '') settled.push([index, { type: 'text', markdown: part.markdown.trim() }])
        continue
      }
      let block = part.block
      if (!block) {
        const repaired = await repairBlock(part.blockKind, part.raw, part.error, blockContext, chat, model, numCtx, signal)
        block = repaired.ok ? repaired.block : { type: 'text', markdown: part.raw }
        emit({ type: 'block', index, block })
      }
      settled.push([index, block])
    }
    return settled
  }

  /** For a question about what to have or get that was answered without a supplies list, asks once for the list in a fixed shape. */
  const suppliesFor = async (messages: readonly ChatMessage[], signal: AbortSignal): Promise<Block | null> => {
    try {
      const reply = await chat({ model, numCtx, format: blockJsonSchema('supplies'), messages: [...messages, { role: 'user', content: SUPPLIES_REQUEST + forGroup() }] }, () => {}, signal)
      const built = buildBlock('supplies', reply.content, blockContext)
      return built.ok ? built.block : null
    } catch (error) {
      if (signal.aborted) throw error
      return null
    }
  }

  /** For an object the catalogue does not know, answered without a breakdown: asks once for one in a fixed shape. It is shown as generated and unverified. */
  const salvageFor = async (messages: readonly ChatMessage[], signal: AbortSignal): Promise<Block | null> => {
    try {
      const reply = await chat({ model, numCtx, format: blockJsonSchema('salvage'), messages: [...messages, { role: 'user', content: SALVAGE_REQUEST }] }, () => {}, signal)
      const built = buildBlock('salvage', reply.content, blockContext)
      return built.ok ? built.block : null
    } catch (error) {
      if (signal.aborted) throw error
      return null
    }
  }

  /** For a message saying who joined or left that the model answered without suggesting the change: asks once for it in a fixed shape and proposes it. */
  const peopleChangeFor = async (messages: readonly ChatMessage[], signal: AbortSignal): Promise<Block | null> => {
    if (!proposals) return null
    try {
      const reply = await chat({ model, numCtx, format: PEOPLE_CHANGES_SCHEMA, messages: [...messages, { role: 'user', content: PEOPLE_REQUEST }] }, () => {}, signal)
      const parsed = proposePeopleArgs.safeParse(JSON.parse(reply.content))
      if (!parsed.success) return null
      return { type: 'proposal', proposal: proposals.create('people', parsed.data.summary, describePeopleChanges(parsed.data.changes, group)) }
    } catch (error) {
      if (signal.aborted) throw error
      return null
    }
  }

  /** For a request for a plan that the model answered without proposing one: asks once for the plan in a fixed shape and proposes it. */
  const planFor = async (messages: readonly ChatMessage[], signal: AbortSignal): Promise<Block | null> => {
    if (!plans || !proposals) return null
    try {
      const reply = await chat({ model, numCtx, format: planJsonSchema(group.length > 0), messages: [...messages, { role: 'user', content: PLAN_REQUEST + forGroup() }] }, () => {}, signal)
      const parsed = planInput.safeParse(JSON.parse(reply.content))
      if (!parsed.success) return null
      const plan = planFromInput(parsed.data, plans.newId(), now(), (ref) => sources.get(ref), group.map((person) => person.name))
      const tasks = plan.phases.flatMap((phase) => phase.tasks)
      const proposal = proposals.create('plan', plan.title, [{ label: `${plan.phases.length} phase${plan.phases.length === 1 ? '' : 's'}, ${tasks.length} task${tasks.length === 1 ? '' : 's'}`, detail: plan.phases.map((phase) => phase.title).join(' → '), payload: null }], { payload: { op: 'save', plan }, planId: plan.id })
      return { type: 'proposal', proposal }
    } catch (error) {
      if (signal.aborted) throw error
      return null
    }
  }

  /** For a how-to question answered as prose, asks once for the same answer in a fixed shape with ordered steps. */
  const restructureHowTo = async (messages: readonly ChatMessage[], signal: AbortSignal): Promise<Block[] | null> => {
    try {
      const reply = await chat({ model, numCtx, format: howToJsonSchema(), messages: [...messages, { role: 'user', content: HOW_TO_REQUEST }] }, () => {}, signal)
      return buildHowTo(reply.content, blockContext)
    } catch (error) {
      if (signal.aborted) throw error
      return null
    }
  }

  const send = async (question: string, emit: (event: AskEvent) => void, signal: AbortSignal): Promise<Answer> => {
    sources.beginTurn()
    unavailable = []
    stock = inventory ? await readContext(inventory, 'Supplies', warn) : []
    group = await readContext(people, 'People', warn) ?? []
    unitsNow = await readUnits().catch(() => 'metric' as const)
    const toolBlocks: Block[] = []
    const turn: ChatMessage[] = [{ role: 'user', content: question }]
    // Coordinates in the message are looked up by the app straight away, so the answer and any plan
    // rest on that spot's climate, daylight and surroundings whether or not the model thinks to ask.
    const position = findCoordinates(question, { us: (await coverage()).us })
    let lookedUp = false
    if (position) {
      const facts: string[] = []
      const local = conditions?.(position.lat, position.lon, now(), unitsNow)
      if (conditions && !usableCondition(local ?? '')) warn('Conditions')
      if (local && usableCondition(local)) {
        facts.push(local)
        emit({ type: 'activity', text: `Checked conditions at ${position.lat.toFixed(2)}, ${position.lon.toFixed(2)} for ${now().toISOString().slice(0, 10)}` })
      }
      const around = await readContext(nearby && (() => nearby(position.lat, position.lon, 3, undefined, unitsNow)), 'Nearby places', warn)
      if (around) {
        facts.push(around)
        emit({ type: 'activity', text: `Looked at the map within 3 km of ${position.lat.toFixed(2)}, ${position.lon.toFixed(2)}` })
      }
      if (facts.length > 0) {
        lookedUp = true
        turn.push({ role: 'user', content: `The app looked these up for the coordinates in the message above. Use them.\n\n${facts.join('\n\n')}` })
      }
    }
    const budgetChars = (numCtx - ANSWER_RESERVE_TOKENS) * CHARS_PER_TOKEN
    let systemMessage = await system()
    const householdOK = stock !== null && !unavailable.includes('People') && !unavailable.includes('Plans')
    if (unavailable.length) emit({ type: 'activity', text: `Could not read ${unavailable.join(', ')}. Check these records manually.` })
    const messages = (): ChatMessage[] => [systemMessage, ...history, ...turn]
    const toolResults = new Set<ChatMessage>()
    const context: ToolContext | null = hasTools
      ? {
          library: library ?? EMPTY_LIBRARY,
          signal,
          documents,
          places,
          conditions,
          home: home(),
          nearby,
          locations,
          salvage,
          people: people && !unavailable.includes('People') ? group : null,
          inventory: stock ? inventory : null,
          proposals,
          plans: householdOK ? plans : null,
          routes,
          units: unitsNow,
          sources,
          images,
          remainingChars: () => Math.max(0, Math.min(budgetChars - size(messages()), Math.floor(numCtx * CHARS_PER_TOKEN * MAX_RESULT_SHARE))),
          ...(fetchImpl ? { fetchImpl } : {}),
        }
      : null

    let attemptedWrite = false
    let grounded = lookedUp
    let answerText = ''
    let finalParts: [number, Part][] = []
    let committed = false
    /** Remembers this turn for the ones that follow, without the bulky tool output. */
    const commit = (): void => {
      if (committed) return
      committed = true
      pastTurns = [...pastTurns, turn.map((message) => (toolResults.has(message) ? { ...message, content: OMITTED } : message))]
      // The oldest turns are forgotten once the history outgrows its share of the context.
      while (pastTurns.length > 1 && size(pastTurns.flat()) > budgetChars * HISTORY_SHARE) pastTurns = pastTurns.slice(1)
      history = pastTurns.flat()
    }
    try {
    for (let round = 0; ; round += 1) {
      const useTools = context !== null && round < MAX_TOOL_ROUNDS
      // Out of tool rounds: say so, or a model using the JSON protocol may answer with one more call.
      if (context !== null && round === MAX_TOOL_ROUNDS) turn.push({ role: 'user', content: ANSWER_NOW })
      let reply: Awaited<ReturnType<typeof callModel>>
      try {
        reply = await callModel(messages(), useTools, emit, signal)
      } catch (error) {
        if (!isToolsUnsupported(error) || protocol === 'json') throw error
        // This model cannot take a tools list: fall back to asking for tool calls as JSON.
        protocol = 'json'
        systemMessage = await system()
        emit({ type: 'discard' })
        reply = await callModel(messages(), useTools, emit, signal)
      }
      const { result } = reply
      if (result.toolCalls.length === 0 || !context) {
        answerText = result.content.trim()
        finalParts = reply.parts
        turn.push({ role: 'assistant', content: answerText })
        break
      }
      emit({ type: 'discard' })
      // The JSON protocol carries one call per reply.
      const calls = protocol === 'json' ? result.toolCalls.slice(0, 1) : result.toolCalls
      turn.push(toolCallMessage(protocol, result.content, calls))
      for (const call of calls) {
        if (call.function.name.startsWith('propose_')) attemptedWrite = true
        const outcome = await runTool(call, context, emit)
        grounded = grounded || outcome.foundMaterial
        if ('blocks' in outcome && outcome.blocks) toolBlocks.push(...outcome.blocks)
        const resultMessage = toolResultMessage(protocol, call.function.name, outcome.content)
        toolResults.add(resultMessage)
        turn.push(resultMessage)
      }
    }
    } catch (error) {
      // A stopped or failed turn is still remembered, so a follow-up question makes sense.
      turn.push({ role: 'assistant', content: STOPPED_NOTE })
      commit()
      throw error
    }
    // The answer is on screen from here on, so it is remembered even if what follows is stopped.
    commit()

    if (!finalParts.length && answerText) finalParts = [[0, { kind: 'text', markdown: answerText }]]
    let settled = await settleBlocks(finalParts, emit, signal)
    let nextIndex = (settled.at(-1)?.[0] ?? -1) + 1
    const append = (block: Block): void => {
      settled.push([nextIndex, block])
      emit({ type: 'block', index: nextIndex, block })
      nextIndex += 1
    }
    // Only an answer that came from the library, reads like a procedure and has no blocks of its own
    // is restated; a refusal or an explanation is left as it was written.
    const proseOnly = settled.every(([, block]) => block.type === 'text')
    if (isHowToQuestion(question) && grounded && proseOnly && LIST_LIKE.test(answerText)) {
      const restructured = await restructureHowTo(messages(), signal)
      if (restructured) {
        // The ordered version replaces the prose, so the procedure is not shown twice.
        emit({ type: 'discard' })
        settled = []
        nextIndex = 0
        restructured.forEach(append)
      }
    }

    // "What am I missing?" is always answered with a list the app has checked against the inventory.
    if (inventory && stock && isSuppliesQuestion(question) && answerText !== '' && !settled.some(([, block]) => block.type === 'supplies')) {
      const supplies = await suppliesFor(messages(), signal)
      if (supplies) append(supplies)
    }

    // A request for a plan always ends with one to accept, built on the looked-up conditions and the inventory.
    // This holds even when the model's own answer came back empty.
    if (householdOK && plans && proposals && isPlanRequest(question, position !== null) && !toolBlocks.some((block) => block.type === 'proposal' && block.proposal.kind === 'plan')) {
      const proposed = await planFor(messages(), signal)
      if (proposed) toolBlocks.push(proposed)
    }

    // Someone joining or leaving always ends with a change to accept: the model saying "added" changes nothing.
    if (!unavailable.includes('People') && people && proposals && isPeopleChangeRequest(question) && !toolBlocks.some((block) => block.type === 'proposal' && block.proposal.kind === 'people')) {
      const suggested = await peopleChangeFor(messages(), signal)
      if (suggested) toolBlocks.push(suggested)
    }

    // A place the catalogue knows always gets its search plan, whether or not the model asked for it.
    const profile = locations ? findLocationProfile(locations, question) : null
    const shown = [...toolBlocks, ...settled.map(([, block]) => block)]
    if (profile && !shown.some((block) => block.type === 'search_plan')) toolBlocks.push(searchPlanFromProfile(profile))

    // Objects the catalogue knows, named in a question about what can be got out of them, always get their breakdown.
    if (salvage && isSalvageQuestion(question)) {
      const named = findObjectClasses(salvage.classes, question)
      // The breakdown the question implies replaces a thinner one the model looked up (a hybrid asked for as "RAV4"
      // would otherwise lose its high-voltage warning), and an object looked up twice is shown once.
      for (const match of named) {
        const wanted = breakdownFor(match.entry, match.named)
        const shownInAnswer = settled.some(([, block]) => block.type === 'salvage' && block.breakdown.className === match.entry.name)
        const looked = toolBlocks.filter((block): block is SalvageBlock => block.type === 'salvage' && block.breakdown.className === match.entry.name)
        const best = [...looked].sort((a, b) => b.breakdown.variantNotes.length - a.breakdown.variantNotes.length)[0]
        const keep = best && best.breakdown.variantNotes.length >= wanted.variantNotes.length ? best : shownInAnswer ? null : ({ type: 'salvage', breakdown: wanted } as const)
        for (const block of looked) if (block !== keep) toolBlocks.splice(toolBlocks.indexOf(block), 1)
        if (keep && !looked.includes(keep as SalvageBlock)) toolBlocks.push(keep)
      }
      const already = new Set([...toolBlocks, ...settled.map(([, block]) => block)].flatMap((block) => (block.type === 'salvage' ? [block.breakdown.className] : [])))
      // An object the catalogue does not know still gets a breakdown, written by the model and labelled as such.
      if (named.length === 0 && already.size === 0 && answerText !== '' && !profile && isSalvageRequest(question)) {
        const generated = await salvageFor(messages(), signal)
        if (generated) toolBlocks.push(generated)
      }
    }
    // "What can I make?" always gets the list the app worked out from the inventory and the owned objects.
    if (stock && salvage && inventory && isMakeQuestion(question) && ![...toolBlocks, ...settled.map(([, block]) => block)].some((block) => block.type === 'recipes')) {
      const owned = await readContext(() => salvage.owned(), 'Equipment', warn)
      const recipes = owned ? whatCanBeMade(salvage.recipes, stock, owned, salvage.classes, now()) : []
      if (recipes.length > 0) toolBlocks.push({ type: 'recipes', recipes })
    }

    // Suggestions made through tools are shown after the answer's own blocks.
    toolBlocks.forEach(append)

    const blocksSoFar = settled.map(([, block]) => block)
    const blockRefs = blocksSoFar.flatMap((block) =>
      block.type === 'steps' ? block.steps.flatMap((step) => [...step.cite, ...citedRefs(step.instruction)]) : block.type === 'text' ? citedRefs(block.markdown) : [],
    )
    const { cited, current, archived, missing, medicalUnsourced, canUseLookup } = assessCitations(question, blockRefs, sources)
    const proposalsShown = blocksSoFar.flatMap(block => block.type === 'proposal' ? [block.proposal.kind] : [])
    const changeClaim = /\b(?:i(?:'ve| have)?|plan|record|note|inventory|roster|list|pin) (?:was |has been )?(?:saved|updated|recorded|added|deleted|removed)\b/i.test(answerText)
    const failed = [
      ...(isPlanRequest(question, position !== null) && !proposalsShown.includes('plan') ? ['plan'] : []),
      ...(isPeopleChangeRequest(question) && !proposalsShown.includes('people') ? ['people'] : []),
    ]
    if ((attemptedWrite || changeClaim) && !failed.length && !proposalsShown.length) failed.push('other')
    // The sources list is built by the app from what the tools returned, never written by the model.
    if (cited.length > 0) append({ type: 'sources', sources: cited })

    const answer: Answer = {
      text: answerText,
      blocks: settled.map(([, block]) => block),
      sources: cited,
      grounded: grounded && canUseLookup,
      medicalUnsourced,
      evidence: { checkedAt: now().toISOString(), current, archived, missing, unavailable, failed },
    }
    emit({ type: 'done', answer })
    return answer
  }

  function rememberOnline(question: string, answer: string): void {
    const budget = Math.floor(Math.max(0, numCtx - ANSWER_RESERVE_TOKENS) * CHARS_PER_TOKEN * HISTORY_SHARE)
    const prompt = question.slice(0, Math.floor(budget / 2))
    const pair: ChatMessage[] = [
      { role: 'user', content: prompt },
      { role: 'assistant', content: answer.slice(0, budget - prompt.length) },
    ]
    pastTurns = [...pastTurns, pair]
    while (pastTurns.length > 1 && size(pastTurns.flat()) > budget) pastTurns = pastTurns.slice(1)
    history = pastTurns.flat()
  }

  return { send, rememberOnline, protocol: () => protocol, snapshot: () => ({ pastTurns, sources: sources.all() }) }
}
