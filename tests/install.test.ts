import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { install } from '../src/setup/commands/install'
import { EXIT_INCOMPLETE, EXIT_NO_SPACE, EXIT_OK } from '../src/setup/context'
import { partFileFor } from '../src/shared/report'
import { readState } from '../src/shared/state'
import { createHarness, fileNameFor, sha256, type Harness } from './helpers'

const zimFiles = async (h: Harness): Promise<string[]> => (await fs.readdir(path.join(h.dataDir, 'zim'))).sort()
const packNamed = (h: Harness, id: string) => h.manifest.packs.find((pack) => pack.id === id)!
const stateOf = (h: Harness) => readState(path.join(h.dataDir, 'state.json'))

describe('setup install', () => {
  let h: Harness
  beforeEach(async () => {
    h = await createHarness()
  })
  afterEach(() => h.cleanup())

  it('REQ-SETUP-2 downloads every pack of the tier and the tiers below it, and verifies each', async () => {
    expect(await install(h.ctx, 'core')).toBe(EXIT_OK)

    expect(await zimFiles(h)).toEqual(['alpha_2026-01.zim', 'beta_nopic_2026-01.zim', 'gamma_2026-01.zim'])
    const state = await stateOf(h)
    expect(state.tier).toBe('core')
    expect(Object.values(state.packs).map((pack) => pack.status)).toEqual(['verified', 'verified', 'verified'])
  })

  it('REQ-SETUP-2 refuses to run while another install is writing to the same data folder', async () => {
    // A second install appending to the same partial files corrupted them on the Mac.
    await fs.writeFile(path.join(h.dataDir, 'install.lock'), `${process.pid}\n`)
    expect(await install(h.ctx, 'lean')).toBe(EXIT_INCOMPLETE)
    expect(h.server.requests).toEqual([])
    expect(await fs.readFile(path.join(h.dataDir, 'install.lock'), 'utf8')).toBe(`${process.pid}\n`)
  })

  it('REQ-SETUP-2 takes over a lock left by an install that is no longer running, and releases it', async () => {
    await fs.writeFile(path.join(h.dataDir, 'install.lock'), '999999999\n')
    expect(await install(h.ctx, 'lean')).toBe(EXIT_OK)
    await expect(fs.stat(path.join(h.dataDir, 'install.lock'))).rejects.toThrow()
  })

  it('REQ-SETUP-2 resumes a partial download from where it stopped', async () => {
    const alpha = packNamed(h, 'alpha')
    const whole = h.server.files.get(fileNameFor(alpha))!
    await fs.mkdir(path.join(h.dataDir, 'zim'), { recursive: true })
    await fs.writeFile(partFileFor(h.dataDir, alpha), whole.subarray(0, 100_000))
    await fs.writeFile(`${partFileFor(h.dataDir, alpha)}.sha256`, sha256(whole))

    expect(await install(h.ctx, 'lean')).toBe(EXIT_OK)

    expect(h.server.requests.find((request) => request.name === fileNameFor(alpha))?.range).toBe('bytes=100000-')
    expect(await fs.readFile(path.join(h.dataDir, 'zim', fileNameFor(alpha)))).toEqual(whole)
  })

  it('REQ-SETUP-2 does not append a newer release onto a partial download of an older one', async () => {
    const alpha = packNamed(h, 'alpha')
    const whole = h.server.files.get(fileNameFor(alpha))!
    await fs.mkdir(path.join(h.dataDir, 'zim'), { recursive: true })
    await fs.writeFile(partFileFor(h.dataDir, alpha), Buffer.alloc(100_000, 7))
    await fs.writeFile(`${partFileFor(h.dataDir, alpha)}.sha256`, 'a'.repeat(64))

    expect(await install(h.ctx, 'lean')).toBe(EXIT_OK)

    expect(h.server.requests.find((request) => request.name === fileNameFor(alpha))?.range).toBeUndefined()
    expect(await fs.readFile(path.join(h.dataDir, 'zim', fileNameFor(alpha)))).toEqual(whole)
    expect(await zimFiles(h)).toEqual(['alpha_2026-01.zim', 'beta_nopic_2026-01.zim'])
  })

  it('REQ-SETUP-2 refuses a remote file name that would land outside the library folder', async () => {
    h.override('alpha', { fileName: '../../escaped.zim' })

    expect(await install(h.ctx, 'lean')).toBe(EXIT_INCOMPLETE)

    expect(await fs.stat(path.join(h.dataDir, '..', 'escaped.zim')).catch(() => null)).toBeNull()
    expect((await stateOf(h)).packs.alpha).toBeUndefined()
    expect(h.logs.join('\n')).toMatch(/alpha: .*plain \.zim file name/)
  })

  it('REQ-SETUP-2 skips packs that are already verified', async () => {
    await install(h.ctx, 'lean')
    const before = h.server.requests.length

    expect(await install(h.ctx, 'lean')).toBe(EXIT_OK)

    expect(h.server.requests.length).toBe(before)
    expect(h.logs.join('\n')).toMatch(/alpha \(already verified, skipping\)/)
  })

  it('REQ-SETUP-2 rejects a download whose SHA-256 does not match and deletes it', async () => {
    h.override('alpha', { sha256: 'f'.repeat(64) })

    expect(await install(h.ctx, 'lean')).toBe(EXIT_INCOMPLETE)

    expect(await zimFiles(h)).toEqual(['beta_nopic_2026-01.zim'])
    expect((await stateOf(h)).packs.alpha).toBeUndefined()
    expect(h.logs.join('\n')).toMatch(/alpha: checksum mismatch/)
  })

  it('REQ-SETUP-5 stops before downloading when the packs plus 10 GB do not fit, and lists what fits', async () => {
    await h.cleanup()
    h = await createHarness({ freeBytes: 10e9 + 700_000 })

    expect(await install(h.ctx, 'core')).toBe(EXIT_NO_SPACE)

    expect(h.server.requests).toEqual([])
    const output = h.logs.join('\n')
    expect(output).toMatch(/Not enough disk space/)
    expect(output).toMatch(/These packs would fit:\n {2}alpha .*\n {2}beta\/nopic /)
    expect(output).not.toMatch(/ {2}gamma \(/)
    expect((await stateOf(h)).tier).toBeNull()
  })

  it('REQ-SETUP-8 skips pulling models that Ollama already has', async () => {
    expect(await install(h.ctx, 'lean')).toBe(EXIT_OK)
    expect(h.pulled).toEqual([])
    expect(h.logs.join('\n')).toMatch(/model chat-model:1b \(already in Ollama, skipping\)/)
  })

  it('REQ-SETUP-8 pulls only the model that is missing', async () => {
    await h.cleanup()
    h = await createHarness({ installedModels: ['chat-model:1b'] })
    expect(await install(h.ctx, 'lean')).toBe(EXIT_OK)
    expect(h.pulled).toEqual(['embed-model'])
  })

  it('REQ-SETUP-8 reports Ollama as not running, with the command that starts it', async () => {
    await h.cleanup()
    h = await createHarness({ installedModels: null })
    expect(await install(h.ctx, 'lean')).toBe(EXIT_INCOMPLETE)
    expect(h.logs.join('\n')).toMatch(/Ollama is not running. Start it with: ollama serve/)
    expect(await zimFiles(h)).toHaveLength(2)
  })

  it('REQ-SETUP-10 installing a higher tier downloads only the difference', async () => {
    await install(h.ctx, 'lean')
    h.server.requests.length = 0

    expect(await install(h.ctx, 'core')).toBe(EXIT_OK)

    expect(h.server.requests.map((request) => request.name)).toEqual(['gamma_2026-01.zim'])
    expect((await stateOf(h)).tier).toBe('core')
  })

  it('REQ-SETUP-10 deletes a replaced pack only after its replacement verifies', async () => {
    await install(h.ctx, 'core')
    h.override('beta/maxi', { sha256: 'f'.repeat(64) })
    expect(await install(h.ctx, 'extended')).toBe(EXIT_INCOMPLETE)
    expect(await zimFiles(h)).toContain('beta_nopic_2026-01.zim')

    h.override('beta/maxi', {})
    expect(await install(h.ctx, 'extended')).toBe(EXIT_OK)

    expect(await zimFiles(h)).toEqual(['alpha_2026-01.zim', 'beta_maxi_2026-01.zim', 'gamma_2026-01.zim'])
    expect((await stateOf(h)).packs['beta/nopic']).toBeUndefined()
  })

  it('REQ-SETUP-10 installing a lower tier afterwards keeps the higher tier and downloads nothing', async () => {
    await install(h.ctx, 'extended')
    h.server.requests.length = 0

    expect(await install(h.ctx, 'core')).toBe(EXIT_OK)

    expect(h.server.requests).toEqual([])
    expect((await stateOf(h)).tier).toBe('extended')
    expect(await zimFiles(h)).toEqual(['alpha_2026-01.zim', 'beta_maxi_2026-01.zim', 'gamma_2026-01.zim'])
  })

  it('REQ-SETUP-10 removes a leftover partial download of a replaced pack', async () => {
    await install(h.ctx, 'lean')
    const part = partFileFor(h.dataDir, packNamed(h, 'beta/nopic'))
    await fs.writeFile(part, 'half')
    await fs.writeFile(`${part}.sha256`, 'x')
    await install(h.ctx, 'extended')
    expect(await zimFiles(h)).toEqual(['alpha_2026-01.zim', 'beta_maxi_2026-01.zim', 'gamma_2026-01.zim'])
  })
})
