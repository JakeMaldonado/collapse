// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ask } from '../src/renderer/src/askStore'
import AskScreen from '../src/renderer/src/screens/AskScreen.vue'

const SAVED = {
  id: 'c-saved',
  title: 'How do I treat frostbite?',
  createdAt: '2026-11-17T15:00:00.000Z',
  updatedAt: '2026-11-17T15:00:00.000Z',
  turns: [{ question: 'How do I treat frostbite?', answer: { text: 'Rewarm in warm water.', blocks: [{ type: 'text', markdown: 'Rewarm in warm water.' }], sources: [], grounded: true, medicalUnsourced: false } }],
  memory: { pastTurns: [], sources: [] },
}

function stubLbc() {
  const askSend = vi.fn(async (_id: string, _question: string) => {})
  ;(globalThis as unknown as { window: { lbc: unknown; confirm: unknown } }).window.lbc = {
    listConversations: async () => ({ conversations: [{ id: SAVED.id, title: SAVED.title, updatedAt: SAVED.updatedAt }], skipped: 0 }),
    getConversation: async () => SAVED,
    removeConversation: async () => {},
    askReset: async () => {},
    askSend,
    askStop: async () => {},
    onAskEvent: () => () => {},
  }
  return askSend
}

describe('Ask screen follow-up in a reopened conversation', () => {
  beforeEach(() => {
    ask.turns = []
    ask.busy = false
  })

  it('REQ-HIST-3 a follow-up asked in a reopened conversation is sent under that conversation id', async () => {
    const askSend = stubLbc()
    const wrapper = mount(AskScreen)
    await flushPromises()
    await wrapper.get(`[data-conversation="${SAVED.id}"]`).trigger('click')
    await flushPromises()
    await wrapper.get('[data-ask-input]').setValue('How long does it take?')
    await wrapper.get('form.composer').trigger('submit')
    await flushPromises()
    expect(askSend).toHaveBeenCalledWith(SAVED.id, 'How long does it take?')
  })
})
