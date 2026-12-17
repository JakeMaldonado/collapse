<script setup lang="ts">
import type { ConversationSummary } from '../../../shared/types'
import AppIcon from './AppIcon.vue'

defineProps<{ conversations: readonly ConversationSummary[]; skipped: number; activeId: string }>()
const emit = defineEmits<{ open: [id: string]; remove: [id: string]; new: [] }>()

const dateOf = (iso: string): string => new Date(iso).toLocaleDateString()
</script>

<template>
  <aside class="history card" aria-label="Saved conversations">
    <button class="btn new" data-new-conversation @click="emit('new')">
      <AppIcon name="plus" :size="15" />
      New conversation
    </button>
    <p v-if="skipped > 0" class="notice warn skipped" data-skipped>
      {{ skipped }} saved {{ skipped === 1 ? 'conversation' : 'conversations' }} could not be read and {{ skipped === 1 ? 'is' : 'are' }} not listed.
    </p>
    <ul class="items">
      <li v-for="item in conversations" :key="item.id" class="item" :class="{ current: item.id === activeId }">
        <button class="open" :data-conversation="item.id" :aria-current="item.id === activeId ? 'true' : undefined" @click="emit('open', item.id)">
          <span class="title">{{ item.title }}</span>
          <time class="faint" :datetime="item.updatedAt">{{ dateOf(item.updatedAt) }}</time>
        </button>
        <button class="btn quiet delete" :data-delete-conversation="item.id" :aria-label="`Delete ${item.title}`" title="Delete" @click="emit('remove', item.id)">
          <AppIcon name="trash" :size="14" />
        </button>
      </li>
    </ul>
  </aside>
</template>

<style scoped>
.history { display: flex; flex-direction: column; gap: 10px; min-height: 0; overflow: auto; padding: 10px; box-shadow: var(--shadow-1); }
.new { width: 100%; }
.skipped { margin: 0; font-size: var(--text-xs); line-height: 1.4; }
.items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.item { display: flex; align-items: center; gap: 2px; border-radius: var(--radius-s); border-left: 3px solid transparent; transition: background 0.12s; }
.item:hover { background: var(--hover); }
.item.current { background: var(--accent-soft); border-left-color: var(--accent); }
.open { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; text-align: left; border: 0; background: transparent; color: var(--text); padding: 8px 8px 8px 9px; cursor: pointer; font: inherit; border-radius: var(--radius-s); }
.open:focus-visible { outline-offset: -2px; }
.title { font-size: var(--text-s); font-weight: 550; line-height: 1.35; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
time { font-size: var(--text-xs); }
.delete { flex: none; width: 26px; height: 26px; padding: 0; opacity: 0; transition: opacity 0.12s; }
.item:hover .delete, .item:focus-within .delete, .delete:focus-visible { opacity: 1; }
.delete:hover { color: var(--bad); background: var(--bad-bg); }
</style>
