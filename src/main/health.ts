import { hasModel, pullCommand, START_OLLAMA_COMMAND, type OllamaStatus } from '../shared/ollama'
import type { HelperReport } from '../shared/types'

export const OLLAMA_HELPER_NAME = 'Ollama'
export const MODEL_HELPER_NAME = 'Chat model'

/** Says which of the two is wrong, Ollama itself or the model, with the command that fixes it. */
export function ollamaReports(status: OllamaStatus, chatModel: string, embeddingModel?: string): HelperReport[] {
  const base = chatReports(status, chatModel)
  if (!embeddingModel || !status.reachable) return base
  const name = 'Document search'
  const report: HelperReport = hasModel(status.models, embeddingModel)
    ? { name, state: 'healthy', detail: `${embeddingModel} is installed.` }
    : { name, state: 'failed', detail: 'Only word search is available.', fix: pullCommand(embeddingModel) }
  return [...base, report]
}

function chatReports(status: OllamaStatus, chatModel: string): HelperReport[] {
  if (!status.reachable) {
    return [
      { name: OLLAMA_HELPER_NAME, state: 'failed', detail: 'Ollama is not running.', fix: START_OLLAMA_COMMAND },
      { name: MODEL_HELPER_NAME, state: 'idle', detail: `Cannot check ${chatModel} until Ollama is running.` },
    ]
  }
  const ollama: HelperReport = { name: OLLAMA_HELPER_NAME, state: 'healthy', detail: 'Running' }
  return hasModel(status.models, chatModel)
    ? [ollama, { name: MODEL_HELPER_NAME, state: 'healthy', detail: `${chatModel} is installed.` }]
    : [ollama, { name: MODEL_HELPER_NAME, state: 'failed', detail: `${chatModel} is not installed.`, fix: pullCommand(chatModel) }]
}
