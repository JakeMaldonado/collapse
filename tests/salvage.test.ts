import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import type { Chat, ToolCall } from '../src/main/agent/ollamaClient'
import { createInventoryStore, type InventoryStore } from '../src/main/inventory'
import type { RecipesBlock, SalvageBlock } from '../src/shared/blocks/types'
import type { InventoryItem } from '../src/shared/inventory'
import { breakdownFor, breakdownOfOwned, findObjectClass, findObjectClasses, loadObjectClasses, loadRecipes, parseObjectClass, parseRecipe, whatCanBeMade } from '../src/shared/salvage'
import { tempDir } from './helpers'

const TODAY = new Date('2026-11-18T12:00:00Z')
const call = (name: string, args: Record<string, unknown>): ToolCall => ({ function: { name, arguments: args } })

const CAR = parseObjectClass(`
id: car
name: Compact SUV
status: draft
sources: []
aliases: [SUV, RAV4, Toyota RAV4]
hazards: ["Airbags can fire when wiring is cut."]
variants:
  - match: [hybrid]
    note: "Hybrids carry a high-voltage battery. It can kill."
    components:
      - { name: Traction battery, material: Lithium cells, quantity: 1, uses: [Energy store], tools: [Insulated gloves], difficulty: hard, category: power, hazards: Lethal voltage. }
components:
  - { name: 12 V lead-acid battery, material: Lead and acid, quantity: 1, uses: [Runs 12 V lights], tools: [10 mm wrench], difficulty: easy, category: power, hazards: Acid burns. }
  - { name: Wiring harness, material: Copper wire, quantity: 30, unit: m, uses: [Wire for anything], tools: [Side cutters], difficulty: moderate, category: materials }
  - { name: Headlight and interior bulbs, material: Glass, quantity: 8, uses: [Light], difficulty: easy, category: power }
`)
const LIGHT = parseRecipe(`
id: light
name: 12 V lighting
status: draft
sources: []
makes: Light for a shelter
inputs:
  - { need: A 12 V battery, accepts: [12 V lead-acid battery, car battery], substitutes: [power tool battery pack] }
  - { need: 12 V lamps, accepts: [headlight and interior bulbs, LED strip] }
  - { need: Wire, accepts: [wiring harness, copper wire] }
tools: [Pliers]
summary: Wire the lamps to the battery through a fuse.
hazards: ["A shorted battery starts fires."]
`)
const MIRROR = parseRecipe(`
id: mirror
name: Signal mirror
status: draft
sources: []
makes: A mirror to signal aircraft
inputs:
  - { need: A mirror, accepts: [wing mirror, mirror] }
summary: Aim the flash with two fingers.
`)

describe('salvage catalogue', () => {
  it('REQ-SALV-1 returns the components of a catalogued class with material, quantity, uses, tools, difficulty and hazards', () => {
    const breakdown = breakdownFor(CAR, 'SUV')
    expect(breakdown.className).toBe('Compact SUV')
    expect(breakdown.origin).toBe('draft')
    expect(breakdown.hazards).toEqual(['Airbags can fire when wiring is cut.'])
    expect(breakdown.components.map((component) => component.name)).toEqual(['12 V lead-acid battery', 'Wiring harness', 'Headlight and interior bulbs'])
    expect(breakdown.components[1]).toEqual({ name: 'Wiring harness', material: 'Copper wire', quantity: 30, unit: 'm', uses: ['Wire for anything'], tools: ['Side cutters'], difficulty: 'moderate', hazards: '', category: 'materials', removed: false })
    expect(breakdown.components[0]!.hazards).toBe('Acid burns.')
  })

  it('REQ-SALV-1 every entry shipped in content/objects and content/recipes loads, is a draft, and states hazards', async () => {
    const objects = await loadObjectClasses(path.join(__dirname, '..', 'content', 'objects'))
    const recipes = await loadRecipes(path.join(__dirname, '..', 'content', 'recipes'))
    expect([...objects.problems, ...recipes.problems]).toEqual([])
    expect(objects.entries.length).toBeGreaterThanOrEqual(3)
    expect(recipes.entries.length).toBeGreaterThanOrEqual(4)
    for (const entry of objects.entries) {
      expect(entry.status, entry.id).toBe('draft')
      expect(entry.hazards.length, entry.id).toBeGreaterThan(0)
      expect(entry.components.length, entry.id).toBeGreaterThan(3)
    }
    for (const recipe of recipes.entries) expect(recipe.status, recipe.id).toBe('draft')
  })

  it('REQ-SALV-2 maps a named model to its class and applies the notes and parts of its variant', () => {
    expect(findObjectClass([CAR], 'my Toyota RAV4')?.name).toBe('Compact SUV')
    expect(findObjectClass([CAR], 'bicycle')).toBeNull()
    expect(breakdownFor(CAR, 'RAV4').variantNotes).toEqual([])
    const hybrid = breakdownFor(CAR, 'RAV4 hybrid')
    expect(hybrid.object).toBe('RAV4 hybrid')
    expect(hybrid.variantNotes).toEqual(['Hybrids carry a high-voltage battery. It can kill.'])
    expect(hybrid.components[0]).toMatchObject({ name: 'Traction battery', hazards: 'Lethal voltage.' })
    expect(findObjectClasses([CAR], 'I have a RAV4 hybrid and a kettle. What can I get out of them?')).toEqual([{ entry: CAR, named: 'Toyota RAV4 hybrid' }].map((match) => ({ ...match, named: expect.stringMatching(/RAV4 hybrid$/) })))
  })

  it('REQ-SALV-4 matches recipes against inventory items and the parts still inside owned objects', () => {
    const rav4 = { id: 'object-1', name: 'RAV4', location: '', addedAt: 't', removed: [] }
    const item = (name: string, extra: Partial<InventoryItem> = {}): InventoryItem => ({ id: name, addedAt: 't', name, category: 'other', quantity: 1, unit: '', condition: 'good', location: '', expiry: '', notes: '', ...extra })

    const nothing = whatCanBeMade([LIGHT, MIRROR], [], [], [CAR], TODAY)
    expect(nothing.map((recipe) => recipe.status)).toEqual(['missing-inputs', 'missing-inputs'])
    expect(nothing[0]!.inputs.map((input) => [input.need, input.status])).toEqual([['A 12 V battery', 'missing'], ['12 V lamps', 'missing'], ['Wire', 'missing']])

    const withCar = whatCanBeMade([LIGHT, MIRROR], [], [rav4], [CAR], TODAY)
    expect(withCar.map((recipe) => [recipe.id, recipe.status])).toEqual([['light', 'possible'], ['mirror', 'missing-inputs']])
    expect(withCar[0]!.inputs[0]).toEqual({ need: 'A 12 V battery', status: 'have', from: ['12 V lead-acid battery (in your RAV4)'] })
    expect(withCar[0]!.hazards).toEqual(['A shorted battery starts fires.'])

    // A part already taken out no longer counts as inside the object; a stand-in from the inventory does.
    const stripped = { ...rav4, removed: ['12 V lead-acid battery'] }
    const substitute = whatCanBeMade([LIGHT], [item('Power tool battery pack')], [stripped], [CAR], TODAY)
    expect(substitute[0]!.status).toBe('possible-with-substitute')
    expect(substitute[0]!.inputs[0]).toEqual({ need: 'A 12 V battery', status: 'substitute', from: ['Power tool battery pack'] })
    // Damaged and used-up items do not count.
    expect(whatCanBeMade([MIRROR], [item('Mirror', { condition: 'damaged' })], [], [], TODAY)[0]!.status).toBe('missing-inputs')
    expect(whatCanBeMade([MIRROR], [item('Mirror')], [], [], TODAY)[0]!.status).toBe('possible')
  })
})

describe('owned objects', () => {
  let dir: string
  let store: InventoryStore
  beforeEach(async () => {
    dir = await tempDir()
    store = createInventoryStore(path.join(dir, 'inventory.json'))
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))

  it('REQ-INV-2 stores a whole object and links it to its catalogue class and breakdown', async () => {
    await store.apply([{ op: 'add_object', name: 'RAV4 hybrid', location: 'Driveway' }])
    const [object] = await store.objects()
    expect(object).toMatchObject({ name: 'RAV4 hybrid', location: 'Driveway', removed: [] })
    expect(object!.id).toMatch(/^object-/)
    const breakdown = breakdownOfOwned(object!, [CAR])!
    expect(breakdown.className).toBe('Compact SUV')
    expect(breakdown.components).toHaveLength(4)
    expect(await store.list()).toEqual([])
    await store.apply([{ op: 'remove_object', id: object!.id }])
    expect(await store.objects()).toEqual([])
  })

  it('REQ-SALV-3 an object with no class keeps the generated breakdown the person accepted, still labelled generated', async () => {
    const generated = { object: 'Kettle', className: '', origin: 'generated' as const, hazards: [], variantNotes: [], sources: [], components: [{ name: 'Heating element', material: 'Nichrome', quantity: 1, unit: '', uses: ['Heat'], tools: [], difficulty: 'easy' as const, hazards: '', category: 'other', removed: false }] }
    await store.apply([{ op: 'add_object', name: 'Kettle', breakdown: generated }])
    const [object] = await store.objects()
    expect(breakdownOfOwned(object!, [CAR])).toMatchObject({ origin: 'generated', components: [{ name: 'Heating element', removed: false }] })
    expect(breakdownOfOwned({ ...object!, breakdown: undefined }, [CAR])).toBeNull()
  })

  it('REQ-SALV-6 taking a part out adds it to the inventory and marks it removed on the object, once', async () => {
    await store.apply([{ op: 'add_object', name: 'RAV4' }])
    const [object] = await store.objects()
    const take = { op: 'take_component', objectId: object!.id, component: 'Wiring harness', item: { name: 'Wiring harness', category: 'materials', quantity: 30, unit: 'm', notes: 'Taken from: RAV4' } }
    await store.apply([take])
    expect((await store.list()).map((item) => [item.name, item.quantity, item.unit, item.notes])).toEqual([['Wiring harness', 30, 'm', 'Taken from: RAV4']])
    const [after] = await store.objects()
    expect(after!.removed).toEqual(['Wiring harness'])
    expect(breakdownOfOwned(after!, [CAR])!.components.map((component) => component.removed)).toEqual([false, true, false])
    await expect(store.apply([take])).rejects.toThrow(/already been taken out/)
    expect(await store.list()).toHaveLength(1)
    await expect(store.apply([{ ...take, objectId: 'object-gone' }])).rejects.toThrow(/no longer in the inventory/)
  })

  describe('with the assistant', () => {
    async function ask(steps: { content?: string; toolCalls?: ToolCall[] }[], question: string, formatReply?: string) {
      let turn = 0
      const chat: Chat = async (request, onDelta) => {
        if (request.format) {
          if (formatReply === undefined) throw new Error('not scripted')
          return { content: formatReply, toolCalls: [] }
        }
        const step = steps[turn++]!
        if (step.content) onDelta(step.content)
        return { content: step.content ?? '', toolCalls: step.toolCalls ?? [], messages: request.messages } as never
      }
      const salvage = { classes: [CAR], recipes: [LIGHT, MIRROR], owned: () => store.objects() }
      const conversation = createConversation({ chat, library: null, salvage, inventory: () => store.list(), model: 'm', now: () => TODAY })
      return conversation.send(question, () => {}, new AbortController().signal)
    }
    const salvageBlocks = (blocks: readonly { type: string }[]) => blocks.filter((block): block is SalvageBlock => block.type === 'salvage')

    it('REQ-SALV-2 a question naming a catalogued object always shows its breakdown, even if the model calls no tool', async () => {
      const answer = await ask([{ content: 'A car has many useful parts.' }], 'I have a RAV4 hybrid. What can I get out of it?')
      const [block] = salvageBlocks(answer.blocks)
      expect(block!.breakdown).toMatchObject({ className: 'Compact SUV', origin: 'draft', variantNotes: ['Hybrids carry a high-voltage battery. It can kill.'] })
    })

    it('REQ-SALV-1 get_object_breakdown shows the catalogue breakdown once, with its hazards given to the model', async () => {
      const answer = await ask([{ toolCalls: [call('get_object_breakdown', { object: 'RAV4' })] }, { content: 'Start with the battery.' }], 'What parts can I strip from my RAV4?')
      expect(salvageBlocks(answer.blocks)).toHaveLength(1)
      expect(salvageBlocks(answer.blocks)[0]!.breakdown.hazards).toEqual(['Airbags can fire when wiring is cut.'])
    })

    it('REQ-SALV-3 a breakdown the model writes for an uncatalogued object is labelled generated', async () => {
      const fence = '```salvage\n{"object": "Kettle", "hazards": ["Unplug it first."], "components": [{"name": "Heating element", "uses": ["Heat water"], "hazards": "Hot."}]}\n```'
      const answer = await ask([{ toolCalls: [call('get_object_breakdown', { object: 'kettle' })] }, { content: `Here is a kettle.\n\n${fence}` }], 'What can I salvage from a kettle?')
      const [block] = salvageBlocks(answer.blocks)
      expect(block!.breakdown).toMatchObject({ object: 'Kettle', className: '', origin: 'generated', hazards: ['Unplug it first.'] })
      expect(block!.breakdown.components[0]).toMatchObject({ name: 'Heating element', hazards: 'Hot.', difficulty: 'moderate', removed: false })
    })

    it('REQ-SALV-3 an uncatalogued object answered in prose alone still gets a breakdown, asked for in a fixed shape and labelled generated', async () => {
      const reply = '{"object": "Wood stove", "hazards": ["Soot and sharp edges."], "components": [{"name": "Stovepipe", "material": "Sheet steel", "uses": ["Chimney for another stove"], "difficulty": "easy"}]}'
      const answer = await ask([{ content: 'A wood stove is mostly steel.' }], 'What can I salvage from a wood stove?', reply)
      expect(salvageBlocks(answer.blocks).map((block) => [block.breakdown.object, block.breakdown.origin, block.breakdown.components.length])).toEqual([['Wood stove', 'generated', 1]])
      // A question that merely mentions parts does not make the model write a breakdown.
      expect(salvageBlocks((await ask([{ content: 'The north.' }], 'Which part of Ontario is coldest?', reply)).blocks)).toEqual([])
      // Without a usable reply the prose stands alone; nothing is invented by the app.
      const plain = await ask([{ content: 'A wood stove is mostly steel.' }], 'What can I salvage from a wood stove?')
      expect(salvageBlocks(plain.blocks)).toEqual([])
    })

    it('REQ-SALV-4 "what can I make?" always shows the list worked out by the app from supplies and owned objects', async () => {
      await store.apply([{ op: 'add_object', name: 'RAV4' }])
      const answer = await ask([{ content: 'You could make a light.' }], 'What can I make with what I have?')
      const recipes = answer.blocks.find((block): block is RecipesBlock => block.type === 'recipes')!
      expect(recipes.recipes.map((recipe) => [recipe.id, recipe.status])).toEqual([['light', 'possible'], ['mirror', 'missing-inputs']])
    })
  })
})
