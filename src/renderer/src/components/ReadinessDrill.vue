<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import AppIcon from './AppIcon.vue'
import { goTo } from '../nav'
import { openCitation } from '../reader'
import { mapStatus, runDrill } from './readinessDrill'

const running = ref(false)
const error = ref('')
const selected = ref('')
const results = shallowRef<Awaited<ReturnType<typeof runDrill>> | null>(null)
const detail = computed(() => results.value?.regions?.detail ?? [])
const region = computed(() => detail.value.find(item => item.id === selected.value))
const map = computed(() => mapStatus(results.value?.regions ?? null, region.value))

async function check() {
  if (running.value) return
  running.value = true
  results.value = null
  error.value = ''
  try {
    const next = await runDrill(window.lbc)
    results.value = next
    const installed = detail.value.find(item => item.installed)
    selected.value = region.value?.id ?? installed?.id ?? detail.value[0]?.id ?? ''
  } catch {
    error.value = 'Drill interrupted. Check your local tools and retry.'
  } finally {
    running.value = false
  }
}
</script>

<template>
  <section class="card" aria-label="Offline drill">
    <div class="intro">
      <div>
        <h3><AppIcon name="device" /> Offline drill</h3>
        <p class="muted">Try local content and check map and model availability. No downloads or chat requests.</p>
      </div>
      <button type="button" class="btn primary" data-run-drill :disabled="running" @click="check">
        {{ running ? 'Checking…' : results ? 'Run again' : 'Run drill' }}
      </button>
    </div>
    <p v-if="error" class="notice warn" role="alert">{{ error }}</p>
    <span role="status" class="sr-message">{{ running ? 'Checking local content' : results ? 'Four drill results available below' : '' }}</span>
    <div v-if="results" class="results">
      <article data-drill-guide>
        <strong>Field Guide</strong>
        <span class="chip" :class="results.cards.checked ? 'ok' : 'warn'">{{ results.cards.label }}</span>
        <p>{{ results.cards.detail }}</p>
        <button class="btn small" @click="goTo('field-guide')">Read cards</button>
      </article>
      <article data-drill-library>
        <strong>Library</strong>
        <span class="chip" :class="results.books.checked ? 'ok' : 'warn'">{{ results.books.label }}</span>
        <p>{{ results.books.detail }}</p>
        <button v-if="results.books.citation" class="btn small" @click="openCitation(results.books.citation)">View sample</button>
        <button v-else class="btn small" @click="goTo('library')">Open Library</button>
      </article>
      <article data-drill-map>
        <strong>Map detail</strong>
        <span class="chip" :class="map.checked ? 'ok' : 'warn'">{{ map.label }}</span>
        <p>{{ map.detail }}</p>
        <div class="map-choice">
          <select v-if="detail.length" v-model="selected" class="field" data-drill-region aria-label="Check a map region">
            <option v-for="item in detail" :key="item.id" :value="item.id">{{ item.name }}</option>
          </select>
          <button class="btn small" @click="goTo('map')">Open Map</button>
        </div>
      </article>
      <article data-drill-model>
        <strong>Local AI</strong>
        <span class="chip" :class="results.ai.label === 'Detected' ? '' : 'warn'">{{ results.ai.label }}</span>
        <p>{{ results.ai.detail }}</p>
        <button class="btn small" data-test-ask @click="goTo('ask')">Open Ask</button>
      </article>
    </div>
  </section>
</template>

<style scoped>
.intro, h3, .map-choice { display: flex; align-items: center; gap: 10px; }
.intro { justify-content: space-between; }
h3 { margin: 0 0 6px; font-size: var(--text-xl); }
h3 svg { color: var(--accent); }
p { margin: 0; color: var(--muted); font-size: var(--text-s); }
.results { margin-top: 16px; display: grid; gap: 10px; grid-template-columns: repeat(2,minmax(0,1fr)); }
article { display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center; grid-template-rows: auto 1fr auto; gap: 9px; padding: 13px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel-2); }
article > :nth-child(n+3) { grid-column: 1 / -1; }
article > button { justify-self: start; }
.map-choice { gap: 6px; }
.map-choice select { min-width: 0; min-height: 26px; height: 26px; padding: 1px 6px; font-size: var(--text-s); }
.sr-message { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media(max-width:820px) { .results { grid-template-columns: minmax(0,1fr); } }
</style>
