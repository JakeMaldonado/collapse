/// <reference types="vite/client" />
// @vitest-environment happy-dom
import iconSource from '../build/icon.svg?raw'
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import SetupTrail from '../src/renderer/src/components/onboarding/SetupTrail.vue'

it('REQ-NAME-1 keeps the local setup emblem consistent with the packaged Dock artwork', () => {
  const setup = mount(SetupTrail, { props: { step: 0 } })
  try {
    const dock = new DOMParser().parseFromString(iconSource, 'image/svg+xml')
    const paths = (el: ParentNode) => Array.from(el.querySelectorAll('path'), part => part.getAttribute('d'))
    const brand = setup.get('.brand')
    expect(brand.text()).toContain('Collapse')
    const mark = brand.get('svg')
    expect(mark.attributes('aria-hidden')).toBe('true')
    expect(mark.find('image').exists()).toBe(false)
    const shapes = paths(mark.element)
    expect(shapes.length).toBeGreaterThan(0)
    expect(paths(dock)).toEqual(shapes)
    for (const attr of ['cx', 'cy', 'r']) {
      expect(dock.querySelector('circle')?.getAttribute(attr)).toBe(mark.get('circle').attributes(attr))
    }
  } finally {
    setup.unmount()
  }
})
