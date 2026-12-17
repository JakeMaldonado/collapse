<script setup lang="ts">
import AppIcon from '../components/AppIcon.vue'
import { computed, onMounted, ref } from 'vue'
import type { Note } from '../../../shared/fieldGuideTypes'
import { renderMarkdown } from '../markdown'

const notes = ref<Note[]>([])
const filter = ref('')
/** Id of the note being edited; null for a new, unsaved note. */
const currentId = ref<string | null>(null)
const editing = ref(false)
const title = ref('')
const body = ref('')
const preview = ref(false)
const problem = ref<string | null>(null)
const saved = ref(false)
const saving = ref(false)

const load = async (): Promise<void> => void (notes.value = await window.lbc.listNotes())
onMounted(load)

const shown = computed(() => {
  const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean)
  return notes.value.filter((note) => words.every((word) => `${note.title}\n${note.body}`.toLowerCase().includes(word)))
})
const dirty = computed(() => {
  const original = notes.value.find((note) => note.id === currentId.value)
  return original ? original.title !== title.value.trim() || original.body !== body.value.trim() : title.value.trim() !== '' || body.value.trim() !== ''
})

function open(note: Note | null): void {
  currentId.value = note?.id ?? null
  title.value = note?.title ?? ''
  body.value = note?.body ?? ''
  editing.value = true
  preview.value = note !== null
  problem.value = null
  saved.value = false
}

async function save(): Promise<void> {
  if (saving.value) return
  saving.value = true
  const result = await window.lbc.saveNote({ title: title.value, body: body.value }, currentId.value ?? undefined).finally(() => (saving.value = false))
  if (!result.ok) return void (problem.value = result.reason)
  problem.value = null
  saved.value = true
  await load()
  currentId.value = result.value.id
  title.value = result.value.title
  body.value = result.value.body
}

async function remove(): Promise<void> {
  if (currentId.value) {
    const result = await window.lbc.removeNote(currentId.value)
    if (!result.ok) return void (problem.value = result.reason)
  }
  editing.value = false
  currentId.value = null
  await load()
}
const when = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
</script>

<template>
  <section class="page notes" data-notes>
    <header class="page-header">
      <div>
        <h1>Notes</h1>
        <p class="lead">Write in Markdown and find your notes in local search.</p>
      </div>
      <div class="actions">
        <button type="button" class="btn primary" data-new-note @click="open(null)">New note</button>
      </div>
    </header>

    <div class="layout">
      <aside v-if="editing || notes.length" class="list">
        <input v-model="filter" class="field" placeholder="Search your notes" aria-label="Search your notes" data-note-search />
        <div v-if="notes.length === 0" class="empty">
          <strong>No notes yet</strong>
          Saved notes will appear here.
        </div>
        <p v-else-if="shown.length === 0" class="muted" data-no-notes>No note matches.</p>
        <button
          v-for="note in shown"
          :key="note.id"
          type="button"
          class="card note"
          :class="{ active: editing && note.id === currentId }"
          :data-note="note.title"
          @click="open(note)"
        >
          <span class="note-title">{{ note.title }}</span>
          <span class="note-meta">{{ when(note.updatedAt) }} · {{ note.body.replace(/\s+/g, ' ').slice(0, 70) }}</span>
        </button>
      </aside>

      <div v-if="editing" class="card editor" data-note-editor>
        <div class="toolbar">
          <input v-model="title" class="field title-field" placeholder="Title" aria-label="Title of the note" data-note-title @input="saved = false" />
          <button type="button" class="btn small" data-note-preview @click="preview = !preview">{{ preview ? 'Edit' : 'Preview' }}</button>
          <button type="button" class="btn primary small" :disabled="title.trim() === '' || !dirty || saving" data-note-save @click="save">Save</button>
          <button type="button" class="btn danger small" data-note-remove @click="remove">{{ currentId ? 'Delete' : 'Discard' }}</button>
        </div>
        <p v-if="problem" class="notice bad" role="alert">{{ problem }}</p>
        <p v-else-if="saved && !dirty"><span class="chip ok" data-note-saved>Saved.</span></p>
        <!-- renderMarkdown escapes any HTML in the note. -->
        <div v-if="preview" class="prose preview" data-note-rendered v-html="renderMarkdown(body)"></div>
        <textarea
          v-else
          v-model="body"
          class="field body"
          placeholder="Write in markdown: # headings, - lists, **bold**"
          aria-label="Text of the note"
          data-note-body
          @input="saved = false"
        ></textarea>
      </div>
      <div v-else-if="notes.length" class="empty">Choose a note, or start a new one.</div>
      <div v-else class="empty first">
        <AppIcon name="notes" :size="32"/>
        <strong>No notes yet</strong>
        <span>Keep field observations, reminders and instructions on this Mac.</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 20px; align-items: start; }
.list { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.note { display: flex; flex-direction: column; gap: 3px; width: 100%; padding: 12px 14px; text-align: left; font: inherit; color: var(--text); cursor: pointer; }
.note:hover { border-color: var(--faint); }
.note.active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
.note-title { font-weight: 600; }
.note-meta { font-size: var(--text-xs); color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.editor { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.toolbar { display: flex; gap: 8px; align-items: center; }
.title-field { flex: 1; min-width: 0; font-weight: 600; font-size: var(--text-xl); }
.body { min-height: 380px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--text-m); line-height: 1.55; }
.preview { min-height: 380px; overflow: auto; }
@media (max-width: 720px) {
  .layout { grid-template-columns: minmax(0, 1fr); }
}
.first {grid-column:1/-1}
.notes {height:100%;overflow:auto}
.toolbar {flex-wrap:wrap}
.toolbar .title-field {min-width:150px}
@media(max-width:1100px){.layout{grid-template-columns:210px minmax(0,1fr)}}
</style>
