<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import type { SearchPlanBlock, SearchPlanItem } from '../../../shared/blocks/types'

const ORIGIN_LABEL: Record<SearchPlanBlock['origin'], string> = { reviewed: '', draft: 'Unreviewed draft', generated: 'Generated, unverified' }
const ORIGIN_NOTE: Record<SearchPlanBlock['origin'], string> = {
  reviewed: '',
  draft: 'This profile was drafted and has not been checked by a person against the library. Treat it as a starting point.',
  generated: 'The assistant wrote this from what it found. No catalogue profile exists for this kind of place, and nobody has checked it.',
}
const PRIORITY_LABEL: Record<SearchPlanItem['priority'], string> = { critical: 'Take first', important: 'Important', useful: 'If there is room' }

const props = defineProps<{ block: SearchPlanBlock }>()
/** What the person ticked as found, keyed by zone and item, with how many. */
const found = reactive(new Map<string, number>())
const saved = ref<number | null>(null)
const problem = ref<string | null>(null)
const busy = ref(false)

const keyOf = (zone: number, item: number): string => `${zone}:${item}`
const count = computed(() => found.size)

function toggle(zone: number, item: number, checked: boolean): void {
  saved.value = null
  if (checked) found.set(keyOf(zone, item), 1)
  else found.delete(keyOf(zone, item))
}

/** Adds everything ticked to the person's supplies in one step. This is their own action, so it is applied directly. */
async function addFound(): Promise<void> {
  busy.value = true
  problem.value = null
  const changes = props.block.zones.flatMap((zone, zoneIndex) =>
    zone.items.flatMap((item, itemIndex) => {
      const quantity = found.get(keyOf(zoneIndex, itemIndex))
      return quantity === undefined ? [] : [{ op: 'add', item: { name: item.name, category: item.category, quantity, notes: `Found at: ${props.block.location}` } }]
    }),
  )
  const result = await window.lbc.applyInventory(changes)
  busy.value = false
  if (!result.ok) return void (problem.value = result.reason)
  saved.value = changes.length
  found.clear()
}
</script>

<template>
  <section class="search-plan card flush" data-block="search_plan" :data-origin="block.origin">
    <header class="head">
      <span class="title">Searching: {{ block.location }}</span>
      <span v-if="ORIGIN_LABEL[block.origin]" class="chip warn" data-origin-label>{{ ORIGIN_LABEL[block.origin] }}</span>
    </header>
    <p v-if="ORIGIN_NOTE[block.origin]" class="origin-note">{{ ORIGIN_NOTE[block.origin] }}</p>
    <ul v-if="block.hazards.length" class="hazards">
      <li v-for="(hazard, index) in block.hazards" :key="index" data-search-hazard>{{ hazard }}</li>
    </ul>

    <div v-for="(zone, zoneIndex) in block.zones" :key="zoneIndex" class="zone" data-zone>
      <h3>{{ zoneIndex + 1 }}. {{ zone.name }}</h3>
      <p v-if="zone.where" class="where">{{ zone.where }}</p>
      <div v-for="(item, itemIndex) in zone.items" :key="itemIndex" class="item" :data-search-item="item.name" :data-priority="item.priority">
        <input type="checkbox" :checked="found.has(keyOf(zoneIndex, itemIndex))" :aria-label="`Found ${item.name}`" @change="toggle(zoneIndex, itemIndex, ($event.target as HTMLInputElement).checked)" />
        <div class="item-body">
          <span class="item-name">{{ item.name }}</span>
          <span class="chip" :class="item.priority">{{ PRIORITY_LABEL[item.priority] }}</span>
          <p class="use">{{ item.use }}</p>
          <p v-if="item.shelfLife" class="detail"><strong>Keeps:</strong> {{ item.shelfLife }}</p>
          <p v-if="item.hazards" class="detail danger" data-item-hazard><strong>Danger:</strong> {{ item.hazards }}</p>
        </div>
        <input
          v-if="found.has(keyOf(zoneIndex, itemIndex))"
          class="field qty"
          type="number"
          min="1"
          step="any"
          :value="found.get(keyOf(zoneIndex, itemIndex))"
          :aria-label="`How many ${item.name}`"
          @input="found.set(keyOf(zoneIndex, itemIndex), Math.max(Number(($event.target as HTMLInputElement).value) || 1, 0.001))"
        />
      </div>
    </div>

    <footer class="foot">
      <button type="button" class="btn primary" :disabled="count === 0 || busy" data-add-found @click="addFound">
        Add {{ count || '' }} found item{{ count === 1 ? '' : 's' }} to my supplies
      </button>
      <span v-if="saved !== null" class="saved" data-found-saved>Added {{ saved }} item{{ saved === 1 ? '' : 's' }} to your supplies.</span>
      <span v-else class="hint">Tick what you find as you go.</span>
    </footer>
    <p v-if="problem" class="notice bad problem" role="alert">{{ problem }}</p>
    <p v-if="block.sources.length" class="sources">Sources: {{ block.sources.join('; ') }}</p>
  </section>
</template>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--line); background: var(--panel-2); }
.title { font-weight: 650; }
.origin-note { margin: 12px 16px 0; font-size: var(--text-s); color: var(--warn); }
.hazards { margin: 12px 16px 0; padding: 9px 12px 9px 30px; border-radius: var(--radius-s); background: var(--bad-bg); color: var(--bad); font-size: var(--text-s); line-height: 1.45; }
.zone { padding: 4px 16px 8px; }
h3 { font-size: var(--text-m); margin: 14px 0 2px; font-weight: 650; }
.where { font-size: var(--text-xs); color: var(--muted); margin-bottom: 4px; }
.item { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; border-top: 1px solid var(--line); }
.item > input[type='checkbox'] { margin-top: 4px; width: 16px; height: 16px; flex: none; accent-color: var(--accent); }
.item-body { flex: 1; min-width: 0; }
.item-name { font-weight: 600; margin-right: 6px; }
.chip.critical { background: var(--bad-bg); color: var(--bad); }
.chip.important { background: var(--warn-bg); color: var(--warn); }
.use, .detail { font-size: var(--text-s); line-height: 1.45; margin-top: 3px; }
.detail { color: var(--muted); }
.detail.danger { color: var(--bad); }
.qty { width: 76px; flex: none; min-height: 30px; padding: 4px 8px; }
.foot { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 12px 16px; border-top: 1px solid var(--line); }
.hint, .sources { font-size: var(--text-xs); color: var(--muted); }
.saved { font-size: var(--text-s); color: var(--ok); }
.sources { padding: 0 16px 12px; }
.problem { margin: 0 16px 14px; }
</style>
