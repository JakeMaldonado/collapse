import { z } from 'zod'
import type { LibraryResult } from '../shared/types'
import { hasNoDotSegments } from './agent/tools'
import type { Library } from './library'

const MAX_QUERY_CHARS = 300
const querySchema = z.string().max(MAX_QUERY_CHARS)
export const citationSchema = z.object({
  book: z.string().min(1).max(300),
  path: z.string().max(2000).refine(hasNoDotSegments, 'must not contain . or .. segments'),
  anchor: z.string().max(300).optional(),
  highlight: z.string().max(500).optional(),
  page: z.number().int().positive().max(100_000).optional(),
})

export const LIBRARY_OFFLINE = 'The library server is not running. See the Content screen.'

/** Runs a library call for the renderer: validates input and turns failures into a readable reason. */
export async function libraryCall<T>(library: Library | null, run: (library: Library) => Promise<T> | T): Promise<LibraryResult<T>> {
  if (!library) return { ok: false, reason: LIBRARY_OFFLINE }
  try {
    return { ok: true, value: await run(library) }
  } catch (error) {
    return { ok: false, reason: error instanceof z.ZodError ? 'That request was not valid.' : (error as Error).message }
  }
}

export const parseQuery = (input: unknown): string => querySchema.parse(input)
export const parseCitation = (input: unknown) => citationSchema.parse(input)
