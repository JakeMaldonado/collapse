<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { AddedDocument, ContentReport, HelperReport, PackReport, Tier } from '../../../shared/types'
import { topicLabel } from '../../../shared/topics'
import { gb } from '../format'
import ReadinessDrill from '../components/ReadinessDrill.vue'
import RecordsRecovery from '../components/RecordsRecovery.vue'

const copying = ref(false)

const folderProblem = ref<string | null>(null)
/** Asks for another data folder. When one is chosen the app restarts on it. */
async function changeFolder(): Promise<void> {
  const result = await window.lbc.chooseDataDir()
  folderProblem.value = result.ok ? null : result.reason
}

const TIER_ORDER: readonly Tier[] = ['lean', 'core', 'extended']
const TIER_LABEL: Record<Tier, string> = { lean: 'Lean', core: 'Core', extended: 'Extended' }
const STATUS_LABEL: Record<PackReport['status'], string> = {
  installed: 'Installed',
  partial: 'Partial',
  missing: 'Missing',
  'failed-checksum': 'Failed checksum',
}
const PACK_CHIP: Record<PackReport['status'], string> = { installed: 'ok', partial: 'warn', missing: '', 'failed-checksum': 'bad' }
const DOCUMENT_LABEL: Record<AddedDocument['status'], string> = { indexed: 'Indexed', 'words-only': 'Words only', 'no-text': 'No text found', waiting: 'Waiting' }
const DOCUMENT_CHIP: Record<AddedDocument['status'], string> = { indexed: 'ok', 'words-only': 'warn', 'no-text': 'bad', waiting: 'warn' }
const STATE_LABEL: Record<HelperReport['state'], string> = { healthy: 'Healthy', failed: 'Failed', starting: 'Starting', idle: 'Not running' }

const content = ref<ContentReport | null>(null)
const health = ref<HelperReport[]>([])
const titles = ref<ReadonlyMap<string, string>>(new Map())
const error = ref<string | null>(null)
const checking = ref(false)
let unsubscribe: (() => void) | null = null

/** Kiwix titles by book id. Without the library server the packs fall back to their ids. */
async function loadTitles(): Promise<ReadonlyMap<string, string>> {
  const result = await window.lbc.listBooks().catch((cause: Error) => ({ ok: false as const, reason: cause.message }))
  return result.ok ? new Map(result.value.map((book) => [book.id, book.title])) : new Map()
}

const packName = (report: PackReport): string => (report.bookId && titles.value.get(report.bookId)) || report.pack.id

const groups = computed(() =>
  TIER_ORDER.map((tier) => {
    const packs = content.value?.packs.filter((report) => report.pack.tier === tier) ?? []
    return { tier, packs, installed: packs.filter((report) => report.status === 'installed').length }
  }),
)
const installedCount = computed(() => content.value?.packs.filter((report) => report.status === 'installed').length ?? 0)

async function load(): Promise<void> {
  try {
    const [nextContent, nextHealth, nextTitles] = await Promise.all([window.lbc.getContent(), window.lbc.getHealth(), loadTitles()])
    content.value = nextContent
    health.value = nextHealth
    titles.value = nextTitles
    error.value = null
  } catch (cause) {
    console.error('Cannot load local content', cause)
    content.value = null
    error.value = 'Could not read your local content. Check folder access and try again.'
  }
}

async function recheck(): Promise<void> {
  checking.value = true
  try {
    health.value = await window.lbc.recheckHealth()
    await load()
  } catch (cause) {
    error.value = `Could not re-check: ${(cause as Error).message}`
  } finally {
    checking.value = false
  }
}

onMounted(() => {
  unsubscribe = window.lbc.onHealthChanged((reports) => (health.value = reports))
  void load()
})
onUnmounted(() => unsubscribe?.())
</script>

<template>
  <section class="page">
    <header class="page-header">
      <div>
        <h1>Content</h1>
        <p class="lead">Check again tests local services and verifies recorded library checksums. Large libraries take longer.</p>
      </div>
      <div class="actions">
        <button class="btn" :disabled="checking" @click="recheck">{{ checking ? 'Checking…' : 'Check again' }}</button>
      </div>
    </header>

    <p v-if="error" class="notice bad" role="alert">{{ error }}</p>

    <p v-if="content?.problem" class="notice bad" role="alert">{{ content.problem }}</p>
    <div class="stack">
      <ReadinessDrill />
      <RecordsRecovery @busy="copying = $event" />
    </div>
    <p class="path muted">
      <span v-if="content">Stored in <code>{{ content.dataDir }}</code></span>
      <button type="button" class="btn small" data-change-folder :disabled="copying" @click="changeFolder">Change folder…</button>
    </p>
    <p v-if="folderProblem" class="notice bad" role="alert" data-folder-problem>{{ folderProblem }}</p>
    <h2>Offline tools</h2>
    <div class="grid">
      <article v-for="helper in health" :key="helper.name" class="card" :data-helper="helper.name" :data-state="helper.state">
        <div class="spread">
          <span class="helper-name">{{ helper.name }}</span>
          <span class="chip" :class="helper.state">{{ STATE_LABEL[helper.state] }}</span>
        </div>
        <p class="detail">{{ helper.detail }}</p>
        <p v-if="helper.fix && helper.state === 'failed'" class="detail">Fix it with <code>{{ helper.fix }}</code></p>
        <p v-else-if="helper.fix" class="hint">Command: <code>{{ helper.fix }}</code></p>
      </article>
      <p v-if="health.length === 0" class="muted">Starting helpers…</p>
    </div>

    <template v-if="content">
      <h2>Library</h2>
      <div v-if="!content.problem" class="grid stats">
        <div class="card stat"><span class="label">Installed tier</span><span class="value">{{ content.installedTier ? TIER_LABEL[content.installedTier] : 'None' }}</span></div>
        <div class="card stat"><span class="label">Packs installed</span><span class="value">{{ installedCount }}</span></div>
        <div class="card stat"><span class="label">Library on disk</span><span class="value">{{ gb(content.usedBytes) }}</span></div>
        <div class="card stat"><span class="label">Free space</span><span class="value">{{ content.freeBytes === null ? 'Unknown' : gb(content.freeBytes) }}</span></div>
      </div>
      <p v-if="!content.problem && !content.installedTier" class="notice warn">No library tier selected. Use Options → Open setup to choose downloads while online.</p>

      <section v-if="content.documents.length" class="card flush" data-documents>
        <div class="card-head">
          <span class="card-title">Your documents</span>
          <span class="muted">{{ content.documents.length }} added</span>
        </div>
        <table>
          <thead>
            <tr><th>Title</th><th class="topic">Topic</th><th class="size">Pages</th><th class="status">Status</th></tr>
          </thead>
          <tbody>
            <tr v-for="document in content.documents" :key="document.id" :data-document="document.id" :data-status="document.status">
              <td class="name">{{ document.title }}</td>
              <td class="topic muted">{{ topicLabel(document.topic) }}</td>
              <td class="size">{{ document.pages ? `${document.pages} p.` : '' }}</td>
              <td class="status"><span class="chip" :class="DOCUMENT_CHIP[document.status]">{{ DOCUMENT_LABEL[document.status] }}</span></td>
            </tr>
          </tbody>
        </table>
      </section>

      <section v-for="group in content.problem ? [] : groups" :key="group.tier" class="card flush">
        <div class="card-head">
          <span class="card-title">{{ TIER_LABEL[group.tier] }}</span>
          <span class="muted">{{ group.installed }} of {{ group.packs.length }} installed</span>
        </div>
        <table>
          <thead>
            <tr><th>Pack</th><th class="topic">Topic</th><th class="size">Size</th><th class="status">Status</th></tr>
          </thead>
          <tbody>
            <tr v-for="report in group.packs" :key="report.pack.id" :data-pack="report.pack.id" :data-status="report.status">
              <td class="name">
                <span class="pack-name">{{ packName(report) }}</span>
                <span v-if="packName(report) !== report.pack.id" class="pack-id faint">{{ report.pack.id }}</span>
              </td>
              <td class="topic muted">{{ report.pack.topic }}</td>
              <td class="size">{{ gb(report.pack.sizeGb * 1e9) }}</td>
              <td class="status"><span class="chip" :class="PACK_CHIP[report.status]">{{ STATUS_LABEL[report.status] }}</span></td>
            </tr>
          </tbody>
        </table>
      </section>
    </template>
  </section>
</template>

<style scoped>
.spread { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.helper-name { font-weight: 600; overflow-wrap: anywhere; }
.detail { margin-top: 8px; color: var(--muted); overflow-wrap: anywhere; }
.hint { margin-top: 8px; font-size: var(--text-s); color: var(--faint); }
.stats { grid-template-columns: repeat(4, 1fr); }
@media (max-width: 900px) { .stats { grid-template-columns: repeat(2, 1fr); } }
.stat { display: flex; flex-direction: column; gap: 2px; }
.stat .label { font-size: var(--text-xs); color: var(--muted); }
.stat .value { font-size: var(--text-2xl); font-weight: 650; letter-spacing: -0.01em; }
.path { overflow-wrap: anywhere; margin-top: 14px; font-size: var(--text-s); }
.path .btn { margin-left: 8px; }
.card-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--line); }
.card-head .card-title { margin: 0; }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-size: var(--text-xs); font-weight: 600; color: var(--muted); padding: 8px 20px; background: var(--panel-2); border-bottom: 1px solid var(--line); }
td { padding: 11px 20px; border-bottom: 1px solid var(--line); vertical-align: middle; }
tr:last-child td { border-bottom: 0; }
.name { overflow-wrap: anywhere; }
.pack-name { display: block; font-weight: 600; }
.pack-id { display: block; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--text-xs); }
.topic { width: 150px; }
.size { width: 100px; text-align: right; font-variant-numeric: tabular-nums; }
.status { width: 150px; text-align: right; }
th.size, th.status { text-align: right; }
</style>
