import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import type { Chat, ChatRequest, ToolCall } from '../src/main/agent/ollamaClient'
import { parseSupplyList } from '../src/main/agent/supplies'
import { createInventoryStore, type InventoryStore } from '../src/main/inventory'
import { createProposalBook } from '../src/main/proposals'
import type { Block, SuppliesBlock } from '../src/shared/blocks/types'
import { coverage, expiryStatus, keywords, matches, type InventoryItem } from '../src/shared/inventory'
import { tempDir } from './helpers'

const TODAY = new Date('2026-11-18T12:00:00Z')
const item = (name: string, extra: Partial<InventoryItem> = {}): InventoryItem => ({ id: `id-${name}`, addedAt: 't', name, category: 'other', quantity: 1, unit: '', condition: 'good', location: '', expiry: '', notes: '', ...extra })
const need = (name: string, quantity: number | null = null, unit = '', substitutes: string[] = []) => ({ name, quantity, unit, substitutes })
const call = (name: string, args: Record<string, unknown>): ToolCall => ({ function: { name, arguments: args } })
const fenced = (kind: string, json: string) => `\`\`\`${kind}\n${json}\n\`\`\``

describe('inventory rules', () => {
  it('REQ-INV-4 flags an item whose expiry has passed or falls within 30 days', () => {
    expect(expiryStatus('2026-11-17', TODAY)).toBe('expired')
    expect(expiryStatus('2026-11-18', TODAY)).toBe('soon')
    expect(expiryStatus('2026-12-18', TODAY)).toBe('soon')
    expect(expiryStatus('2026-12-19', TODAY)).toBe('ok')
    expect(expiryStatus('', TODAY)).toBe('none')
  })

  it('REQ-INV-5 matches an item to a need by its meaningful words, whichever is more specific', () => {
    expect(keywords('2 Boxes of waterproof Matches')).toEqual(['2', 'waterproof', 'match'])
    expect(matches('Waterproof matches', 'matches')).toBe(true)
    expect(matches('Axe', 'splitting axe')).toBe(true)
    expect(matches('Sleeping bag (-30)', 'sleeping bags')).toBe(true)
    expect(matches('Water filter', 'water')).toBe(true)
    // Verbose wording still matches when most of the shorter name's words are shared; sizes and ratings are ignored.
    expect(matches('sleeping bags rated -30', 'Insulated sleeping bag rated to -20 °C or lower')).toBe(true)
    expect(matches('First aid kit', 'Complete first aid supplies')).toBe(true)
    expect(matches('Sleeping bag', 'sleeping pad')).toBe(false)
    expect(matches('Wool socks', 'wool blanket')).toBe(false)
    expect(matches('First aid kit', 'fire starting kit')).toBe(false)
    expect(matches('20', '30')).toBe(false)
    expect(matches('Hatchet', 'axe')).toBe(false)
    expect(matches('Rice', 'ice')).toBe(false)
    expect(matches('', 'axe')).toBe(false)
  })

  it('REQ-INV-5 works out in code what is on hand, what is short and what is missing', () => {
    const stock = [item('Drinking water', { quantity: 12, unit: 'L' }), item('Water jug', { quantity: 8, unit: 'litres' }), item('Rice', { quantity: 3, unit: 'kg' }), item('Tarp')]
    expect(coverage(need('water', 20, 'L'), stock, TODAY)).toEqual({ status: 'have', haveQuantity: null, missingQuantity: null, matched: ['Drinking water', 'Water jug'] })
    expect(coverage(need('rice', 10, 'kg'), stock, TODAY)).toEqual({ status: 'partial', haveQuantity: 3, missingQuantity: 7, matched: ['Rice'] })
    expect(coverage(need('rice', 2, 'kg'), stock, TODAY)).toMatchObject({ status: 'have', haveQuantity: 3, missingQuantity: 0 })
    expect(coverage(need('tent', 1, '', ['tarp and cord']), [item('Tarp and cord')], TODAY)).toEqual({ status: 'substitute', haveQuantity: null, missingQuantity: null, matched: ['Tarp and cord'] })
    expect(coverage(need('stove', 1), stock, TODAY)).toEqual({ status: 'missing', haveQuantity: 0, missingQuantity: 1, matched: [] })
  })

  it('REQ-INV-5 does not count items that are damaged, expired or used up', () => {
    const stock = [item('Antibiotics', { expiry: '2025-01-01' }), item('Stove', { condition: 'damaged' }), item('Matches', { quantity: 0 })]
    for (const wanted of ['antibiotics', 'stove', 'matches']) expect(coverage(need(wanted), stock, TODAY).status, wanted).toBe('missing')
  })
})

describe('inventory store and proposals', () => {
  let dir: string
  let store: InventoryStore
  beforeEach(async () => {
    dir = await tempDir()
    store = createInventoryStore(path.join(dir, 'inventory.json'), () => TODAY)
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))

  it('REQ-INV-1 stores an item with its name, category, quantity, unit, condition, place, expiry and notes', async () => {
    const [saved] = await store.apply([{ op: 'add', item: { name: '  Rice ', category: 'food', quantity: 3, unit: 'kg', condition: 'good', location: 'Pantry', expiry: '2028-01-31', notes: 'white' } }])
    expect(saved).toMatchObject({ name: 'Rice', category: 'food', quantity: 3, unit: 'kg', condition: 'good', location: 'Pantry', expiry: '2028-01-31', notes: 'white', addedAt: TODAY.toISOString() })
    expect(JSON.parse(await fs.readFile(path.join(dir, 'inventory.json'), 'utf8')).items).toEqual([saved])
    // Only the name is required; the rest has sensible defaults.
    const [, plain] = await store.apply([{ op: 'add', item: { name: 'Axe' } }])
    expect(plain).toMatchObject({ category: 'other', quantity: 1, unit: '', condition: 'unknown', location: '', expiry: '', notes: '' })
  })

  it('REQ-INV-1 updates and removes items, and applies a set of changes all together or not at all', async () => {
    const [rice] = await store.apply([{ op: 'add', item: { name: 'Rice', quantity: 3 } }])
    await store.apply([{ op: 'update', id: rice!.id, item: { category: 'food', unit: 'kg', location: 'Pantry' } }])
    await store.apply([{ op: 'update', id: rice!.id, item: { quantity: 2.5 } }])
    // A change touches only the fields it names.
    expect((await store.list())[0]).toMatchObject({ name: 'Rice', quantity: 2.5, category: 'food', unit: 'kg', location: 'Pantry' })
    await expect(store.apply([{ op: 'add', item: { name: 'Beans' } }, { op: 'remove', id: 'nope' }])).rejects.toThrow(/no longer in the inventory/)
    await expect(store.apply([{ op: 'add', item: { name: 'Beans' } }, { op: 'add', item: { name: '' } }])).rejects.toThrow()
    await expect(store.apply([{ op: 'add', item: { name: 'Milk', expiry: 'next week' } }])).rejects.toThrow()
    expect((await store.list()).map((entry) => entry.name)).toEqual(['Rice'])
    await store.apply([{ op: 'remove', id: rice!.id }])
    expect(await store.list()).toEqual([])
  })

  it('REQ-AI-8 a proposal changes nothing until accepted, applies only the ticked changes, and can be decided once', async () => {
    const book = createProposalBook(async (_kind, payloads) => void (await store.apply(payloads)))
    const changes = ['Rice', 'Beans', 'Salt'].map((name) => ({ label: `Add ${name}`, detail: '', payload: { op: 'add', item: { name } } }))
    const proposal = book.create('inventory', 'Add food', changes)
    expect(proposal.status).toBe('pending')
    expect(await store.list()).toEqual([])

    const accepted = await book.resolve(proposal.id, true, [0, 2, 2, 9])
    expect(accepted.status).toBe('accepted')
    expect((await store.list()).map((entry) => entry.name)).toEqual(['Rice', 'Salt'])
    await expect(book.resolve(proposal.id, true)).rejects.toThrow(/no longer waiting/)
  })

  it('REQ-AI-8 rejecting a proposal changes nothing, and an unknown id is refused', async () => {
    const book = createProposalBook(async (_kind, payloads) => void (await store.apply(payloads)))
    const proposal = book.create('inventory', 'Add', [{ label: 'Add Rice', detail: '', payload: { op: 'add', item: { name: 'Rice' } } }])
    expect((await book.resolve(proposal.id, false)).status).toBe('rejected')
    expect(await store.list()).toEqual([])
    await expect(book.resolve('made-up', true)).rejects.toThrow(/no longer waiting/)
    await expect(book.resolve(proposal.id, true)).rejects.toThrow(/no longer waiting/)
  })

  describe('with the assistant', () => {
    async function ask(steps: { content?: string; toolCalls?: ToolCall[] }[], question = 'What am I missing for a week outdoors in winter?', formatReply?: string) {
      const requests: ChatRequest[] = []
      const formatRequests: ChatRequest[] = []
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
      const book = createProposalBook(async (_kind, payloads) => void (await store.apply(payloads)))
      const conversation = createConversation({ chat, library: null, inventory: () => store.list(), proposals: book, model: 'm', now: () => TODAY })
      const answer = await conversation.send(question, () => {}, new AbortController().signal)
      const toolResults = requests.at(-1)!.messages.filter((message) => message.role === 'tool').map((message) => message.content)
      return { answer, requests, formatRequests, toolResults, book }
    }
    const stockUp = () =>
      store.apply([
        { op: 'add', item: { name: 'Sleeping bag (-30)', category: 'shelter', quantity: 1, condition: 'good' } },
        { op: 'add', item: { name: 'Rice', category: 'food', quantity: 3, unit: 'kg' } },
        { op: 'add', item: { name: 'Tarp', category: 'shelter' } },
        { op: 'add', item: { name: 'Painkillers', category: 'medical', expiry: '2025-06-01' } },
      ])

    it('REQ-INV-5 the model can read the inventory, with expired items flagged, and is told to work from it', async () => {
      await stockUp()
      const { requests, toolResults, answer } = await ask([{ toolCalls: [call('list_inventory', {})] }, { content: 'You have a sleeping bag.' }])
      const system = requests[0]!.messages[0]!.content
      expect(system).toContain('The person has 4 items recorded in their supplies. Before advising what to use, do or get, call list_inventory, prefer what they already have, and say which needed things they are missing.')
      const listed = JSON.parse(toolResults[0]!).items
      expect(listed.map((entry: { name: string }) => entry.name)).toEqual(['Sleeping bag (-30)', 'Rice', 'Tarp', 'Painkillers'])
      expect(listed[1]).toMatchObject({ name: 'Rice', category: 'food', quantity: 3, unit: 'kg' })
      expect(listed[3]).toMatchObject({ name: 'Painkillers', expiry: '2025-06-01', flag: 'EXPIRED' })
      expect(listed[0].id).toMatch(/^item-/)
      expect(answer.grounded).toBe(true)
    })

    it('REQ-INV-5 list_inventory can filter by category or word, and says so when nothing is recorded', async () => {
      const empty = await ask([{ toolCalls: [call('list_inventory', {})] }, { content: 'x' }])
      expect(JSON.parse(empty.toolResults[0]!).note).toMatch(/has not recorded any supplies/)
      expect(empty.requests[0]!.messages[0]!.content).toContain('The person has not recorded any supplies yet.')
      await stockUp()
      const { toolResults } = await ask([{ toolCalls: [call('list_inventory', { category: 'Shelter' }), call('list_inventory', { query: 'rice' })] }, { content: 'x' }])
      expect(JSON.parse(toolResults[0]!).items.map((entry: { name: string }) => entry.name)).toEqual(['Sleeping bag (-30)', 'Tarp'])
      expect(JSON.parse(toolResults[1]!).items.map((entry: { name: string }) => entry.name)).toEqual(['Rice'])
    })

    it('REQ-INV-6 a supplies list is ranked by priority with what is missing first, and leaves out what the inventory covers', async () => {
      await stockUp()
      const list = JSON.stringify({
        title: 'A week outdoors in winter',
        items: [
          { name: 'Sleeping bag', quantity: 1, priority: 'critical', why: 'Nights reach -25.' },
          { name: 'Stove', quantity: 1, priority: 'critical', why: 'To melt snow.', substitutes: ['wood fire kit'] },
          { name: 'Rice', quantity: 5, unit: 'kg', priority: 'important', why: 'Calories.' },
          { name: 'Tent', priority: 'important', why: 'Shelter.', substitutes: ['tarp'] },
          { name: 'Painkillers', priority: 'useful', why: 'For injuries.' },
          { name: 'Snow shovel', priority: 'useful' },
        ],
      })
      const { answer } = await ask([{ content: `Here is the list.\n${fenced('supplies', list)}` }])
      const block = answer.blocks.find((entry): entry is SuppliesBlock => entry.type === 'supplies')!
      expect(block.title).toBe('A week outdoors in winter')
      expect(block.lines.map((line) => [line.name, line.status, line.priority])).toEqual([
        ['Stove', 'missing', 'critical'],
        ['Painkillers', 'missing', 'useful'],
        ['Snow shovel', 'missing', 'useful'],
        ['Rice', 'partial', 'important'],
        ['Tent', 'substitute', 'important'],
        ['Sleeping bag', 'have', 'critical'],
      ])
      const line = (name: string) => block.lines.find((entry) => entry.name === name)!
      expect(line('Rice')).toMatchObject({ haveQuantity: 3, missingQuantity: 2, unit: 'kg', matched: ['Rice'], why: 'Calories.' })
      expect(line('Tent')).toMatchObject({ matched: ['Tarp'], substitutes: ['tarp'] })
      expect(line('Stove')).toMatchObject({ why: 'To melt snow.', substitutes: ['wood fire kit'], missingQuantity: 1 })
      // The expired painkillers do not count, so they are still to get.
      expect(line('Painkillers').matched).toEqual([])
      expect(line('Sleeping bag').matched).toEqual(['Sleeping bag (-30)'])
    })

    it('REQ-INV-6 a "what am I missing" question answered without a list gets one from a single constrained request', async () => {
      await stockUp()
      const list = JSON.stringify({ items: [{ name: 'Stove', priority: 'critical', why: 'To melt snow.' }, { name: 'Sleeping bag' }] })
      const { answer, formatRequests } = await ask([{ content: 'You will want warm gear and a way to melt snow.' }], 'What am I missing for a week outdoors in winter?', list)
      expect(formatRequests).toHaveLength(1)
      expect(formatRequests[0]!.format).toMatchObject({ type: 'object', required: ['items'] })
      expect(formatRequests[0]!.messages.at(-1)!.content).toContain('the app checks the list against their supplies')
      const block = answer.blocks.find((entry): entry is SuppliesBlock => entry.type === 'supplies')!
      expect(block.lines.map((line) => [line.name, line.status])).toEqual([['Stove', 'missing'], ['Sleeping bag', 'have']])
      expect(answer.blocks.map((entry) => entry.type)).toEqual(['text', 'supplies'])
    })

    it('REQ-INV-6 no extra request when the answer already has a list, the question is about something else, or the request fails', async () => {
      await stockUp()
      const list = JSON.stringify({ items: [{ name: 'Stove' }] })
      const already = await ask([{ content: fenced('supplies', list) }], 'What do I need to pack?', list)
      expect(already.formatRequests).toHaveLength(0)
      const other = await ask([{ content: 'It is a cold injury.' }], 'What is frostbite?', list)
      expect(other.formatRequests).toHaveLength(0)
      const failed = await ask([{ content: 'Warm gear.' }], 'Give me a packing list.')
      expect(failed.formatRequests).toHaveLength(1)
      expect(failed.answer.blocks.map((entry) => entry.type)).toEqual(['text'])
    })

    it('REQ-INV-6 the model is told to list everything needed and leave the checking to the app', async () => {
      const { requests } = await ask([{ content: 'x' }])
      const system = requests[0]!.messages[0]!.content
      expect(system).toContain('```supplies')
      expect(system).toContain('the app checks each item against the person\'s inventory')
    })

    it('REQ-AI-8 the assistant can only suggest inventory changes; they wait as a proposal block until accepted', async () => {
      const [bag] = await stockUp()
      const changes = [{ op: 'add', item: { name: 'Bandages', category: 'medical', quantity: 12 } }, { op: 'update', id: bag!.id, item: { quantity: 2 } }]
      const { answer, toolResults, book } = await ask([{ toolCalls: [call('propose_inventory_change', { summary: 'Add what you found', changes })] }, { content: 'I have suggested the changes.' }], 'I found 12 bandages.')

      expect(toolResults[0]).toMatch(/They are NOT applied yet: the person must accept them on screen/)
      const block = answer.blocks.find((entry): entry is Extract<Block, { type: 'proposal' }> => entry.type === 'proposal')!
      expect(block.proposal).toMatchObject({ kind: 'inventory', summary: 'Add what you found', status: 'pending' })
      expect(block.proposal.changes.map((change) => [change.label, change.detail])).toEqual([['Add Bandages', '12 · Medical'], ['Change Sleeping bag (-30)', '2']])
      // Nothing has changed yet.
      expect((await store.list()).map((entry) => [entry.name, entry.quantity])).toEqual([['Sleeping bag (-30)', 1], ['Rice', 3], ['Tarp', 1], ['Painkillers', 1]])
      await book.resolve(block.proposal.id, true)
      expect((await store.list()).map((entry) => [entry.name, entry.quantity])).toEqual([['Sleeping bag (-30)', 2], ['Rice', 3], ['Tarp', 1], ['Painkillers', 1], ['Bandages', 12]])
      expect(answer.blocks.map((entry) => entry.type)).toEqual(['text', 'proposal'])
    })

    it('REQ-AI-8 a pin is only suggested; it carries the coordinates and waits to be accepted', async () => {
      const { answer, toolResults } = await ask([{ toolCalls: [call('propose_pin', { lat: 49.8, lon: -86.5, name: 'North cache', note: 'Under the spruce', kind: 'cache' })] }, { content: 'Suggested.' }], 'Remember this spot.')
      expect(toolResults[0]).toMatch(/It is NOT saved yet/)
      const block = answer.blocks.find((entry): entry is Extract<Block, { type: 'proposal' }> => entry.type === 'proposal')!
      expect(block.proposal).toMatchObject({ kind: 'pin', status: 'pending', summary: 'Save “North cache” on your map' })
      expect(block.proposal.changes).toEqual([{ label: 'Add pin: North cache', detail: '49.80000, -86.50000 · Under the spruce', payload: { name: 'North cache', kind: 'cache', note: 'Under the spruce', lat: 49.8, lon: -86.5 } }])
      const bad = await ask([{ toolCalls: [call('propose_pin', { lat: 149.8, lon: -86.5, name: 'x' })] }, { content: 'x' }], 'q')
      expect(bad.toolResults[0]).toMatch(/The call failed:/)
    })

    it('REQ-AI-8 a suggestion that names an item that does not exist, or is malformed, is refused and explained to the model', async () => {
      const { toolResults, answer } = await ask(
        [{ toolCalls: [call('propose_inventory_change', { summary: 'x', changes: [{ op: 'remove', id: 'nope' }] }), call('propose_inventory_change', { summary: 'x', changes: [{ op: 'add', item: { name: '' } }] })] }, { content: 'x' }],
        'q',
      )
      expect(toolResults[0]).toMatch(/There is no inventory item with id "nope"/)
      expect(toolResults[1]).toMatch(/The call failed:/)
      expect(answer.blocks.some((entry) => entry.type === 'proposal')).toBe(false)
    })
  })

  describe('pasted lists', () => {
    const reply = (items: unknown[]): Chat => async () => ({ content: JSON.stringify({ items }), toolCalls: [] })
    const full = (name: string, extra: Record<string, unknown> = {}) => ({ name, category: 'other', quantity: 1, unit: '', condition: 'unknown', location: '', expiry: '', notes: '', ...extra })
    const signal = new AbortController().signal

    it('REQ-INV-3 a pasted list becomes proposed items, read by the model in a fixed shape', async () => {
      let request: ChatRequest | null = null
      const chat: Chat = async (sent) => {
        request = sent
        return { content: JSON.stringify({ items: [full('water', { category: 'water', quantity: 20, unit: 'L', location: 'truck' }), full('rice', { category: 'food', quantity: 3, unit: 'kg' })] }), toolCalls: [] }
      }
      const changes = await parseSupplyList('20 L water in the truck, about 3 kg rice', chat, 'm', 4096, signal)
      expect(changes).toEqual([
        { op: 'add', item: { name: 'water', category: 'water', quantity: 20, unit: 'L', condition: 'unknown', location: 'truck', expiry: '', notes: '' } },
        { op: 'add', item: { name: 'rice', category: 'food', quantity: 3, unit: 'kg', condition: 'unknown', location: '', expiry: '', notes: '' } },
      ])
      expect(request!.format).toMatchObject({ type: 'object', required: ['items'] })
      expect(request!.messages[0]!.content).toContain('Never guess an expiry date.')
      expect(request!.messages[1]).toEqual({ role: 'user', content: '20 L water in the truck, about 3 kg rice' })
      // The items are only proposed; saving them is a separate, accepted step.
      await store.apply([])
      expect(await store.list()).toEqual([])
    })

    it('REQ-INV-3 says so plainly when the model returns something that is not a usable list', async () => {
      await expect(parseSupplyList('x', async () => ({ content: 'Sure! Here you go', toolCalls: [] }), 'm', 4096, signal)).rejects.toThrow(/did not return a list that could be read/)
      await expect(parseSupplyList('x', reply([{ name: 'axe', category: 'weapons' }]), 'm', 4096, signal)).rejects.toThrow(/wrong shape/)
      await expect(parseSupplyList('x', reply([full('milk', { expiry: 'soon' })]), 'm', 4096, signal)).rejects.toThrow(/wrong shape/)
      expect(await parseSupplyList('x', reply([]), 'm', 4096, signal)).toEqual([])
    })
  })
})
