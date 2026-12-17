import type { SourceRef } from '../../shared/types'

export type NewSource = Omit<SourceRef, 'ref'>

/** Numbers every source the tools hand to the model, so answers can cite them as [n]. */
export interface SourceRegistry {
  /** Returns the source's number, reusing it when the same article comes up again. */
  add(source: NewSource): number
  get(ref: number): SourceRef | undefined
  all(): SourceRef[]
}

/** Sources already numbered, as in a conversation saved earlier; new ones are numbered after the highest. */
export function createSourceRegistry(seed: readonly SourceRef[] = [], allowed: (book: string) => boolean = () => true): SourceRegistry {
  const byKey = new Map<string, SourceRef>()
  const byRef = new Map<number, SourceRef>()
  const keyOf = (source: NewSource): string => `${source.book}\n${source.path}`
  const put = (entry: SourceRef): void => {
    byKey.set(keyOf(entry), entry)
    byRef.set(entry.ref, entry)
  }
  const nextRef = (): number => Math.max(0, ...byRef.keys()) + 1
  for (const source of seed) put(source)
  return {
    add(source) {
      const existing = byKey.get(keyOf(source))
      // A longer passage (a read after a search) replaces a shorter one.
      const entry: SourceRef = existing
        ? {
            ...existing,
            passage: source.passage.length > existing.passage.length ? source.passage : existing.passage,
            ...(source.thumbnail ? { thumbnail: source.thumbnail } : {}),
          }
        : { ...source, ref: nextRef() }
      put(entry)
      return entry.ref
    },
    get(ref) {
      const source = byRef.get(ref)
      return source && allowed(source.book) ? source : undefined
    },
    all: () => [...byRef.values()].sort((a, b) => a.ref - b.ref),
  }
}

const CITATION = /\[(\d+(?:\s*,\s*\d+)*)\]/g

/** The source numbers an answer cites, in order of first appearance. */
export function citedRefs(text: string): number[] {
  const refs = [...text.matchAll(CITATION)].flatMap((match) => match[1]!.split(',').map((part) => Number(part.trim())))
  return [...new Set(refs)]
}
