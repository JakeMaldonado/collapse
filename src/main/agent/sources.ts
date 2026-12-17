import type { SourceRef } from '../../shared/types'

export type NewSource = Omit<SourceRef, 'ref'>

/** Numbers every source the tools hand to the model, so answers can cite them as [n]. */
export interface SourceRegistry {
  /** Only an explicit ZIM article read may expand a search snippet into a fuller reference. */
  add(source: NewSource, kind?: 'snippet' | 'article'): number
  beginTurn(): void
  current(ref: number): boolean
  get(ref: number): SourceRef | undefined
  all(): SourceRef[]
}

/** Sources already numbered, as in a conversation saved earlier; new ones are numbered after the highest. */
export function createSourceRegistry(seed: readonly SourceRef[] = [], allowed: (book: string) => boolean = () => true): SourceRegistry {
  const byKey = new Map<string, number>()
  const snippets = new Map<string, number>()
  const byRef = new Map<number, SourceRef>()
  let current = new Set<number>()
  const pageKey = (s: NewSource) => JSON.stringify([s.book, s.path, s.page, s.title, s.bookTitle, s.topic])
  const keyOf = (s: NewSource) => JSON.stringify([pageKey(s), s.passage])
  const put = (entry: SourceRef): void => {
    byKey.set(keyOf(entry), entry.ref)
    byRef.set(entry.ref, entry)
  }
  let next = 1
  for (const source of seed) {
    put(source)
    next = Math.max(next, source.ref + 1)
  }
  let firstThisTurn = next
  return {
    beginTurn: () => { current = new Set(); snippets.clear(); firstThisTurn = next },
    current: (ref) => current.has(ref),
    add(source, kind) {
      const key = pageKey(source)
      const expanding = kind === 'article' ? snippets.get(key) : undefined
      const ref = byKey.get(keyOf(source)) ?? expanding ?? next++
      const prior = byRef.get(ref)
      if (prior) byKey.delete(keyOf(prior))
      put({ ...source, ref })
      if (kind === "snippet" && ref >= firstThisTurn) snippets.set(key, ref)
      if (kind === 'article') snippets.delete(key)
      current.add(ref)
      return ref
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
  return [...new Set(refs.filter(Number.isSafeInteger))]
}
