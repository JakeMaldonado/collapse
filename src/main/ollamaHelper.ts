import fs from 'node:fs/promises'
import path from 'node:path'
import { getOllamaStatus } from '../shared/ollama'
import type { HelperReport } from '../shared/types'
import { OLLAMA_HELPER_NAME } from './health'
import type { HelperSpec, Supervisor } from './supervisor'

const INSTALL_FIX = 'brew install ollama'
// An app opened from Finder gets a bare PATH, so the usual install places are tried too.
const KNOWN_PLACES = ['/opt/homebrew/bin', '/usr/local/bin', '/Applications/Ollama.app/Contents/Resources']
// What the Homebrew service set: flash attention and an 8-bit KV cache keep a big model's memory down.
const SERVE_DEFAULTS = { OLLAMA_FLASH_ATTENTION: '1', OLLAMA_KV_CACHE_TYPE: 'q8_0' }

const isExecutable = (file: string): Promise<boolean> => fs.access(file, fs.constants.X_OK).then(() => true, () => false)

/** The ollama program from PATH, then from where Homebrew and the Ollama app put it. */
export async function findOllama(env: NodeJS.ProcessEnv = process.env, places: readonly string[] = KNOWN_PLACES): Promise<string | null> {
  const dirs = [...(env.PATH ?? '').split(path.delimiter).filter(Boolean), ...places]
  for (const dir of dirs) {
    const candidate = path.join(dir, 'ollama')
    if (await isExecutable(candidate)) return candidate
  }
  return null
}

export const ollamaSpec = (binary: string, baseUrl: string, env: NodeJS.ProcessEnv = process.env): HelperSpec => ({
  name: OLLAMA_HELPER_NAME,
  command: binary,
  args: ['serve'],
  env: { ...SERVE_DEFAULTS, ...env, OLLAMA_HOST: new URL(baseUrl).host },
  healthUrl: `${baseUrl}/api/tags`,
  healthyDetail: `Started by Collapse on ${new URL(baseUrl).host}`,
})

/**
 * Starts `ollama serve` when nothing answers at baseUrl, so it stops again when the app quits.
 * Returns null when an Ollama was already running: that one is used and left alone.
 */
export async function ensureOllama(supervisor: Supervisor, baseUrl: string, find: () => Promise<string | null> = findOllama): Promise<HelperReport | null> {
  if ((await getOllamaStatus(baseUrl)).reachable) return null
  const binary = await find()
  if (!binary) return { name: OLLAMA_HELPER_NAME, state: 'failed', detail: 'Ollama is not installed.', fix: INSTALL_FIX }
  return supervisor.start(ollamaSpec(binary, baseUrl))
}
