import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import { isMakeQuestion, isSalvageQuestion, isSalvageRequest } from '../src/main/agent/blocks'
import type { Chat, ToolCall } from '../src/main/agent/ollamaClient'
import { createInventoryStore, type InventoryStore } from '../src/main/inventory'
import { createNoteStore } from '../src/main/notes'
import type { SalvageBlock } from '../src/shared/blocks/types'
import type { InventoryItem } from '../src/shared/inventory'
import { breakdownOfOwned, findObjectClasses, loadObjectClasses, loadRecipes, whatCanBeMade } from '../src/shared/salvage'
import { tempDir } from './helpers'

const TODAY = new Date('2026-11-18T12:00:00Z')
const content = (name: string) => path.join(__dirname, '..', 'content', name)
const item = (name: string): InventoryItem => ({ id: name, addedAt: 't', name, category: 'other', quantity: 1, unit: '', condition: 'good', location: '', expiry: '', notes: '' })

describe('review of milestones 10 to 12', () => {
  let dir: string
  let store: InventoryStore
  beforeEach(async () => {
    dir = await tempDir()
    store = createInventoryStore(path.join(dir, 'inventory.json'))
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))

  async function ask(steps: { content?: string; toolCalls?: ToolCall[] }[], question: string) {
    const { entries: classes } = await loadObjectClasses(content('objects'))
    let turn = 0
    const chat: Chat = async (request, onDelta) => {
      if (request.format) throw new Error('not scripted')
      const step = steps[turn++]!
      if (step.content) onDelta(step.content)
      return { content: step.content ?? '', toolCalls: step.toolCalls ?? [] }
    }
    const conversation = createConversation({ chat, library: null, salvage: { classes, recipes: [], owned: () => store.objects() }, inventory: () => store.list(), model: 'm', now: () => TODAY })
    const answer = await conversation.send(question, () => {}, new AbortController().signal)
    return answer.blocks.filter((block): block is SalvageBlock => block.type === 'salvage')
  }
  const lookUp = (object: string): ToolCall => ({ function: { name: 'get_object_breakdown', arguments: { object } } })

  it('REQ-SALV-2 REQ-SALV-5 the hybrid warning is shown even when the model looks the object up without the word "hybrid"', async () => {
    const blocks = await ask([{ toolCalls: [lookUp('RAV4')] }, { content: 'Start with the battery.' }], 'What can I strip from my RAV4 hybrid?')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.breakdown.variantNotes.join(' ')).toContain('It can kill')
    expect(blocks[0]!.breakdown.components.map((part) => part.name)).toContain('High-voltage traction battery')
  })

  it('REQ-SALV-1 one object looked up twice is shown once, in its fullest form', async () => {
    const blocks = await ask([{ toolCalls: [lookUp('RAV4'), lookUp('RAV4 hybrid')] }, { content: 'Done.' }], 'What can I salvage from my RAV4 hybrid?')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]!.breakdown.variantNotes).toHaveLength(1)
  })

  it('REQ-SALV-3 a breakdown stored with an object must be well formed and of bounded size', async () => {
    const part = { name: 'Element', material: '', quantity: 1, unit: '', uses: ['Heat'], tools: [], difficulty: 'easy', hazards: '', category: 'other', removed: false }
    const breakdown = (components: unknown[]) => ({ object: 'Kettle', className: 'Compact SUV', origin: 'reviewed', hazards: [], variantNotes: [], sources: [], components })
    await expect(store.apply([{ op: 'add_object', name: 'Kettle', breakdown: breakdown([null]) }])).rejects.toThrow()
    await expect(store.apply([{ op: 'add_object', name: 'Kettle', breakdown: breakdown(Array.from({ length: 500 }, () => part)) }])).rejects.toThrow()
    expect(await store.objects()).toEqual([])
    await store.apply([{ op: 'add_object', name: 'Kettle', breakdown: breakdown([part]) }])
    // Whatever the screen sent, a stored breakdown is always labelled as generated.
    expect((await store.objects())[0]!.breakdown).toMatchObject({ origin: 'generated', className: '' })
  })

  it('REQ-SALV-3 a damaged breakdown in the file does not stop the supplies or the recipes from loading', async () => {
    await fs.writeFile(path.join(dir, 'inventory.json'), JSON.stringify({ version: 1, items: [], objects: [{ id: 'object-1', name: 'Kettle', location: '', addedAt: 't', removed: [], breakdown: { components: [null] } }] }))
    const objects = await store.objects()
    expect(objects).toHaveLength(1)
    expect(breakdownOfOwned(objects[0]!, [])).toBeNull()
    expect(whatCanBeMade((await loadRecipes(content('recipes'))).entries, [], objects, [], TODAY).every((recipe) => recipe.status === 'missing-inputs')).toBe(true)
  })

  it('REQ-SALV-4 a recipe input is covered only by something that is what the recipe asks for', async () => {
    const { entries: recipes } = await loadRecipes(content('recipes'))
    const light = (stock: InventoryItem[]) => whatCanBeMade(recipes, stock, [], [], TODAY).find((recipe) => recipe.id === '12v-lighting')!.inputs[0]!
    expect(light([item('AA batteries')]).status).toBe('missing')
    expect(light([item('Battery')]).status).toBe('missing')
    expect(light([item('Car battery')])).toMatchObject({ status: 'have', from: ['Car battery'] })
    expect(light([item('Old 12 V battery from the truck')]).status).toBe('have')
  })

  it('REQ-SALV-2 everyday words do not bring up a breakdown or a generated one', async () => {
    const { entries: classes } = await loadObjectClasses(content('objects'))
    expect(findObjectClasses(classes, 'What can I use to escape from a locked room?')).toEqual([])
    expect(findObjectClasses(classes, 'What can I get out of my Ford Escape?').map((match) => match.entry.id)).toEqual(['compact-suv'])
    expect(isSalvageQuestion('Which part of Ontario is coldest?')).toBe(false)
    expect(isSalvageQuestion('What parts can I strip from my RAV4?')).toBe(true)
    for (const question of ['How do I strip paint from a canoe?', 'What can I use to start a fire from wet wood?', 'What can I use from my first aid kit for a burn?']) expect(isSalvageRequest(question), question).toBe(false)
    expect(isSalvageRequest('What can I salvage from a wood stove?')).toBe(true)
    expect(isMakeQuestion('What can I make for dinner with rice and beans?')).toBe(false)
    expect(isMakeQuestion('What can I make with what I have?')).toBe(true)
  })

  it('REQ-NOTE-1 two notes saved at once with the same title both survive, and a title is one line', async () => {
    const notes = createNoteStore(path.join(dir, 'notes'))
    const saved = await Promise.all([notes.save({ title: 'Water', body: 'one' }), notes.save({ title: 'Water', body: 'two' })])
    expect(saved.map((note) => note.id).sort()).toEqual(['water', 'water-2'])
    expect((await notes.list()).map((note) => note.body).sort()).toEqual(['one', 'two'])
    await expect(notes.save({ title: 'Line one\nLine two', body: '' })).rejects.toThrow()
    // A file made by hand with capitals is not overwritten by a new note of the same name.
    await fs.writeFile(path.join(dir, 'notes', 'Cache.md'), '# Mine\n\nkeep\n')
    expect((await notes.save({ title: 'Cache', body: 'new' })).id).toBe('cache-2')
    expect(await fs.readFile(path.join(dir, 'notes', 'Cache.md'), 'utf8')).toContain('keep')
  })
})
