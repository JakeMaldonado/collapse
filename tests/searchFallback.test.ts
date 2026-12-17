import { describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import type { Chat, ChatRequest, ToolCall } from '../src/main/agent/ollamaClient'
import type { Library } from '../src/main/library'
import type { Book, SearchResponse } from '../src/shared/types'

const BOOKS: Book[] = [
  { id: 'knots', title: 'Knots', summary: '', language: 'eng', articleCount: 1, hasFullText: false, topic: 'shelter', kind: 'zim' },
  { id: 'outdoors', title: 'The Great Outdoors Q&A', summary: '', language: 'eng', articleCount: 9, hasFullText: true, topic: 'shelter', kind: 'zim' },
]

/** "bowline" is only in the outdoors book. */
const library = (): Library & { searches: (readonly string[] | 'all')[] } => {
  const searches: (readonly string[] | 'all')[] = []
  return {
    searches,
    baseUrl: 'http://library.test',
    listBooks: async () => BOOKS,
    articleUrl: (citation) => `http://library.test/content/${citation.book}/${citation.path}`,
    search: async (query, bookIds): Promise<SearchResponse> => {
      searches.push(bookIds ?? 'all')
      const wanted = BOOKS.filter((book) => book.id === 'outdoors' && (!bookIds || bookIds.includes(book.id)))
      const groups = wanted.map((book) => ({ book, total: 1, timedOut: false, hits: [{ bookId: book.id, title: 'Tying a bowline', path: 'q/1', kind: 'text' as const, snippet: [{ text: 'Make a small loop', match: false }] }] }))
      return { query, groups, slowBooks: [], tookMs: 1 }
    },
  }
}

const call = (name: string, args: Record<string, unknown>): ToolCall => ({ function: { name, arguments: args } })

describe('search_library with sources that find nothing', () => {
  it('REQ-LIB-2 searches every installed source when the ones the model picked have no match, and says so', async () => {
    const lib = library()
    const requests: ChatRequest[] = []
    const chat: Chat = async (request, onDelta) => {
      requests.push(structuredClone({ ...request }))
      if (requests.length === 1) return { content: '', toolCalls: [call('search_library', { query: 'bowline knot', sources: ['knots'] })] }
      onDelta('Make a small loop [1].')
      return { content: 'Make a small loop [1].', toolCalls: [] }
    }
    await createConversation({ chat, library: lib, model: 'm' }).send('How do I tie a bowline?', () => {}, new AbortController().signal)
    expect(lib.searches).toEqual([['knots'], 'all'])
    const toolResult = requests[1]!.messages.filter((message) => message.role === 'tool').at(-1)!.content
    expect(toolResult).toContain('Tying a bowline')
    expect(toolResult).toMatch(/whole library|every source|all sources/i)
  })
})
