import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import type { Chat, ChatRequest } from '../src/main/agent/ollamaClient'
import { createAskService } from '../src/main/askService'
import { createConversationStore, type ConversationRecord } from '../src/main/conversations'
import type { Answer, AskEvent, SourceRef } from '../src/shared/types'
import { tempDir } from './helpers'

const SOURCE: SourceRef = { ref: 3, book: 'med', bookTitle: 'Medical Encyclopedia', topic: 'medical', path: 'Frostbite', title: 'Frostbite', passage: 'Rewarm the injured part in warm water.' }
const answer = (text: string, sources: SourceRef[] = []): Answer => ({ text, blocks: [{ type: 'text', markdown: text }], sources, grounded: true, medicalUnsourced: false })
const record = (id: string, question: string, updatedAt: string): ConversationRecord => ({
  id,
  title: question,
  createdAt: updatedAt,
  updatedAt,
  turns: [{ question, answer: answer(`Answer to ${question}`, [SOURCE]) }],
  memory: {
    pastTurns: [[{ role: 'user', content: question }, { role: 'assistant', content: `Answer to ${question}` }]],
    sources: [SOURCE],
  },
})
/** A model that records every request and answers with fixed text. */
const recording = (text = 'Noted.'): { chat: Chat; requests: ChatRequest[] } => {
  const requests: ChatRequest[] = []
  return {
    requests,
    chat: async (request, onDelta) => {
      requests.push(structuredClone({ ...request }))
      onDelta(text)
      return { content: text, toolCalls: [] }
    },
  }
}
const noEvents = (_id: string, _event: AskEvent): void => {}

describe('conversation store', () => {
  it('REQ-HIST-1 saves a conversation as <id>.json with its questions, answer blocks and sources, titled by the first question', async () => {
    const dir = path.join(await tempDir(), 'conversations')
    const store = createConversationStore(dir, () => new Date('2026-11-18T12:00:00Z'))
    const saved = { ...record('c-1', `  ${'How do I treat frostbite? '.repeat(6)}  `, '2026-11-18T12:00:00.000Z'), title: '' }
    await store.save(saved)
    const onDisk = JSON.parse(await fs.readFile(path.join(dir, 'c-1.json'), 'utf8')) as ConversationRecord
    expect(onDisk.turns[0]!.answer.blocks).toEqual([{ type: 'text', markdown: `Answer to ${saved.turns[0]!.question}` }])
    expect(onDisk.turns[0]!.answer.sources).toEqual([SOURCE])
    expect(onDisk.title).toHaveLength(80)
    expect(onDisk.title.startsWith('How do I treat frostbite?')).toBe(true)
    expect((await fs.readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('REQ-HIST-2 lists conversations newest first with id, title and date', async () => {
    const store = createConversationStore(await tempDir())
    await store.save(record('old', 'Older question', '2026-11-01T09:00:00.000Z'))
    await store.save(record('new', 'Newer question', '2026-11-17T09:00:00.000Z'))
    expect(await store.list()).toEqual({
      conversations: [
        { id: 'new', title: 'Newer question', updatedAt: '2026-11-17T09:00:00.000Z' },
        { id: 'old', title: 'Older question', updatedAt: '2026-11-01T09:00:00.000Z' },
      ],
      skipped: 0,
    })
  })

  it('REQ-HIST-3 gets a saved conversation back whole, and null for one that does not exist', async () => {
    const store = createConversationStore(await tempDir())
    const saved = record('c-1', 'Question', '2026-11-17T09:00:00.000Z')
    await store.save(saved)
    expect(await store.get('c-1')).toEqual(saved)
    expect(await store.get('nope')).toBeNull()
  })

  it('REQ-HIST-4 keeps an earlier conversation in the list when another is saved', async () => {
    const store = createConversationStore(await tempDir())
    await store.save(record('first', 'First', '2026-11-17T09:00:00.000Z'))
    await store.save(record('second', 'Second', '2026-11-18T09:00:00.000Z'))
    expect((await store.list()).conversations.map((c) => c.id)).toEqual(['second', 'first'])
  })

  it('REQ-HIST-5 removes the conversation file, and refuses an id that could leave the folder', async () => {
    const dir = await tempDir()
    const store = createConversationStore(dir)
    await store.save(record('c-1', 'Question', '2026-11-17T09:00:00.000Z'))
    await store.remove('c-1')
    await expect(fs.access(path.join(dir, 'c-1.json'))).rejects.toThrow()
    for (const bad of ['../secret', 'a/b', '', 'x'.repeat(101), 42]) {
      await expect(store.get(bad)).rejects.toThrow()
      await expect(store.remove(bad)).rejects.toThrow()
    }
  })

  it('REQ-HIST-6 skips a file that cannot be read and counts it', async () => {
    const dir = await tempDir()
    const store = createConversationStore(dir)
    await store.save(record('good', 'Good one', '2026-11-17T09:00:00.000Z'))
    await fs.writeFile(path.join(dir, 'broken.json'), '{ not json')
    await fs.writeFile(path.join(dir, 'wrong-shape.json'), JSON.stringify({ id: 'wrong-shape', turns: 'no' }))
    const listed = await store.list()
    expect(listed.conversations.map((c) => c.id)).toEqual(['good'])
    expect(listed.skipped).toBe(2)
  })
})

describe('conversation memory', () => {
  it('REQ-HIST-3 a conversation restored from a snapshot gives the model the earlier turns and keeps source numbers', async () => {
    const { chat, requests } = recording('Sure [3].')
    const options = { chat, library: null, model: 'test-model' }
    const snapshot = { pastTurns: [[{ role: 'user' as const, content: 'How do I treat frostbite?' }, { role: 'assistant' as const, content: 'Rewarm it [3].' }]], sources: [SOURCE] }
    const conversation = createConversation(options, snapshot)
    const result = await conversation.send('And how long does it take?', () => {}, new AbortController().signal)
    expect(requests[0]!.messages.map((message) => message.content)).toEqual(expect.arrayContaining(['How do I treat frostbite?', 'Rewarm it [3].', 'And how long does it take?']))
    expect(result.sources.map((source) => source.ref)).toEqual([3])
    expect(conversation.snapshot().pastTurns).toHaveLength(2)
  })
})

describe('ask service history', () => {
  it('REQ-HIST-1 saves the conversation after an answer, as <id>.json', async () => {
    const dir = await tempDir()
    const service = createAskService(() => ({ chat: recording('Hello.').chat, library: null, model: 'm' }), createConversationStore(dir))
    await service.send('c1', 'hi there', noEvents)
    const saved = JSON.parse(await fs.readFile(path.join(dir, 'c1.json'), 'utf8')) as ConversationRecord
    expect(saved.id).toBe('c1')
    expect(saved.title).toBe('hi there')
    expect(saved.turns.map((turn) => [turn.question, turn.answer.text])).toEqual([['hi there', 'Hello.']])
  })

  it('REQ-HIST-3 continues a stored conversation that is not in memory, with the earlier turns sent to the model', async () => {
    const dir = await tempDir()
    const store = createConversationStore(dir)
    await store.save(record('c1', 'How do I treat frostbite?', '2026-11-17T09:00:00.000Z'))
    const { chat, requests } = recording('Twenty minutes.')
    const service = createAskService(() => ({ chat, library: null, model: 'm' }), store)
    await service.send('c1', 'How long does it take?', noEvents)
    const sent = requests[0]!.messages.map((message) => message.content)
    expect(sent).toEqual(expect.arrayContaining(['How do I treat frostbite?', 'Answer to How do I treat frostbite?', 'How long does it take?']))
    expect((await store.get('c1'))!.turns.map((turn) => turn.question)).toEqual(['How do I treat frostbite?', 'How long does it take?'])
  })
})
