<script setup lang="ts">
import { reactive } from 'vue'
import type { SourcesBlock } from '../../../shared/blocks/types'

const COLLAPSED_CHARS = 320

defineProps<{ block: SourcesBlock }>()
const emit = defineEmits<{ cite: [ref: number] }>()
const expanded = reactive(new Set<number>())
const brokenThumbs = reactive(new Set<number>())

/** The passage exactly as the tool returned it; only its length on screen changes. */
const shown = (passage: string, ref: number): string =>
  expanded.has(ref) || passage.length <= COLLAPSED_CHARS ? passage : `${passage.slice(0, COLLAPSED_CHARS).trimEnd()}…`
const toggle = (ref: number): void => void (expanded.has(ref) ? expanded.delete(ref) : expanded.add(ref))
</script>

<template>
  <section class="sources" data-block="sources">
    <h2>Sources</h2>
    <div class="list card flush">
      <article v-for="source in block.sources" :key="source.ref" class="source" :data-source="source.ref">
        <span class="num">{{ source.ref }}</span>
        <div class="body">
          <div class="top">
            <div>
              <p class="title">{{ source.title }}</p>
              <p class="book">{{ source.bookTitle }}</p>
            </div>
            <button type="button" class="btn small open" data-open-source @click="emit('cite', source.ref)">Open</button>
          </div>
          <blockquote class="passage" data-passage>{{ shown(source.passage, source.ref) }}</blockquote>
          <button v-if="source.passage.length > COLLAPSED_CHARS" type="button" class="btn quiet small more" @click="toggle(source.ref)">
            {{ expanded.has(source.ref) ? 'Show less' : 'Show all of what was read' }}
          </button>
        </div>
        <img
          v-if="source.thumbnail && !brokenThumbs.has(source.ref)"
          class="thumb"
          :src="source.thumbnail"
          alt=""
          loading="lazy"
          @error="brokenThumbs.add(source.ref)"
        />
      </article>
    </div>
  </section>
</template>

<style scoped>
.sources h2 { margin: 24px 0 10px; }
.list { display: flex; flex-direction: column; }
.source { display: flex; gap: 12px; padding: 12px 16px; border-top: 1px solid var(--line); }
.source:first-child { border-top: 0; }
.num { flex: none; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px; background: var(--accent-soft); color: var(--accent); font-size: var(--text-xs); font-weight: 700; display: grid; place-items: center; margin-top: 1px; font-variant-numeric: tabular-nums; }
.body { min-width: 0; flex: 1; }
.top { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
.title { font-weight: 600; }
.book { font-size: var(--text-xs); color: var(--muted); }
.open { flex: none; }
.passage { margin: 8px 0 0; padding-left: 10px; border-left: 3px solid var(--line-strong); font-size: var(--text-s); line-height: 1.5; color: var(--muted); white-space: pre-wrap; overflow-wrap: anywhere; }
.more { margin: 4px 0 0 -8px; }
.thumb { flex: none; width: 72px; height: 72px; object-fit: cover; border-radius: var(--radius-s); border: 1px solid var(--line); background: var(--panel-2); }
</style>
