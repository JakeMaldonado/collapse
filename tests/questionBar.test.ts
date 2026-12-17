// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import QuestionBar from '../src/renderer/src/components/QuestionBar.vue'
import { ask, askDraft } from '../src/renderer/src/askStore'

const send = vi.fn()
beforeEach(() => {
  send.mockClear()
  ask.busy = false
  askDraft.value = ''
  Object.assign(window, {lbc: { askSend: send, onAskEvent: () => () => {} }})
})

it('REQ-CLOUD-1 shows local by default and requires an explicit online selection', async () => {
  const wrapper = mount(QuestionBar)
  const select = wrapper.get('select')
  expect(select.element.value).toBe('local')
  await select.setValue('claude')
  await wrapper.get('textarea').setValue('example')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(send).toHaveBeenCalledWith(expect.any(String),'example','claude')
})
it('REQ-CLOUD-1 never sends the prefilled map prompt to Claude', async () => {
  askDraft.value = 'I am at 44, -78. '
  const wrapper = mount(QuestionBar)
  expect(wrapper.get('select').element.disabled).toBe(true)
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(send).toHaveBeenCalledWith(expect.any(String),'I am at 44, -78.')
})
