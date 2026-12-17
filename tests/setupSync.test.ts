import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tempDir } from './helpers'

const SCRIPT = path.resolve('scripts/setup')

describe('scripts/setup sync', () => {
  let bin: string
  beforeEach(async () => {
    bin = await tempDir()
  })
  afterEach(() => fs.rm(bin, { recursive: true, force: true }))

  const stub = (name: string, body: string) => fs.writeFile(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  const run = () =>
    spawnSync('bash', [SCRIPT, 'sync'], {
      encoding: 'utf8',
      input: '',
      env: { PATH: `${bin}:/usr/bin:/bin`, LBC_OS_OVERRIDE: 'Darwin', LBC_BREW_CANDIDATES: '', OLLAMA_HOST_URL: 'http://127.0.0.1:9', HOME: bin },
    })

  it('REQ-SYNC-6 installs Syncthing with Homebrew when missing, starts it, and prints the steps to share the folder', async () => {
    // "brew install X" makes X appear, as the real one would.
    await stub('brew', `echo "$@" >> "${bin}/brew.log"\nif [ "$1" = install ]; then printf '#!/bin/sh\\n' > "${bin}/$2"; chmod +x "${bin}/$2"; fi`)
    const result = run()
    expect(result.status, result.stderr).toBe(0)
    const log = (await fs.readFile(path.join(bin, 'brew.log'), 'utf8')).trim().split('\n')
    expect(log).toContain('install syncthing')
    expect(log).toContain('services start syncthing')
    expect(result.stdout).toContain('http://127.0.0.1:8384')
    expect(result.stdout).toMatch(/add .*folder/i)
    expect(result.stdout).toMatch(/device id/i)
  })

  it('REQ-SYNC-6 without Homebrew and without a terminal, it stops and prints the install command', () => {
    const result = run()
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/Homebrew is not installed/)
  })
})
