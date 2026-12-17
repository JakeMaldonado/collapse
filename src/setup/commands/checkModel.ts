import { EXIT_INCOMPLETE, EXIT_OK, type SetupContext } from '../context'

const TIMEOUT_MS = 300_000

const WEATHER_TOOL = {
  type: 'function',
  function: {
    name: 'search_library',
    description: 'Search the offline library for articles.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
}

const STEPS_SCHEMA = {
  type: 'object',
  properties: { steps: { type: 'array', items: { type: 'string' } } },
  required: ['steps'],
}

async function chat(ctx: SetupContext, baseUrl: string, body: Record<string, unknown>): Promise<Record<string, any>> {
  const response = await ctx.fetchImpl(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: ctx.manifest.model.chat, stream: false, ...body }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Ollama answered ${response.status}: ${await response.text()}`)
  return (await response.json()) as Record<string, any>
}

/** Confirms the chat model can call tools and return schema-shaped JSON (SPEC section 2, item 2). */
export async function checkModel(ctx: SetupContext, baseUrl: string): Promise<number> {
  const results: [string, boolean, string][] = []
  try {
    const reply = await chat(ctx, baseUrl, {
      messages: [{ role: 'user', content: 'Use the search tool to find how to treat frostbite.' }],
      tools: [WEATHER_TOOL],
    })
    const calls = reply.message?.tool_calls ?? []
    results.push(['native tool calls', calls.length > 0, JSON.stringify(calls[0]?.function ?? reply.message?.content ?? '')])
  } catch (error) {
    results.push(['native tool calls', false, (error as Error).message])
  }
  try {
    const reply = await chat(ctx, baseUrl, {
      messages: [{ role: 'user', content: 'List three steps to light a fire, as JSON.' }],
      format: STEPS_SCHEMA,
    })
    const parsed = JSON.parse(reply.message?.content ?? '')
    results.push(['JSON schema output', Array.isArray(parsed.steps), JSON.stringify(parsed).slice(0, 200)])
  } catch (error) {
    results.push(['JSON schema output', false, (error as Error).message])
  }
  for (const [name, ok, detail] of results) ctx.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`)
  return results.every(([, ok]) => ok) ? EXIT_OK : EXIT_INCOMPLETE
}
