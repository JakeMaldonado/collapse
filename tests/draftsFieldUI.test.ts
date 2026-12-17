// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import type { DraftRequest, Drafts } from '../src/shared/field'
import Notes from '../src/renderer/src/screens/NotesScreen.vue'
import MapScreen from '../src/renderer/src/screens/MapScreen.vue'

vi.mock('../src/renderer/src/map/MapView.vue', () => ({
  default: { name: 'MapView', emits: ['pick'], template: '<div />' },
}))
const route = { id: 'route-1', name: 'Trail', note: 'Old', waypoints: [{ lat: 40, lon: -70 }, { lat: 41, lon: -71 }] }
const note = { id: 'note', title: 'Drill', body: 'First', updatedAt: '2026-01-01T00:00:00Z' }
const config = { serverUrl: 'http://127.0.0.1:5000', regions: [{ installed: true, overview: true }], overlays: [] }
function fixture() {
  let store: Drafts = {}
  const api = {
    draft: vi.fn(async (request:DraftRequest) => {
      const {kind, data} = structuredClone(request)
      if (data !== undefined) store = { ...store, [kind]: data ?? undefined }
      return {ok:true, value:store}
    }),
    listNotes: async () => [note],
    saveNote: vi.fn(async (input: object) => ({ok:true,value:{...note,...input,id:'copy'}})),
    removeNote: vi.fn(async () => ({ok:false,reason:'Could not delete.'})),
    getMapConfig: async () => ({ok:true,value:config}), onMapEvent: () => () => undefined,
    listRoutes: async () => [route], listPins: async () => [], listInventory: async () => [], listPlans: async () => [],
    updateRoute: vi.fn(), addRoute: vi.fn(async () => ({ok:true,value:route})),
  }
  Object.defineProperty(window,'lbc',{value:api,configurable:true})
  const confirm = vi.fn(() => false)
  Object.defineProperty(window,'confirm',{value:confirm,configurable:true})
  return {api,confirm,snapshot:()=>store}
}
const visitMap = async () => {
  const page=mount(MapScreen)
  await flushPromises()
  await page.get('[data-panel="routes"]').trigger('click')
  return page
}
afterEach(()=>vi.restoreAllMocks())

it('REQ-NOTE-1 returns unsaved changes after remount, saving them as a new copy only on request',async()=>{
  const {api,snapshot}=fixture()
  const page=mount(Notes)
  await flushPromises()
  await page.get('[data-note]').trigger('click')
  await page.get('[data-note-preview]').trigger('click')
  await page.get('[data-note-body]').setValue('Second')
  await page.get('[data-note-body]').setValue('Third')
  page.unmount()
  const next=mount(Notes)
  await flushPromises()
  expect(snapshot().note).toEqual({title:'Drill',body:'Third'})
  expect(api.saveNote).not.toHaveBeenCalled()
  await next.get('[data-resume-note]').trigger('click')
  expect((next.get('[data-note-body]').element as HTMLTextAreaElement).value).toBe('Third')
  await next.get('[data-note-save]').trigger('click')
  await flushPromises()
  expect(api.saveNote).toHaveBeenCalledWith({title:'Drill',body:'Third'},undefined)
  expect(snapshot().note).toBeUndefined()
  next.unmount()
})
it('REQ-NOTE-1 cancelled discard and failed delete keep the editor open',async()=>{
  const {confirm}=fixture()
  const page=mount(Notes)
  await flushPromises()
  await page.get('[data-note]').trigger('click')
  await page.get('[data-note-preview]').trigger('click')
  await page.get('[data-note-title]').setValue('Unsaved changes')
  await page.get('[data-new-note]').trigger('click')
  expect(confirm).toHaveBeenCalledOnce()
  confirm.mockReturnValue(true)
  await page.get('[data-note-remove]').trigger('click')
  await flushPromises()
  expect(page.text()).toContain('Could not delete.')
  expect((page.get('[data-note-title]').element as HTMLInputElement).value).toBe('Unsaved changes')
  page.unmount()
})
it('REQ-ROUTE-2 preserves edited waypoints as an independent new draft across navigation',async()=>{
  const {api,snapshot,confirm}=fixture()
  const page=await visitMap()
  await page.get('[data-route]').trigger('click')
  await page.get('[data-route-name]').setValue('New trail')
  await page.get('[data-insert-waypoint="1"]').trigger('click')
  await page.get('[data-cancel-route]').trigger('click')
  expect(confirm).toHaveBeenCalledOnce()
  page.unmount()
  const next=await visitMap()
  expect(snapshot().route).toMatchObject({id:null,name:'New trail'})
  expect(api.updateRoute).not.toHaveBeenCalled()
  expect(api.addRoute).not.toHaveBeenCalled()
  await next.get('[data-resume-route]').trigger('click')
  expect(next.findAll('[data-waypoint]')).toHaveLength(3)
  await next.get('[data-save-route]').trigger('click')
  await flushPromises()
  expect(api.addRoute).toHaveBeenCalledWith(expect.objectContaining({name:'New trail'}))
  expect(snapshot().route).toBeUndefined()
  next.unmount()
})
it('REQ-NOTE-1 reports a failed draft write and does not claim it is on disk',async()=>{
  const {api}=fixture()
  const page=mount(Notes)
  await flushPromises()
  api.draft.mockRejectedValueOnce(new Error('Offline disk'))
  await page.get('[data-new-note]').trigger('click')
  await page.get('[data-note-body]').setValue('Review')
  await flushPromises()
  expect(page.get('[role=alert]').text()).toMatch(/draft/i)
  page.unmount()
})
it('REQ-NOTE-1 retains an in-memory copy across screens if the last write fails',async()=>{
  const {api}=fixture()
  const page=mount(Notes)
  await flushPromises()
  api.draft.mockRejectedValueOnce(new Error('Disk full'))
  await page.get('[data-new-note]').trigger('click')
  await page.get('[data-note-title]').setValue('Last copy')
  page.unmount()
  const next=mount(Notes)
  await flushPromises()
  expect(next.text()).toMatch(/memory/i)
  await next.get('[data-resume-note]').trigger('click')
  expect((next.get('[data-note-title]').element as HTMLInputElement).value).toBe('Last copy')
  next.unmount()
})
it('REQ-NOTE-1 waits for the last IPC write before reading the remounted editor', async()=>{
  const {api}=fixture()
  const page=mount(Notes)
  await flushPromises()
  let complete=()=>{}
  api.draft.mockImplementationOnce(async()=>new Promise(resolve=>{complete=()=>resolve({ok:true,value:{}})}))
  await page.get('[data-new-note]').trigger('click')
  await page.get('[data-note-title]').setValue('Draft')
  await page.get('[data-note-body]').setValue('Latest')
  page.unmount()
  const next=mount(Notes)
  await flushPromises()
  expect(next.get('[data-new-note]').attributes('disabled')).toBeDefined()
  complete()
  await flushPromises()
  await next.get('[data-resume-note]').trigger('click')
  expect((next.get('[data-note-body]').element as HTMLTextAreaElement).value).toBe('Latest')
  next.unmount()
})
