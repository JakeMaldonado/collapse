<script setup lang="ts">
import { takeReference } from '../keywordSearch'
import QuickReference from '../components/QuickReference.vue'
import AppIcon from '../components/AppIcon.vue'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Book, Citation, SearchHit, SearchResponse } from '../../../shared/types'
import { topicLabel } from '../../../shared/topics'
import ArticleReader from '../components/ArticleReader.vue'
import { readerRequest } from '../reader'

const SEARCH_DELAY_MS = 250

const books = ref<Book[]>([])
const problem = ref<string | null>(null)
const query = ref('')
const results = ref<SearchResponse | null>(null)
const searching = ref(false)
const open = ref<Citation | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
let latestSearch = 0

const shelves = computed(() => {
  const byTopic = new Map<string, Book[]>()
  for (const book of books.value) byTopic.set(book.topic, [...(byTopic.get(book.topic) ?? []), book])
  return [...byTopic.entries()]
    .map(([topic, list]) => ({ topic, label: topicLabel(topic), books: list }))
    .sort((a, b) => a.label.localeCompare(b.label))
})
const hitCount = computed(() => results.value?.groups.reduce((sum, group) => sum + group.hits.length, 0) ?? 0)

async function loadBooks(): Promise<void> {
  const result = await window.lbc.listBooks().catch(() => ({ ok: false as const, reason: 'Could not load installed books.' }))
  if (result.ok) {
    books.value = result.value
    problem.value = null
  } else {
    problem.value = result.reason
  }
}

async function runSearch(): Promise<void> {
  const text = query.value.trim()
  const ticket = ++latestSearch
  if (text === '') {
    results.value = null
    searching.value = false
    return
  }
  searching.value = true
  const result = await window.lbc.searchLibrary(text).catch(() => ({ ok: false as const, reason: 'Could not search the installed library.' }))
  // A slower, older search must not replace the results of a newer one.
  if (ticket !== latestSearch) return
  searching.value = false
  if (result.ok) {
    problem.value = null
    results.value = { ...result.value, groups: result.value.groups.filter(g => !/^doc:(card|note):/.test(g.book.id)) }
  } else problem.value = result.reason
}

onUnmounted(() => clearTimeout(timer))
watch(query, () => {
  latestSearch++
  results.value = null
  searching.value = !!query.value.trim()
  clearTimeout(timer)
  timer = setTimeout(() => void runSearch(), SEARCH_DELAY_MS)
})

const openBook = (book: Book): void => void (open.value = { book: book.id, path: '' })
const openHit = (hit: SearchHit): void =>
  void (open.value = { book: hit.bookId, path: hit.path, highlight: query.value.trim(), ...(hit.page ? { page: hit.page } : {}) })

watch(
  readerRequest,
  (citation) => {
    if (citation) open.value = citation
  },
  { immediate: true },
)
onMounted(() => {
  const reference = takeReference()
  if (reference) {
    readerRequest.value = null
    open.value = null
    query.value = reference
  }
  void loadBooks()
})
</script>

<template>
  <section class="page library" :class="{ reading: open }">
    <div class="browse">
      <header class="page-header">
        <div>
          <h1>Library</h1>
          <p class="lead">Search guide cards, notes, books and documents on this Mac.</p>
        </div>
      </header>
      <label class="searchbox">
        <AppIcon name="search" :size="20"/>
        <input
        v-model="query"
        class="field search"
        type="search"
        placeholder="Search everything installed"
        aria-label="Search the library"
        data-library-search
        />
      </label>
      <QuickReference :query="query" />
      <p v-if="searching" class="muted" role="status">Searching books and documents…</p>
      <p v-if="problem" class="notice bad" role="alert">{{ problem }}</p>

      <template v-if="results">
        <p class="muted summary" data-search-summary>
          {{ searching ? 'Searching…' : `${hitCount} result${hitCount === 1 ? '' : 's'} in ${results.groups.length} source${results.groups.length === 1 ? '' : 's'}` }}
          <span v-if="results.failedBooks?.length" role="alert"> · Could not search {{ results.failedBooks.join(', ') }}. Check Content.</span>
          <span v-if="results.slowBooks.length"> · No answer in time from {{ results.slowBooks.join(', ') }}</span>
        </p>
        <section v-for="group in results.groups" :key="group.book.id" class="card flush group" :data-group="group.book.id">
          <header class="card-head">
            <span class="group-title">{{ group.book.title }}</span>
            <span class="muted">{{ group.total.toLocaleString() }} match{{ group.total === 1 ? '' : 'es' }} · {{ topicLabel(group.book.topic) }}</span>
          </header>
          <button v-for="(hit, index) in group.hits" :key="`${hit.path}/${index}`" class="hit" :data-hit="hit.path" @click="openHit(hit)">
            <span class="hit-title">{{ hit.title }}</span>
            <span v-if="hit.snippet.length" class="snippet">
              <template v-for="(part, index) in hit.snippet" :key="index"><mark v-if="part.match">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template>
            </span>
            <span v-else class="snippet muted">Title match</span>
          </button>
        </section>
        <div v-if="!searching && results.groups.length === 0" class="empty">
          <strong>{{ results.failedBooks?.length || results.slowBooks.length ? 'Search incomplete' : 'No book or document matches' }}</strong>
          No matches in the books and documents searched.
        </div>
      </template>

      <template v-else-if="!query.trim()">
        <div v-if="!problem && books.length === 0" class="empty">
          <strong>No library packs installed</strong>
          Run <code>scripts/setup install --tier lean</code> to add them.
        </div>
        <section v-for="shelf in shelves" :key="shelf.topic" class="shelf">
          <h2>{{ shelf.label }} <span>{{ shelf.books.length }}</span></h2>
          <div class="grid">
            <button v-for="book in shelf.books" :key="book.id" class="card book" :data-topic="shelf.topic" :data-book="book.id" @click="openBook(book)">
              <span class="book-title">{{ book.title }}</span>
              <span class="book-summary">{{ book.summary }}</span>
              <span v-if="book.kind === 'document'" class="book-meta">Your document · {{ book.articleCount.toLocaleString() }} page{{ book.articleCount === 1 ? '' : 's' }}</span>
              <span v-else class="book-meta">{{ book.articleCount.toLocaleString() }} article{{ book.articleCount === 1 ? '' : 's' }}<span v-if="!book.hasFullText"> · titles only</span></span>
            </button>
          </div>
        </section>
      </template>
    </div>
    <div v-if="open" class="reading-pane">
      <ArticleReader :citation="open" @close="open = null" />
    </div>
  </section>
</template>

<style scoped>
.library { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; height: 100%; }
.library.reading { grid-template-columns: minmax(300px, 380px) minmax(0, 1fr); }
.browse { overflow: auto; min-width: 0; padding-right: 4px; }
.reading-pane { min-width: 0; height: 100%; }
.search { min-height: 44px; font-size: var(--text-l); padding: 10px 14px; }
.summary { margin: 14px 2px 4px; font-size: var(--text-s); }
.group { margin-top: 14px; }
.card-head { display: flex; justify-content: space-between; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--line); flex-wrap: wrap; font-size: var(--text-s); }
.group-title { font-weight: 650; }
.hit { display: block; width: 100%; text-align: left; font: inherit; color: var(--text); background: none; border: 0; border-bottom: 1px solid var(--line); padding: 12px 20px; cursor: pointer; }
.hit:last-child { border-bottom: 0; }
.hit:hover { background: var(--hover); }
.hit-title { display: block; font-weight: 600; color: var(--accent); }
.snippet { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; margin-top: 3px; font-size: var(--text-s); line-height: 1.45; color: var(--muted); }
mark { background: var(--warn-bg); color: var(--text); border-radius: 2px; padding: 0 1px; }
.shelf { margin-top: 8px; }
.book { text-align: left; font: inherit; color: var(--text); cursor: pointer; display: flex; flex-direction: column; gap: 4px; }
.book:hover { border-color: var(--accent); }
.book-title { font-weight: 650; }
.book-summary { font-size: var(--text-s); color: var(--muted); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.book-meta { font-size: var(--text-xs); color: var(--muted); margin-top: 4px; }
.searchbox {position:relative;display:block}
.searchbox svg {position:absolute;top:calc(50% - 10px);left:15px;color:var(--muted)}
.searchbox .search {padding:13px 12px 13px 46px;border-radius:12px;}
.shelf h2 {display:flex;align-items:center;gap:10px}
.shelf h2 span {font-weight:400;color:var(--faint)}
.shelf h2::after {content:"";height:1px;background:var(--line);flex:1}
.shelf .book {position:relative;overflow:hidden;gap:7px;padding-left:28px;min-height:130px}
.book::before {content:"";position:absolute;left:0;top:0;bottom:0;width:8px;background:var(--binding,#628e85);box-shadow:3px 0 var(--panel),4px 0 var(--line)}
.book[data-topic=medical],.book[data-topic=first-aid]{--binding:#c7694e}
.book[data-topic=food]{--binding:#d4a565}
.book[data-topic=water]{--binding:#5987aa}
.book-title {font:normal 20px/1.2 var(--display)}
.shelf .book-meta {margin-top:auto;padding-top:7px;color:var(--faint);font-weight:550}
</style>
