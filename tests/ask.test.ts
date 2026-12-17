import { describe, expect, it } from 'vitest'
import { OllamaError, type Chat } from '../src/main/agent/ollamaClient'
import { createAskService, explainAskError } from '../src/main/askService'
import { renderAnswer } from '../src/renderer/src/markdown'
import type { AskEvent } from '../src/shared/types'

const collect = () => {
  const events: [string, AskEvent][] = []
  return { events, emit: (id: string, event: AskEvent) => void events.push([id, event]) }
}
const answering = (text: string): Chat => async (_request, onDelta) => {
  onDelta(text)
  return { content: text, toolCalls: [] }
}
const service = (chat: Chat) => createAskService(() => ({ chat, library: null, model: 'gemma4:31b-it-qat' }))

describe('ask service', () => {
  it('REQ-AI-1 runs a turn and reports its events under the conversation id', async () => {
    const { events, emit } = collect()
    await service(answering('Hello.')).send('c1', '  hi  ', emit)
    expect(events.map(([id, event]) => [id, event.type])).toEqual([['c1', 'text'], ['c1', 'done']])
  })

  it('REQ-APP-2 says which is wrong, Ollama or the model, with the command that fixes it', async () => {
    const down = collect()
    await service(async () => Promise.reject(new TypeError('fetch failed'))).send('c1', 'hi', down.emit)
    expect(down.events).toEqual([['c1', { type: 'error', message: 'Ollama is not running. Start it with: ollama serve' }]])

    const missing = collect()
    await service(async () => Promise.reject(new OllamaError("model 'gemma4:31b-it-qat' not found", 404))).send('c1', 'hi', missing.emit)
    expect(missing.events[0]![1]).toEqual({ type: 'error', message: 'The model gemma4:31b-it-qat is not installed. Install it with: ollama pull gemma4:31b-it-qat' })
    expect(explainAskError(new OllamaError('out of memory', 500), 'm')).toBe('Ollama reported a problem: out of memory')
  })

  it('REQ-AI-1 rejects an empty or oversized question without calling the model', async () => {
    let called = false
    const chat: Chat = async () => {
      called = true
      return { content: '', toolCalls: [] }
    }
    for (const question of ['   ', 'x'.repeat(8001), 42]) {
      const { events, emit } = collect()
      await service(chat).send('c1', question, emit)
      expect(events[0]![1].type).toBe('error')
    }
    expect(called).toBe(false)
  })

  it('REQ-AI-1 stopping a turn ends it as stopped, not as an error', async () => {
    const hanging: Chat = (_request, _onDelta, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
    const ask = service(hanging)
    const { events, emit } = collect()
    const turn = ask.send('c1', 'hi', emit)
    await new Promise((resolve) => setTimeout(resolve, 10))
    ask.stop('c1')
    await turn
    expect(events).toEqual([['c1', { type: 'stopped' }]])
    // The conversation can be used again afterwards.
    const again = collect()
    await service(answering('ok')).send('c1', 'hi', again.emit)
    expect(again.events.at(-1)![1].type).toBe('done')
  })

  it('REQ-AI-1 refuses a second question in the same conversation while one is being answered', async () => {
    let release: () => void = () => {}
    const slow: Chat = async () => {
      await new Promise<void>((resolve) => (release = resolve))
      return { content: 'done', toolCalls: [] }
    }
    const ask = service(slow)
    const first = collect()
    const turn = ask.send('c1', 'one', first.emit)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const second = collect()
    await ask.send('c1', 'two', second.emit)
    expect(second.events[0]![1]).toEqual({ type: 'error', message: 'Something went wrong: An answer is already being written.' })
    release()
    await turn
    expect(first.events.at(-1)![1].type).toBe('done')
  })
})

describe('answer rendering', () => {
  const known = new Set([1, 2])

  it('REQ-AI-1 turns citations of known sources into buttons and leaves unknown numbers as text', () => {
    const html = renderAnswer('Use warm water [1][2]. Never hot [7]. Both [1, 2].', known)
    expect(html.match(/data-ref="(\d)"/g)).toEqual(['data-ref="1"', 'data-ref="2"', 'data-ref="1"', 'data-ref="2"'])
    expect(html).toContain('Never hot [7].')
  })

  it('REQ-AI-1 escapes HTML written by the model, and never builds links or images from it', () => {
    const html = renderAnswer('<img src=x onerror=alert(1)> <script>x</script> [a](https://evil.test) ![pic](https://evil.test/p.png) **bold**', known)
    expect(html).not.toMatch(/<img|<script|<a[ >]|href="|src="/)
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('<strong>bold</strong>')
  })

  it('REQ-AI-1 does not turn a number inside code or an attribute into a button', () => {
    const html = renderAnswer('1. Step one [1]\n2. Step two\n\n`array[1]`', known)
    expect(html).toContain('<ol>')
    expect(html.match(/class="cite"/g)).toHaveLength(1)
    expect(html).toContain('<code>array[1]</code>')
  })
})
