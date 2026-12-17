import fs from 'node:fs'
import { privateFolder } from './privateFolder'
import os from 'node:os'
import path from 'node:path'

export const DATA_DIR_ENV = 'LBC_DATA_DIR'
const DEFAULT_DATA_DIR_NAME = 'Collapse'
/** The app was called Last Book Canada; its folders are carried over once (REQ-NAME-2). */
const LEGACY_DATA_DIR_NAME = 'LastBookCanada'
const LEGACY_APP_NAME = 'Last Book Canada'

export const APP_NAME = 'Collapse'
/** For tests and unusual setups: a different place for the app's own settings file. */
export const APP_CONFIG_ENV = 'LBC_APP_CONFIG'

/**
 * The app's own settings file, where the data folder is remembered. It is in the place Electron
 * uses for an app of this name, so the setup script and the app agree on it.
 */
export function appConfigFile(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, home: string = os.homedir(), name: string = APP_NAME): string {
  const override = env[APP_CONFIG_ENV]
  if (override && override.trim() !== '') return path.resolve(override)
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', name, 'config.json')
  if (platform === 'win32') return path.join(env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), name, 'config.json')
  return path.join(env.XDG_CONFIG_HOME ?? path.join(home, '.config'), name, 'config.json')
}

/** The data folder remembered in the settings file; null when none is, or the file cannot be read. */
export function savedDataDir(file: string = appConfigFile()): string | null {
  try {
    const value = (JSON.parse(fs.readFileSync(file, 'utf8')) as { dataDir?: unknown }).dataDir
    return typeof value === 'string' && path.isAbsolute(value) ? value : null
  } catch {
    return null
  }
}

/** Remembers the data folder, keeping whatever else the settings file holds. */
export function saveDataDir(dataDir: string, file: string = appConfigFile()): void {
  privateFolder(dataDir)
  let existing: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) existing = parsed as Record<string, unknown>
  } catch {
    // No settings file yet, or an unreadable one: it is written afresh.
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify({ ...existing, dataDir: path.resolve(dataDir) }, null, 2)}\n`)
}

/**
 * Where content and the person's data live: LBC_DATA_DIR when it is set, else the folder
 * remembered in the app's settings, else ~/LastBookCanada. An app opened from Finder does not see
 * the shell's environment, which is why the folder is also remembered.
 */
export function resolveDataDir(
  env: NodeJS.ProcessEnv = process.env,
  saved?: () => string | null,
  home: string = os.homedir(),
  platform: string = process.platform,
): string {
  const override = env[DATA_DIR_ENV]
  if (override && override.trim() !== '') return privateFolder(override)
  const configFile = appConfigFile(env, platform, home)
  const remembered = saved ? saved() : (savedDataDir(configFile) ?? savedDataDir(appConfigFile(env, platform, home, LEGACY_APP_NAME)))
  const fresh = path.join(home, DEFAULT_DATA_DIR_NAME)
  const legacy = path.join(home, LEGACY_DATA_DIR_NAME)
  // A folder the person chose stays where it is; only the old default moves.
  if (remembered && remembered !== legacy) return privateFolder(remembered)
  privateFolder(fresh)
  if (!fs.existsSync(fresh) && fs.existsSync(legacy)) fs.renameSync(privateFolder(legacy), fresh)
  if (remembered === legacy) saveDataDir(fresh, configFile)
  return fresh
}

export const dataPaths = (dataDir: string) => ({
  root: dataDir,
  zim: path.join(dataDir, 'zim'),
  docs: path.join(dataDir, 'docs'),
  maps: path.join(dataDir, 'maps'),
  bin: path.join(dataDir, 'bin'),
  state: path.join(dataDir, 'state.json'),
  index: path.join(dataDir, 'index.db'),
  places: path.join(dataDir, 'places.db'),
  pins: path.join(dataDir, 'pins.geojson'),
  routes: path.join(dataDir, 'routes.geojson'),
  settings: path.join(dataDir, 'settings.json'),
  inventory: path.join(dataDir, 'inventory.json'),
  plans: path.join(dataDir, 'plans'),
  notes: path.join(dataDir, 'notes'),
  people: path.join(dataDir, 'people.json'),
  conversations: path.join(dataDir, 'conversations'),
})
