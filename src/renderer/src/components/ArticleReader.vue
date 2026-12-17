<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import type { Citation } from '../../../shared/types'

/** The parts of Electron's <webview> element this component uses. */
interface WebviewElement extends HTMLElement {
  src: string
  canGoBack(): boolean
  canGoForward(): boolean
  goBack(): void
  goForward(): void
  getTitle(): string
  findInPage(text: string): number
}

const props = defineProps<{ citation: Citation }>()
const emit = defineEmits<{ close: [] }>()

const view = ref<WebviewElement | null>(null)
const url = ref<string | null>(null)
const title = ref('')
const error = ref<string | null>(null)
const canBack = ref(false)
const canForward = ref(false)
let pendingHighlight: string | null = null
/** Counts requests, so a slower, older one cannot replace the page a newer one asked for. */
let latestRequest = 0

function syncNavigation(): void {
  const element = view.value
  if (!element) return
  canBack.value = element.canGoBack()
  canForward.value = element.canGoForward()
  title.value = element.getTitle()
}

function onLoaded(): void {
  syncNavigation()
  // Scroll to and highlight the cited passage, where the page contains it.
  if (pendingHighlight && view.value) view.value.findInPage(pendingHighlight)
  pendingHighlight = null
}

function onFailed(event: Event): void {
  const detail = event as Event & { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }
  // -3 is "aborted", which a normal in-app navigation also raises.
  if (detail.isMainFrame && detail.errorCode !== -3) {
    error.value = `This page could not be opened (${detail.errorDescription ?? 'unknown error'}).`
  }
}

const LISTENERS: [string, (event: Event) => void][] = [
  ['did-finish-load', onLoaded],
  ['did-navigate', syncNavigation],
  ['did-navigate-in-page', syncNavigation],
  ['page-title-updated', syncNavigation],
  ['did-fail-load', onFailed],
]

watch(view, (element, previous) => {
  for (const [name, listener] of LISTENERS) {
    previous?.removeEventListener(name, listener)
    element?.addEventListener(name, listener)
  }
})
onBeforeUnmount(() => {
  for (const [name, listener] of LISTENERS) view.value?.removeEventListener(name, listener)
})

watch(
  () => props.citation,
  async (citation) => {
    error.value = null
    const request = ++latestRequest
    const result = await window.lbc.articleUrl({ ...citation }).catch((cause: Error) => ({ ok: false as const, reason: cause.message }))
    if (request !== latestRequest) return
    if (!result.ok) {
      error.value = result.reason
      return
    }
    const samePage = url.value === result.value
    pendingHighlight = citation.highlight ?? null
    if (view.value && url.value) view.value.src = result.value
    url.value = result.value
    // The same page is already loaded, so no load event will come: highlight straight away.
    if (samePage && pendingHighlight && view.value) {
      view.value.findInPage(pendingHighlight)
      pendingHighlight = null
    }
  },
  { immediate: true },
)
</script>

<template>
  <div class="reader card flush">
    <header class="toolbar">
      <button class="btn quiet small icon" :disabled="!canBack" title="Back" aria-label="Back" @click="view?.goBack()">‹</button>
      <button class="btn quiet small icon" :disabled="!canForward" title="Forward" aria-label="Forward" @click="view?.goForward()">›</button>
      <span class="title" data-reader-title>{{ title || citation.path }}</span>
      <button class="btn small" @click="emit('close')">Close</button>
    </header>
    <p v-if="error" class="notice bad" role="alert">{{ error }}</p>
    <webview v-else-if="url" ref="view" class="page" :src="url" partition="reader" plugins data-reader-view></webview>
  </div>
</template>

<style scoped>
.reader { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.toolbar { display: flex; align-items: center; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--line); background: var(--panel); }
.icon { width: 28px; padding: 0; font-size: var(--text-xl); line-height: 1; }
.title { flex: 1; min-width: 0; font-weight: 600; padding: 0 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.page { flex: 1; width: 100%; min-height: 0; border: 0; background: var(--panel); }
.notice { margin: 16px; }
</style>
