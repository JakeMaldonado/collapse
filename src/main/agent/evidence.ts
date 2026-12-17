import type { Answer, SourceRef } from '../../shared/types'
import { isMedicalQuestion, isMedicalTopic } from './medical'
import type { SourceRegistry } from './sources'

/** Assess only retrievable passages cited in this turn. A topic tag cannot establish medical relevance. */
export function assessCitations(question: string, references: readonly number[], registry: SourceRegistry) {
  const refs = [...new Set(references)]
  // Keep the archived passage and its warning. Append an explicitly retrieved
  // follow-up from the same ZIM page without changing a historical citation.
  const cited = refs.flatMap(ref => {
    const old=registry.get(ref)
    if(!old)return []
    if(registry.current(ref)||old.book.startsWith('doc:'))return [old]
    const fresh=registry.all().find(s=>registry.current(s.ref)&&s.book===old.book&&s.path===old.path&&
      s.title===old.title&&s.bookTitle===old.bookTitle&&s.topic===old.topic&&s.passage.length>old.passage.length)
    if(!fresh||!registry.get(fresh.ref))return [old]
    return [{...old,passage:old.passage+'\n\nCurrent lookup ['+fresh.ref+'] · '+fresh.passage}]
  })
  const current = cited.filter(source => registry.current(source.ref) && source.passage.trim())
  const archived = cited.filter(source => !registry.current(source.ref)).map(source => source.ref)
  const missing = refs.filter(ref => !registry.get(ref)?.passage.trim())
  const incomplete = missing.length > 0 || archived.length > 0
  const medical = isMedicalQuestion(question)
  const relevant = current.some(source => matchesMedicalTopic(question, source))
  return {
    cited, archived, missing, current: current.map(source => source.ref),
    medicalUnsourced: medical && (incomplete || !relevant),
    canUseLookup: !incomplete && (!medical || relevant),
  }
}

function matchesMedicalTopic(question: string, source: SourceRef): boolean {
  if (!isMedicalTopic(source.topic) || /^doc:(card|note):/.test(source.book)) return false
  const terms = question.toLowerCase().match(/[a-z]+/g)?.filter(term => isMedicalQuestion(term) && !/^treat/.test(term)) ?? []
  const words = new Set((source.title + ' ' + source.passage).toLowerCase().match(/[a-z]+/g))
  return terms.length > 0 && terms.every(term => words.has(term))
}

export type ContextIssue = NonNullable<Answer['evidence']>['unavailable'][number]
export async function readContext<T>(reader: (() => Promise<T>) | null, label: ContextIssue, warn: (label: ContextIssue) => void): Promise<T | null> {
  if (!reader) return null
  try {
    return await reader()
  } catch {
    warn(label)
    return null
  }
}

export function usableCondition(text: string): boolean {
  return !!text.trim() && !/^(?:conditions?\s*(?:are|:)?\s*)?(?:unavailable|unknown|not installed|no data)\b/i.test(text.trim())
}
