/// <reference types="node" />
// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import MapScreen from '../src/renderer/src/screens/MapScreen.vue'
import Notes from '../src/renderer/src/screens/NotesScreen.vue'

vi.mock('../src/renderer/src/map/printViewMap', () => ({ printViewMap: vi.fn() }))
vi.mock('../src/renderer/src/map/MapView.vue', () => ({
  default: { name: 'MapView', template: '<div />' },
}))

function fixture() {
  const route = {
    id: 'route', name: 'Return', note: '', waypoints: [{lat: 45, lon: -70}, {lat: 46, lon: -71}],
  }
  const config = { regions: [{ installed: true, overview: true }], overlays: [] }
  const note = { id: 'one', title: 'Kit', body: 'Check', updatedAt: '2026-01-01T00:00:00Z' }
  vi.stubGlobal('lbc', {
    draft: async () => ({ok: true, value: {}}),
    getMapConfig: async () => ({ok: true, value: config}),
    onMapEvent: () => () => undefined,
    listRoutes: async () => [route],
    listPins: async () => [],
    listInventory: async () => [],
    listPlans: async () => [],
    listNotes: async () => [note],
  })
}

afterEach(() => vi.unstubAllGlobals())

it('REQ-APP-3 map panel buttons expose the same open state as the visible panel', async () => {
  fixture()
  const page = mount(MapScreen)
  await flushPromises()
  for (const name of ['pins', 'layers', 'routes', 'maps']) {
    const toggle = page.get('[data-panel="' + name + '"]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(page.findAll('[data-panel][aria-expanded="true"]')).toHaveLength(1)
  }
  await page.get('[data-panel="maps"]').trigger('click')
  expect(page.findAll('[data-panel][aria-expanded="true"]')).toHaveLength(0)
  page.unmount()
})

it('REQ-ROUTE-5 saved routes have a native focusable action and identify the active route', async () => {
  fixture()
  const page = mount(MapScreen)
  await flushPromises()
  await page.get('[data-panel="routes"]').trigger('click')
  const show = page.get('[data-route] button[data-show-route]')
  expect(show.text()).toContain('Return')
  expect(show.attributes('aria-current')).toBeUndefined()
  await show.trigger('click')
  expect(show.attributes('aria-current')).toBe('true')
  expect(page.get('[data-route-name]').element).toHaveProperty('value', 'Return')
  page.unmount()
})

it('REQ-NOTE-1 the current note is exposed to keyboard and assistive technology users', async () => {
  fixture()
  const page = mount(Notes)
  await flushPromises()
  const note = page.get('[data-note]')
  expect(note.attributes('aria-current')).toBeUndefined()
  await note.trigger('click')
  expect(note.attributes('aria-current')).toBe('true')
  page.unmount()
})

it('REQ-APP-3 the sidebar setup hover never recolors Device Sync consent', async () => {
  const { readFile } = await import('node:fs/promises')
  const css = await readFile('src/renderer/src/interactions.css', 'utf8')
  const tree = document.createElement('div')
  tree.innerHTML = `<div id="app">
    <nav class="sidebar"><div class="options"><button class="setup" data-open-setup></button></div></nav>
    <form class="card setup" data-vault-setup><label class="consent"></label></form>
  </div>`
  const rules = new CSSStyleSheet()
  rules.replaceSync(css)
  const hover = Array.from(rules.cssRules)
    .filter((rule): rule is CSSStyleRule => 'selectorText' in rule)
    .filter(rule => rule.selectorText.includes(':hover') && rule.style.color)
    .map(rule => rule.selectorText.replaceAll(':hover',':not([hidden])'))
  const applies = (selector: string) => hover.some(rule => tree.querySelector(selector)?.matches(rule))
  expect(applies('[data-open-setup]')).toBe(true)
  expect(applies('[data-vault-setup]')).toBe(false)
})
