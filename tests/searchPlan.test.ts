import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import type { Chat, ChatRequest, ToolCall } from '../src/main/agent/ollamaClient'
import type { Block, SearchPlanBlock } from '../src/shared/blocks/types'
import { isTopic } from '../src/shared/topics'
import { findLocationProfile, loadLocationProfiles, parseLocationProfile, searchPlanFromProfile } from '../src/shared/locations'

const DIR = path.resolve('content/locations')
const call = (name: string, args: Record<string, unknown>): ToolCall => ({ function: { name, arguments: args } })
const fenced = (kind: string, json: string) => `\`\`\`${kind}\n${json}\n\`\`\``
const planOf = (blocks: readonly Block[]) => blocks.find((block): block is SearchPlanBlock => block.type === 'search_plan')

async function ask(steps: { content?: string; toolCalls?: ToolCall[] }[], question: string) {
  const { profiles } = await loadLocationProfiles(DIR)
  const requests: ChatRequest[] = []
  const formatRequests: ChatRequest[] = []
  const chat: Chat = async (request, onDelta) => {
    if (request.format) {
      formatRequests.push(request)
      throw new Error('not scripted')
    }
    requests.push(structuredClone({ ...request }))
    const step = steps[requests.length - 1]!
    if (step.content) onDelta(step.content)
    return { content: step.content ?? '', toolCalls: step.toolCalls ?? [] }
  }
  const answer = await createConversation({ chat, library: null, locations: profiles, model: 'm' }).send(question, () => {}, new AbortController().signal)
  const toolResults = requests.at(-1)!.messages.filter((message) => message.role === 'tool').map((message) => message.content)
  return { answer, requests, toolResults, formatRequests }
}

describe('location profiles', () => {
  it('REQ-PLAN-6 the catalogue profiles load, each with zones, items, uses, priority, sources and a status', async () => {
    const { profiles, problems } = await loadLocationProfiles(DIR)
    expect(problems).toEqual([])
    expect(profiles.map((profile) => profile.id)).toEqual(['grocery-store', 'hardware-auto-store', 'pharmacy'])
    for (const profile of profiles) {
      expect(['draft', 'reviewed']).toContain(profile.status)
      expect(profile.hazards.length).toBeGreaterThan(0)
      for (const zone of profile.zones) for (const item of zone.items) expect(item.use.length, `${profile.id}: ${item.name}`).toBeGreaterThan(3)
    }
    // Nothing is marked reviewed until a person has checked it.
    expect(profiles.every((profile) => profile.status === 'draft')).toBe(true)
    expect(isTopic('scavenging')).toBe(true)
  })

  it('REQ-PLAN-6 finds the profile for a kind of place named in a sentence, preferring the most specific', async () => {
    const { profiles } = await loadLocationProfiles(DIR)
    const find = (text: string) => findLocationProfile(profiles, text)?.id ?? null
    expect(find("I've reached a pharmacy that is abandoned")).toBe('pharmacy')
    expect(find('We are outside an old drug store.')).toBe('pharmacy')
    expect(find('There is a supermarket down the road')).toBe('grocery-store')
    expect(find('searching a hardware store')).toBe('hardware-auto-store')
    expect(find('How do I treat frostbite?')).toBeNull()
    expect(find('I am storing drugs')).toBeNull()
  })

  it('REQ-PLAN-6 a search plan lists each zone, what is usually there, what it is for, shelf life and hazards, in priority order', async () => {
    const { profiles } = await loadLocationProfiles(DIR)
    const plan = searchPlanFromProfile(profiles.find((profile) => profile.id === 'pharmacy')!)
    expect(plan).toMatchObject({ type: 'search_plan', location: 'Pharmacy', origin: 'draft' })
    expect(plan.zones.map((zone) => zone.name)).toEqual(['Front shelves', 'Dispensary', 'Refrigerator', 'Stock room'])
    const front = plan.zones[0]!
    expect(front.where).toMatch(/shop floor/)
    const ranks = front.items.map((item) => ['critical', 'important', 'useful'].indexOf(item.priority))
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    expect(front.items[0]).toMatchObject({ name: 'Bandages, gauze and medical tape', use: 'Dressing wounds', priority: 'critical', category: 'medical' })
    expect(front.items.find((item) => item.name === 'Pain and fever tablets')).toMatchObject({ shelfLife: expect.stringContaining('past the printed date'), hazards: expect.stringContaining('liver') })
    expect(plan.hazards[0]).toMatch(/read the label/)
  })

  it('REQ-PLAN-6 rejects a malformed profile and skips it without losing the others', async () => {
    expect(() => parseLocationProfile('id: x\nname: X')).toThrow(/Invalid location profile/)
    // An unquoted comma inside {…} splits a value into stray keys; that is refused rather than silently truncating the name.
    const split = 'id: shop\nname: Shop\naliases: [shop]\nstatus: draft\nsources: []\nzones:\n  - name: Floor\n    items:\n      - {name: Bandages, gauze and tape, use: Wounds, priority: critical}\n'
    expect(() => parseLocationProfile(split)).toThrow(/Invalid location profile/)
    const dir = await fs.mkdtemp('/tmp/lbc-loc-')
    await fs.copyFile(path.join(DIR, 'pharmacy.yaml'), path.join(dir, 'pharmacy.yaml'))
    await fs.writeFile(path.join(dir, 'broken.yaml'), 'id: broken\nname: Broken\naliases: []\n')
    const { profiles, problems } = await loadLocationProfiles(dir)
    await fs.rm(dir, { recursive: true })
    expect(profiles.map((profile) => profile.id)).toEqual(['pharmacy'])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/^broken\.yaml: /)
  })
})

describe('search plans from the assistant', () => {
  it('REQ-PLAN-6 saying you are at a known kind of place produces its search plan, built from the catalogue', async () => {
    const { answer, toolResults } = await ask([{ toolCalls: [call('get_location_profile', { type: 'pharmacy' })] }, { content: 'Start with wound supplies.' }], "I've reached a pharmacy that is abandoned.")
    expect(toolResults[0]).toContain('The app is showing this search plan to the person as a checklist, marked as an unreviewed draft. Do not repeat it.')
    expect(JSON.parse(toolResults[0]!.split('\n\n')[0]!).id).toBe('pharmacy')
    const plan = planOf(answer.blocks)!
    expect(plan).toMatchObject({ location: 'Pharmacy', origin: 'draft' })
    expect(plan.zones.length).toBe(4)
    expect(answer.blocks.map((block) => block.type)).toEqual(['text', 'search_plan'])
    expect(answer.grounded).toBe(true)
  })

  it('REQ-PLAN-6 the search plan is shown even when the model does not ask for the profile', async () => {
    const { answer, requests } = await ask([{ content: 'Be careful in there.' }], 'We are at a looted grocery store, what should we look for?')
    expect(requests).toHaveLength(1)
    expect(planOf(answer.blocks)).toMatchObject({ location: 'Grocery store', origin: 'draft' })
  })

  it('REQ-PLAN-6 the search plan is not shown twice, and not at all for a question about something else', async () => {
    const twice = await ask([{ toolCalls: [call('get_location_profile', { type: 'drugstore' })] }, { content: 'x' }], 'I am in a pharmacy')
    expect(twice.answer.blocks.filter((block) => block.type === 'search_plan')).toHaveLength(1)
    const other = await ask([{ content: 'Warm water.' }], 'frostbite?')
    expect(planOf(other.answer.blocks)).toBeUndefined()
  })

  it('REQ-PLAN-7 a place with no profile gets a search plan written by the model, always labelled as generated', async () => {
    const written = JSON.stringify({ location: 'Veterinary clinic', hazards: ['Animal drugs are dosed differently.'], zones: [{ name: 'Treatment room', where: 'Past reception', items: [{ name: 'Syringes', use: 'Injections', priority: 'useful' }, { name: 'Sutures', use: 'Closing wounds', priority: 'critical', category: 'medical', shelf_life: 'Years, sealed' }, { name: 'Odd', use: 'Something', category: 'nonsense' }] }] })
    const { answer, toolResults } = await ask([{ toolCalls: [call('get_location_profile', { type: 'veterinary clinic' })] }, { content: fenced('search_plan', written) }], 'We found a veterinary clinic.')
    expect(toolResults[0]).toMatch(/There is no profile for "veterinary clinic" \(profiles exist for: grocery store, hardware and auto store, pharmacy\)\. Search the library/)
    const plan = planOf(answer.blocks)!
    expect(plan).toMatchObject({ location: 'Veterinary clinic', origin: 'generated', sources: [], hazards: ['Animal drugs are dosed differently.'] })
    expect(plan.zones[0]!.items.map((item) => [item.name, item.priority, item.category])).toEqual([['Sutures', 'critical', 'medical'], ['Odd', 'important', 'other'], ['Syringes', 'useful', 'other']])
    expect(plan.zones[0]!.items[0]!.shelfLife).toBe('Years, sealed')
  })

  it('REQ-PLAN-7 the model cannot pass its own search plan off as a catalogue one', async () => {
    const forged = JSON.stringify({ location: 'Bank', origin: 'reviewed', status: 'reviewed', zones: [{ name: 'Vault', items: [{ name: 'Cash', use: 'Tinder' }] }] })
    const { answer } = await ask([{ content: fenced('search_plan', forged) }], 'We are at a bank.')
    expect(planOf(answer.blocks)!.origin).toBe('generated')
  })
})
