import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KIWIX_HELPER_NAME, startKiwix } from '../src/main/kiwix'
import { createSupervisor, type Supervisor } from '../src/main/supervisor'
import { writeState } from '../src/shared/state'
import type { HelperReport } from '../src/shared/types'
import { tempDir } from './helpers'

const FAKE = path.resolve('tests/fixtures/fake-kiwix-serve.mjs')
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('helper supervisor', () => {
  let dataDir: string
  let recordFile: string
  let supervisor: Supervisor
  let changes: HelperReport[]

  const installFakeKiwix = async () => {
    await fs.mkdir(path.join(dataDir, 'bin'), { recursive: true })
    const wrapper = path.join(dataDir, 'bin', 'kiwix-serve')
    await fs.writeFile(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 })
  }
  const addZim = async (name: string) => {
    await fs.mkdir(path.join(dataDir, 'zim'), { recursive: true })
    await fs.writeFile(path.join(dataDir, 'zim', name), 'zim')
  }
  const recorded = async (): Promise<{ pid: number; args: string[] }> => JSON.parse(await fs.readFile(recordFile, 'utf8'))

  beforeEach(async () => {
    dataDir = await tempDir()
    recordFile = path.join(dataDir, 'record.json')
    process.env.FAKE_KIWIX_RECORD = recordFile
    delete process.env.FAKE_KIWIX_FAIL
    changes = []
    supervisor = createSupervisor({ startTimeoutMs: 5000, pollIntervalMs: 50, onChange: (report) => changes.push(report) })
  })
  afterEach(async () => {
    await supervisor.stopAll()
    await fs.rm(dataDir, { recursive: true, force: true })
  })

  it('REQ-APP-1 starts kiwix-serve on a free loopback port and reports it healthy', async () => {
    await installFakeKiwix()
    await addZim('a.zim')
    await addZim('b.zim')

    const handle = await startKiwix(supervisor, dataDir)

    expect(handle.report).toMatchObject({ name: KIWIX_HELPER_NAME, state: 'healthy' })
    expect(handle.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect((await fetch(`${handle.baseUrl}/catalog/v2/entries`)).status).toBe(200)
    const { args } = await recorded()
    expect(args.slice(0, 2)).toEqual(['--address', '127.0.0.1'])
    expect(args.slice(-2)).toEqual([path.join(dataDir, 'zim', 'a.zim'), path.join(dataDir, 'zim', 'b.zim')])
    expect(args[args.indexOf('--attachToProcess') + 1]).toBe(String(process.pid))
    expect(changes.map((report) => report.state)).toEqual(['starting', 'healthy'])
  })

  it('REQ-APP-1 reports the helper as failed, with its error output, when it cannot start', async () => {
    await installFakeKiwix()
    await addZim('a.zim')
    process.env.FAKE_KIWIX_FAIL = '1'

    const handle = await startKiwix(supervisor, dataDir)

    expect(handle.baseUrl).toBeNull()
    expect(handle.report.state).toBe('failed')
    expect(handle.report.detail).toMatch(/Could not start: exited with code 1\. fake kiwix-serve: cannot open library/)
  })

  it('REQ-APP-1 reports a missing kiwix-serve as failed with the command that installs it', async () => {
    await addZim('a.zim')
    const handle = await startKiwix(supervisor, dataDir)
    expect(handle.report).toMatchObject({ state: 'failed', detail: 'kiwix-serve is not installed.', fix: 'scripts/setup install --tier lean' })
  })

  it('REQ-APP-1 does not start the server when no packs are installed', async () => {
    await installFakeKiwix()
    const handle = await startKiwix(supervisor, dataDir)
    expect(handle.report.state).toBe('idle')
    expect(supervisor.reports()).toEqual([])
  })

  it('REQ-APP-1 reports a helper that dies after starting as failed', async () => {
    await installFakeKiwix()
    await addZim('a.zim')
    await startKiwix(supervisor, dataDir)
    process.kill((await recorded()).pid, 'SIGKILL')
    await expect.poll(() => supervisor.reports()[0]?.state, { timeout: 3000 }).toBe('failed')
    expect(supervisor.reports()[0]?.detail).toMatch(/Stopped unexpectedly/)
  })

  it('REQ-APP-4 starts nothing once shutdown has begun', async () => {
    await installFakeKiwix()
    await addZim('a.zim')
    await supervisor.stopAll()

    const handle = await startKiwix(supervisor, dataDir)

    expect(handle.report.state).toBe('failed')
    expect(await fs.stat(recordFile).catch(() => null)).toBeNull()
  })

  it('REQ-APP-1 leaves out packs that failed their checksum and tells kiwix-serve to skip unreadable ones', async () => {
    await installFakeKiwix()
    await addZim('good.zim')
    await addZim('bad.zim')
    await writeState(path.join(dataDir, 'state.json'), {
      version: 1,
      tier: 'lean',
      userFiles: [],
      packs: { bad: { file: 'bad.zim', bytes: 3, sha256: 'x', url: 'u', status: 'failed-checksum', installedAt: 't' } },
    })

    const handle = await startKiwix(supervisor, dataDir)

    expect(handle.report.state).toBe('healthy')
    const { args } = await recorded()
    expect(args).toContain('--skipInvalid')
    expect(args.filter((arg) => arg.endsWith('.zim'))).toEqual([path.join(dataDir, 'zim', 'good.zim')])
  })

  it('REQ-APP-4 stops every child process it started', async () => {
    await installFakeKiwix()
    await addZim('a.zim')
    await startKiwix(supervisor, dataDir)
    const { pid } = await recorded()
    expect(isAlive(pid)).toBe(true)

    await supervisor.stopAll()

    expect(isAlive(pid)).toBe(false)
    expect(supervisor.reports()[0]?.state).toBe('healthy')
  })
})
