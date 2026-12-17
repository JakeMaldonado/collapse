// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import BlockList from '../src/renderer/src/blocks/BlockList.vue'
import type { Block, PendingBlock } from '../src/shared/blocks/types'
import type { SourceRef } from '../src/shared/types'

const IMAGE = { url: 'http://127.0.0.1:5000/content/med/stages.png', alt: 'Stages of frostbite', caption: 'The four stages', sourceRef: 2 }
const SOURCE: SourceRef = { ref: 2, book: 'med', bookTitle: 'Medical Encyclopedia', topic: 'medical', path: 'Frostbite', title: 'Frostbite', passage: 'Rewarm the injured part in warm water.', thumbnail: IMAGE.url }
const render = (blocks: (Block | PendingBlock)[], refs = [2]) => mount(BlockList, { props: { blocks, refs } })

describe('block components', () => {
  it('REQ-BLOCK-1 renders a text block as Markdown with citation buttons that report their source', async () => {
    const wrapper = render([{ type: 'text', markdown: 'Use **warm** water [2]. <b>raw</b> [9]' }])
    const text = wrapper.get('[data-block="text"]')
    expect(text.html()).toContain('<strong>warm</strong>')
    expect(text.html()).toContain('&lt;b&gt;raw&lt;/b&gt; [9]')
    await text.get('button.cite').trigger('click')
    expect(wrapper.emitted('cite')).toEqual([[2]])
  })

  it('REQ-BLOCK-4 renders steps in order, numbered, each with its warning, time, image and citations', async () => {
    const wrapper = render([
      {
        type: 'steps',
        title: 'Rewarming',
        steps: [
          { title: 'Get to shelter', instruction: 'Out of the wind [2].', warning: 'Do not rewarm if it may refreeze.', time: '5 min', image: IMAGE, cite: [2] },
          { title: 'Rewarm', instruction: 'Warm water.', warning: '', time: '', image: null, cite: [] },
        ],
      },
    ])
    const steps = wrapper.findAll('[data-step]')
    expect(steps.map((step) => `${step.get('.number').text()} ${step.get('.step-title').text()}`)).toEqual(['1 Get to shelter', '2 Rewarm'])
    expect(wrapper.get('.steps-title').text()).toBe('Rewarming')
    expect(steps[0]!.get('[data-step-warning]').text()).toBe('Danger: Do not rewarm if it may refreeze.')
    expect(steps[0]!.get('[data-step-time]').text()).toBe('5 min')
    expect(steps[0]!.get('img').attributes('src')).toBe(IMAGE.url)
    expect(steps[1]!.find('[data-step-warning]').exists()).toBe(false)
    expect(steps[1]!.find('img').exists()).toBe(false)
    await steps[0]!.get('.cites button.cite').trigger('click')
    expect(wrapper.emitted('cite')).toEqual([[2]])
  })

  it('REQ-BLOCK-1 renders a warning block with its title, and a default title when it has none', () => {
    const wrapper = render([{ type: 'warning', title: 'Refreezing', text: 'Never rewarm twice.' }, { type: 'warning', title: '', text: 'Careful.' }])
    expect(wrapper.findAll('[data-block="warning"]').map((warning) => warning.get('.title').text())).toEqual(['Refreezing', 'Warning'])
    expect(wrapper.text()).toContain('Never rewarm twice.')
  })

  it('REQ-BLOCK-5 renders an image block with its caption and the citation of its source, and hides it if it fails to load', async () => {
    const wrapper = render([{ type: 'image', image: IMAGE, caption: 'Stages' }])
    const figure = wrapper.get('[data-block="image"]')
    expect(figure.get('img').attributes()).toMatchObject({ src: IMAGE.url, alt: 'Stages of frostbite' })
    expect(figure.get('figcaption').text()).toContain('Stages')
    await figure.get('button.cite').trigger('click')
    expect(wrapper.emitted('cite')).toEqual([[2]])
    await figure.get('img').trigger('error')
    expect(wrapper.find('[data-source-image]').exists()).toBe(false)
  })

  it('REQ-BLOCK-2 REQ-BLOCK-3 renders a card per source with the passage as given, and Open reports the source', async () => {
    const long: SourceRef = { ...SOURCE, ref: 3, title: 'Hypothermia', passage: 'x'.repeat(400), thumbnail: undefined }
    const wrapper = render([{ type: 'sources', sources: [SOURCE, long] }], [2, 3])
    const cards = wrapper.findAll('[data-source]')
    expect(cards.map((card) => card.attributes('data-source'))).toEqual(['2', '3'])
    expect(cards[0]!.get('.title').text()).toBe('Frostbite')
    expect(cards[0]!.get('.book').text()).toBe('Medical Encyclopedia')
    expect(cards[0]!.get('[data-passage]').text()).toBe('Rewarm the injured part in warm water.')
    expect(cards[0]!.get('img.thumb').attributes('src')).toBe(IMAGE.url)
    expect(cards[1]!.find('img.thumb').exists()).toBe(false)
    // A long passage is shortened on screen until expanded, never reworded.
    expect(cards[1]!.get('[data-passage]').text()).toBe(`${'x'.repeat(320)}…`)
    await cards[1]!.get('.more').trigger('click')
    expect(cards[1]!.get('[data-passage]').text()).toBe('x'.repeat(400))
    await cards[0]!.get('[data-open-source]').trigger('click')
    expect(wrapper.emitted('cite')).toEqual([[2]])
  })

  it('REQ-BLOCK-8 shows a placeholder for a block that is still being written', () => {
    const wrapper = render([{ type: 'text', markdown: 'First.' }, { type: 'pending', kind: 'steps' }])
    expect(wrapper.get('[data-block="pending"]').text()).toBe('Writing the steps…')
  })
})
