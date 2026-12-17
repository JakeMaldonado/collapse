import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import type { Chat, ChatRequest, ToolCall } from '../src/main/agent/ollamaClient'
import { createInventoryStore } from '../src/main/inventory'
import { planToHtml } from '../src/main/planPrint'
import { createPlanStore, planFromInput, type PlanStore } from '../src/main/plans'
import { createProposalBook } from '../src/main/proposals'
import type { Block, Proposal } from '../src/shared/blocks/types'
import { diffPlans, formatMinutes, keepProgress, summarise, type Plan } from '../src/shared/plan'
import { planInput, type PlanInput } from '../src/shared/planSchema'
import type { SourceRef } from '../src/shared/types'
import { tempDir } from './helpers'

const NOW = new Date('2027-01-15T12:00:00Z')
const SOURCE: SourceRef = { ref: 1, book: 'med', bookTitle: 'Medical', topic: 'medical', path: 'Hypothermia', title: 'Hypothermia', passage: 'Insulate from the ground.' }
const SHELTER: PlanInput = planInput.parse({
  title: 'A week in a snow shelter',
  situation: { place: 'North of Longlac', lat: 49.8, lon: -86.5, date: '2027-01-15', duration_days: 7, people: 1, constraints: ['No vehicle'] },
  objectives: ['Stay warm and dry for seven nights'],
  phases: [
    { title: 'Before dark', tasks: [{ title: 'Pile snow for a quinzhee', why: 'It must settle for two hours.', minutes: 90, supplies: ['Shovel'], hazards: ['Sweating soaks your layers'], cite: [1, 9] }, { title: 'Gather firewood', minutes: 60 }] },
    { title: 'First night', tasks: [{ title: 'Hollow out the shelter', minutes: 120, hazards: ['Poke a vent hole or you can suffocate'] }] },
  ],
  supplies: [{ name: 'Shovel', quantity: 1, priority: 'critical', why: 'To move snow.' }, { name: 'Sleeping bag', quantity: 1, priority: 'critical' }, { name: 'Rice', quantity: 4, unit: 'kg' }],
  risks: [{ risk: 'Carbon monoxide from a stove inside', mitigation: 'Cook outside the shelter.' }],
  map: { markers: [{ lat: 49.81, lon: -86.52, label: 'Lake for water' }] },
})
const build = (input: PlanInput = SHELTER, id = 'plan-a'): Plan => planFromInput(input, id, NOW, (ref) => (ref === 1 ? SOURCE : undefined))
const call = (name: string, args: Record<string, unknown>): ToolCall => ({ function: { name, arguments: args } })

describe('plan model', () => {
  it('REQ-PLAN-1 REQ-PLAN-2 a plan carries its situation, objectives, ordered phases of tasks, supplies, risks and map', () => {
    const plan = build()
    expect(plan).toMatchObject({
      id: 'plan-a',
      title: 'A week in a snow shelter',
      situation: { place: 'North of Longlac', lat: 49.8, lon: -86.5, date: '2027-01-15', durationDays: 7, people: 1, constraints: ['No vehicle'] },
      objectives: ['Stay warm and dry for seven nights'],
      risks: [{ risk: 'Carbon monoxide from a stove inside', mitigation: 'Cook outside the shelter.' }],
      map: { markers: [{ lat: 49.81, lon: -86.52, label: 'Lake for water' }], lines: [], areas: [] },
    })
    expect(plan.phases.map((phase) => [phase.title, phase.tasks.map((task) => task.title)])).toEqual([['Before dark', ['Pile snow for a quinzhee', 'Gather firewood']], ['First night', ['Hollow out the shelter']]])
    // Each task has a title, why it matters, a time, the supplies it uses, its hazards and its sources.
    expect(plan.phases[0]!.tasks[0]).toEqual({ id: 't1', title: 'Pile snow for a quinzhee', why: 'It must settle for two hours.', minutes: 90, supplies: ['Shovel'], hazards: ['Sweating soaks your layers'], cite: [1], who: [], done: false })
    expect(plan.phases[0]!.tasks[1]).toMatchObject({ id: 't2', why: '', supplies: [], hazards: [], cite: [], done: false })
    // The sources travel with the plan; a citation number the tools never issued is dropped.
    expect(plan.sources).toEqual([SOURCE])
    expect(summarise(plan)).toMatchObject({ tasks: 3, done: 0, place: 'North of Longlac', lat: 49.8, lon: -86.5 })
    expect([formatMinutes(45), formatMinutes(120), formatMinutes(150), formatMinutes(null)]).toEqual(['45 min', '2 h', '2 h 30 min', ''])
  })

  it('REQ-PLAN-1 rejects a plan with no objectives, an empty phase or impossible coordinates', () => {
    const base = structuredClone(SHELTER) as Record<string, unknown>
    expect(planInput.safeParse({ ...base, objectives: [] }).success).toBe(false)
    expect(planInput.safeParse({ ...base, phases: [{ title: 'x', tasks: [] }] }).success).toBe(false)
    expect(planInput.safeParse({ ...base, situation: { place: 'x', lat: 120 } }).success).toBe(false)
    expect(planInput.safeParse({ ...base, title: ' ' }).success).toBe(false)
  })

  it('REQ-PLAN-4 says what was added, removed and changed between two versions of a plan', () => {
    const before = build()
    const revised: PlanInput = structuredClone(SHELTER)
    revised.situation.duration_days = 10
    revised.phases[0]!.tasks[0]!.minutes = 120
    revised.phases[0]!.tasks.splice(1, 1)
    revised.phases[1]!.tasks.push({ title: 'Build a raised snow bed', minutes: 30 })
    revised.supplies!.push({ name: 'Candle' })
    revised.supplies![2]!.quantity = 6
    revised.risks = []
    const diff = diffPlans(before, build(revised))
    expect(diff.added).toEqual(['Task: Build a raised snow bed (First night)', 'Supply: Candle'])
    expect(diff.removed).toEqual(['Task: Gather firewood', 'Risk: Carbon monoxide from a stove inside'])
    expect(diff.changed).toEqual(['Situation (place, date, duration or people)', 'Task: Pile snow for a quinzhee (time 1 h 30 min → 2 h)', 'Supply: Rice (4 kg → 6 kg)'])
    expect(diffPlans(before, build())).toEqual({ added: [], removed: [], changed: [] })
  })

  it('REQ-PLAN-4 an update keeps the done state of tasks that keep their title, and flags a removed task that was done', () => {
    const before = build()
    const progressed: Plan = { ...before, phases: before.phases.map((phase) => ({ ...phase, tasks: phase.tasks.map((task) => ({ ...task, done: task.id !== 't3' })) })) }
    const revised: PlanInput = structuredClone(SHELTER)
    revised.phases[0]!.tasks.splice(1, 1)
    const after = keepProgress(progressed, build(revised))
    expect(after.phases.flatMap((phase) => phase.tasks.map((task) => [task.title, task.done]))).toEqual([['Pile snow for a quinzhee', true], ['Hollow out the shelter', false]])
    expect(diffPlans(progressed, after).removed).toEqual(['Task: Gather firewood (already done)'])
  })

  it('REQ-PLAN-9 prints as a checklist with a box per task, hazards, and done tasks ticked', () => {
    const plan = build()
    const done: Plan = { ...plan, title: 'Shelter <b>plan</b>', phases: plan.phases.map((phase, index) => (index === 0 ? { ...phase, tasks: phase.tasks.map((task, at) => ({ ...task, done: at === 0 })) } : phase)) }
    const html = planToHtml(done)
    expect(html).toContain('<h1>Shelter &#60;b&#62;plan&#60;/b&#62;</h1>')
    expect(html).not.toContain('<b>plan</b>')
    expect(html).toContain('Place: North of Longlac · Coordinates: 49.80000, -86.50000 · Date: 2027-01-15 · Duration: 7 days · People: 1')
    expect(html.match(/<span class="box">/g)).toHaveLength(3 + 3)
    expect(html).toContain('<span class="box">&#10003;</span><div><strong>Pile snow for a quinzhee</strong> <span class="time">1 h 30 min</span>')
    expect(html).toContain('<p class="hazard">Danger: Poke a vent hole or you can suffocate</p>')
    expect(html).toContain('<h2>Supplies</h2>')
    expect(html).toContain('Carbon monoxide from a stove inside — Cook outside the shelter.')
    expect(html).not.toMatch(/<script|https?:/)
  })
})

describe('plan store and the assistant', () => {
  let dir: string
  let store: PlanStore
  beforeEach(async () => {
    dir = await tempDir()
    store = createPlanStore(path.join(dir, 'plans'), () => NOW)
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))

  it('REQ-PLAN-3 saves a plan, persists which tasks are checked, and lists plans newest first', async () => {
    await store.save(build())
    const checked = await store.setTaskDone('plan-a', 't2', true)
    expect(checked.phases[0]!.tasks.map((task) => task.done)).toEqual([false, true])
    // Read back from disk by a fresh store: the check state survived.
    const reopened = createPlanStore(path.join(dir, 'plans'))
    expect((await reopened.get('plan-a')).phases[0]!.tasks[1]!.done).toBe(true)
    expect(await reopened.list()).toEqual([{ id: 'plan-a', title: 'A week in a snow shelter', place: 'North of Longlac', updatedAt: NOW.toISOString(), tasks: 3, done: 1, lat: 49.8, lon: -86.5 }])
    await store.setTaskDone('plan-a', 't2', false)
    expect((await store.get('plan-a')).phases[0]!.tasks[1]!.done).toBe(false)
    await store.remove('plan-a')
    expect(await store.list()).toEqual([])
  })

  it('REQ-PLAN-3 the plan view checks its supplies against the inventory as it is now', async () => {
    await store.save(build())
    const inventory = createInventoryStore(path.join(dir, 'inventory.json'), () => NOW)
    await inventory.apply([{ op: 'add', item: { name: 'Snow shovel' } }, { op: 'add', item: { name: 'Rice', quantity: 1, unit: 'kg' } }])
    const view = await store.view('plan-a', await inventory.list())
    expect(view.supplies.map((line) => [line.name, line.status, line.missingQuantity])).toEqual([['Sleeping bag', 'missing', 1], ['Rice', 'partial', 3], ['Shovel', 'have', 0]])
    expect(view.plan.id).toBe('plan-a')
  })

  it('REQ-PLAN-3 refuses an id that is not a plan, an unknown task, and a path that is not a plan file', async () => {
    await store.save(build())
    await expect(store.get('plan-zzz')).rejects.toThrow('That plan does not exist.')
    await expect(store.get('../inventory')).rejects.toThrow('That plan does not exist.')
    await expect(store.get(42)).rejects.toThrow('That plan does not exist.')
    await expect(store.setTaskDone('plan-a', 't99', true)).rejects.toThrow(/no longer in the plan/)
    await expect(store.setTaskDone('plan-a', 't1', 'yes')).rejects.toThrow(/could not be updated/)
    expect(store.newId()).toMatch(/^plan-[a-z0-9-]+$/)
  })

  describe('suggested by the assistant', () => {
    async function ask(steps: { content?: string; toolCalls?: ToolCall[] }[], question: string) {
      const requests: ChatRequest[] = []
      const chat: Chat = async (request, onDelta) => {
        if (request.format) throw new Error('not scripted')
        requests.push(structuredClone({ ...request }))
        const step = steps[requests.length - 1]!
        if (step.content) onDelta(step.content)
        return { content: step.content ?? '', toolCalls: step.toolCalls ?? [] }
      }
      const book = createProposalBook(async (_kind, payloads) => {
        for (const payload of payloads) await store.save((payload as { plan: Plan }).plan)
      })
      const conversation = createConversation({ chat, library: null, plans: store, proposals: book, model: 'm', now: () => NOW })
      const answer = await conversation.send(question, () => {}, new AbortController().signal)
      const toolResults = requests.at(-1)!.messages.filter((message) => message.role === 'tool').map((message) => message.content)
      const proposal = answer.blocks.find((block): block is Extract<Block, { type: 'proposal' }> => block.type === 'proposal')?.proposal as Proposal | undefined
      return { answer, requests, toolResults, book, proposal }
    }
    const SITUATION = 'I am at 49.8, -86.5, it is winter, I need a shelter here for a week.'

    it('REQ-PLAN-1 the assistant proposes a plan; it is saved only when accepted, and can then be opened', async () => {
      const { proposal, toolResults, book, requests } = await ask([{ toolCalls: [call('propose_plan', { plan: SHELTER })] }, { content: 'I have suggested a plan.' }], SITUATION)
      expect(requests[0]!.messages[0]!.content).toContain('make a plan with propose_plan rather than only describing one')
      expect(requests[0]!.messages[0]!.content).toContain('No plans are saved yet.')
      expect(toolResults[0]).toMatch(/It is NOT saved yet/)
      expect(proposal).toMatchObject({ kind: 'plan', summary: 'A week in a snow shelter', status: 'pending', atomic: true })
      expect(proposal!.planId).toMatch(/^plan-/)
      expect(proposal!.changes.map((change) => [change.label, change.detail])).toEqual([
        ['2 phases, 3 tasks', 'Before dark → First night'],
        ['3 supplies listed', 'checked against your inventory when you open the plan'],
        ['1 risk noted', ''],
      ])
      expect(await store.list()).toEqual([])

      await book.resolve(proposal!.id, true)
      const saved = await store.get(proposal!.planId)
      expect(saved.title).toBe('A week in a snow shelter')
      expect(saved.phases[0]!.tasks[0]).toMatchObject({ title: 'Pile snow for a quinzhee', minutes: 90, done: false })
    })

    it('REQ-PLAN-1 a rejected plan is not saved, and a malformed plan is explained to the model', async () => {
      const { proposal, book } = await ask([{ toolCalls: [call('propose_plan', { plan: SHELTER })] }, { content: 'x' }], SITUATION)
      await book.resolve(proposal!.id, false)
      expect(await store.list()).toEqual([])
      const bad = await ask([{ toolCalls: [call('propose_plan', { plan: { title: 'x', situation: {}, objectives: [], phases: [] } })] }, { content: 'x' }], SITUATION)
      expect(bad.toolResults[0]).toMatch(/The call failed:/)
      expect(bad.proposal).toBeUndefined()
    })

    it('REQ-PLAN-4 an update shows what would be added, removed and changed before the person accepts', async () => {
      const original = build(SHELTER, 'plan-a')
      await store.save({ ...original, phases: original.phases.map((phase) => ({ ...phase, tasks: phase.tasks.map((task) => ({ ...task, done: task.id === 't1' })) })) })
      const revised: PlanInput = structuredClone(SHELTER)
      revised.phases[0]!.tasks.splice(1, 1)
      revised.phases[1]!.tasks.push({ title: 'Build a raised snow bed', minutes: 30 })
      revised.phases[1]!.tasks[0]!.minutes = 180

      const { proposal, requests, toolResults, book } = await ask([{ toolCalls: [call('get_plan', { id: 'plan-a' })] }, { toolCalls: [call('propose_plan_update', { id: 'plan-a', plan: revised })] }, { content: 'Suggested.' }], 'The snow is too shallow for firewood runs; change the plan.')
      expect(requests[0]!.messages[0]!.content).toContain('Saved plans (id — title): plan-a — A week in a snow shelter (1/3 done)')
      expect(JSON.parse(toolResults[0]!).phases[0].tasks[0]).toMatchObject({ title: 'Pile snow for a quinzhee', done: true })
      expect(proposal).toMatchObject({ kind: 'plan', summary: 'Update “A week in a snow shelter”', atomic: true, planId: 'plan-a' })
      expect(proposal!.changes.map((change) => change.label)).toEqual([
        'Add Task: Build a raised snow bed (First night)',
        'Remove Task: Gather firewood',
        'Change Task: Hollow out the shelter (time 2 h → 3 h)',
      ])
      // Nothing has changed until it is accepted.
      expect((await store.get('plan-a')).phases[0]!.tasks).toHaveLength(2)
      await book.resolve(proposal!.id, true)
      const saved = await store.get('plan-a')
      expect(saved.phases.flatMap((phase) => phase.tasks.map((task) => [task.title, task.done]))).toEqual([['Pile snow for a quinzhee', true], ['Hollow out the shelter', false], ['Build a raised snow bed', false]])
      expect(saved.createdAt).toBe(original.createdAt)
    })

    it('REQ-PLAN-4 an update that changes nothing, or names a plan that does not exist, suggests nothing', async () => {
      await store.save(build(SHELTER, 'plan-a'))
      const same = await ask([{ toolCalls: [call('propose_plan_update', { id: 'plan-a', plan: SHELTER })] }, { content: 'x' }], 'q')
      expect(same.toolResults[0]).toMatch(/is the same as the saved one/)
      expect(same.proposal).toBeUndefined()
      const missing = await ask([{ toolCalls: [call('propose_plan_update', { id: 'plan-nope', plan: SHELTER }), call('get_plan', { id: 'plan-nope' })] }, { content: 'x' }], 'q')
      expect(missing.toolResults).toEqual(['The call failed: That plan does not exist.', 'The call failed: That plan does not exist.'])
    })
  })
})
