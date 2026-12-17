import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import { createChat, OllamaError, type Chat, type ChatRequest, type ChatResult, type ToolCall } from '../src/main/agent/ollamaClient'
import { mightBeJsonToolCall, parseJsonToolCall } from '../src/main/agent/protocol'
import { citedRefs } from '../src/main/agent/sources'
import { isMedicalQuestion } from '../src/main/agent/medical'
import type { Library } from '../src/main/library'
import type { AskEvent, Book, SearchResponse } from '../src/shared/types'

const FROSTBITE_HTML = fs.readFileSync('tests/fixtures/zim-src/Frostbite.html', 'utf8')
const BOOKS: Book[] = [
  { id: 'med', title: 'Medical Encyclopedia', summary: '', language: 'eng', articleCount: 9, hasFullText: true, topic: 'medical', kind: 'zim' },
  { id: 'wiki', title: 'General Wiki', summary: '', language: 'eng', articleCount: 9, hasFullText: true, topic: 'general', kind: 'zim' },
]

/** An in-memory library: "frostbite" is found in both books, anything else in neither. */
const fakeLibrary = (): Library & { searches: { query: string; books?: readonly string[] }[] } => {
  const searches: { query: string; books?: readonly string[] }[] = []
  return {
    searches,
    baseUrl: 'http://library.test',
    listBooks: async () => BOOKS,
    articleUrl: (citation) => `http://library.test/content/${citation.book}/${citation.path}`,
    search: async (query, bookIds): Promise<SearchResponse> => {
      searches.push({ query, ...(bookIds ? { books: bookIds } : {}) })
      const wanted = BOOKS.filter((book) => !bookIds || bookIds.includes(book.id))
      const groups = /frostbite/i.test(query)
        ? wanted.map((book) => ({ book, total: 1, timedOut: false, hits: [{ bookId: book.id, title: 'Frostbite', path: 'Frostbite.html', kind: 'text' as const, snippet: [{ text: 'Rewarm in ', match: false }, { text: 'warm water', match: true }] }] }))
        : []
      return { query, groups, slowBooks: [], tookMs: 1 }
    },
  }
}
const articleFetch = (async (url: string | URL | Request) =>
  String(url).endsWith('/Frostbite.html') ? new Response(FROSTBITE_HTML) : new Response('missing', { status: 404 })) as typeof fetch

const call = (name: string, args: Record<string, unknown>): ToolCall => ({ function: { name, arguments: args } })
type Step = Partial<ChatResult> | Error | ((request: ChatRequest) => Partial<ChatResult>)

/** A model that replays a script, one step per request, and records what it was sent. */
function scripted(steps: Step[], formatReplies: string[] = []): { chat: Chat; requests: ChatRequest[]; formatRequests: ChatRequest[] } {
  const requests: ChatRequest[] = []
  const formatRequests: ChatRequest[] = []
  const chat: Chat = async (request, onDelta, signal) => {
    if (signal.aborted) throw new Error('aborted')
    // Requests for schema-constrained JSON (block repair, steps) are answered from their own list.
    if (request.format) {
      formatRequests.push(structuredClone({ ...request }))
      const reply = formatReplies[formatRequests.length - 1]
      if (reply === undefined) throw new Error('no reply scripted for a format request')
      return { content: reply, toolCalls: [] }
    }
    requests.push(structuredClone({ ...request }))
    const step = steps[requests.length - 1]
    if (!step) throw new Error(`the script has no step ${requests.length}`)
    if (step instanceof Error) throw step
    const result = typeof step === 'function' ? step(request) : step
    // Stream the text in two pieces, as a real model would.
    const content = result.content ?? ''
    const half = Math.ceil(content.length / 2)
    for (const piece of [content.slice(0, half), content.slice(half)]) if (piece) onDelta(piece)
    return { content, toolCalls: result.toolCalls ?? [] }
  }
  return { chat, requests, formatRequests }
}

async function ask(steps: Step[], question: string, extra: { numCtx?: number; library?: Library | null; formatReplies?: string[] } = {}) {
  const library = extra.library === undefined ? fakeLibrary() : extra.library
  const { chat, requests, formatRequests } = scripted(steps, extra.formatReplies)
  const conversation = createConversation({ chat, library, model: 'test-model', fetchImpl: articleFetch, now: () => new Date('2026-11-18T00:00:00Z'), ...(extra.numCtx ? { numCtx: extra.numCtx } : {}) })
  const events: AskEvent[] = []
  const answer = await conversation.send(question, (event) => events.push(event), new AbortController().signal)
  return { answer, events, requests, formatRequests, conversation, library }
}
const shown = (events: AskEvent[]): string => events.reduce((text, event) => (event.type === 'discard' ? '' : event.type === 'text' ? text + event.delta : text), '')
const toolMessages = (request: ChatRequest) => request.messages.filter((message) => message.role === 'tool')

describe('assistant', () => {
  const SEARCH = { toolCalls: [call('search_library', { query: 'frostbite treatment', sources: ['medical'] })] }
  const READ = { toolCalls: [call('read_article', { source: 'med', path: 'Frostbite.html' })] }

  it('REQ-AI-1 lets the model call tools, runs them, and streams an answer with citations that open the source', async () => {
    const { answer, events, requests, library } = await ask([{ content: 'Let me look that up.', ...SEARCH }, READ, { content: 'Rewarm the part in warm water for 20 to 30 minutes [1]. Do not rub it [1].' }], 'How do I treat frostbite?')

    expect(requests).toHaveLength(3)
    expect(requests[0]!.tools?.map((tool) => tool.function.name).slice(0, 2)).toEqual(['search_library', 'read_article'])
    expect((library as ReturnType<typeof fakeLibrary>).searches).toEqual([{ query: 'frostbite treatment', books: ['med'] }])
    // The search result, then the article text, were handed to the model.
    expect(JSON.parse(toolMessages(requests[1]!)[0]!.content).results[0]).toMatchObject({ ref: 1, title: 'Frostbite', source: 'med', path: 'Frostbite.html', snippet: 'Rewarm in warm water' })
    expect(toolMessages(requests[2]!)[1]!.content).toMatch(/^ref: 1\ntitle: Frostbite\nsource: Medical Encyclopedia\n\nFrostbite is an injury/)

    expect(events.filter((event) => event.type === 'activity').map((event) => event.type === 'activity' && event.text)).toEqual([
      'Searched the library for “frostbite treatment”: 1 result',
      'Read “Frostbite” in Medical Encyclopedia',
    ])
    // The lead-in before the tool call is withdrawn; only the answer remains on screen.
    expect(shown(events)).toBe('Rewarm the part in warm water for 20 to 30 minutes [1]. Do not rub it [1].')
    expect(answer.sources).toHaveLength(1)
    expect(answer.sources[0]).toMatchObject({ ref: 1, book: 'med', path: 'Frostbite.html', title: 'Frostbite', bookTitle: 'Medical Encyclopedia' })
    expect(answer.sources[0]!.passage).toContain('Rewarm the injured part in warm water')
    expect(events.at(-1)).toEqual({ type: 'done', answer })
  })

  it('REQ-AI-1 only lists sources the answer cites, and ignores numbers the tools never gave', async () => {
    const both = { toolCalls: [call('search_library', { query: 'frostbite' })] }
    const { answer } = await ask([both, { content: 'Use warm water [2], never hot [7].' }], 'frostbite?')
    expect(answer.sources.map((source) => [source.ref, source.book])).toEqual([[2, 'wiki']])
    expect(citedRefs('a [1][3] b [2, 4] c [x] d [3]')).toEqual([1, 3, 2, 4])
  })

  it('REQ-AI-1 tells the model what went wrong when it calls a tool badly, and carries on', async () => {
    const { answer, requests } = await ask(
      [{ toolCalls: [call('search_web', { q: 'x' }), call('read_article', { source: 'nope', path: 'A' }), call('search_library', {})] }, { content: 'I could not find that.' }],
      'anything',
    )
    const results = toolMessages(requests[1]!).map((message) => message.content)
    expect(results[0]).toMatch(/no tool named "search_web"/)
    expect(results[1]).toMatch(/The call failed: No source with id "nope"/)
    expect(results[2]).toMatch(/The call failed:/)
    expect(answer.text).toBe('I could not find that.')
  })

  it('REQ-AI-1 stops offering tools after six rounds so the model has to answer', async () => {
    const steps: Step[] = [...Array.from({ length: 6 }, () => SEARCH), { content: 'Final answer [1].' }]
    const { answer, requests } = await ask(steps, 'frostbite?')
    expect(requests).toHaveLength(7)
    expect(requests[5]!.tools).toBeDefined()
    expect(requests[6]!.tools).toBeUndefined()
    expect(answer.text).toBe('Final answer [1].')
  })

  it('REQ-AI-1 keeps source numbers stable across turns and drops old tool output from the context', async () => {
    const library = fakeLibrary()
    const { chat, requests } = scripted([SEARCH, { content: 'Warm water [1].' }, READ, { content: 'For 20 to 30 minutes [1].' }])
    const conversation = createConversation({ chat, library, model: 'm', fetchImpl: articleFetch })
    const signal = new AbortController().signal
    await conversation.send('Frostbite treatment?', () => {}, signal)
    const second = await conversation.send('For how long?', () => {}, signal)

    expect(second.sources.map((source) => source.ref)).toEqual([1])
    expect(second.sources[0]!.passage).toContain('20 to 30 minutes')
    const firstTurnResult = toolMessages(requests[2]!)[0]!.content
    expect(firstTurnResult).toMatch(/^\(Earlier tool result omitted/)
    expect(requests[2]!.messages.filter((message) => message.role === 'user').map((message) => message.content)).toEqual(['Frostbite treatment?', 'For how long?'])
  })

  it('REQ-AI-3 falls back to JSON tool calls when the model has no native tool support', async () => {
    const { answer, events, requests, conversation } = await ask(
      [
        new OllamaError('registry.ollama.ai/library/x does not support tools', 400),
        { content: '```json\n{"tool": "search_library", "arguments": {"query": "frostbite"}}\n```' },
        { content: 'Rewarm it in warm water [1].' },
      ],
      'How do I treat frostbite?',
    )

    expect(conversation.protocol()).toBe('json')
    expect(requests[0]!.tools).toBeDefined()
    expect(requests[1]!.tools).toBeUndefined()
    expect(requests[1]!.messages[0]!.content).toContain('To call one, reply with ONLY a JSON object')
    expect(requests[1]!.messages[0]!.content).toContain('- search_library:')
    // The result goes back as an ordinary message, since there is no tool role to use.
    const last = requests[2]!.messages.at(-1)!
    expect(last.role).toBe('user')
    expect(last.content).toMatch(/^Result of search_library:\n\{"results":\[\{"ref":1/)
    // The JSON tool call itself is never shown to the person.
    expect(events.filter((event) => event.type === 'text').map((event) => event.type === 'text' && event.delta).join('')).toBe('Rewarm it in warm water [1].')
    expect(answer.sources.map((source) => source.ref)).toEqual([1])
    expect(answer.grounded).toBe(true)
  })

  it('REQ-AI-3 reads JSON tool calls in the shapes models produce, and leaves ordinary text alone', () => {
    expect(parseJsonToolCall('{"tool":"a","arguments":{"q":1}}')).toEqual(call('a', { q: 1 }))
    expect(parseJsonToolCall(' ```\n{"name":"a","parameters":{}}\n``` ')).toEqual(call('a', {}))
    for (const text of ['Warm water works.', '{"steps": ["a"]}', '{"tool": 5}', '{broken', '']) expect(parseJsonToolCall(text), text).toBeNull()
  })

  it('REQ-AI-4 truncates an article at a section boundary when it will not fit, and tells the model', async () => {
    const { requests } = await ask([READ, { content: 'ok [1]' }], 'frostbite?', { numCtx: 1_650 })
    const text = toolMessages(requests[1]!)[0]!.content
    expect(text).toContain('Frostbite is an injury caused by freezing')
    expect(text).not.toContain('## Prevention')
    expect(text).toMatch(/\[Truncated to fit\. Not shown: the sections .*Prevention\. Call read_article again with "section" to read one of them\.\]/)
  })

  it('REQ-AI-4 does not mention truncation when the whole article fits', async () => {
    const { requests } = await ask([READ, { content: 'ok [1]' }], 'frostbite?')
    const text = toolMessages(requests[1]!)[0]!.content
    expect(text).toContain('## Prevention')
    expect(text).not.toContain('Truncated')
  })

  it('REQ-AI-5 marks an answer given without any library search as from memory', async () => {
    const { answer } = await ask([{ content: 'Rewarm it in warm water.' }], 'How do I treat frostbite?')
    expect(answer.grounded).toBe(false)
    expect(answer.sources).toEqual([])
  })

  it('REQ-AI-5 a search that finds nothing does not count as the library', async () => {
    const { answer } = await ask([{ toolCalls: [call('search_library', { query: 'zebra' })] }, { content: 'The library has nothing on that.' }], 'zebras?')
    expect(answer.grounded).toBe(false)
  })

  it('REQ-AI-5 an answer written after a search that found material counts as grounded', async () => {
    const { answer } = await ask([{ toolCalls: [call('search_library', { query: 'frostbite' })] }, { content: 'Warm water [1].' }], 'frostbite?')
    expect(answer.grounded).toBe(true)
  })

  it('REQ-AI-1 refuses an article path that would leave its book', async () => {
    const { requests } = await ask([{ toolCalls: [call('read_article', { source: 'med', path: '../wiki/Frostbite.html' }), call('read_article', { source: 'med', path: 'a/./b' })] }, { content: 'x' }], 'q')
    for (const result of toolMessages(requests[1]!)) expect(result.content).toMatch(/The call failed:.*must not contain \. or \.\. segments/s)
  })

  it('REQ-AI-5 with no library running, it answers without tools and says it is from memory', async () => {
    const { answer, requests } = await ask([{ content: 'From memory: warm water.' }], 'How do I treat frostbite?', { library: null })
    expect(requests[0]!.tools).toBeUndefined()
    expect(answer).toMatchObject({ grounded: false, medicalUnsourced: true })
  })

  it('REQ-AI-7 a medical answer that cites a medical source is not flagged', async () => {
    const { answer } = await ask([SEARCH, { content: 'Rewarm in warm water [1].' }], 'How do I treat frostbite?')
    expect(answer.sources[0]!.topic).toBe('medical')
    expect(answer.medicalUnsourced).toBe(false)
  })

  it('REQ-AI-7 a medical answer with no medical source is flagged, even when it cites something else', async () => {
    const general = { toolCalls: [call('search_library', { query: 'frostbite', sources: ['wiki'] })] }
    const { answer } = await ask([general, { content: 'Rewarm in warm water [1].' }], 'How do I treat frostbite?')
    expect(answer.sources[0]!.topic).toBe('general')
    expect(answer.medicalUnsourced).toBe(true)
  })

  it('REQ-AI-7 a question that is not medical is never flagged', async () => {
    const { answer } = await ask([{ content: 'Pile snow and hollow it out.' }], 'How do I build a quinzhee?')
    expect(answer.medicalUnsourced).toBe(false)
    expect(isMedicalQuestion('My friend has a fever and a swollen ankle')).toBe(true)
    expect(isMedicalQuestion('How do I sharpen an axe?')).toBe(false)
  })

  it('REQ-AI-1 gives the model the installed sources and the rule to cite them', async () => {
    const { requests } = await ask([{ content: 'x' }], 'q')
    const system = requests[0]!.messages[0]!
    expect(system.role).toBe('system')
    expect(system.content).toContain('- med — Medical Encyclopedia (topic: medical, Medical)')
    expect(system.content).toContain('cite it with its number in square brackets')
    expect(system.content).toContain('Today is 2026-11-18.')
  })

  it('REQ-AI-1 a stop request ends the turn with an error instead of an answer', async () => {
    const { chat } = scripted([{ content: 'never' }])
    const controller = new AbortController()
    controller.abort()
    await expect(createConversation({ chat, library: fakeLibrary(), model: 'm' }).send('q', () => {}, controller.signal)).rejects.toThrow('aborted')
  })
})

describe('assistant, across turns', () => {
  const SEARCH = { toolCalls: [call('search_library', { query: 'frostbite' })] }
  const converse = (steps: Step[], extra: { numCtx?: number; library?: Library | null } = {}) => {
    const { chat, requests } = scripted(steps)
    const conversation = createConversation({ chat, library: extra.library === undefined ? fakeLibrary() : extra.library, model: 'm', fetchImpl: articleFetch, ...(extra.numCtx ? { numCtx: extra.numCtx } : {}) })
    const say = (text: string, signal = new AbortController().signal) => conversation.send(text, () => {}, signal)
    return { say, requests }
  }
  const userTexts = (request: ChatRequest) => request.messages.filter((message) => message.role === 'user').map((message) => message.content)

  it('REQ-AI-4 forgets the oldest turns once history outgrows its share of the context', async () => {
    const long = 'x'.repeat(900)
    const { say, requests } = converse(Array.from({ length: 6 }, () => ({ content: long })), { numCtx: 2_500 })
    for (let turn = 1; turn <= 6; turn += 1) await say(`question ${turn}`)
    // The context is 3,000 characters; history may use 1,200 of them, which is one of these turns.
    expect(userTexts(requests[5]!)).toEqual(['question 5', 'question 6'])
    expect(userTexts(requests[1]!)).toEqual(['question 1', 'question 2'])
  })

  it('REQ-AI-1 a question that happens to begin "Result of" is kept in the history', async () => {
    const { say, requests } = converse([{ content: 'Toxic gas.' }, { content: 'Ventilate.' }])
    await say('Result of mixing bleach and ammonia?')
    await say('What then?')
    expect(userTexts(requests[1]!)).toEqual(['Result of mixing bleach and ammonia?', 'What then?'])
  })

  it('REQ-AI-1 a stopped turn is still remembered, so a follow-up has something to refer to', async () => {
    const controller = new AbortController()
    const { say, requests } = converse([SEARCH, { content: 'Later answer.' }])
    const stopping: Chat = async () => { throw new Error('aborted') }
    void stopping
    const first = say('How do I treat frostbite?', controller.signal)
    controller.abort()
    await first.catch(() => {})
    await say('And then?').catch(() => {})
    const last = requests.at(-1)!
    expect(userTexts(last)).toContain('How do I treat frostbite?')
    expect(last.messages.some((message) => message.role === 'assistant' && message.content === '(This answer was stopped before it was finished.)')).toBe(true)
  })

  it('REQ-AI-1 after the last tool round, the model is told to answer rather than call again', async () => {
    const { say, requests } = converse([...Array.from({ length: 6 }, () => SEARCH), { content: 'Answer [1].' }])
    await say('frostbite?')
    expect(requests[6]!.messages.at(-1)).toEqual({ role: 'user', content: expect.stringContaining('Write your answer now') })
  })

  it('REQ-AI-3 a fenced block streams in JSON mode, while a JSON tool call is still held back', () => {
    for (const text of ['', '{', '{"tool"', '`', '``', '```', '```j', '```json', '```json\n{"tool"', '```\n{']) expect(mightBeJsonToolCall(text), JSON.stringify(text)).toBe(true)
    for (const text of ['Warm', '```s', '```steps\n{"steps"', '```bash', 'a {']) expect(mightBeJsonToolCall(text), JSON.stringify(text)).toBe(false)
  })
})

describe('answer blocks', () => {
  const SEARCH = { toolCalls: [call('search_library', { query: 'frostbite treatment', sources: ['medical'] })] }
  const READ = { toolCalls: [call('read_article', { source: 'med', path: 'Frostbite.html' })] }
  const STEPS = '{"title": "Rewarming", "steps": [{"title": "Shelter", "instruction": "Get out of the wind [1].", "warning": "Do not rewarm if it may refreeze.", "time": "5 min", "image": 1, "cite": [1, 9]}, {"title": "Rewarm", "instruction": "Warm water, 37 to 39 C."}]}'
  const PROSE_STEPS = 'Do this:\n1. Get to shelter [1].\n2. Rewarm in warm water [1].'
  const fenced = (kind: string, json: string) => `\`\`\`${kind}\n${json}\n\`\`\``
  const blocksOf = (events: AskEvent[]) => events.flatMap((event) => (event.type === 'block' ? [[event.index, event.block.type]] : []))

  it('REQ-BLOCK-1 validates each block the model writes and returns typed blocks in order', async () => {
    const text = `Act quickly [1].\n\n${fenced('warning', '{"title": "Refreezing", "text": "Never rewarm twice."}')}\n${fenced('steps', STEPS)}\nThen rest.`
    const { answer } = await ask([SEARCH, READ, { content: text }], 'How do I treat frostbite?')

    expect(answer.blocks.map((block) => block.type)).toEqual(['text', 'warning', 'steps', 'text', 'sources'])
    expect(answer.blocks[0]).toEqual({ type: 'text', markdown: 'Act quickly [1].' })
    expect(answer.blocks[1]).toEqual({ type: 'warning', title: 'Refreezing', text: 'Never rewarm twice.' })
    const steps = answer.blocks[2]!
    expect(steps.type === 'steps' && steps.steps.map((step) => step.title)).toEqual(['Shelter', 'Rewarm'])
    expect(steps.type === 'steps' && steps.steps[0]).toMatchObject({ warning: 'Do not rewarm if it may refreeze.', time: '5 min', cite: [1] })
    expect(steps.type === 'steps' && steps.steps[1]).toMatchObject({ warning: '', time: '', image: null, cite: [] })
    expect(answer.text).toBe(text)
  })

  it('REQ-BLOCK-2 an answer that cites sources ends with a sources block listing them', async () => {
    const { answer } = await ask([SEARCH, { content: 'Warm water [1].' }], 'frostbite?')
    const last = answer.blocks.at(-1)!
    expect(last.type === 'sources' && last.sources.map((source) => [source.ref, source.book, source.path])).toEqual([[1, 'med', 'Frostbite.html']])
    const uncited = await ask([SEARCH, { content: 'Warm water.' }], 'frostbite?')
    expect(uncited.answer.blocks.map((block) => block.type)).toEqual(['text'])
  })

  it('REQ-BLOCK-2 a source cited only inside a step still appears in the sources block', async () => {
    const { answer } = await ask([SEARCH, READ, { content: fenced('steps', '{"steps": [{"title": "A", "instruction": "B", "cite": [1]}]}') }], 'How do I treat frostbite?')
    expect(answer.sources.map((source) => source.ref)).toEqual([1])
    expect(answer.blocks.map((block) => block.type)).toEqual(['steps', 'sources'])
  })

  it('REQ-BLOCK-3 a source card shows the passage the tool returned, not the model\'s wording', async () => {
    const searched = await ask([SEARCH, { content: 'The model paraphrases: soak it [1].' }], 'frostbite?')
    expect(searched.answer.sources[0]!.passage).toBe('Rewarm in warm water')
    const read = await ask([SEARCH, READ, { content: 'Soak it [1].' }], 'frostbite?')
    const toolText = toolMessages(read.requests[2]!)[1]!.content
    expect(toolText).toContain(read.answer.sources[0]!.passage)
    expect(read.answer.sources[0]!.passage).toContain('Rewarm the injured part in warm water, about 37 to 39 degrees Celsius')
  })

  it('REQ-BLOCK-4 a how-to answer written as prose is replaced by a summary and ordered steps from one constrained request', async () => {
    const howTo = `{"summary": "Rewarm gently [1].", "warnings": ["Never rewarm twice."], "steps": ${JSON.parse(STEPS).steps ? JSON.stringify(JSON.parse(STEPS).steps) : '[]'}}`
    const { answer, events, formatRequests } = await ask([SEARCH, { content: PROSE_STEPS }], 'How do I treat frostbite?', { formatReplies: [howTo] })

    expect(formatRequests).toHaveLength(1)
    expect(formatRequests[0]!.format).toMatchObject({ type: 'object', required: ['summary', 'steps'] })
    expect(formatRequests[0]!.messages.at(-1)!.content).toMatch(/in the order the steps are performed/)
    expect(formatRequests[0]!.messages.at(-2)).toEqual({ role: 'assistant', content: PROSE_STEPS })
    expect(answer.blocks.map((block) => block.type)).toEqual(['text', 'warning', 'steps', 'sources'])
    expect(answer.blocks[0]).toEqual({ type: 'text', markdown: 'Rewarm gently [1].' })
    const steps = answer.blocks[2]!
    expect(steps.type === 'steps' && steps.steps.map((step) => step.title)).toEqual(['Shelter', 'Rewarm'])
    // The prose streamed first is withdrawn, so the procedure is not shown twice.
    const lastDiscard = events.map((event) => event.type).lastIndexOf('discard')
    expect(events.slice(lastDiscard + 1).map((event) => event.type)).toEqual(['block', 'block', 'block', 'block', 'done'])
    expect(answer.sources.map((source) => source.ref)).toEqual([1])
  })

  it('REQ-BLOCK-4 keeps the prose answer when the constrained request fails', async () => {
    for (const formatReplies of [['{"summary": ""}'], []]) {
      const { answer } = await ask([SEARCH, { content: PROSE_STEPS }], 'How do I treat frostbite?', { formatReplies })
      expect(answer.blocks.map((block) => block.type)).toEqual(['text', 'sources'])
    }
  })

  it('REQ-BLOCK-4 leaves a refusal, an explanation or an answer from memory as it was written', async () => {
    const howTo = '{"summary": "Invented.", "steps": [{"title": "Invented", "instruction": "Invented."}]}'
    const refusal = await ask([{ toolCalls: [call('search_library', { query: 'zebra' })] }, { content: 'The library does not cover this.' }], 'How do I shoe a zebra?', { formatReplies: [howTo] })
    const explanation = await ask([SEARCH, { content: 'Ice crystals form in the tissue and damage cells [1].' }], 'How does frostbite damage tissue?', { formatReplies: [howTo] })
    const fromMemory = await ask([{ content: PROSE_STEPS }], 'How do I treat frostbite?', { formatReplies: [howTo] })
    for (const run of [refusal, explanation, fromMemory]) {
      expect(run.formatRequests).toHaveLength(0)
      expect(run.answer.blocks[0]!.type).toBe('text')
    }
  })

  it('REQ-BLOCK-4 an answer that already has a warning block keeps it rather than being restated', async () => {
    const text = `${fenced('warning', '{"text": "Never rewarm twice."}')}\n${PROSE_STEPS}`
    const { answer, formatRequests } = await ask([SEARCH, { content: text }], 'How do I treat frostbite?', { formatReplies: ['{}'] })
    expect(formatRequests).toHaveLength(0)
    expect(answer.blocks.map((block) => block.type)).toEqual(['warning', 'text', 'sources'])
  })

  it('REQ-BLOCK-4 no extra request is made when the answer already has steps, or the question is not a how-to', async () => {
    const withSteps = await ask([SEARCH, { content: fenced('steps', STEPS) }], 'How do I treat frostbite?', { formatReplies: [STEPS] })
    expect(withSteps.formatRequests).toHaveLength(0)
    const notHowTo = await ask([SEARCH, { content: 'It is a cold injury [1].' }], 'What is frostbite?', { formatReplies: [STEPS] })
    expect(notHowTo.formatRequests).toHaveLength(0)
    expect(notHowTo.answer.blocks.map((block) => block.type)).toEqual(['text', 'sources'])
  })

  it('REQ-BLOCK-5 shows only images that read_article returned, each tied to its source', async () => {
    const { answer, requests } = await ask([READ, { content: `${fenced('image', '{"image": 1, "caption": "Stages"}')}\n${fenced('steps', STEPS)}` }], 'frostbite?')
    expect(toolMessages(requests[1]!)[0]!.content).toMatch(/Images in this article that you may show, by id:\n\[image 1\] Stages of frostbite/)

    const image = { url: 'http://library.test/content/med/frostbite-stages.png', alt: 'Stages of frostbite', caption: '', sourceRef: 1 }
    expect(answer.blocks[0]).toEqual({ type: 'image', image, caption: 'Stages' })
    const steps = answer.blocks[1]!
    expect(steps.type === 'steps' && steps.steps[0]!.image).toEqual(image)
    expect(answer.sources[0]!.thumbnail).toBe(image.url)
  })

  it('REQ-BLOCK-5 an image id the tools never issued is never shown, and neither is a remote address', async () => {
    const invented = `${fenced('image', '{"image": 7}')}\n${fenced('steps', '{"steps": [{"title": "A", "instruction": "B", "image": 7}]}')}`
    const { answer } = await ask([READ, { content: invented }], 'frostbite?', { formatReplies: ['{"image": 8}'] })
    expect(answer.blocks.some((block) => block.type === 'image')).toBe(false)
    const steps = answer.blocks.find((block) => block.type === 'steps')!
    expect(steps.type === 'steps' && steps.steps[0]!.image).toBeNull()
    // The image block could not be repaired into a real image, so it falls back to text.
    expect(answer.blocks[0]).toEqual({ type: 'text', markdown: '{"image": 7}' })
    expect(JSON.stringify(answer.blocks)).not.toMatch(/https?:\/\/(?!library\.test)/)
  })

  it('REQ-BLOCK-6 asks the model once to repair an invalid block, constrained to its schema', async () => {
    const broken = '{"steps": [{"title": "A", "instruction": "B",}]'
    const { answer, events, formatRequests } = await ask([{ content: `Do this.\n${fenced('steps', broken)}` }], 'frostbite?', { formatReplies: ['{"steps": [{"title": "A", "instruction": "B"}]}'] })

    expect(formatRequests).toHaveLength(1)
    expect(formatRequests[0]!.format).toMatchObject({ type: 'object', required: ['steps'] })
    expect(formatRequests[0]!.messages[1]!.content).toContain('This "steps" block is invalid: not valid JSON')
    expect(formatRequests[0]!.messages[1]!.content).toContain(broken)
    expect(answer.blocks[1]).toMatchObject({ type: 'steps', steps: [{ title: 'A', instruction: 'B' }] })
    expect(blocksOf(events)).toEqual([[1, 'steps']])
  })

  it('REQ-BLOCK-6 renders the block as plain text when the repair also fails', async () => {
    const broken = '{"steps": "not a list"}'
    for (const formatReplies of [['{"still": "wrong"}'], []]) {
      const { answer, formatRequests } = await ask([{ content: fenced('steps', broken) }], 'frostbite?', { formatReplies })
      expect(formatRequests).toHaveLength(1)
      expect(answer.blocks).toEqual([{ type: 'text', markdown: broken }])
    }
  })

  it('REQ-BLOCK-6 a block that fails the schema says which field is wrong', async () => {
    const { formatRequests } = await ask([{ content: fenced('steps', '{"steps": [{"title": "A"}]}') }], 'frostbite?', { formatReplies: [] })
    expect(formatRequests[0]!.messages[1]!.content).toMatch(/This "steps" block is invalid: steps\.0\.instruction: /)
  })

  it('REQ-BLOCK-8 sends prose and each finished block as they complete, before the answer is done', async () => {
    const text = `Act now.\n${fenced('warning', '{"text": "Careful."}')}\nAfter.`
    const { events } = await ask([SEARCH, { content: text }], 'frostbite?')
    const order = events.map((event) => (event.type === 'text' || event.type === 'pending' || event.type === 'block' ? `${event.type}@${event.index}` : event.type))
    const afterSearch = order.slice(order.lastIndexOf('discard') + 1)
    expect([...new Set(afterSearch)]).toEqual(['activity', 'text@0', 'pending@1', 'block@1', 'text@2', 'done'])
  })

  it('REQ-BLOCK-8 a lead-in before a tool call is withdrawn, blocks included', async () => {
    const { events, answer } = await ask([{ content: `Looking.\n${fenced('warning', '{"text": "x"}')}`, ...SEARCH }, { content: 'Warm water [1].' }], 'frostbite?')
    const discardAt = events.findIndex((event) => event.type === 'discard')
    expect(events.slice(0, discardAt).map((event) => event.type)).toContain('block')
    expect(answer.blocks.map((block) => block.type)).toEqual(['text', 'sources'])
  })

  it('REQ-BLOCK-1 tells the model how to write each block', async () => {
    const { requests } = await ask([{ content: 'x' }], 'q')
    const system = requests[0]!.messages[0]!.content
    for (const fence of ['```steps', '```warning', '```image']) expect(system).toContain(fence)
    expect(system).toContain('in the order the steps are performed')
  })
})

describe('maps in answers', () => {
  const fenced = (kind: string, json: string) => `\`\`\`${kind}\n${json}\n\`\`\``
  const PLACES = [
    { name: 'Moosonee', kind: 'Town', province: 'Ontario', lat: 51.2728333, lon: -80.6417222 },
    { name: 'Moosonee Lake', kind: 'Lake', province: 'Ontario', lat: 50.1, lon: -90.2 },
  ]
  async function askWithPlaces(steps: Step[], places: { search(query: string, limit?: number): typeof PLACES } | null, formatReplies: string[] = []) {
    const { chat, requests, formatRequests } = scripted(steps, formatReplies)
    const conversation = createConversation({ chat, library: null, places, model: 'm' })
    const events: AskEvent[] = []
    const answer = await conversation.send('Where is Moosonee?', (event) => events.push(event), new AbortController().signal)
    return { answer, events, requests, formatRequests }
  }

  it('REQ-AI-2 find_place looks a name up in the offline place index and returns coordinates', async () => {
    const asked: [string, number | undefined][] = []
    const places = { search: (query: string, limit?: number) => (asked.push([query, limit]), PLACES) }
    const { requests, events, answer } = await askWithPlaces([{ toolCalls: [call('find_place', { name: 'Moosonee' })] }, { content: 'It is in Ontario.' }], places)

    expect(asked).toEqual([['Moosonee', 6]])
    expect(requests[0]!.tools?.map((tool) => tool.function.name)).toContain('find_place')
    const result = JSON.parse(toolMessages(requests[1]!)[0]!.content)
    expect(result.places[0]).toEqual({ name: 'Moosonee', kind: 'Town', province: 'Ontario', lat: 51.27283, lon: -80.64172 })
    expect(events.find((event) => event.type === 'activity')).toEqual({ type: 'activity', text: 'Looked up “Moosonee”: 2 places' })
    // Coordinates that came from the offline place index are not the model's memory.
    expect(answer.grounded).toBe(true)
  })

  it('REQ-AI-2 find_place says so when the place index is not installed or the name is unknown', async () => {
    const missing = await askWithPlaces([{ toolCalls: [call('find_place', { name: 'Moosonee' })] }, { content: 'x' }], null)
    expect(missing.requests[0]!.tools).toBeUndefined()
    const unknown = await askWithPlaces([{ toolCalls: [call('find_place', { name: 'Atlantis' })] }, { content: 'x' }], { search: () => [] })
    expect(JSON.parse(toolMessages(unknown.requests[1]!)[0]!.content).places).toEqual([])
  })

  it('REQ-BLOCK-7 a map block is validated and returned with its markers, lines and areas', async () => {
    const map = '{"title": "Route", "markers": [{"lat": 51.27, "lon": -80.64, "label": "Moosonee"}], "lines": [{"points": [[51.27, -80.64], [51.0, -80.7]], "label": "Trail"}], "areas": [{"points": [[51, -80], [51.1, -80], [51.1, -80.1]]}]}'
    const { answer, events } = await askWithPlaces([{ content: `Here:\n${fenced('map', map)}` }], null)
    expect(answer.blocks[1]).toEqual({
      type: 'map',
      title: 'Route',
      markers: [{ lat: 51.27, lon: -80.64, label: 'Moosonee' }],
      lines: [{ points: [[51.27, -80.64], [51.0, -80.7]], label: 'Trail' }],
      areas: [{ points: [[51, -80], [51.1, -80], [51.1, -80.1]], label: '' }],
    })
    expect(events.some((event) => event.type === 'pending' && event.kind === 'map')).toBe(true)
  })

  it('REQ-BLOCK-7 a map block with impossible coordinates or nothing on it is sent for repair, then shown as text', async () => {
    for (const bad of ['{"markers": [{"lat": 151, "lon": -80, "label": "x"}]}', '{"title": "Empty"}', '{"markers": [{"lat": 51, "lon": -80}]}']) {
      const { answer, formatRequests } = await askWithPlaces([{ content: fenced('map', bad) }], null, [])
      expect(formatRequests).toHaveLength(1)
      expect(answer.blocks).toEqual([{ type: 'text', markdown: bad }])
    }
  })
})

describe('Ollama chat client', () => {
  async function withServer(handler: http.RequestListener, run: (baseUrl: string) => Promise<void>) {
    const server = http.createServer(handler)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    } finally {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
  }
  const request: ChatRequest = { model: 'm', messages: [{ role: 'user', content: 'hi' }], numCtx: 4096 }

  it('REQ-AI-1 streams text as it arrives, even when a line is split across packets, and collects tool calls', async () => {
    let body = ''
    await withServer(
      (req, res) => {
        req.on('data', (chunk) => (body += chunk))
        req.on('end', () => {
          res.write('{"message":{"content":"War"}}\n{"message":{"con')
          setTimeout(() => {
            res.write('tent":"m wäter"}}\n')
            res.end('{"message":{"content":"","tool_calls":[{"function":{"name":"search_library","arguments":{"query":"x"}}}]},"done":true}')
          }, 20)
        })
      },
      async (baseUrl) => {
        const deltas: string[] = []
        const result = await createChat(baseUrl)(request, (text) => deltas.push(text), new AbortController().signal)
        expect(deltas).toEqual(['War', 'm wäter'])
        expect(result).toEqual({ content: 'Warm wäter', toolCalls: [call('search_library', { query: 'x' })] })
      },
    )
    expect(JSON.parse(body)).toMatchObject({ model: 'm', stream: true, think: false, options: { num_ctx: 4096 } })
    expect(JSON.parse(body).tools).toBeUndefined()
  })

  it('REQ-AI-3 reports Ollama\'s "does not support tools" error so the caller can fall back', async () => {
    await withServer(
      (_req, res) => res.writeHead(400, { 'Content-Type': 'application/json' }).end('{"error":"model does not support tools"}'),
      async (baseUrl) => {
        await expect(createChat(baseUrl)(request, () => {}, new AbortController().signal)).rejects.toMatchObject({ message: 'model does not support tools', status: 400 })
      },
    )
  })
})
