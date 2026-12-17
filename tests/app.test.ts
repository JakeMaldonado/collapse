import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildContentReport } from '../src/main/content'
import { ollamaReports } from '../src/main/health'
import { isLocalRequest } from '../src/shared/network'
import { install } from '../src/setup/commands/install'
import { getOllamaStatus, ollamaUrl } from '../src/shared/ollama'
import { createHarness } from './helpers'

describe('Ollama check', () => {
  const MODEL = 'gemma4:31b-it-qat'

  it('REQ-APP-2 says Ollama is not reachable, with the command that starts it', () => {
    const [ollama, model] = ollamaReports({ reachable: false }, MODEL)
    expect(ollama).toEqual({ name: 'Ollama', state: 'failed', detail: 'Ollama is not running.', fix: 'ollama serve' })
    expect(model?.state).toBe('idle')
  })

  it('REQ-APP-2 says the chat model is not installed, with the command that pulls it', () => {
    const [ollama, model] = ollamaReports({ reachable: true, models: ['llama3:8b'] }, MODEL)
    expect(ollama?.state).toBe('healthy')
    expect(model).toEqual({ name: 'Chat model', state: 'failed', detail: `${MODEL} is not installed.`, fix: `ollama pull ${MODEL}` })
  })

  it('REQ-APP-2 reports both healthy when the model is installed', () => {
    const reports = ollamaReports({ reachable: true, models: [MODEL] }, MODEL)
    expect(reports.map((report) => report.state)).toEqual(['healthy', 'healthy'])
  })

  it('REQ-APP-2 treats a connection error or an error status as not reachable, never as a crash', async () => {
    const refuse = (async () => Promise.reject(new Error('ECONNREFUSED'))) as typeof fetch
    const broken = (async () => new Response('nope', { status: 500 })) as typeof fetch
    const working = (async () => Response.json({ models: [{ name: 'a:1' }, {}] })) as typeof fetch
    expect(await getOllamaStatus('http://127.0.0.1:1', refuse)).toEqual({ reachable: false })
    expect(await getOllamaStatus('http://127.0.0.1:1', broken)).toEqual({ reachable: false })
    expect(await getOllamaStatus('http://127.0.0.1:1', working)).toEqual({ reachable: true, models: ['a:1'] })
  })
})

describe('Ollama address', () => {
  it('REQ-APP-3 ignores an Ollama address that is not on this computer', () => {
    expect(ollamaUrl({})).toBe('http://127.0.0.1:11434')
    expect(ollamaUrl({ OLLAMA_HOST_URL: 'http://localhost:11500/' })).toBe('http://localhost:11500')
    expect(ollamaUrl({ OLLAMA_HOST_URL: 'http://192.168.1.5:11434' })).toBe('http://127.0.0.1:11434')
    expect(ollamaUrl({ OLLAMA_HOST_URL: 'nonsense' })).toBe('http://127.0.0.1:11434')
  })
})

describe('working offline', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('REQ-APP-3 refuses every request that would leave this computer', () => {
    for (const url of ['https://example.com/x.js', 'http://192.168.1.10:8080/', 'wss://tiles.example.org', 'http://127.0.0.1.evil.test/', 'not a url']) {
      expect(isLocalRequest(url), url).toBe(false)
    }
    for (const url of ['http://127.0.0.1:39639/content/a', 'http://localhost:5173/', 'ws://localhost:5173/', 'http://[::1]:11434/api/tags', 'file:///app/index.html', 'data:image/png;base64,AA', 'devtools://devtools/x']) {
      expect(isLocalRequest(url), url).toBe(true)
    }
  })

  it('REQ-APP-3 builds the Content report from disk without touching the network', async () => {
    const h = await createHarness()
    try {
      await install(h.ctx, 'lean')
      await fs.writeFile(path.join(h.dataDir, 'zim', 'gamma.part'), 'half')
      vi.stubGlobal('fetch', () => Promise.reject(new Error('the network is off')))

      const report = await buildContentReport(h.dataDir, h.manifest)

      expect(report.installedTier).toBe('lean')
      expect(report.packs.map((entry) => [entry.pack.id, entry.status])).toEqual([
        ['alpha', 'installed'],
        ['beta/nopic', 'installed'],
        ['gamma', 'partial'],
        ['beta/maxi', 'missing'],
      ])
      expect(report.usedBytes).toBe(600_004)
      expect(report.freeBytes).toBeGreaterThan(0)
    } finally {
      await h.cleanup()
    }
  })
})
