export type EmbedPurpose = 'query' | 'document'

/** Turns texts into vectors, or returns null when no embedding model can be reached. */
export type Embedder = (texts: readonly string[], purpose: EmbedPurpose) => Promise<Float32Array[] | null>

const BATCH = 16
const TIMEOUT_MS = 120_000
export const QUERY_TIMEOUT_MS = 600

/** Task prefixes that an embedding model was trained with; models not listed get the bare text. */
const PREFIXES: [RegExp, Record<EmbedPurpose, string>][] = [
  [/^embeddinggemma/i, { query: 'task: search result | query: ', document: 'title: none | text: ' }],
  [/^nomic-embed-text/i, { query: 'search_query: ', document: 'search_document: ' }],
]

export const prefixFor = (model: string, purpose: EmbedPurpose): string => PREFIXES.find(([pattern]) => pattern.test(model))?.[1][purpose] ?? ''

/** Scales a vector to length one, so a dot product of two of them is their cosine similarity. */
export function normalise(values: readonly number[]): Float32Array {
  const length = Math.hypot(...values) || 1
  return Float32Array.from(values, (value) => value / length)
}

export const createEmbedder =
  (baseUrl: string, model: string, fetchImpl: typeof fetch = fetch): Embedder =>
  async (texts, purpose) => {
    const prefix = prefixFor(model, purpose)
    const vectors: Float32Array[] = []
    try {
      for (let at = 0; at < texts.length; at += BATCH) {
        const response = await fetchImpl(`${baseUrl}/api/embed`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(purpose === 'query' ? QUERY_TIMEOUT_MS : TIMEOUT_MS),
          redirect: 'error',
          body: JSON.stringify({ model, input: texts.slice(at, at + BATCH).map((text) => prefix + text), truncate: true }),
        })
        if (!response.ok) return null
        const body = (await response.json()) as { embeddings?: number[][] }
        if (!body.embeddings || body.embeddings.length !== Math.min(BATCH, texts.length - at)) return null
        vectors.push(...body.embeddings.map(normalise))
      }
      return vectors
    } catch {
      // Ollama not running, or the model not installed: documents are still searchable by their words.
      return null
    }
  }
