import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadManifest } from '../src/shared/manifest'
import { ensureKiwixTools, kiwixTarball, platformSlug } from '../src/setup/tools'
import { tempDir } from './helpers'

const SCRIPT = path.resolve('scripts/setup')

describe('scripts/setup tool bootstrap', () => {
  let bin: string
  beforeEach(async () => {
    bin = await tempDir()
  })
  afterEach(() => fs.rm(bin, { recursive: true, force: true }))

  const stub = (name: string, body: string) => fs.writeFile(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  const run = () =>
    spawnSync('bash', [SCRIPT, 'tools'], {
      encoding: 'utf8',
      input: '',
      env: { PATH: `${bin}:/usr/bin:/bin`, LBC_OS_OVERRIDE: 'Darwin', LBC_BREW_CANDIDATES: '', OLLAMA_HOST_URL: 'http://127.0.0.1:9', HOME: bin },
    })

  it('REQ-SETUP-1 installs the tools that are missing with Homebrew and prints what it did', async () => {
    // brew records each call; "brew install X" makes X appear, as the real one would.
    await stub('brew', `echo "$@" >> "${bin}/brew.log"\nif [ "$1" = install ]; then printf '#!/bin/sh\\n' > "${bin}/$2"; chmod +x "${bin}/$2"; fi`)
    await stub('ollama', 'exit 0')

    const result = run()

    expect(result.status, result.stderr).toBe(0)
    expect((await fs.readFile(path.join(bin, 'brew.log'), 'utf8')).trim().split('\n')).toEqual([
      'install node',
      'install pmtiles',
    ])
    expect(result.stdout).toContain('Tools:\n  installed node\n  found ollama\n  installed pmtiles')
    expect(result.stdout).not.toContain('Ollama service')
  })

  it('REQ-SETUP-1 without Homebrew and without a terminal, it stops and prints the install command', () => {
    const result = run()
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/Homebrew is not installed/)
    expect(result.stderr).toMatch(/Homebrew\/install\/HEAD\/install\.sh/)
  })

  it('REQ-SETUP-4 run from another folder, a relative path still means what the user typed', async () => {
    await fs.writeFile(path.join(bin, 'note.md'), '# note')
    const dataDir = path.join(bin, 'data')
    const result = spawnSync('bash', [SCRIPT, 'add', './note.md', '--topic', 'water'], {
      encoding: 'utf8',
      cwd: bin,
      env: { ...process.env, LBC_DATA_DIR: dataDir },
    })
    expect(result.status, result.stdout + result.stderr).toBe(0)
    expect(await fs.readFile(path.join(dataDir, 'docs', 'note.md'), 'utf8')).toBe('# note')
  })

  it('REQ-SETUP-1 installs only the kiwix-tools release pinned in the manifest, and only if its SHA-256 matches', async () => {
    expect(platformSlug('darwin', 'arm64')).toBe('macos-arm64')
    expect(platformSlug('win32', 'x64')).toBeNull()
    expect(kiwixTarball('macos-arm64', '3.8.2')).toBe('kiwix-tools_macos-arm64-3.8.2.tar.gz')

    const manifest = await loadManifest(path.resolve('content/manifest.yaml'))
    expect(manifest.kiwixTools?.version).toBe('3.8.2')
    expect(Object.keys(manifest.kiwixTools!.sha256).sort()).toEqual(['linux-x86_64', 'macos-arm64', 'macos-x86_64'])

    const dataDir = await tempDir()
    const slug = platformSlug()!
    const asked: string[] = []
    const fetchImpl = (async (url: string) => (asked.push(url), new Response('not the real archive'))) as unknown as typeof fetch
    await expect(ensureKiwixTools(dataDir, { version: '3.8.2', sha256: { [slug]: 'a'.repeat(64) } }, fetchImpl)).rejects.toThrow(/checksum mismatch.*Nothing was installed/)
    expect(asked).toEqual([`https://download.kiwix.org/release/kiwix-tools/kiwix-tools_${slug}-3.8.2.tar.gz`])
    await expect(fs.access(path.join(dataDir, 'bin', 'kiwix-serve'))).rejects.toThrow()
    await expect(ensureKiwixTools(dataDir, { version: '3.8.2', sha256: {} }, fetchImpl)).rejects.toThrow(/no SHA-256/)
    await expect(ensureKiwixTools(dataDir, null, fetchImpl)).rejects.toThrow(/does not pin/)
    expect(asked).toHaveLength(1)
    await fs.rm(dataDir, { recursive: true, force: true })
  })

  it('REQ-SETUP-7 CLAUDE.md tells Claude Code how to run setup, add content, and keep content out of git', async () => {
    const text = await fs.readFile(path.resolve('CLAUDE.md'), 'utf8')
    expect(text).toMatch(/scripts\/setup/)
    expect(text).toMatch(/install --tier/)
    expect(text).toMatch(/`add`/)
    expect(text).toMatch(/Never commit content/)
  })
})
