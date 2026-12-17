import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createOnboarding } from '../src/main/onboarding'
import { createSettingsStore } from '../src/main/settings'
import { loadManifest } from '../src/shared/manifest'
import { dataPaths } from '../src/shared/paths'

const manifest = await loadManifest('content/manifest.yaml')
let dataDir: string
beforeEach(async () => {
  vi.stubEnv('OLLAMA_HOST_URL', 'http://127.0.0.1:11434')
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'collapse-setup-'))
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await fs.rm(dataDir, { force: true, recursive: true })
})

function fixture() {
  const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'))
  const options = {
    dataDir, manifest, settings: createSettingsStore(dataPaths(dataDir).settings),
    chooseFolder: vi.fn(async () => false), onInstalled: vi.fn(async () => {}),
    findClaude: vi.fn(async () => '/mock/claude'), fetchImpl,
  }
  return { options, ...createOnboarding(options) }
}

const status = { action: 'status' } as const
test('fresh offline launch and skip never download or save a real hostname', async () => {
  const { run, options } = fixture()
  const initial = await run(status)
  expect(initial).toMatchObject({ firstRun: true, deviceName: 'This Mac', ollama: false, claude: true, error: null })
  expect(initial.tiers.map(t => t.id)).toEqual(['lean', 'core', 'extended'])
  expect(initial.regions.map(r => r.id)).toEqual(manifest.maps.filter(r => !r.overview).map(r => r.id))
  expect(initial.freeBytes).toBeGreaterThan(0)
  expect(await fs.readdir(dataDir)).toEqual([])
  expect(await run({ action: 'skip' })).toMatchObject({ firstRun: false })
  expect(await createOnboarding(options).run(status)).toMatchObject({ firstRun: false, deviceName: 'This Mac' })
  for (const [url, opts] of options.fetchImpl.mock.calls) {
    expect(String(url)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/tags$/)
    expect(opts?.redirect).toBe('error')
  }
})

const ai = { action: 'install', confirmed: true, tier: null, regions: [], ai: true } as const

test('existing folders, user names, and explicit setup after a folder change', async () => {
  const file = dataPaths(dataDir).people
  await fs.writeFile(file, '[]')
  const { run, options } = fixture()
  expect((await run(status)).firstRun).toBe(false)
  await run({ action: 'chooseFolder' })
  expect(options.chooseFolder).toHaveBeenCalledOnce()
  const reopened = createOnboarding({ ...options, reopen: true })
  expect((await reopened.run(status)).firstRun).toBe(true)
  const saved = await reopened.run({ action: 'finish', name: 'Alex', deviceName: 'Trail Mac' })
  expect(saved).toMatchObject({ firstRun: false, name: 'Alex', deviceName: 'Trail Mac', error: null })
  expect(await run({ action: 'skip' })).toMatchObject({ name: 'Alex', deviceName: 'Trail Mac' })
  expect((await options.settings.read()).deviceName).toBe('Trail Mac')
  expect(await fs.readFile(dataPaths(dataDir).settings, 'utf8')).not.toContain('Alex')
  expect(await fs.readFile(file, 'utf8')).toBe('[]')
})

test('refuses arbitrary URLs, folder paths, bad names, unknown maps and unconfirmed downloads', async () => {
  const { run, options } = fixture()
  for (const request of [
    { ...ai, url: 'https://example.invalid' }, { ...ai, confirmed: false },
    { ...ai, regions: ['no-such-map'] }, { ...ai, regions: ['on', 'on'] }, { ...ai, tier: 'mystery' },
    { action: 'chooseFolder', path: '/tmp' }, { action: 'finish', name: 'a\u0000b', deviceName: 'Mac' },
  ]) {
    expect((await run(request)).error).toBeTruthy()
  }
  expect(options.chooseFolder).not.toHaveBeenCalled()
  expect(options.onInstalled).not.toHaveBeenCalled()
  expect(await fs.readdir(dataDir)).toEqual([])
})

test('model download retries after offline failure and skips models already on this Mac', async () => {
  const { options, run, busy } = fixture()
  await run(ai)
  await vi.waitFor(() => expect(busy()).toBe(false))
  expect(await run(status)).toMatchObject({ phase: 'failed', plan: { ai: true } })
  const { chat, embedding } = manifest.model
  let installed = [chat]
  options.fetchImpl.mockImplementation(async (url, init) => {
    if (String(url).endsWith('/api/tags')) return Response.json({ models: installed.map(name => ({ name })) })
    expect(url).toBe('http://127.0.0.1:11434/api/pull')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
    expect(JSON.parse(String(init?.body))).toEqual({ model: embedding, stream: true })
    installed = [...installed, embedding]
    return new Response('{"status":"pulling","total":400,"completed":20}\n{"status":"success"}\n')
  })
  await run(ai)
  await vi.waitFor(() => expect(busy()).toBe(false))
  expect(await run(status)).toMatchObject({ phase: 'done', chatReady: true, embeddingReady: true })
  expect(options.fetchImpl.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
})

test('only one job at once and no folder restart while a model is downloading', async () => {
  const { run, options, busy } = fixture()
  let end!: (response: Response) => void
  const pending = new Promise<Response>(resolve => { end = resolve })
  options.fetchImpl.mockImplementation(async url => String(url).endsWith('/api/pull') ? pending : Response.json({ models: [] }))
  await run(ai)
  expect(busy()).toBe(true)
  expect((await run(ai)).error).toBeTruthy()
  expect((await run({ action: 'chooseFolder' })).error).toBeTruthy()
  expect(options.chooseFolder).not.toHaveBeenCalled()
  expect(await run(status)).toMatchObject({ phase: 'running', plan: { ai: true } })
  end(Response.json({ error: 'untrusted-message' }))
  await vi.waitFor(() => expect(busy()).toBe(false))
  expect(await run(status)).toMatchObject({ phase: 'failed', message: expect.not.stringContaining('untrusted-message') })
})

test('an existing document index alone prevents a surprise setup prompt on upgrade', async () => {
  await fs.writeFile(dataPaths(dataDir).index, 'existing local profile')
  expect((await fixture().run(status)).firstRun).toBe(false)
})
