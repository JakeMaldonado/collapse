import type { ExtractedPage } from './extract'

export interface Chunk {
  readonly page: number
  readonly label: string
  readonly text: string
}

export const CHUNK_CHARS = 1_200
export const CHUNK_OVERLAP_CHARS = 150

/** Where to cut at or before `limit`: the end of a paragraph, else a sentence, else a word. */
function cutPoint(text: string, limit: number): number {
  if (text.length <= limit) return text.length
  const window = text.slice(0, limit)
  const floor = Math.floor(limit * 0.5)
  const paragraph = window.lastIndexOf('\n\n')
  if (paragraph > floor) return paragraph
  const sentence = Math.max(window.lastIndexOf('. '), window.lastIndexOf('.\n'), window.lastIndexOf('? '), window.lastIndexOf('! '))
  if (sentence > floor) return sentence + 1
  const space = window.lastIndexOf(' ')
  return space > floor ? space : limit
}

/** Splits each page into overlapping pieces small enough to embed, never mixing two pages in one piece. */
export function chunkPages(pages: readonly ExtractedPage[], maxChars = CHUNK_CHARS, overlap = CHUNK_OVERLAP_CHARS): Chunk[] {
  return pages.flatMap((page) => {
    const chunks: Chunk[] = []
    let rest = page.text.trim()
    while (rest.length > 0) {
      const cut = cutPoint(rest, maxChars)
      chunks.push({ page: page.page, label: page.label, text: rest.slice(0, cut).trim() })
      if (cut >= rest.length) break
      // Step back a little so a sentence split across the cut is whole in one of the two pieces.
      const resume = Math.max(cut - overlap, Math.floor(cut / 2))
      const boundary = rest.indexOf(' ', resume)
      rest = rest.slice(boundary >= 0 && boundary < cut ? boundary + 1 : cut).trimStart()
    }
    return chunks.filter((chunk) => chunk.text !== '')
  })
}
