import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import type { Chat, ChatRequest, ToolCall } from '../src/main/agent/ollamaClient'
import { createPeopleStore, type PeopleStore } from '../src/main/people'
import { planToHtml } from '../src/main/planPrint'
import { createPlanStore, planFromInput } from '../src/main/plans'
import { createProposalBook } from '../src/main/proposals'
import type { ProposalBlock } from '../src/shared/blocks/types'
import { peopleForModel, recordedNames, summarisePeople, type Person } from '../src/shared/people'
import type { Plan } from '../src/shared/plan'
import type { PlanInput } from '../src/shared/planSchema'
import { tempDir } from './helpers'

const NOW = new Date('2026-11-18T12:00:00Z')
const SAM = { name: 'Sam', age: 41, role: 'nurse', skills: ['first aid', 'cooking'], conditions: ['asthma'], needs: ['inhaler'], capacity: 'full', notes: 'Calm under pressure' }
const PLAN: PlanInput = {
  title: 'A week at the cabin',
  situation: { place: 'Cabin' },
  objectives: ['Stay warm'],
  phases: [{ title: 'First day', tasks: [{ title: 'Cut firewood', who: ['alex', 'Nobody'] }, { title: 'Set up the first aid corner', who: ['Sam'] }, { title: 'Rest' }] }],
}

describe('people', () => {
  let dir: string
  let store: PeopleStore
  beforeEach(async () => {
    dir = await tempDir()
    store = createPeopleStore(path.join(dir, 'people.json'), () => NOW)
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))
  const addThree = () =>
    store.apply([
      { op: 'add', person: SAM },
      { op: 'add', person: { name: 'Alex', age: 35, skills: ['hunting', 'first aid'] } },
      { op: 'add', person: { name: 'Mina', age: 9, capacity: 'light', needs: ['glasses'] } },
    ])

  it('REQ-PPL-1 stores a person with name, age, role, skills, conditions, needs, capacity and notes in people.json', async () => {
    const [sam] = await store.apply([{ op: 'add', person: SAM }])
    expect(sam).toMatchObject({ ...SAM, addedAt: NOW.toISOString() })
    expect(sam!.id).toMatch(/^person-/)
    expect(JSON.parse(await fs.readFile(path.join(dir, 'people.json'), 'utf8'))).toMatchObject({ version: 1, people: [SAM] })
    // Only a name is required; everything else starts empty and able for any work.
    const [, alex] = await store.apply([{ op: 'add', person: { name: '  Alex ' } }])
    expect(alex).toMatchObject({ name: 'Alex', age: null, role: '', skills: [], conditions: [], needs: [], capacity: 'full', notes: '' })
  })

  it('REQ-PPL-1 an update changes only the fields it names; a bad change set changes nothing', async () => {
    const [sam] = await store.apply([{ op: 'add', person: SAM }])
    const [changed] = await store.apply([{ op: 'update', id: sam!.id, person: { capacity: 'light', conditions: ['asthma', 'sprained ankle'] } }])
    expect(changed).toMatchObject({ name: 'Sam', skills: ['first aid', 'cooking'], capacity: 'light', conditions: ['asthma', 'sprained ankle'] })
    await expect(store.apply([{ op: 'add', person: { name: 'Jo' } }, { op: 'remove', id: 'person-gone' }])).rejects.toThrow(/no longer in the list/)
    await expect(store.apply([{ op: 'add', person: { name: '' } }])).rejects.toThrow()
    await expect(store.apply([{ op: 'add', person: { name: 'Jo', age: 400 } }])).rejects.toThrow()
    await expect(store.apply([{ op: 'add', person: { name: 'Jo', capacity: 'superhuman' } }])).rejects.toThrow()
    expect((await store.list()).map((person) => person.name)).toEqual(['Sam'])
    await store.apply([{ op: 'remove', id: sam!.id }])
    expect(await store.list()).toEqual([])
  })

  it('REQ-PPL-1 two changes made at once are both kept', async () => {
    await Promise.all([store.apply([{ op: 'add', person: { name: 'A' } }]), store.apply([{ op: 'add', person: { name: 'B' } }])])
    expect((await store.list()).map((person) => person.name).sort()).toEqual(['A', 'B'])
  })

  it('REQ-PPL-6 summarises the headcount, who can work, and each skill and need with who has it', async () => {
    const summary = summarisePeople(await addThree())
    expect(summary).toMatchObject({ total: 3, byCapacity: { full: 2, light: 1, care: 0 }, children: 1 })
    expect(summary.skills).toEqual([{ skill: 'first aid', who: ['Sam', 'Alex'] }, { skill: 'cooking', who: ['Sam'] }, { skill: 'hunting', who: ['Alex'] }])
    expect(summary.needs).toEqual([{ need: 'glasses', who: ['Mina'] }, { need: 'inhaler', who: ['Sam'] }])
  })

  it('REQ-PPL-3 a plan keeps only the names of recorded people on a task, and is for all of them unless it says otherwise', () => {
    expect(recordedNames(['alex', 'Nobody', 'ALEX'], ['Sam', 'Alex'])).toEqual(['Alex'])
    const plan = planFromInput(PLAN, 'plan-a', NOW, () => undefined, ['Sam', 'Alex', 'Mina'])
    expect(plan.phases[0]!.tasks.map((task) => task.who)).toEqual([['Alex'], ['Sam'], []])
    expect(plan.situation.people).toBe(3)
    expect(planFromInput({ ...PLAN, situation: { place: 'Cabin', people: 2 } }, 'plan-a', NOW, () => undefined, ['Sam', 'Alex', 'Mina']).situation.people).toBe(2)
    // With nobody recorded, no name is kept and the headcount stays unknown.
    const alone = planFromInput(PLAN, 'plan-a', NOW, () => undefined)
    expect(alone.phases[0]!.tasks.map((task) => task.who)).toEqual([[], [], []])
    expect(alone.situation.people).toBeNull()
  })

  it('REQ-PPL-3 the printed plan names who does each task, and a plan saved before tasks named people still opens', async () => {
    const plan = planFromInput(PLAN, 'plan-a', NOW, () => undefined, ['Sam', 'Alex'])
    expect(planToHtml(plan)).toContain('Who: Alex')
    const plans = createPlanStore(path.join(dir, 'plans'))
    const old = { ...plan, phases: plan.phases.map((phase) => ({ ...phase, tasks: phase.tasks.map(({ who: _who, ...task }) => task) })) } as unknown as Plan
    await fs.mkdir(path.join(dir, 'plans'))
    await fs.writeFile(path.join(dir, 'plans', 'plan-a.json'), JSON.stringify(old))
    expect((await plans.get('plan-a')).phases[0]!.tasks.map((task) => task.who)).toEqual([[], [], []])
  })

  describe('with the assistant', () => {
    async function ask(steps: { content?: string; toolCalls?: ToolCall[] }[], question: string, formatReply?: string) {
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
      const plans = createPlanStore(path.join(dir, 'plans'))
      const book = createProposalBook(async (kind, payloads) => {
        if (kind === 'people') await store.apply(payloads)
        if (kind === 'plan') for (const payload of payloads) await plans.save((payload as { plan: Plan }).plan)
      })
      const conversation = createConversation({ chat, library: null, people: () => store.list(), inventory: async () => [], plans, proposals: book, model: 'm', now: () => NOW })
      const answer = await conversation.send(question, () => {}, new AbortController().signal)
      return { answer, system: requests[0]!.messages[0]!.content, last: requests.at(-1)!.messages, formatRequests, book }
    }

    it('REQ-PPL-2 the standing instructions list each person with skills, conditions, needs and capacity, and say to plan around them', async () => {
      const people = await addThree()
      expect(peopleForModel(people).split('\n')[0]).toBe('- Sam, 41 (nurse): able for any work; skills: first aid, cooking; conditions: asthma; needs: inhaler; notes: Calm under pressure')
      const { system } = await ask([{ content: 'Hello.' }], 'Hello')
      expect(system).toContain('The people in the group. This list is complete and current')
      expect(system).toContain(`- Sam, 41 (nurse): able for any work; skills: first aid, cooking; conditions: asthma; needs: inhaler; notes: Calm under pressure [id: ${people[0]!.id}]`)
      expect(system).toContain('- Mina, 9: light duties only; no skills recorded; needs: glasses')
      expect(system).toContain('give none to someone who needs care')
    })

    it('REQ-PPL-2 the assistant can also look the people up, with a reminder of who may not be given heavy work', async () => {
      await addThree()
      const { answer, last } = await ask([{ toolCalls: [{ function: { name: 'list_people', arguments: {} } }] }, { content: 'Sam should treat the cut.' }], 'Who should treat a deep cut?')
      const listed = JSON.parse(last.find((message) => message.role === 'tool')!.content)
      expect(listed.people.map((person: { name: string; work: string }) => [person.name, person.work])).toEqual([['Sam', 'Able for any work'], ['Alex', 'Able for any work'], ['Mina', 'Light duties only']])
      expect(listed.note).toContain('none to someone who needs care')
      expect(answer.blocks.some((block) => block.type === 'text')).toBe(true)
    })

    it('REQ-PPL-2 with nobody recorded the assistant is told so, and to ask', async () => {
      const { system } = await ask([{ content: 'Hello.' }], 'Hello')
      expect(system).toContain('No people are recorded yet.')
      expect(system).not.toContain('The people in the group.')
    })

    it('REQ-PPL-4 a request for a supplies list or a plan is sized for the recorded people and asks who does each task', async () => {
      await addThree()
      const supplies = await ask([{ content: 'You will need food.' }], 'What am I missing for a week at the cabin?', '{"items": [{"name": "Rice", "quantity": 6, "unit": "kg"}]}')
      const request = supplies.formatRequests[0]!.messages.at(-1)!.content
      expect(request).toContain('There are 3 people in the group')
      expect(request).toContain('size every quantity for 3 people and include what each of them depends on')

      const planned = await ask([{ content: 'Here is the idea.' }], 'Make a plan for a week at the cabin.', JSON.stringify(PLAN))
      expect(planned.formatRequests.at(-1)!.messages.at(-1)!.content).toContain('give each task a "who" list with the names of the people who do it')
      const proposal = planned.answer.blocks.find((block): block is ProposalBlock => block.type === 'proposal' && block.proposal.kind === 'plan')!.proposal
      await planned.book.resolve(proposal.id, false)
    })

    it('REQ-PPL-4 with nobody recorded the request says nothing about people', async () => {
      const { formatRequests } = await ask([{ content: 'You will need food.' }], 'What am I missing for a week at the cabin?', '{"items": [{"name": "Rice"}]}')
      expect(formatRequests[0]!.messages.at(-1)!.content).not.toContain('people in the group')
    })

    it('REQ-PPL-5 the assistant only suggests changes to the people; they are made when the person accepts', async () => {
      const [sam] = await store.apply([{ op: 'add', person: SAM }])
      const call: ToolCall = { function: { name: 'propose_people_change', arguments: { summary: 'Jo joined; Sam hurt an ankle', changes: [{ op: 'add', person: { name: 'Jo', skills: ['carpentry'] } }, { op: 'update', id: sam!.id, person: { capacity: 'light', conditions: ['asthma', 'sprained ankle'] } }] } } }
      const { answer, book } = await ask([{ toolCalls: [call] }, { content: 'Suggested.' }], 'Jo the carpenter joined us and Sam sprained an ankle.')
      const proposal = answer.blocks.find((block): block is ProposalBlock => block.type === 'proposal')!.proposal
      expect(proposal).toMatchObject({ kind: 'people', status: 'pending' })
      expect(proposal.changes.map((change) => [change.label, change.detail])).toEqual([['Add Jo', 'Able for any work · skills: carpentry'], ['Change Sam', 'Light duties only · conditions: asthma, sprained ankle']])
      expect((await store.list()).map((person) => [person.name, person.capacity])).toEqual([['Sam', 'full']])
      await book.resolve(proposal.id, true, [1])
      expect((await store.list()).map((person) => [person.name, person.capacity])).toEqual([['Sam', 'light']])
    })

    it('REQ-PPL-5 a change written loosely by the model (fields beside "op", lists as text, age as text) is understood and still checked', async () => {
      const call: ToolCall = { function: { name: 'propose_people_change', arguments: { summary: 'Jo joined', changes: [{ op: 'add', name: 'Jo', age: '50', skills: 'carpentry, roofing', conditions: 'bad knee', role: null }] } } }
      const { answer, book } = await ask([{ toolCalls: [call] }, { content: 'Suggested.' }], 'Jo joined us.')
      const proposal = answer.blocks.find((block): block is ProposalBlock => block.type === 'proposal')!.proposal
      await book.resolve(proposal.id, true)
      expect(await store.list()).toMatchObject([{ name: 'Jo', age: 50, role: '', skills: ['carpentry', 'roofing'], conditions: ['bad knee'], capacity: 'full' }])
      const bad: ToolCall = { function: { name: 'propose_people_change', arguments: { summary: 'x', changes: [{ op: 'add', age: 50 }] } } }
      expect((await ask([{ toolCalls: [bad] }, { content: 'No.' }], 'Add someone.')).answer.blocks.some((block) => block.type === 'proposal')).toBe(false)
    })

    it('REQ-PPL-5 when the model says it added someone without suggesting it, the app asks for the change and puts it up for acceptance', async () => {
      const reply = JSON.stringify({ summary: 'Jo joined', changes: [{ op: 'add', person: { name: 'Jo', age: 50, role: 'carpenter', conditions: ['bad knee'] } }] })
      const { answer, formatRequests } = await ask([{ content: 'I have added Jo to the group.' }], 'Jo, a 50 year old carpenter with a bad knee, has joined us.', reply)
      expect(formatRequests).toHaveLength(1)
      const proposal = answer.blocks.find((block): block is ProposalBlock => block.type === 'proposal')!.proposal
      expect(proposal).toMatchObject({ kind: 'people', status: 'pending', changes: [{ label: 'Add Jo' }] })
      expect(await store.list()).toEqual([])
      // An ordinary question about people does not trigger it.
      expect((await ask([{ content: 'Sam.' }], 'Who in our group knows first aid?', reply)).formatRequests).toHaveLength(0)
    })

    it('REQ-PPL-3 with people recorded, the fixed shape asked for a plan requires every task to say who does it', async () => {
      await addThree()
      const planned = await ask([{ content: 'Here is the idea.' }], 'Make a plan for a week at the cabin.', JSON.stringify(PLAN))
      const schema = planned.formatRequests.at(-1)!.format as { properties: { phases: { items: { properties: { tasks: { items: { required: string[] } } } } } } }
      expect(schema.properties.phases.items.properties.tasks.items.required).toContain('who')
      const proposal = planned.answer.blocks.find((block): block is ProposalBlock => block.type === 'proposal' && block.proposal.kind === 'plan')!.proposal
      await planned.book.resolve(proposal.id, true)
      expect((await createPlanStore(path.join(dir, 'plans')).get(proposal.planId!)).phases[0]!.tasks.map((task) => task.who)).toEqual([['Alex'], ['Sam'], []])
    })

    it('REQ-PPL-5 a suggested change to someone who is not in the list is refused, and nothing is proposed', async () => {
      const call: ToolCall = { function: { name: 'propose_people_change', arguments: { summary: 'x', changes: [{ op: 'remove', id: 'person-nobody' }] } } }
      const { answer } = await ask([{ toolCalls: [call] }, { content: 'I could not.' }], 'Remove Pat.')
      expect(answer.blocks.some((block) => block.type === 'proposal')).toBe(false)
    })
  })
})
