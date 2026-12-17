// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils'
import { it, expect, vi } from 'vitest'
import App from '../src/renderer/src/App.vue'
import { currentScreen } from '../src/renderer/src/nav'

vi.mock('../src/renderer/src/screens/AskScreen.vue', () => ({ default: { template: '<section />' } }))
vi.mock('../src/renderer/src/screens/MapScreen.vue', () => ({ default: { template: '<section />' } }))

it('REQ-APP-1 Options reveals its controls and Escape returns focus without changing screens', async () => {
  currentScreen.value='ask'
  const reveal = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
  Object.defineProperty(window,'lbc',{configurable:true,value:{
    onboarding: async () => ({firstRun:false}), getUnits: async () => 'metric', getCoverage: async () => 'Canada',
    getHealth: async () => [], onHealthChanged: vi.fn(), onMapEvent: vi.fn(), onUnitsChanged: vi.fn(),
    beginView:vi.fn(), onRecordsChanged: () => vi.fn(),
  }})
  const app = mount(App,{attachTo:document.body})
  try {
    await flushPromises()
    const options = app.get('[data-options]')
    await options.trigger('click')
    await flushPromises()
    const panel = app.get('[data-options-panel]')
    expect(options.attributes('aria-controls')).toEqual(panel.attributes('id'))
    expect(reveal.mock.instances).toContain(panel.element)
    const setup=panel.get('button')
    ;(setup.element as HTMLElement).focus()
    await setup.trigger('keydown',{key:'Escape'})
    expect(document.activeElement).toBe(options.element)
    expect(app.find('[data-options-panel]').exists()).toBe(false)
    expect(options.attributes('aria-expanded')).toBe('false')
    expect(app.get('[aria-current=page]').attributes('data-screen')).toBe('ask')
  } finally {
    app.unmount()
    reveal.mockRestore()
  }
})
