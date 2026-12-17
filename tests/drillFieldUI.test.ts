// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import Content from '../src/renderer/src/screens/ContentScreen.vue'
import { currentScreen } from '../src/renderer/src/nav'

const regions = [
  { id: 'world', name: 'Overview', overview: true, installed: true },
  { id: 'on', name: 'Ontario', installed: true },
  { id: 'qc', name: 'Quebec', installed: false },
]
const group = (id: string) => ({ book: { id }, hits: [{ bookId: id, path: 'article' }] })
const search = { ok: true, value: { groups: [group('doc:note:private'), group('pack')], slowBooks: [] } }
function fixture() {
  const api = {
    getContent: async () => ({ packs: [], documents: [], dataDir: '/fixture', freeBytes: null, usedBytes: 0 }),
    getHealth: async () => [],
    listBooks: vi.fn(async () => ({ ok: true, value: [{ id: 'pack', title: 'Fixture' }] })),
    onHealthChanged: () => () => {},
    getFieldGuide: vi.fn(async () => [{ cards: [{ status: 'draft', body: 'test' }] }]),
    searchLibrary: vi.fn(async () => search),
    articleUrl: vi.fn(async () => ({ ok: true, value: 'http://127.0.0.1:1234/article' })),
    getMapConfig: vi.fn(async () => ({ ok: true, value: { regions } })),
    onboarding: vi.fn(async () => ({ chatReady: true, ollama: true })),
    askSend: vi.fn(), chooseDataDir: vi.fn(),
    copyRecords: vi.fn<() => Promise<unknown>>(),
  }
  Object.defineProperty(window, 'lbc', { configurable: true, value: api })
  const fetchStub = vi.fn(async () => new Response('sample article'))
  vi.stubGlobal('fetch', fetchStub)
  return { api, page: mount(Content), fetchStub }
}

afterEach(() => {
  vi.unstubAllGlobals()
  currentScreen.value = 'today'
})

it('REQ-SETUP-6 tests the installed library, guide, selected map and model availability only on request', async () => {
  const { api, page, fetchStub } = fixture()
  await flushPromises()
  expect(api.searchLibrary).not.toHaveBeenCalled()
  await page.get('[data-run-drill]').trigger('click')
  await flushPromises()
  expect(api.searchLibrary).toHaveBeenCalledWith('water')
  expect(api.articleUrl).toHaveBeenCalledWith({ book: 'pack', path: 'article' })
  expect(fetchStub).toHaveBeenCalledOnce()
  expect(page.get('[data-drill-library]').text()).toContain('Sample opened')
  expect(page.get('[data-drill-guide]').text()).toContain('1 draft')
  expect(page.get('[data-drill-region]').text()).not.toContain('Overview')
  expect(page.get('[data-drill-map]').text()).toContain('Installed')
  await page.get('[data-drill-region]').setValue('qc')
  expect(page.get('[data-drill-map]').text()).toContain('Missing')
  expect(page.get('[data-drill-model]').text()).toContain('Detected')
  await page.get('[data-test-ask]').trigger('click')
  expect(currentScreen.value).toBe('ask')
  expect(api.askSend).not.toHaveBeenCalled()
  page.unmount()
})

it('REQ-SETUP-6 keeps partial results visible with no models, pack, or map and a failed card load', async () => {
  const { api, page, fetchStub } = fixture()
  api.getMapConfig.mockResolvedValue({ ok: true, value: { regions: [regions[0]!] } })
  api.onboarding.mockResolvedValue({ chatReady: false, ollama: false })
  api.getFieldGuide.mockRejectedValue(Error('fixture'))
  api.listBooks.mockResolvedValue({ ok: true, value: [] })
  await page.get('[data-run-drill]').trigger('click')
  await flushPromises()
  expect(page.get('[data-drill-guide]').text()).toContain('Unavailable')
  expect(page.get('[data-drill-map]').text()).toContain('Overview only')
  expect(page.get('[data-drill-library]').text()).toContain('No books')
  expect(page.get('[data-drill-model]').text()).toContain('Unavailable')
  expect(fetchStub).not.toHaveBeenCalled()
  page.unmount()
})

it('REQ-LIB-4 refuses an external address and never labels a broken article as open', async () => {
  const { api, page, fetchStub } = fixture()
  api.articleUrl.mockResolvedValueOnce({ ok: true, value: 'https://example.org/read' })
  await page.get('[data-run-drill]').trigger('click')
  await flushPromises()
  expect(fetchStub).not.toHaveBeenCalled()
  expect(page.get('[data-drill-library]').text()).toContain('Unavailable')
  fetchStub.mockResolvedValueOnce(new Response(null, { status: 404 }))
  await page.get('[data-run-drill]').trigger('click')
  await flushPromises()
  expect(page.get('[data-drill-library]').text()).toContain('Check sample')
  page.unmount()
})

it('REQ-FIELD-6 shows privacy scope, verified results and cancellation without changing profiles', async () => {
  const { api, page } = fixture()
  await flushPromises()
  expect(page.get('[data-recovery]').text()).toMatch(/unencrypted/i)
  expect(api.copyRecords).not.toHaveBeenCalled()
  api.copyRecords.mockResolvedValueOnce({ ok: true, value: { path: '/fixture/a.collapse-records', count: 5 } })
  await page.get('[data-backup]').trigger('click')
  await flushPromises()
  expect(api.copyRecords).toHaveBeenCalledWith('backup')
  expect(page.get('[data-copy-result]').text()).toContain('5 records')
  api.copyRecords.mockResolvedValueOnce({ ok: true, value: null })
  await page.get('[data-restore]').trigger('click')
  await flushPromises()
  expect(page.find('[data-copy-result]').exists()).toBe(false)
  api.copyRecords.mockResolvedValueOnce({ ok: true, value: { path: '/fixture/restored', count: 5 } })
  await page.get('[data-restore]').trigger('click')
  await flushPromises()
  expect(api.copyRecords).toHaveBeenLastCalledWith('restore')
  expect(page.get('[data-copy-result]').text()).toContain('/fixture/restored')
  expect(page.get('[data-copy-result]').text()).toContain('Change folder')
  expect(api.chooseDataDir).not.toHaveBeenCalled()
  api.copyRecords.mockResolvedValueOnce({ ok: false, reason: 'This copy failed its integrity check.' })
  await page.get('[data-restore]').trigger('click')
  await flushPromises()
  expect(page.get('[data-recovery] [role=alert]').text()).toContain('integrity')
  expect(page.find('[data-copy-result]').exists()).toBe(false)
  page.unmount()
})

it('REQ-SETUP-6 preserves the chosen region and flags a partially available search', async () => {
  const { api, page } = fixture()
  await page.get('[data-run-drill]').trigger('click')
  await flushPromises()
  await page.get('[data-drill-region]').setValue('qc')
  const partial = { ...search, value: { ...search.value, failedBooks: ['another pack'] } }
  api.searchLibrary.mockResolvedValueOnce(partial)
  await page.get('[data-run-drill]').trigger('click')
  await flushPromises()
  expect(page.get('[data-drill-map]').text()).toContain('Missing')
  expect(page.get('[data-drill-library]').text()).toContain('Partial')
  expect(api.onboarding).toHaveBeenCalledWith({ action: 'status' })
  page.unmount()
})

it('REQ-SETUP-6 reports failed maps independently and refuses to substitute personal notes for a book hit', async () => {
  const { api, page, fetchStub } = fixture()
  api.getMapConfig.mockRejectedValue(Error('unavailable'))
  api.getFieldGuide.mockResolvedValue([{ cards: [] }])
  api.searchLibrary.mockResolvedValue({ ...search, value: { ...search.value, groups: [group('doc:note:private')] } })
  await page.get('[data-run-drill]').trigger('click')
  await flushPromises()
  expect(page.get('[data-drill-map]').text()).toContain('Unavailable')
  expect(page.get('[data-drill-guide]').text()).toContain('Empty')
  expect(page.get('[data-drill-library]').text()).toContain('No sample')
  expect(api.articleUrl).not.toHaveBeenCalled()
  expect(fetchStub).not.toHaveBeenCalled()
  page.unmount()
})
