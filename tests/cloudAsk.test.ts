import { describe, it, expect, vi } from 'vitest'
import { createAskService } from '../src/main/askService'
import type { AskEvent } from '../src/shared/types'
import type { Chat } from '../src/main/agent/ollamaClient'

function setup(cloud = vi.fn(async (_text: string, _signal: AbortSignal) => 'cloud answer')) {
  const local = vi.fn<Chat>(async () => ({ content: 'local answer', toolCalls: [] }))
  const ask = createAskService(() => ({ chat: local, model: 'qwen', library: null }), null, cloud)
  const emit = vi.fn((_id: string, _event: AskEvent) => {})
  return { ask, emit, local, cloud }
}

describe('REQ-CLOUD-1 opt-in online questions', () => {
  it('defaults to local and only sends the current question with the explicit selection', async () => {
    const { ask, emit, cloud } = setup()
    await ask.send('c1', 'private text', emit)
    expect(cloud).not.toHaveBeenCalled()
    await ask.send('c1', 'treat frostbite?', emit, 'claude')
    expect(cloud).toHaveBeenCalledExactlyOnceWith('treat frostbite?', expect.any(AbortSignal))
    expect(emit).toHaveBeenLastCalledWith('c1', expect.objectContaining({
      type: 'done', answer: expect.objectContaining({ provider: 'claude', medicalUnsourced: true, grounded: false, sources: [] }),
    }))
  })
  it.each(['offline', 'timeout', 'not signed in'])('REQ-CLOUD-2 uses local on %s with no retry', async (reason) => {
    const { ask, emit, local, cloud } = setup(vi.fn(async () => { throw new Error(reason) }))
    await ask.send('c1', 'question', emit, 'claude')
    expect(cloud).toHaveBeenCalledOnce()
    expect(local).toHaveBeenCalledOnce()
    expect(emit).toHaveBeenLastCalledWith('c1', expect.objectContaining({
      type: 'done', answer: expect.objectContaining({ provider: 'fallback', text: 'local answer' }),
    }))
  })
  it('REQ-CLOUD-2 honours stop without starting the other provider', async () => {
    const { ask, emit, local } = setup(vi.fn((_q, signal) => new Promise<string>((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled')))
    })))
    const job = ask.send('c1', 'test', emit, 'claude')
    await new Promise(resolve => setTimeout(resolve, 10))
    ask.stop('c1')
    await job
    expect(local).not.toHaveBeenCalled()
    expect(emit).toHaveBeenLastCalledWith('c1', { type: 'stopped' })
  })
})

it('REQ-CLOUD-2 refreshes local context on fallback without disclosing the thread to Claude', async () => {
  const { EMPTY_LIBRARY } = await import('../src/main/library')
  const listBooks = vi.fn(async () => [])
  const online = { ...EMPTY_LIBRARY, listBooks }
  const cloud = vi.fn<import('../src/main/claude').CloudQuestion>().mockResolvedValueOnce('red canoe').mockRejectedValue(new Error('offline'))
  const local = vi.fn<Chat>(async () => ({ content: 'answer', toolCalls: [] }))
  const ask = createAskService(() => ({ chat: local, model: 'test', library: cloud.mock.calls.length ? online : null }), null, cloud)
  await ask.send('one', 'What floats?', vi.fn(), 'claude')
  await ask.send('one', 'Which colour?', vi.fn(), 'claude')
  expect(listBooks).toHaveBeenCalled()
  expect(local.mock.calls[0]?.[0].messages.map(m => m.content)).toContain('red canoe')
  expect(cloud.mock.calls[1]).toEqual(['Which colour?', expect.any(AbortSignal)])
})

it('REQ-CLOUD-2 aborts the CLI when the application quits', async () => {
  const { ask, emit, local } = setup(vi.fn((_q, signal) => new Promise<string>((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('quit')))
  })))
  const pending = ask.send('c1', 'test', emit, 'claude')
  await new Promise(resolve => setTimeout(resolve, 10))
  ask.stopAll()
  await pending
  expect(local).not.toHaveBeenCalled()
  expect(emit).toHaveBeenLastCalledWith('c1', { type: 'stopped' })
})
