import fs from 'node:fs/promises'
import path from 'node:path'
import { it, expect } from 'vitest'
import { resolveDataDir, saveDataDir } from '../src/shared/paths'
import { tempDir } from './helpers'

it('REQ-PRIV-1 rejects checkout data folders, saved overrides, and aliases before writes', async () => {
  const home = await tempDir()
  const dir = path.join(home, 'Collapse')
  const config = path.join(home, 'config.json')
  const alias = path.join(home, 'linked')
  try {
    await fs.mkdir(dir)
    await fs.writeFile(path.join(dir, '.git'), 'gitdir: example')
    await fs.symlink(dir, alias)
    expect(() => resolveDataDir({}, () => null, home)).toThrow(/outside/i)
    expect(() => resolveDataDir({}, () => dir, home)).toThrow(/outside/i)
    expect(() => resolveDataDir({ LBC_DATA_DIR: path.join(alias, 'missing') })).toThrow(/outside/i)
    expect(() => saveDataDir(dir, config)).toThrow(/outside/i)
    await expect(fs.stat(config)).rejects.toMatchObject({code:'ENOENT'})
  } finally {
    await fs.rm(home, {recursive:true,force:true})
  }
})

it('REQ-PRIV-1 refuses a new plan-sharing folder in a checkout', async () => {
  const { createSettingsStore } = await import('../src/main/settings')
  const dir = await tempDir()
  try {
    await fs.mkdir(path.join(dir, '.git'))
    await expect(createSettingsStore(path.join(dir, 'settings.json')).setSharedPlansFolder(path.join(dir, 'plans'))).rejects.toThrow(/outside/i)
  } finally {
    await fs.rm(dir, {recursive:true,force:true})
  }
})
