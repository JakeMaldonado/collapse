// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { accessLabel, pinLabel } from '../src/shared/inventoryLocations'
import { itemInput } from '../src/shared/inventorySchema'

vi.mock('../src/renderer/src/map/MapView.vue', () => ({
  default: { name:'MapView', props:['features'], template:'<div data-map-test><span v-for="m in features.markers">{{m.label}}</span></div>' },
}))
const { default: MapScreen } = await import('../src/renderer/src/screens/MapScreen.vue')
it('REQ-MAP-10 follows a stable pin ID after rename and counts no ambiguous, unavailable or empty lots', async () => {
  const config = { regions:[{id:'overview', name:'Overview', overview:true, installed:true}], overlays:[], home:null }
  const pin = { name:'Lake', id:'pin-a', lat:48,lon:-79 }
  const stored = pinLabel({ ...pin, name:'Old name' })
  const lot = itemInput.parse({name:'Water',condition:'good'})
  const items = [stored, 'Cabin', accessLabel(stored,false)].map((location,i) => ({...lot, location, id:'lot-'+i}))
  const api = {
    getMapConfig: async () => ({ ok:true, value:config }),
    listInventory: async () => [...items,{...lot,location:stored,quantity:0,id:'lot-empty'}],
    listPins: async () => [pin, {...pin, name:'Cabin', id:'pin-b'},{...pin, name:'Cabin', id:'pin-c'}],
    listPlans: async () => [], listRoutes:async () => [], onMapEvent: () => () => undefined,
  }
  Object.assign(window, {lbc:api})
  const wrapper = mount(MapScreen)
  await flushPromises()
  expect(wrapper.findAll('[data-map-test] span').map(m=>m.text())).toEqual(['Lake · 1 lot','Cabin','Cabin'])
  wrapper.unmount()
})
