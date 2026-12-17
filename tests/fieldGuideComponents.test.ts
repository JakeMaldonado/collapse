// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import FieldGuideScreen from '../src/renderer/src/screens/FieldGuideScreen.vue'
import NotesScreen from '../src/renderer/src/screens/NotesScreen.vue'
import type { FieldCard, FieldGuideTopic, Note } from '../src/shared/fieldGuideTypes'

const card = (id: string, extra: Partial<FieldCard> = {}): FieldCard => ({ id, title: `Card ${id}`, topic: 'cold', regions: ['all'], seasons: ['all'], sources: ['WikiMed: Frostbite'], status: 'draft', body: '## Do\n\n1. Rewarm <b>gently</b>.', ...extra })
const TOPICS: FieldGuideTopic[] = [
  { id: 'water', label: 'Water', cards: [], sources: [] },
  { id: 'cold', label: 'Cold and winter', cards: [card('frostbite', { seasons: ['winter'] }), card('checked', { status: 'reviewed' })], sources: [{ title: 'wikimed', kind: 'pack', installed: true }, { title: 'cold-pack', kind: 'pack', installed: false }] },
  { id: 'hazards', label: 'Hazards', cards: [card('ticks', { regions: ['on', 'ns'], seasons: ['summer'] })], sources: [] },
]
const setApi = (api: Record<string, unknown>) => void ((globalThis as unknown as { window: { lbc: unknown } }).window.lbc = api)

describe('Field Guide screen', () => {
  async function open() {
    setApi({ getFieldGuide: async () => TOPICS })
    const wrapper = mount(FieldGuideScreen)
    await flushPromises()
    return wrapper
  }

  it('REQ-FG-1 shows the topic tree, each topic with its cards and, when opened, the library sources filed under it', async () => {
    const wrapper = await open()
    expect(wrapper.findAll('[data-topic]').map((topic) => topic.attributes('data-topic'))).toEqual(['water', 'cold', 'hazards'])
    expect(wrapper.get('[data-topic="cold"] .topic-count').text()).toBe('2 cards · 2 sources')
    expect(wrapper.findAll('[data-topic="cold"] [data-card]').map((item) => item.attributes('data-card'))).toEqual(['frostbite', 'checked'])
    await wrapper.get('[data-topic="cold"] [data-topic-toggle]').trigger('click')
    expect(wrapper.findAll('[data-topic-sources] li').map((item) => item.text().replace(/\s+/g, ' '))).toEqual(['wikimed installed', 'cold-pack not installed'])
    await wrapper.get('[data-topic="water"] [data-topic-toggle]').trigger('click')
    expect(wrapper.get('[data-topic-sources]').text()).toContain('No library pack or document is filed under this topic')
  })

  it('REQ-FG-3 a draft card shows an "Unreviewed draft" label in the list and when open; a reviewed card does not', async () => {
    const wrapper = await open()
    expect(wrapper.get('[data-card="frostbite"] [data-draft-label]').text()).toBe('Unreviewed draft')
    expect(wrapper.find('[data-card="checked"] [data-draft-label]').exists()).toBe(false)
    await wrapper.get('[data-card="frostbite"]').trigger('click')
    expect(wrapper.get('[data-card-open] [data-draft-label]').text()).toBe('Unreviewed draft')
    expect(wrapper.get('.draft-note').text()).toContain('Nobody has checked this card')
    expect(wrapper.findAll('[data-card-source]').map((item) => item.text())).toEqual(['WikiMed: Frostbite'])
    // The card's markdown is rendered, and any HTML in it is shown as text, not run.
    expect(wrapper.get('.prose').html()).toContain('<li>Rewarm &lt;b&gt;gently&lt;/b&gt;.</li>')
    await wrapper.get('[data-card-back]').trigger('click')
    await wrapper.get('[data-card="checked"]').trigger('click')
    expect(wrapper.find('[data-card-open] [data-draft-label]').exists()).toBe(false)
  })

  it('REQ-FG-4 filtering by region or season shows only the cards that apply', async () => {
    const wrapper = await open()
    const shown = () => wrapper.findAll('[data-card]').map((item) => item.attributes('data-card'))
    expect(wrapper.get('[data-card-count]').text()).toBe('3 of 3 cards')
    await wrapper.get('[data-filter-region]').setValue('bc')
    expect(shown()).toEqual(['frostbite', 'checked'])
    await wrapper.get('[data-filter-region]').setValue('on')
    await wrapper.get('[data-filter-season]').setValue('summer')
    expect(shown()).toEqual(['checked', 'ticks'])
    expect(wrapper.get('[data-card-count]').text()).toBe('2 of 3 cards')
    await wrapper.get('[data-filter-season]').setValue('winter')
    expect(shown()).toEqual(['frostbite', 'checked'])
  })
})

describe('Notes screen', () => {
  const note = (id: string, title: string, body: string): Note => ({ id, title, body, updatedAt: '2026-11-18T12:00:00Z' })

  it('REQ-NOTE-1 writing a note saves it, and the list can be searched by its words', async () => {
    let stored: Note[] = [note('cache', 'Cache', 'Axe under the spruce.'), note('water', 'Water', 'Spring north of camp.')]
    const saves: unknown[][] = []
    setApi({
      listNotes: async () => stored,
      saveNote: async (input: { title: string; body: string }, id?: string) => {
        saves.push([input, id])
        const saved = note(id ?? 'new-note', input.title, input.body)
        stored = [saved, ...stored.filter((item) => item.id !== saved.id)]
        return { ok: true, value: saved }
      },
      removeNote: async (id: string) => ((stored = stored.filter((item) => item.id !== id)), { ok: true, value: null }),
    })
    const wrapper = mount(NotesScreen)
    await flushPromises()
    const listed = () => wrapper.findAll('[data-note]').map((item) => item.attributes('data-note'))
    expect(listed()).toEqual(['Cache', 'Water'])
    await wrapper.get('[data-note-search]').setValue('spruce axe')
    expect(listed()).toEqual(['Cache'])
    await wrapper.get('[data-note-search]').setValue('nothing here')
    expect(wrapper.find('[data-no-notes]').exists()).toBe(true)
    await wrapper.get('[data-note-search]').setValue('')

    await wrapper.get('[data-new-note]').trigger('click')
    expect(wrapper.get('[data-note-save]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-note-title]').setValue('Snare line')
    await wrapper.get('[data-note-body]').setValue('Six snares along the creek.')
    await wrapper.get('[data-note-save]').trigger('click')
    await flushPromises()
    expect(saves).toEqual([[{ title: 'Snare line', body: 'Six snares along the creek.' }, undefined]])
    expect(wrapper.get('[data-note-saved]').text()).toBe('Saved.')
    expect(listed()).toEqual(['Snare line', 'Cache', 'Water'])

    // Saving again edits the same note rather than making another.
    await wrapper.get('[data-note-body]').setValue('Seven snares along the creek.')
    await wrapper.get('[data-note-save]').trigger('click')
    await flushPromises()
    expect(saves[1]).toEqual([{ title: 'Snare line', body: 'Seven snares along the creek.' }, 'new-note'])

    await wrapper.get('[data-note-remove]').trigger('click')
    await flushPromises()
    expect(listed()).toEqual(['Cache', 'Water'])
    expect(wrapper.find('[data-note-editor]').exists()).toBe(false)
  })

  it('REQ-NOTE-1 a note that cannot be saved says why and stays in the editor', async () => {
    setApi({ listNotes: async () => [], saveNote: async () => ({ ok: false, reason: 'The disk is full.' }) })
    const wrapper = mount(NotesScreen)
    await flushPromises()
    await wrapper.get('[data-new-note]').trigger('click')
    await wrapper.get('[data-note-title]').setValue('x')
    await wrapper.get('[data-note-save]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('The disk is full.')
    expect((wrapper.get('[data-note-title]').element as HTMLInputElement).value).toBe('x')
  })
})
