import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { freeLoopbackPort } from '../src/main/kiwix'
import { ensureOllama, findOllama } from '../src/main/ollamaHelper'
import { createSupervisor, type Supervisor } from '../src/main/supervisor'
import { tempDir } from './helpers'

const FAKE = path.resolve('tests/fixtures/fake-ollama.mjs')
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('Ollama started with the app', () => {
  let dir: string
  let recordFile: string
  let binary: string
  let supervisor: Supervisor

  beforeEach(async () => {
    dir = await tempDir()
    recordFile = path.join(dir, 'record.json')
    binary = path.join(dir, 'ollama')
    await fs.writeFile(binary, `#!/bin/sh\nFAKE_OLLAMA_RECORD="${recordFile}" exec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 })
    supervisor = createSupervisor({ startTimeoutMs: 5000, pollIntervalMs: 50 })
  })
  afterEach(async () => {
    await supervisor.stopAll()
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('REQ-APP-5 starts ollama serve on the configured loopback address when none answers, and stops it on quit', async () => {
    const port = await freeLoopbackPort()
    const report = await ensureOllama(supervisor, `http://127.0.0.1:${port}`, async () => binary)

    expect(report).toMatchObject({ name: 'Ollama', state: 'healthy' })
    const { pid, args, env } = JSON.parse(await fs.readFile(recordFile, 'utf8'))
    expect(args).toEqual(['serve'])
    expect(env).toEqual({ OLLAMA_HOST: `127.0.0.1:${port}`, OLLAMA_FLASH_ATTENTION: '1', OLLAMA_KV_CACHE_TYPE: 'q8_0' })

    await supervisor.stopAll()
    expect(isAlive(pid)).toBe(false)
  })

  it('REQ-APP-5 uses an Ollama that is already answering and starts no second copy', async () => {
    const running = http.createServer((_req, res) => res.writeHead(200).end('{"models":[]}'))
    await new Promise<void>((resolve) => running.listen(0, '127.0.0.1', resolve))
    const { port } = running.address() as { port: number }
    try {
      expect(await ensureOllama(supervisor, `http://127.0.0.1:${port}`, async () => binary)).toBeNull()
      expect(await fs.stat(recordFile).catch(() => null)).toBeNull()
      expect(supervisor.reports()).toEqual([])
    } finally {
      running.close()
    }
  })

  it('REQ-APP-5 says Ollama is not installed, with the install command, when the program cannot be found', async () => {
    const port = await freeLoopbackPort()
    expect(await ensureOllama(supervisor, `http://127.0.0.1:${port}`, async () => null)).toEqual({
      name: 'Ollama', state: 'failed', detail: 'Ollama is not installed.', fix: 'brew install ollama',
    })
    expect(await findOllama({ PATH: dir }, [])).toBe(binary)
    expect(await findOllama({ PATH: '' }, [])).toBeNull()
  })
})
