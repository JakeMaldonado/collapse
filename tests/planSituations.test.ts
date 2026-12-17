import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import { isPlanRequest } from '../src/main/agent/blocks'
import type { Chat, ChatRequest, ToolCall } from '../src/main/agent/ollamaClient'
import { createInventoryStore } from '../src/main/inventory'
import { describeNearby, type NearbyResult } from '../src/main/map/nearby'
import { createPlanStore, type PlanStore } from '../src/main/plans'
import { createProposalBook } from '../src/main/proposals'
import type { Block } from '../src/shared/blocks/types'
import { findCoordinates } from '../src/shared/coordinates'
import type { Plan } from '../src/shared/plan'
import { tempDir } from './helpers'

const NOW = new Date('2027-01-15T12:00:00Z')
const SITUATION = "I'm at 49.8, -86.5, it's winter, I need a shelter here for a week."
const PLAN_JSON = JSON.stringify({
  title: 'A week in a snow shelter',
  situation: { place: 'Boreal forest', lat: 49.8, lon: -86.5, date: '2027-01-15', duration_days: 7 },
  objectives: ['Stay warm for seven nights'],
  phases: [{ title: 'Before dark', tasks: [{ title: 'Build a quinzhee', minutes: 180, supplies: ['Shovel'], hazards: ['Vent the roof'] }] }],
  supplies: [{ name: 'Shovel', quantity: 1, priority: 'critical' }],
})
const call = (name: string, args: Record<string, unknown>): ToolCall => ({ function: { name, arguments: args } })

describe('reading a situation', () => {
  it('REQ-PLAN-5 finds coordinates written inside a sentence, and ignores ordinary numbers', () => {
    expect(findCoordinates(SITUATION)).toEqual({ lat: 49.8, lon: -86.5, assumedWest: false })
    expect(findCoordinates('We are at 49.80 N 86.50 W tonight')).toEqual({ lat: 49.8, lon: -86.5, assumedWest: false })
    expect(findCoordinates('Position 63.75, 68.52 near the bay')).toEqual({ lat: 63.75, lon: -68.52, assumedWest: true })
    for (const text of ['I have 2, 3 or 4 days of food', 'Boil for 1 minute at 100 degrees', 'It is 45 km to town and 60 km back', 'Paris is at 48.85, 2.35', 'no numbers here']) {
      expect(findCoordinates(text), text).toBeNull()
    }
  })

  it('REQ-PLAN-1 recognises a request for a plan, and a described situation with a place and a duration', () => {
    expect(isPlanRequest('Make a plan for crossing the lake', false)).toBe(true)
    expect(isPlanRequest('I need a plan to get through the winter', false)).toBe(true)
    expect(isPlanRequest(SITUATION, true)).toBe(true)
    expect(isPlanRequest('We are here overnight', true)).toBe(true)
    expect(isPlanRequest('How do I treat frostbite?', false)).toBe(false)
    expect(isPlanRequest('What is the plant in this picture?', false)).toBe(false)
    // A duration without a place is not enough: "boil for a few minutes" is not a situation.
    expect(isPlanRequest('I need a shelter for a week', false)).toBe(false)
  })

  it('REQ-PLAN-5 describes what the map shows near a point in plain words', () => {
    const result: NearbyResult = {
      lat: 49.8, lon: -86.5, radiusKm: 3, source: 'Ontario', detailed: true, buildingCount: 2,
      features: [
        { kind: 'water', type: 'lake', name: 'Long Lake', distanceKm: 0.4, direction: 'north' },
        { kind: 'forest', type: 'wood', name: '', distanceKm: 0, direction: 'here' },
        { kind: 'buildings', type: 'nearest building', name: '', distanceKm: 1.2, direction: 'east' },
        { kind: 'roads', type: 'major road', name: '11', distanceKm: 2.9, direction: 'south-west' },
      ],
    }
    const text = describeNearby(result)
    expect(text).toContain('Within 3 km of 49.8000, -86.5000, from the Ontario map:')
    expect(text).toContain('Water: Long Lake (lake): 0.4 km north')
    expect(text).toContain('Forest: wood: you are in or on it')
    expect(text).toContain('Buildings: 2 within range; nearest building: 1.2 km east')
    expect(text).toContain('Named places: none mapped')
    expect(describeNearby({ ...result, detailed: false, source: 'Canada overview' })).toContain('overview only')
  })
})

describe('plans from a described situation', () => {
  let dir: string
  let store: PlanStore
  beforeEach(async () => {
    dir = await tempDir()
    store = createPlanStore(path.join(dir, 'plans'), () => NOW)
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))

  async function ask(steps: { content?: string; toolCalls?: ToolCall[] }[], question: string, formatReply?: string) {
    const requests: ChatRequest[] = []
    const formatRequests: ChatRequest[] = []
    const lookups: string[] = []
    const chat: Chat = async (request, onDelta) => {
      if (request.format) {
        formatRequests.push(structuredClone({ ...request }))
        if (formatReply === undefined) throw new Error('not scripted')
        return { content: formatReply, toolCalls: [] }
      }
      requests.push(structuredClone({ ...request }))
      const step = steps[requests.length - 1]!
      if (step.content) onDelta(step.content)
      return { content: step.content ?? '', toolCalls: step.toolCalls ?? [] }
    }
    const inventory = createInventoryStore(path.join(dir, 'inventory.json'), () => NOW)
    const book = createProposalBook(async (_kind, payloads) => {
      for (const payload of payloads) await store.save((payload as { plan: Plan }).plan)
    })
    const conversation = createConversation({
      chat,
      library: null,
      conditions: (lat, lon, date) => (lookups.push(`conditions ${lat},${lon} ${date.toISOString().slice(0, 10)}`), 'CONDITIONS: Jan mean -18.5 °C, 8.5 hours of daylight.'),
      nearby: async (lat, lon, radius) => (lookups.push(`nearby ${lat},${lon} ${radius}`), 'NEARBY: Long Lake 0.4 km north; forest here.'),
      inventory: () => inventory.list(),
      proposals: book,
      plans: store,
      model: 'm',
      now: () => NOW,
    })
    const activity: string[] = []
    const answer = await conversation.send(question, (event) => event.type === 'activity' && activity.push(event.text), new AbortController().signal)
    const proposal = answer.blocks.find((block): block is Extract<Block, { type: 'proposal' }> => block.type === 'proposal')?.proposal
    return { answer, requests, formatRequests, lookups, activity, proposal, book }
  }

  it('REQ-PLAN-5 coordinates in the message are looked up by the app and handed to the model before it answers', async () => {
    const { requests, lookups, activity, answer } = await ask([{ content: 'It will be very cold.' }], 'I am at 49.8, -86.5. What should I expect?')
    expect(lookups).toEqual(['conditions 49.8,-86.5 2027-01-15', 'nearby 49.8,-86.5 3'])
    expect(activity).toEqual(['Checked conditions at 49.80, -86.50 for 2027-01-15', 'Looked at the map within 3 km of 49.80, -86.50'])
    const users = requests[0]!.messages.filter((message) => message.role === 'user').map((message) => message.content)
    expect(users[0]).toBe('I am at 49.8, -86.5. What should I expect?')
    expect(users[1]).toBe('The app looked these up for the coordinates in the message above. Use them.\n\nCONDITIONS: Jan mean -18.5 °C, 8.5 hours of daylight.\n\nNEARBY: Long Lake 0.4 km north; forest here.')
    // An answer resting on looked-up conditions is not from the model's memory.
    expect(answer.grounded).toBe(true)
  })

  it('REQ-PLAN-5 a message with no coordinates triggers no lookup', async () => {
    const { lookups, requests, answer } = await ask([{ content: 'Warm water.' }], 'How do I treat frostbite?')
    expect(lookups).toEqual([])
    expect(requests[0]!.messages.filter((message) => message.role === 'user')).toHaveLength(1)
    expect(answer.grounded).toBe(false)
  })

  it('REQ-PLAN-1 REQ-PLAN-5 a described situation always ends with a plan to accept, written with the looked-up facts in front of the model', async () => {
    const { proposal, formatRequests, book, answer } = await ask([{ content: 'You will need a snow shelter.' }], SITUATION, PLAN_JSON)
    expect(formatRequests).toHaveLength(1)
    expect(formatRequests[0]!.format).toMatchObject({ type: 'object', required: expect.arrayContaining(['title', 'situation', 'objectives', 'phases']) })
    const context = formatRequests[0]!.messages.map((message) => message.content).join('\n')
    expect(context).toContain('CONDITIONS: Jan mean -18.5 °C')
    expect(context).toContain('NEARBY: Long Lake 0.4 km north')
    expect(formatRequests[0]!.messages.at(-1)!.content).toContain('Use the conditions, the nearby features and the inventory you were given')
    expect(proposal).toMatchObject({ kind: 'plan', summary: 'A week in a snow shelter', atomic: true, status: 'pending' })
    expect(proposal!.changes[0]).toMatchObject({ label: '1 phase, 1 task', detail: 'Before dark' })
    expect(answer.blocks.map((block) => block.type)).toEqual(['text', 'proposal'])

    expect(await store.list()).toEqual([])
    await book.resolve(proposal!.id, true)
    const saved = await store.get(proposal!.planId)
    expect(saved.situation).toMatchObject({ lat: 49.8, lon: -86.5, durationDays: 7 })
    expect(saved.phases[0]!.tasks[0]).toMatchObject({ title: 'Build a quinzhee', minutes: 180, hazards: ['Vent the roof'], done: false })
  })

  it('REQ-PLAN-1 no second plan is requested when the model proposed one itself, and none when the request fails', async () => {
    const proposed = await ask([{ toolCalls: [call('propose_plan', { plan: JSON.parse(PLAN_JSON) })] }, { content: 'Suggested.' }], SITUATION, PLAN_JSON)
    expect(proposed.formatRequests).toHaveLength(0)
    expect(proposed.answer.blocks.filter((block) => block.type === 'proposal')).toHaveLength(1)
    for (const reply of ['{"title": "x"}', 'not json', undefined]) {
      const failed = await ask([{ content: 'You will need a shelter.' }], SITUATION, reply)
      expect(failed.proposal).toBeUndefined()
      expect(failed.answer.blocks.map((block) => block.type)).toEqual(['text'])
    }
  })
})
