// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ask } from '../src/renderer/src/askStore'
import AskScreen from '../src/renderer/src/screens/AskScreen.vue'

const OLD = { id: 'c-old', title: 'How do I tie a bowline?', updatedAt: '2026-11-01T15:00:00.000Z' }
const NEW = { id: 'c-new', title: 'How do I treat frostbite?', updatedAt: '2026-11-17T15:00:00.000Z' }
const SAVED = {
  ...NEW,
  createdAt: NEW.updatedAt,
  turns: [{ question: 'How do I treat frostbite?', answer: { text: 'Rewarm in warm water.', blocks: [{ type: 'text', markdown: 'Rewarm in warm water.' }], sources: [], grounded: true, medicalUnsourced: false } }],
  memory: { pastTurns: [], sources: [] },
}

function open(list: { conversations: unknown[]; skipped: number }, confirmed = true) {
  const calls = { get: [] as string[], remove: [] as string[] }
  const confirm = vi.fn(() => confirmed)
  vi.stubGlobal('confirm', confirm)
  ;(globalThis as unknown as { window: { lbc: unknown; confirm: unknown } }).window.confirm = confirm
  ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = {
    listConversations: async () => list,
    getConversation: async (id: string) => (calls.get.push(id), SAVED),
    removeConversation: async (id: string) => void calls.remove.push(id),
    askReset: async () => {},
    askSend: async () => {},
    askStop: async () => {},
    onAskEvent: () => () => {},
  }
  return { calls, confirm, wrapper: mount(AskScreen) }
}

describe('Ask screen history', () => {
  beforeEach(() => {
    ask.turns = []
    ask.busy = false
  })

  it('REQ-HIST-2 lists saved conversations newest first, titled by the first question, with their date', async () => {
    const { wrapper } = open({ conversations: [NEW, OLD], skipped: 0 })
    await flushPromises()
    const items = wrapper.findAll('[data-conversation]')
    expect(items.map((item) => item.attributes('data-conversation'))).toEqual(['c-new', 'c-old'])
    expect(items[0]!.text()).toContain('How do I treat frostbite?')
    const date = new Date(NEW.updatedAt)
    expect([date.toLocaleDateString(), NEW.updatedAt.slice(0, 10)].some((shown) => items[0]!.text().includes(shown))).toBe(true)
  })

  it('REQ-HIST-3 opening a saved conversation fetches it and shows its questions and answers', async () => {
    const { wrapper, calls } = open({ conversations: [NEW, OLD], skipped: 0 })
    await flushPromises()
    await wrapper.get('[data-conversation="c-new"]').trigger('click')
    await flushPromises()
    expect(calls.get).toEqual(['c-new'])
    expect(wrapper.get('[data-turn="user"]').text()).toBe('How do I treat frostbite?')
    expect(wrapper.get('[data-turn="assistant"]').text()).toContain('Rewarm in warm water.')
  })

  it('REQ-HIST-4 starting a new conversation clears the screen and leaves the old one in the list', async () => {
    const { wrapper } = open({ conversations: [NEW, OLD], skipped: 0 })
    await flushPromises()
    await wrapper.get('[data-conversation="c-new"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-new-conversation]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-turn]').exists()).toBe(false)
    expect(wrapper.findAll('[data-conversation]').map((item) => item.attributes('data-conversation'))).toEqual(['c-new', 'c-old'])
  })

  it('REQ-HIST-5 deleting asks to confirm and removes the conversation only when confirmed', async () => {
    const refused = open({ conversations: [NEW, OLD], skipped: 0 }, false)
    await flushPromises()
    await refused.wrapper.get('[data-delete-conversation="c-old"]').trigger('click')
    await flushPromises()
    expect(refused.confirm).toHaveBeenCalledTimes(1)
    expect(refused.calls.remove).toEqual([])

    const accepted = open({ conversations: [NEW, OLD], skipped: 0 }, true)
    await flushPromises()
    await accepted.wrapper.get('[data-delete-conversation="c-old"]').trigger('click')
    await flushPromises()
    expect(accepted.confirm).toHaveBeenCalledTimes(1)
    expect(accepted.calls.remove).toEqual(['c-old'])
  })

  it('REQ-HIST-6 says how many conversations were skipped, and says nothing when none were', async () => {
    const { wrapper } = open({ conversations: [NEW], skipped: 3 })
    await flushPromises()
    expect(wrapper.get('[data-skipped]').text()).toContain('3')
    const none = open({ conversations: [NEW], skipped: 0 })
    await flushPromises()
    expect(none.wrapper.find('[data-skipped]').exists()).toBe(false)
  })
})
