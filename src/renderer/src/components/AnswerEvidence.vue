<script setup lang="ts">
import { computed } from 'vue'
import type { AssistantTurn } from '../askStore'
import { goTo } from '../nav'
const props = defineProps<{ turn: AssistantTurn }>()
const evidence = computed(() => props.turn.answer?.evidence)
const kind = (book: string) => {
  if (book.startsWith('doc:note:')) return 'Personal note'
  if (book.startsWith('doc:card:')) return 'Guide card · Check review status'
  return book.startsWith('doc:') ? 'Indexed document' : 'Library pack'
}
const checked = computed(() => evidence.value && new Date(evidence.value.checkedAt).toLocaleString())
const references = (refs: readonly number[]) => refs.map(n => `[${n}]`).join(' ')
</script>

<template>
  <aside class="evidence" data-evidence aria-label="Evidence and save status">
    <p v-if="!turn.answer" class="notice warn" role="status">{{ turn.status === 'working' ? 'Checking sources…' : 'Incomplete answer.' }} Treat the text as unverified. Chat text cannot save changes.</p>
    <template v-else>
      <p v-if="!evidence?.current.length" class="notice warn" data-from-memory>No current passage cited. Verify the answer before acting.</p>
      <p v-if="turn.answer.medicalUnsourced" class="notice warn" data-medical-unsourced>Medical claims lack a current, matching medical reference. Do not rely on this answer.</p>
      <p v-if="evidence?.archived.length" class="notice warn">Earlier conversation only · {{ references(evidence.archived) }}</p>
      <p v-if="evidence?.missing.length" class="notice warn">Missing or empty references · {{ references(evidence.missing) }}</p>
      <p v-if="evidence?.unavailable.length" class="notice warn">Unavailable during this answer · {{ evidence.unavailable.join(' · ') }}. Check these manually.</p>
      <div v-if="evidence?.failed.length" role="alert" class="notice bad" data-save-failed>
        <p v-if="evidence.failed.includes('plan')">No plan saved. <button type="button" class="btn small" @click="goTo('plans')">Open Plans</button></p>
        <p v-if="evidence.failed.includes('people')">No roster change saved. <button type="button" class="btn small" @click="goTo('people')">Open People</button></p>
        <p v-if="evidence.failed.includes('other')">No change was saved. Try again or edit the record directly.</p>
      </div>
      <div v-if="evidence?.current.length" class="summary" data-cited>
        <strong>Passages retrieved · {{ checked }}</strong>
        <p>Check each claim against the text. A citation alone cannot verify it. Opening a source shows the copy currently installed.</p>
        <span v-for="source in turn.answer.sources.filter(s => evidence?.current.includes(s.ref))" :key="source.ref">[{{ source.ref }}] {{ kind(source.book) }}</span>
      </div>
      <p class="hint">Only accepted changes update your records. <button type="button" class="btn quiet small" @click="goTo('library')">Search locally</button></p>
    </template>
  </aside>
</template>

<style scoped>
.evidence { display:grid; gap:6px; margin-bottom:10px; font-size:var(--text-s) }
.hint,.summary { color:var(--muted) }
.summary { padding:12px 14px; background:var(--panel-2); border-radius:var(--radius-s) }
.summary strong { color:var(--text) }
.summary span { display:inline-block; margin:5px 10px 0 0; font-size:var(--text-xs) }
.hint { font-size:var(--text-xs) }
</style>
