import { isLocalRequest } from './network'

export const OLLAMA_URL_ENV = 'OLLAMA_HOST_URL'
export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434'
const TAGS_TIMEOUT_MS = 3000

/** The override is honoured only when it points at this computer. */
export const ollamaUrl = (env: NodeJS.ProcessEnv = process.env): string => {
  const override = env[OLLAMA_URL_ENV]
  return override && isLocalRequest(override) ? override.replace(/\/+$/, '') : DEFAULT_OLLAMA_URL
}

export type OllamaStatus =
  | { readonly reachable: false }
  | { readonly reachable: true; readonly models: readonly string[] }

/** Lists installed models, or reports that Ollama cannot be reached. Never throws. */
export async function getOllamaStatus(baseUrl: string, fetchImpl: typeof fetch = fetch): Promise<OllamaStatus> {
  try {
    const response = await fetchImpl(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(TAGS_TIMEOUT_MS), redirect: 'error' })
    if (!response.ok) return { reachable: false }
    const body = (await response.json()) as { models?: { name?: string }[] }
    return { reachable: true, models: (body.models ?? []).flatMap((model) => (typeof model?.name === 'string' ? [model.name] : [])) }
  } catch {
    return { reachable: false }
  }
}

/** Ollama treats a bare name as ":latest". */
const normalise = (model: string): string => (model.includes(':') ? model : `${model}:latest`)

export const hasModel = (models: readonly string[], wanted: string): boolean =>
  models.map(normalise).includes(normalise(wanted))

/** Collapse starts Ollama itself; this is for a Terminal, e.g. while scripts/setup pulls models. */
export const START_OLLAMA_COMMAND = 'ollama serve'
export const pullCommand = (model: string): string => `ollama pull ${model}`
