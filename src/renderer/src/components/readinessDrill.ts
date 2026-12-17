import type { Citation, MapRegionStatus } from '../../../shared/types'
import type { LbcApi } from '../../../preload/api'

type Probe = { label: string; detail: string; checked?: boolean }
type Article = Probe & { citation?: Citation }
const TERM = 'water'
const ARTICLE_LIMIT_MS = 5000

async function guide(api: LbcApi): Promise<Probe> {
  const topics = await api.getFieldGuide()
  const cards = topics.flatMap(topic => topic.cards).filter(card => card.body.trim().length)
  const drafts = cards.filter(card => card.status === 'draft').length
  if (!cards.length) return { label: 'Empty', detail: 'No readable cards were found.' }
  return {
    label: 'Opened',
    detail: cards.length + ' readable · ' + drafts + (drafts === 1 ? ' draft' : ' drafts'),
    checked: true,
  }
}

/** Only request an article from the app's loopback reader. Never follow a redirect off this Mac. */
async function readSample(link: string): Promise<boolean> {
  const url = new URL(link)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password) {
    throw new Error('Local article expected')
  }
  const response = await fetch(url, {
    redirect: 'error', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(ARTICLE_LIMIT_MS),
  })
  if (!response.ok || !response.body) return false
  const stream = response.body.getReader()
  try {
    return !!(await stream.read()).value?.byteLength
  } finally {
    await stream.cancel()
  }
}

async function library(api: LbcApi): Promise<Article> {
  const catalog = await api.listBooks()
  if (!catalog.ok) throw new Error('Book list unavailable')
  if (!catalog.value.length) return { label: 'No books', detail: 'Install a pack or add a document.' }
  const books = new Set(catalog.value.map(book => book.id))
  const search = await api.searchLibrary(TERM)
  if (!search.ok) throw new Error('Search unavailable')
  const { groups, slowBooks, failedBooks } = search.value
  const partial = slowBooks.length > 0 || !!failedBooks?.length || groups.some(group => group.timedOut)
  const hit = groups.flatMap(group => group.hits).find(entry => books.has(entry.bookId))
  if (!hit) return {
    label: partial ? 'Incomplete' : 'No sample',
    detail: 'No book result for “' + TERM + '”. Try a different word in Library.',
  }
  const citation = { book: hit.bookId, path: hit.path, ...(hit.page ? { page: hit.page } : {}) }
  const target = await api.articleUrl(citation)
  if (!target.ok) throw new Error('Reader unavailable')
  const opened = await readSample(target.value)
  if (!opened) return { label: 'Check sample', detail: 'The first result did not open. Try Library.' }
  return {
    label: partial ? 'Partial' : 'Sample opened', checked: !partial, citation,
    detail: partial ? 'One result opened. Some sources did not respond.' : 'Read a result for “' + TERM + '” from this Mac.',
  }
}

async function model(api: LbcApi): Promise<Probe> {
  const status = await api.onboarding({ action: 'status' })
  if (!status.ollama) return { label: 'Unavailable', detail: 'Start Ollama to use local AI.' }
  if (!status.chatReady) return { label: 'Missing', detail: 'Choose a local model in Options → Open setup.' }
  return { label: 'Detected', detail: 'Test a reply yourself in Ask with local Qwen selected.' }
}

async function maps(api: LbcApi) {
  const result = await api.getMapConfig()
  if (!result.ok) throw new Error('Map list unavailable')
  const regions = result.value.regions
  return {
    detail: regions.filter(region => !region.overview),
    overview: regions.some(region => region.overview && region.installed),
  }
}

type Maps = Awaited<ReturnType<typeof maps>>
export function mapStatus(list: Maps | null, selected?: MapRegionStatus): Probe {
  if (!list) return { label: 'Unavailable', detail: 'Check access to your map files.' }
  if (selected?.installed) return { label: 'Installed', detail: 'Zoom into the route in Map to check detail.', checked: true }
  if (!selected && list.overview) return { label: 'Overview only', detail: 'No detailed regions found.' }
  return { label: 'Missing', detail: selected ? 'Download this region from Map while online.' : 'No detailed regions found.' }
}

export async function runDrill(api: LbcApi) {
  const [cards, books, ai, regions] = await Promise.allSettled([guide(api), library(api), model(api), maps(api)])
  const missing = (detail: string): Article => ({ label: 'Unavailable', detail })
  return {
    cards: cards.status === 'fulfilled' ? cards.value : missing('Open Field Guide to check local cards.'),
    books: books.status === 'fulfilled' ? books.value : missing('Open a local book in Library to check it.'),
    ai: ai.status === 'fulfilled' ? ai.value : missing('Check the local model in Options → Open setup.'),
    regions: regions.status === 'fulfilled' ? regions.value : null,
  }
}
