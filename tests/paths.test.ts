import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appConfigFile, resolveDataDir, saveDataDir, savedDataDir } from '../src/shared/paths'
import { tempDir } from './helpers'

describe('data folder (milestone 12)', () => {
  let dir: string
  let config: string
  beforeEach(async () => {
    dir = await tempDir()
    config = path.join(dir, 'settings', 'config.json')
  })
  afterEach(() => fs.rm(dir, { recursive: true, force: true }))

  it('M12 the settings file is where Electron keeps the settings of an app of this name', () => {
    expect(appConfigFile({}, 'darwin', '/Users/a')).toBe('/Users/a/Library/Application Support/Collapse/config.json')
    expect(appConfigFile({}, 'linux', '/home/a')).toBe('/home/a/.config/Collapse/config.json')
    expect(appConfigFile({ XDG_CONFIG_HOME: '/x' }, 'linux', '/home/a')).toBe('/x/Collapse/config.json')
    expect(appConfigFile({ LBC_APP_CONFIG: '/tmp/c.json' }, 'darwin', '/Users/a')).toBe('/tmp/c.json')
  })

  it('M12 the data folder is remembered, so an app opened from Finder finds it without LBC_DATA_DIR', async () => {
    expect(savedDataDir(config)).toBeNull()
    saveDataDir(path.join(dir, 'library'), config)
    expect(savedDataDir(config)).toBe(path.join(dir, 'library'))
    // The environment variable still wins for one run; without it the remembered folder is used.
    expect(resolveDataDir({ LBC_DATA_DIR: '/elsewhere', LBC_APP_CONFIG: config })).toBe('/elsewhere')
    expect(resolveDataDir({ LBC_APP_CONFIG: config })).toBe(path.join(dir, 'library'))
    expect(resolveDataDir({}, () => null, dir)).toBe(path.join(dir, 'Collapse'))
  })

  it('M12 saving keeps other settings, and a damaged or odd settings file is ignored rather than fatal', async () => {
    await fs.mkdir(path.dirname(config), { recursive: true })
    await fs.writeFile(config, JSON.stringify({ theme: 'dark', dataDir: 'relative/path' }))
    expect(savedDataDir(config)).toBeNull()
    saveDataDir('/data/one', config)
    expect(JSON.parse(await fs.readFile(config, 'utf8'))).toEqual({ theme: 'dark', dataDir: '/data/one' })
    await fs.writeFile(config, '{not json')
    expect(savedDataDir(config)).toBeNull()
    saveDataDir('/data/two', config)
    expect(savedDataDir(config)).toBe('/data/two')
  })
})
