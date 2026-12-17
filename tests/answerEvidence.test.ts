import { describe, expect, it } from 'vitest'
import { createConversation, type AgentOptions } from '../src/main/agent/agent'
import { createSourceRegistry } from '../src/main/agent/sources'
import { createProposalBook } from '../src/main/proposals'

const old = { book: 'doc:md:old', path: 'page/1', page: 1, title: 'Earlier document', topic: 'medical', bookTitle: 'Notebook', passage: 'Long outdated passage unrelated to the current question', ref: 1 }
const unavailable = async (): Promise<never> => { throw Error('private path must stay hidden') }
const plans = { list: async () => [], get: unavailable, newId: () => 'plan-test' }
async function ask(question: string, text: string, options: Partial<AgentOptions> = {}) {
  const prompts: string[] = []
  const conversation = createConversation({
    library: null, model: 'test',
    chat: async (request, emit) => {
      prompts.push(request.messages[0]!.content)
      const content = request.format ? '{}' : text
      emit(content)
      return { content, toolCalls: [] }
    },
    ...options,
  }, { sources: [old], pastTurns: [] })
  const answer = await conversation.send(question, () => {}, new AbortController().signal)
  return { answer, prompt: prompts[0] }
}

describe('offline evidence', () => {
  it('REQ-AI-7 old and invented citations plus unavailable conditions cannot remove warnings', async () => {
    const { answer } = await ask('Fever at 49.8, -86.5?', 'Fixture [1, 99]', { conditions: () => 'unavailable' })
    expect(answer.grounded).toBe(false)
    expect(answer.medicalUnsourced).toBe(true)
    expect(answer.evidence).toMatchObject({ archived: [1], missing: [99], current: [] })
  })
  it('REQ-LIB-4 versions, passages and pages are distinct, even when shorter', () => {
    const registry = createSourceRegistry([old])
    const newer = { ...old, title: 'Latest', passage: 'Current' }
    const ref = registry.add(newer)
    expect(ref).not.toBe(1)
    expect(registry.get(ref)).toMatchObject({ title: 'Latest', passage: 'Current' })
    expect(registry.get(1)).toEqual(old)
    expect(registry.add({ ...newer, passage: 'Other' })).not.toBe(ref)
    expect(registry.add({ ...newer, page: 2 })).not.toBe(ref)
    expect(registry.add(newer)).toBe(ref)
  })
  it('REQ-AI-8 failed reads report unavailable records without leaking paths or deriving empty-inventory checks', async () => {
    const { answer, prompt } = await ask('What do we need?', '```supplies\n{"items":[{"name":"water"}]}\n```', {
      inventory: unavailable, people: unavailable, plans: { ...plans, list: unavailable },
    })
    expect(prompt).toMatch(/unavailable.*supplies.*people.*plans/i)
    expect(prompt).not.toMatch(/No people are recorded|not recorded any supplies|No plans are saved|private path/)
    expect(answer.evidence?.unavailable).toEqual(['Supplies', 'People', 'Plans'])
    expect(answer.blocks.some(b => b.type === 'supplies')).toBe(false)
  })
  it('REQ-AI-8 invalid structured plan reply has an explicit no-save status', async () => {
    const proposals = createProposalBook(async () => { throw Error('unexpected write') })
    const { answer } = await ask('Create a plan', 'Plan saved.', { plans, proposals })
    expect(answer.evidence?.failed).toContain('plan')
    expect(answer.blocks.some(b => b.type === 'proposal')).toBe(false)
  })
})

it('REQ-AI-7 a current reference with an unrelated subject cannot clear a medical warning', async () => {
  const library = {
    baseUrl: 'http://localhost', listBooks: async () => [], articleUrl: () => '',
    search: async () => ({
      query: 'fixture', groups: [{
        book: { id:'med', title:'Test book', topic:'medical', summary:'', language:'eng', articleCount:1, hasFullText:true, kind:'zim' as const },
        total: 1, timedOut: false,
        hits:[{ bookId:'med', title:'Fixture', path:'a', kind:'text' as const, snippet:[{ text:'Unrelated passage', match:false }] }],
      }], slowBooks:[], tookMs:1,
    }),
  }
  const { answer } = await ask('Fever?', '', {
    library,
    chat: async request => request.messages.some(m => m.role === 'tool')
      ? { content:'Fixture [2]', toolCalls:[] }
      : { content:'', toolCalls:[{ function:{ name:'search_library', arguments:{query:'fixture'} } }] },
  })
  expect(answer.sources.map(s => s.ref)).toEqual([2])
  expect(answer.medicalUnsourced).toBe(true)
  expect(answer.grounded).toBe(false)
})
