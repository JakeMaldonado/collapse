// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import App from '../src/renderer/src/App.vue'
import { currentScreen } from '../src/renderer/src/nav'
import type { OnboardingCommand, OnboardingStatus } from '../src/shared/onboarding'

vi.mock('../src/renderer/src/screens/AskScreen.vue', () => ({ default: { template: '<section />' } }))
vi.mock('../src/renderer/src/screens/MapScreen.vue', () => ({ default: { template: '<section />' } }))
vi.mock('../src/renderer/src/screens/DeviceSyncScreen.vue', () => ({ default: { template: '<section data-sync-screen />' } }))

const fresh: OnboardingStatus = {
  firstRun: true, name: '', deviceName: 'Field Mac', dataDir: '/Example/Library', freeBytes: 99e9,
  tiers: [{ id: 'lean', sizeGb: 10, packs: 12 }, { id: 'core', sizeGb: 80, packs: 32 }],
  regions: [{ id:'on', name:'Ontario', country:'ca', sizeGb:2 }, { id:'us-wa', name:'Washington', country:'us', sizeGb:null }],
  overviews: [{ id:'ca', name:'Canada', country:'ca', sizeGb:1 }, { id:'us', name:'US', country:'us', sizeGb:3 }],
  installedTier:null, chat:'qwen', embedding:'embeddinggemma', ollama:true, claude:false,
  pmtiles:true, chatReady:false, embeddingReady:false, plan:null, phase:'idle', message:'', error:null,
}
const plan = { tier: 'lean', regions:['on'], ai:true } as const

async function start(initial: OnboardingStatus = fresh) {
  let state = initial
  const onboarding = vi.fn(async (command: OnboardingCommand) => {
    if (command.action === 'install') state = { ...state, plan, phase:'running', message:'Installing library' }
    if (command.action === 'skip' || command.action === 'finish') state = { ...state, firstRun:false }
    return state
  })
  const vault = vi.fn()
  Object.defineProperty(window, 'lbc', { configurable:true, value:{
    onboarding, vault, beginView: vi.fn(), getHealth: async () => [], getCoverage: async () => 'Canada',
    getUnits: async () => 'metric', onHealthChanged: vi.fn(), onUnitsChanged: vi.fn(),
    onMapEvent: vi.fn(), onRecordsChanged: () => vi.fn(),
  } })
  const app = mount(App, { attachTo:document.body })
  await flushPromises()
  const click = async (sel:string) => { await app.get('[data-' + sel + ']').trigger('click'); await flushPromises() }
  const next = () => click('next')
  const status = (patch:Partial<OnboardingStatus>) => { state = { ...state, ...patch } }
  return { app, onboarding, click, next, status, vault }
}

afterEach(() => { vi.useRealTimers(); currentScreen.value = 'ask' })

it('REQ-SETUP-1 opens once, skips fully offline and is accessible again from Options', async () => {
  const { app, onboarding, click, vault } = await start()
  expect((app.get('[data-device-name]').element as HTMLInputElement).value).toBe('Field Mac')
  await click('skip-setup')
  expect(app.find('[data-welcome]').exists()).toBe(false)
  expect(onboarding.mock.calls.map(([cmd]) => cmd.action)).toEqual(['status','skip'])
  await click('options')
  await click('open-setup')
  expect(app.get('[data-welcome]').text()).toContain('/Example/Library')
  expect(vault).not.toHaveBeenCalled()
  app.unmount()
})

it('REQ-SETUP-1 leaves returning users alone and explains the folder restart', async () => {
  const { app, onboarding, click } = await start({ ...fresh, firstRun:false })
  expect(app.find('[data-welcome]').exists()).toBe(false)
  await click('options')
  await click('open-setup')
  expect(app.get('[data-welcome]').text()).toMatch(/restart/i)
  await click('choose-folder')
  expect(onboarding).toHaveBeenLastCalledWith({ action:'chooseFolder' })
  app.unmount()
})

it('REQ-SETUP-2 reviews storage including overview, installs on consent and retries a failed job', async () => {
  vi.useFakeTimers({ toFake:['setInterval','clearInterval'] })
  const { app, click, next, onboarding, status, vault } = await start()
  await app.get('[data-setup-name]').setValue('River')
  await app.get('[data-device-name]').setValue('Cabin')
  await next()
  await app.get('[data-tier=lean]').setValue(true)
  await next()
  await app.get('[data-region=on]').setValue(true)
  await next()
  expect(app.get('[data-welcome]').text()).toMatch(/Claude/)
  await app.get('[data-install-ai]').setValue(true)
  await next()
  const review = app.get('[data-welcome]').text()
  for (const item of ['Ontario','13 GB','99 GB','embeddinggemma','qwen']) expect(review).toContain(item)
  expect(onboarding).toHaveBeenCalledOnce()
  await click('download')
  const cmd = { ...plan, action:'install', confirmed:true }
  expect(structuredClone(onboarding.mock.calls.at(-1)?.[0])).toEqual(cmd)
  expect(app.get('[data-welcome]').text()).toContain('Installing library')
  status({ phase:'failed', message:'Connection lost' })
  await vi.advanceTimersByTimeAsync(3000)
  expect(app.get('[data-welcome]').text()).toContain('Connection lost')
  await click('retry')
  expect(onboarding).toHaveBeenLastCalledWith(cmd)
  status({ phase:'done', message:'Ready' })
  await vi.advanceTimersByTimeAsync(3000)
  await click('finish')
  expect(onboarding).toHaveBeenLastCalledWith({ action:'finish', name:'River', deviceName:'Cabin' })
  await click('view-sync')
  expect(app.find('[data-sync-screen]').exists()).toBe(true)
  expect(vault).not.toHaveBeenCalled()
  app.unmount()
})

it('REQ-SETUP-1 handles missing helpers and finishes without downloading or enrolling', async () => {
  const { app, click, next, onboarding, vault } = await start({ ...fresh, pmtiles:false, ollama:false })
  await next()
  await next()
  expect(app.get('[data-welcome]').text()).toContain('brew install pmtiles')
  await next()
  expect(app.get('[data-welcome]').text()).toContain('Ollama')
  await next()
  await click('finish')
  expect(app.get('[data-welcome]').text()).toContain('Device Sync')
  await click('close-setup')
  expect(app.find('[data-welcome]').exists()).toBe(false)
  expect(onboarding.mock.calls.map(([cmd]) => cmd.action)).toEqual(['status','finish'])
  expect(vault).not.toHaveBeenCalled()
  app.unmount()
})

it('REQ-SETUP-5 counts both overviews and keeps estimates honest when sizes are unknown', async () => {
  const { app, next, onboarding } = await start({ ...fresh, freeBytes:12e9 })
  await next()
  await next()
  await app.get('[data-region=us-wa]').setValue(true)
  await next()
  await next()
  const text = app.get('[data-welcome]').text()
  for (const item of ['Washington','4 GB + unknown sizes','Canada, US','exceed free space']) expect(text).toContain(item)
  expect(onboarding).toHaveBeenCalledOnce()
  app.unmount()
})

it('REQ-SETUP-6 waits for slow status checks and stops polling when hidden', async () => {
  vi.useFakeTimers({ toFake:['setInterval','clearInterval'] })
  const { app, click, onboarding } = await start({ ...fresh, firstRun:false, phase:'running', plan })
  await click('options')
  await click('open-setup')
  let resolve!: (state: OnboardingStatus) => void
  onboarding.mockImplementationOnce(() => new Promise(done => { resolve = done }))
  await vi.advanceTimersByTimeAsync(5200)
  expect(onboarding).toHaveBeenCalledTimes(3)
  resolve({ ...fresh, firstRun:false, phase:'running', plan, message:'Downloading Qwen' })
  await flushPromises()
  expect(app.get('[data-welcome]').text()).toContain('Downloading Qwen')
  await click('skip-setup')
  await vi.advanceTimersByTimeAsync(5200)
  expect(onboarding).toHaveBeenCalledTimes(3)
  app.unmount()
})

it('REQ-SETUP-1 preserves the setup form when saving fails and blocks invisible device names', async () => {
  const { app, next, onboarding, click } = await start()
  await app.get('[data-device-name]').setValue('   ')
  expect(app.get('[data-next]').attributes('disabled')).toBeDefined()
  await app.get('[data-device-name]').setValue('Cabin')
  await next()
  await next()
  await next()
  await next()
  onboarding.mockResolvedValueOnce({ ...fresh, error:'Check the folder' })
  await click('finish')
  expect(app.get('[role=alert]').text()).toContain('Check the folder')
  await click('finish')
  expect(onboarding).toHaveBeenLastCalledWith({ action:'finish', name:'', deviceName:'Cabin' })
  expect(app.find('[data-close-setup]').exists()).toBe(true)
  app.unmount()
})

it('REQ-SETUP-6 saves chosen names when sending an active download to the background', async () => {
  const { app, next, click, onboarding } = await start()
  await app.get('[data-setup-name]').setValue('River')
  await next()
  await app.get('[data-tier=lean]').setValue(true)
  await next()
  await next()
  await next()
  await click('download')
  await click('skip-setup')
  expect(app.find('[data-welcome]').exists()).toBe(false)
  expect(onboarding).toHaveBeenLastCalledWith({action:'finish', name:'River', deviceName:'Field Mac'})
  app.unmount()
})
