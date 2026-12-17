import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Chat } from '../src/main/agent/ollamaClient'
import { createAskService } from '../src/main/askService'
import { createConversationStore, type ConversationRecord } from '../src/main/conversations'
import { tempDir } from './helpers'

const noEvents = (): void => {}

describe('ask service history, failed turns', () => {
  it('REQ-HIST-1 saves a turn that failed, so the saved history matches what the model remembers', async () => {
    const dir = await tempDir()
    let calls = 0
    const chat: Chat = async (_request, onDelta) => {
      calls += 1
      if (calls === 1) throw new Error('fetch failed')
      onDelta('Fine.')
      return { content: 'Fine.', toolCalls: [] }
    }
    const service = createAskService(() => ({ chat, library: null, model: 'm' }), createConversationStore(dir))
    await service.send('c1', 'first question', noEvents)
    await service.send('c1', 'second question', noEvents)
    const saved = JSON.parse(await fs.readFile(path.join(dir, 'c1.json'), 'utf8')) as ConversationRecord
    expect(saved.turns.map((turn) => turn.question)).toEqual(['first question', 'second question'])
    expect(saved.turns[0]!.answer.text).toMatch(/not finished|stopped|failed/i)
    expect(saved.memory.pastTurns).toHaveLength(saved.turns.length)
  })
})
