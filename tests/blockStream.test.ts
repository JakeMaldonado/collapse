import { describe, expect, it } from 'vitest'
import { createBlockStream, type StreamEvent } from '../src/main/agent/blockStream'

/** Feeds the text in pieces of the given size and returns the events, with adjacent prose merged. */
function run(text: string, pieceSize: number): StreamEvent[] {
  const events: StreamEvent[] = []
  const stream = createBlockStream((event) => {
    const last = events.at(-1)
    if (event.type === 'text' && last?.type === 'text' && last.index === event.index) events[events.length - 1] = { ...last, delta: last.delta + event.delta }
    else events.push(event)
  })
  for (let at = 0; at < text.length; at += pieceSize) stream.feed(text.slice(at, at + pieceSize))
  stream.end()
  return events
}

const ANSWER = 'Rewarm the part [1].\n\n```steps\n{"steps": [{"title": "A", "instruction": "B"}]}\n```\nThen rest.\n```warning\n{"text": "Do not rub."}\n```\n'
const EXPECTED: StreamEvent[] = [
  { type: 'text', index: 0, delta: 'Rewarm the part [1].\n\n' },
  { type: 'open', index: 1, kind: 'steps' },
  { type: 'close', index: 1, kind: 'steps', raw: '{"steps": [{"title": "A", "instruction": "B"}]}' },
  { type: 'text', index: 2, delta: 'Then rest.\n' },
  { type: 'open', index: 3, kind: 'warning' },
  { type: 'close', index: 3, kind: 'warning', raw: '{"text": "Do not rub."}' },
]

describe('block stream', () => {
  it('REQ-BLOCK-8 splits an answer into prose and blocks the same way however it is chunked', () => {
    for (const pieceSize of [1, 2, 3, 7, 50, 10_000]) expect(run(ANSWER, pieceSize), `pieces of ${pieceSize}`).toEqual(EXPECTED)
  })

  it('REQ-BLOCK-8 passes prose on as it arrives and delivers a block as soon as its fence closes', () => {
    const seen: string[] = []
    const stream = createBlockStream((event) => seen.push(event.type === 'text' ? `text:${event.delta}` : event.type))
    stream.feed('Warm ')
    expect(seen).toEqual(['text:Warm '])
    stream.feed('water.\n```st')
    expect(seen.join('|')).toBe('text:Warm |text:water.\n')
    stream.feed('eps\n{"steps":[]}\n``')
    expect(seen.at(-1)).toBe('open')
    stream.feed('`\nmore')
    expect(seen.slice(-2)).toEqual(['close', 'text:more'])
  })

  it('REQ-BLOCK-1 leaves ordinary code fences and inline backticks in the prose', () => {
    const text = 'Run:\n```bash\nls -la\n```\nUse `tar` too.\n'
    expect(run(text, 4)).toEqual([{ type: 'text', index: 0, delta: text }])
  })

  it('REQ-BLOCK-1 recognises an indented fence, and text after a closing fence stays prose', () => {
    expect(run('Do:\n  ```steps\n  {"steps": []}\n  ```\nDone.', 3)).toEqual([
      { type: 'text', index: 0, delta: 'Do:\n' },
      { type: 'open', index: 1, kind: 'steps' },
      { type: 'close', index: 1, kind: 'steps', raw: '  {"steps": []}' },
      { type: 'text', index: 2, delta: 'Done.' },
    ])
    expect(run('```warning\n{"text": "x"}\n``` Then carry on.\nMore.', 4)).toEqual([
      { type: 'open', index: 0, kind: 'warning' },
      { type: 'close', index: 0, kind: 'warning', raw: '{"text": "x"}' },
      { type: 'text', index: 1, delta: 'Then carry on.\nMore.' },
    ])
  })

  it('REQ-BLOCK-1 keeps the indentation of ordinary prose', () => {
    const text = 'List:\n  - one\n    - nested\n'
    expect(run(text, 2)).toEqual([{ type: 'text', index: 0, delta: text }])
  })

  it('REQ-BLOCK-6 hands over a block whose fence was never closed, as it stands', () => {
    expect(run('```steps\n{"steps": [', 5)).toEqual([
      { type: 'open', index: 0, kind: 'steps' },
      { type: 'close', index: 0, kind: 'steps', raw: '{"steps": [' },
    ])
  })

  it('REQ-BLOCK-1 a multi-line block keeps its line breaks, and blank lines between blocks make no empty text block', () => {
    const events = run('```steps\n{\n  "steps": []\n}\n```\n\n\n```warning\n{"text":"x"}\n```', 6)
    expect(events.map((event) => [event.type, event.index])).toEqual([['open', 0], ['close', 0], ['open', 1], ['close', 1]])
    expect(events[1]).toMatchObject({ raw: '{\n  "steps": []\n}' })
  })
})
