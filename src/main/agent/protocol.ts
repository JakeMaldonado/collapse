import type { ChatMessage, ToolCall, ToolDefinition } from './ollamaClient'

export type ToolProtocol = 'native' | 'json'

/** Instructions that let a model without native tool support call tools by replying with JSON. */
export function jsonToolInstructions(tools: readonly ToolDefinition[]): string {
  const list = tools
    .map((tool) => `- ${tool.function.name}: ${tool.function.description}\n  arguments schema: ${JSON.stringify(tool.function.parameters)}`)
    .join('\n')
  return [
    'You can call tools. To call one, reply with ONLY a JSON object and nothing else:',
    '{"tool": "<tool name>", "arguments": { ... }}',
    'You will then be sent the result and can call another tool or write your answer.',
    'When you write your answer, write plain text, not JSON.',
    'Tools:',
    list,
  ].join('\n')
}

/** Reads a tool call written as JSON text, with or without a code fence around it. */
export function parseJsonToolCall(content: string): ToolCall | null {
  const text = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  if (!text.startsWith('{') || !text.endsWith('}')) return null
  try {
    const parsed = JSON.parse(text) as { tool?: unknown; name?: unknown; arguments?: unknown; parameters?: unknown }
    const name = parsed.tool ?? parsed.name
    const args = parsed.arguments ?? parsed.parameters ?? {}
    if (typeof name !== 'string' || typeof args !== 'object' || args === null) return null
    return { function: { name, arguments: args as Record<string, unknown> } }
  } catch {
    return null
  }
}

/** True while streamed text could still turn out to be a JSON tool call, so it should not be shown yet. */
export const mightBeJsonToolCall = (textSoFar: string): boolean => {
  const text = textSoFar.trimStart()
  if (text === '' || text.startsWith('{')) return true
  // A code fence is only held while it can still be a JSON one; a ```steps block streams normally.
  const fence = '```json'
  if (fence.startsWith(text.slice(0, fence.length)) && text.length <= fence.length) return true
  return /^```(?:json)?\s*(?:\{|$)/i.test(text)
}

export const toolResultMessage = (protocol: ToolProtocol, name: string, content: string): ChatMessage =>
  protocol === 'native' ? { role: 'tool', tool_name: name, content } : { role: 'user', content: `Result of ${name}:\n${content}` }

export const toolCallMessage = (protocol: ToolProtocol, content: string, calls: readonly ToolCall[]): ChatMessage =>
  protocol === 'native'
    ? { role: 'assistant', content, tool_calls: calls }
    : { role: 'assistant', content: JSON.stringify({ tool: calls[0]!.function.name, arguments: calls[0]!.function.arguments }) }
