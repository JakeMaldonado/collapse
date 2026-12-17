<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { Note, FieldCard } from '../../../shared/fieldGuideTypes'
import { renderMarkdown } from '../markdown'
import { containsAll } from '../keywordSearch'

const props = defineProps<{ query: string }>()
const cards = ref<readonly FieldCard[]>([])
const notes = ref<readonly Note[]>([])
const guideError = ref(false)
const notesError = ref(false)
const loaded = ref(false)
const selected = ref<string | null>(null)
const PAGE_SIZE = 6
const limit = ref(PAGE_SIZE)
watch(() => props.query, () => {
  selected.value = null
  limit.value = PAGE_SIZE
})

onMounted(async () => {
  const [guide, saved] = await Promise.allSettled([
    Promise.resolve().then(() => window.lbc.getFieldGuide()),
    Promise.resolve().then(() => window.lbc.listNotes()),
  ])
  if (guide.status === 'fulfilled') cards.value = guide.value.flatMap(topic => topic.cards)
  else guideError.value = true
  if (saved.status === 'fulfilled') notes.value = saved.value
  else notesError.value = true
  loaded.value = true
})
const matches = computed(() => [...cards.value, ...notes.value].filter(item => containsAll(props.query, item.title, item.body)))
const keyFor = (entry: Note | FieldCard) => ('status' in entry ? 'card-' : 'note-') + entry.id
</script>

<template>
  <section v-if="query.trim()" aria-label="Direct keyword matches" class="quick">
    <p v-if="guideError || notesError" role="alert" class="notice warn">Could not read {{ [guideError && 'guide cards', notesError && 'notes'].filter(Boolean).join(' and ') }}.</p>
    <p class="muted">{{ loaded ? matches.length : 'Checking' }} · Guide cards and notes · Direct word search</p>
    <article v-for="entry in matches.slice(0, limit)" :key="keyFor(entry)" class="card flush">
      <button type="button" :aria-expanded="selected===keyFor(entry)" :data-local-result="entry.id" @click="selected=selected===keyFor(entry)?null:keyFor(entry)">
        <strong>{{ entry.title }}</strong>
        <span v-if="'status' in entry" class="chip" :class="{warn:entry.status==='draft'}">{{ entry.status === 'draft' ? 'Unreviewed draft' : 'Reviewed guide' }}</span>
        <span v-else class="chip">Note · {{ new Date(entry.updatedAt).toLocaleDateString() }}</span>
      </button>
      <div v-if="selected===keyFor(entry)" class="preview">
        <p v-if="'status' in entry && entry.status==='draft'" class="notice warn">This card is unverified. Check the source material before using it.</p>
        <div class="prose" v-html="renderMarkdown(entry.body)"></div>
        <p v-if="'sources' in entry" class="muted">References · {{ entry.sources.join(' · ') }}</p>
      </div>
    </article>
    <button v-if="matches.length>limit" type="button" class="btn quiet" @click="limit+=PAGE_SIZE">More matches</button>
  </section>
</template>
<style scoped>
.quick { margin:14px 0; display:grid; gap:8px; font-size:var(--text-s) }
article button { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px; border:none; background:none; width:100%; color:var(--accent); font:inherit; text-align:left; padding:12px 16px; cursor:pointer }
article button:hover { background:var(--hover) }
article strong,.preview { overflow-wrap:anywhere }
.preview { border-top:1px solid var(--line); padding:14px 16px; font-size:1rem }
</style>
