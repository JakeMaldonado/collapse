export interface ToolCall {
  readonly function: { readonly name: string; readonly arguments: Record<string, unknown> }
}

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content: string
  readonly tool_calls?: readonly ToolCall[]
  readonly tool_name?: string
}

export interface ToolDefinition {
  readonly type: 'function'
  readonly function: { readonly name: string; readonly description: string; readonly parameters: Record<string, unknown> }
}

export interface ChatRequest {
  readonly model: string
  readonly messages: readonly ChatMessage[]
  readonly tools?: readonly ToolDefinition[]
  readonly numCtx: number
  /** A JSON Schema the reply must conform to. */
  readonly format?: Record<string, unknown>
}

export interface ChatResult {
  readonly content: string
  readonly toolCalls: readonly ToolCall[]
}

export class OllamaError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

/** True for the error Ollama gives when a model was not built to take a `tools` list. */
export const isToolsUnsupported = (error: unknown): boolean =>
  error instanceof OllamaError && /does not support tools/i.test(error.message)

export type Chat = (request: ChatRequest, onDelta: (text: string) => void, signal: AbortSignal) => Promise<ChatResult>

const KEEP_ALIVE = '30m'

/** Calls Ollama's chat endpoint and streams the reply. */
export const createChat =
  (baseUrl: string, fetchImpl: typeof fetch = fetch): Chat =>
  async (request, onDelta, signal) => {
    const response = await fetchImpl(`${baseUrl}/api/chat`, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        ...(request.tools ? { tools: request.tools } : {}),
        ...(request.format ? { format: request.format } : {}),
        stream: true,
        think: false,
        keep_alive: KEEP_ALIVE,
        options: { num_ctx: request.numCtx },
      }),
    })
    if (!response.ok || !response.body) {
      const body = await response.text().catch(() => '')
      let message = body
      try {
        message = (JSON.parse(body) as { error?: string }).error ?? body
      } catch {
        // Not JSON: keep the raw text.
      }
      throw new OllamaError(message || `Ollama answered ${response.status}`, response.status)
    }

    let content = ''
    const toolCalls: ToolCall[] = []
    const handle = (line: string): void => {
      if (line.trim() === '') return
      const chunk = JSON.parse(line) as { error?: string; message?: { content?: string; tool_calls?: ToolCall[] } }
      if (chunk.error) throw new OllamaError(chunk.error, 500)
      const delta = chunk.message?.content ?? ''
      if (delta) {
        content += delta
        onDelta(delta)
      }
      for (const call of chunk.message?.tool_calls ?? []) toolCalls.push(call)
    }

    const decoder = new TextDecoder()
    let pending = ''
    for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
      pending += decoder.decode(bytes, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      lines.forEach(handle)
    }
    handle(pending + decoder.decode())
    return { content, toolCalls }
  }
