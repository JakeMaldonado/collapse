import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { APP_NAME, appConfigFile, resolveDataDir, saveDataDir, savedDataDir } from '../src/shared/paths'
import { tempDir } from './helpers'

describe('the app is called Collapse', () => {
  let home: string
  beforeEach(async () => {
    home = await tempDir()
  })
  afterEach(() => fs.rm(home, { recursive: true, force: true }))
  const exists = (p: string) => fs.stat(p).then(() => true, () => false)
  const env = () => ({ LBC_APP_CONFIG: path.join(home, 'Library', 'Application Support', 'Collapse', 'config.json') })

  it('REQ-NAME-1 the settings live in a folder named Collapse', () => {
    expect(APP_NAME).toBe('Collapse')
    expect(appConfigFile({}, 'darwin', '/Users/a')).toBe('/Users/a/Library/Application Support/Collapse/config.json')
  })

  it('REQ-NAME-2 moves ~/LastBookCanada to ~/Collapse once, keeping its contents', async () => {
    await fs.mkdir(path.join(home, 'LastBookCanada', 'zim'), { recursive: true })
    await fs.writeFile(path.join(home, 'LastBookCanada', 'state.json'), '{}')
    expect(resolveDataDir(env(), () => null, home)).toBe(path.join(home, 'Collapse'))
    expect(await exists(path.join(home, 'Collapse', 'state.json'))).toBe(true)
    expect(await exists(path.join(home, 'LastBookCanada'))).toBe(false)
    // A second start finds ~/Collapse and leaves it alone.
    expect(resolveDataDir(env(), () => null, home)).toBe(path.join(home, 'Collapse'))
  })

  it('REQ-NAME-2 a remembered old default moves too, and the setting is updated; a folder the person chose stays', async () => {
    await fs.mkdir(path.join(home, 'LastBookCanada'), { recursive: true })
    const config = env().LBC_APP_CONFIG
    saveDataDir(path.join(home, 'LastBookCanada'), config)
    expect(resolveDataDir(env(), () => savedDataDir(config), home)).toBe(path.join(home, 'Collapse'))
    expect(savedDataDir(config)).toBe(path.join(home, 'Collapse'))

    const chosen = path.join(home, 'External', 'Library')
    await fs.mkdir(chosen, { recursive: true })
    expect(resolveDataDir(env(), () => chosen, home)).toBe(chosen)
    expect(await exists(chosen)).toBe(true)
  })

  it('REQ-NAME-2 never overwrites: with both folders present it uses ~/Collapse and moves nothing', async () => {
    await fs.mkdir(path.join(home, 'LastBookCanada'), { recursive: true })
    await fs.mkdir(path.join(home, 'Collapse'), { recursive: true })
    expect(resolveDataDir(env(), () => null, home)).toBe(path.join(home, 'Collapse'))
    expect(await exists(path.join(home, 'LastBookCanada'))).toBe(true)
  })

  it('REQ-NAME-2 the folder remembered under the old app name is still found', async () => {
    const old = path.join(home, 'Library', 'Application Support', 'Last Book Canada', 'config.json')
    const chosen = path.join(home, 'Elsewhere')
    await fs.mkdir(chosen, { recursive: true })
    saveDataDir(chosen, old)
    expect(resolveDataDir({}, undefined, home, 'darwin')).toBe(chosen)
  })
})
