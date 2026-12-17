// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import FieldGuideScreen from '../src/renderer/src/screens/FieldGuideScreen.vue'
import LibraryScreen from '../src/renderer/src/screens/LibraryScreen.vue'
import { ask } from '../src/renderer/src/askStore'
import AskScreen from '../src/renderer/src/screens/AskScreen.vue'

const card = { id: 'shelter', title: 'Shelter tips', topic: 'cold', regions: ['all'], seasons: ['all'], sources: ['Fixture'], status: 'draft', body: 'Pack a blanket' }
const topics = [{ id: 'cold', label: 'Cold', cards: [card], sources: [] }, { id: 'water', label: 'Water', cards: [], sources: [] }]
const note = { id: 'kit', title: 'Checklist', body: 'The blanket is in storage', updatedAt: '2026-01-01' }
const setApi = (api: Record<string, unknown>) => Object.assign(window, { lbc: api })
it('REQ-FG-4 filters by words in cards and avoids promises about absent encyclopedias', async () => {
  setApi({ getFieldGuide: async () => topics })
  const wrapper = mount(FieldGuideScreen)
  await flushPromises()
  await wrapper.get('[data-guide-search]').setValue('BLANKET')
  expect(wrapper.findAll('[data-topic]')).toHaveLength(1)
  await wrapper.get('[data-topic-toggle]').trigger('click')
  expect(wrapper.text()).not.toContain('covered by the general encyclopedias')
  wrapper.unmount()
})
it('REQ-LIB-2 finds notes and cards without a library service and opens their text', async () => {
  const offline = async () => ({ok:false, reason:'No library available'})
  setApi({ getFieldGuide: async () => topics, listNotes: async () => [note], listBooks: offline, searchLibrary: offline })
  const wrapper = mount(LibraryScreen)
  await flushPromises()
  await wrapper.get('[data-library-search]').setValue('blanket')
  await flushPromises()
  expect(wrapper.findAll('[data-local-result]')).toHaveLength(2)
  expect(wrapper.text()).toContain('Unreviewed draft')
  await wrapper.get('[data-local-result="kit"]').trigger('click')
  expect(wrapper.text()).toContain(note.body)
  wrapper.unmount()
})
it('REQ-AI-5 shows warnings before streamed or stopped output', async () => {
  setApi({ listConversations: async () => ({ conversations: [], skipped: 0 }) })
  ask.turns = [{ role:'assistant', blocks:[{type:'text',markdown:'Fixture stream'}], status:'stopped', activity:[], answer:null, error:null }]
  const wrapper = mount(AskScreen, { global: { stubs: { QuestionBar:true, ConversationList:true } } })
  await flushPromises()
  expect(wrapper.get('[data-evidence]').text()).toContain('Incomplete')
  expect(wrapper.html().indexOf('data-evidence')).toBeLessThan(wrapper.html().indexOf('data-answer'))
  wrapper.unmount()
  ask.turns = []
  vi.restoreAllMocks()
})
it('REQ-INV-5 conceals legacy unverified stock verdicts in replayed conversations', async () => {
  setApi({ listConversations: async () => ({ conversations: [], skipped: 0 }) })
  ask.turns = [{ role:'assistant', blocks:[{type:'supplies',title:'Old', lines:[]}], status:'done', activity:[], answer:null, error:null }]
  const wrapper = mount(AskScreen, {global:{stubs:{ QuestionBar:true, ConversationList:true }}})
  await flushPromises()
  expect(wrapper.text()).toContain('Archived supplies')
  expect(wrapper.find('[data-supplies-all-set]').exists()).toBe(false)
  wrapper.unmount()
  ask.turns = []
})
it('REQ-FG-1 lets a draft reference start a local search without claiming a pack is available', async () => {
  setApi({ getFieldGuide: async () => topics, listNotes: async () => [], listBooks: async () => ({ok:true,value:[]}), searchLibrary: async () => ({ok:false, reason:'No packs'}) })
  const screen = mount(FieldGuideScreen)
  await flushPromises()
  await screen.get('[data-card]').trigger('click')
  await screen.get('[data-source-lookup]').trigger('click')
  screen.unmount()
  const library = mount(LibraryScreen)
  await flushPromises()
  expect((library.get('[data-library-search]').element as HTMLInputElement).value).toBe('Fixture')
  library.unmount()
})
