<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SalvageBlock } from '../../../shared/blocks/types'
import type { SalvageComponent } from '../../../shared/salvageTypes'

const ORIGIN_LABEL = { reviewed: '', draft: 'Unreviewed draft', generated: 'Generated, unverified' } as const
const ORIGIN_NOTE = {
  reviewed: '',
  draft: 'This breakdown was drafted and has not been checked by a person against the library. Treat it as a starting point.',
  generated: 'The assistant wrote this from what it found. The catalogue has no entry for this object, and nobody has checked it.',
} as const
const DIFFICULTY_LABEL: Record<SalvageComponent['difficulty'], string> = { easy: 'Easy to remove', moderate: 'Takes some work', hard: 'Hard to remove' }

/** `objectId` is set when the object is one the person owns; parts can then be marked as taken out. */
const props = defineProps<{ block: SalvageBlock; objectId?: string }>()
const emit = defineEmits<{ changed: [] }>()
const problem = ref<string | null>(null)
const added = ref(false)
const busy = ref(false)
const breakdown = computed(() => props.block.breakdown)

/** Takes a part out of an owned object: it becomes an inventory item and is marked as removed. */
async function take(component: SalvageComponent): Promise<void> {
  if (!props.objectId) return
  busy.value = true
  const item = { name: component.name, category: component.category, quantity: component.quantity, unit: component.unit, notes: `Taken from: ${breakdown.value.object}${component.hazards ? `. Danger: ${component.hazards}` : ''}` }
  const result = await window.lbc.applyInventory([{ op: 'take_component', objectId: props.objectId, component: component.name, item }])
  busy.value = false
  if (!result.ok) return void (problem.value = result.reason)
  problem.value = null
  emit('changed')
}

/** Accepts a generated breakdown: the object is added to the person's objects together with it. */
async function addObject(): Promise<void> {
  busy.value = true
  const result = await window.lbc.applyInventory([{ op: 'add_object', name: breakdown.value.object, ...(breakdown.value.origin === 'generated' ? { breakdown: JSON.parse(JSON.stringify(breakdown.value)) } : {}) }])
  busy.value = false
  if (!result.ok) return void (problem.value = result.reason)
  problem.value = null
  added.value = true
  emit('changed')
}
</script>

<template>
  <section class="salvage card flush" data-block="salvage" :data-origin="breakdown.origin">
    <header class="head">
      <span class="title">{{ breakdown.object }}<template v-if="breakdown.className && breakdown.className.toLowerCase() !== breakdown.object.toLowerCase()">{{ ' ' }}<span class="class">({{ breakdown.className }})</span></template></span>
      <span v-if="ORIGIN_LABEL[breakdown.origin]" class="chip warn" data-origin-label>{{ ORIGIN_LABEL[breakdown.origin] }}</span>
    </header>
    <p v-if="ORIGIN_NOTE[breakdown.origin]" class="origin-note">{{ ORIGIN_NOTE[breakdown.origin] }}</p>
    <ul v-if="breakdown.hazards.length || breakdown.variantNotes.length" class="hazards">
      <li v-for="(note, index) in breakdown.variantNotes" :key="`v${index}`" data-variant-note>{{ note }}</li>
      <li v-for="(hazard, index) in breakdown.hazards" :key="index" data-salvage-hazard>{{ hazard }}</li>
    </ul>

    <div v-for="(component, index) in breakdown.components" :key="index" class="part" :class="{ removed: component.removed }" :data-part="component.name" :data-removed="component.removed">
      <div class="part-head">
        <span class="part-name">{{ component.name }}</span>
        <span class="amount">× {{ component.quantity }}{{ component.unit ? ` ${component.unit}` : '' }}</span>
        <span class="chip" :class="component.difficulty">{{ DIFFICULTY_LABEL[component.difficulty] }}</span>
        <span v-if="component.removed" class="chip">Taken out</span>
        <button v-else-if="objectId" type="button" class="btn small take" :disabled="busy" data-take-part @click="take(component)">I took this out</button>
      </div>
      <p v-if="component.material" class="material">{{ component.material }}</p>
      <ul class="uses">
        <li v-for="(use, useIndex) in component.uses" :key="useIndex">{{ use }}</li>
      </ul>
      <p v-if="component.tools.length" class="detail"><strong>Tools:</strong> {{ component.tools.join(', ') }}</p>
      <p v-if="component.hazards" class="detail danger" data-part-hazard><strong>Danger:</strong> {{ component.hazards }}</p>
    </div>

    <footer v-if="!objectId" class="foot">
      <button v-if="!added" type="button" class="btn primary" :disabled="busy" data-add-object @click="addObject">
        {{ breakdown.origin === 'generated' ? 'Accept this breakdown and add it to my objects' : 'Add this to my objects' }}
      </button>
      <span v-else class="saved" data-object-added>Added to your objects on the Supplies screen.</span>
    </footer>
    <p v-if="problem" class="notice bad problem" role="alert">{{ problem }}</p>
    <p v-if="breakdown.sources.length" class="sources">Sources: {{ breakdown.sources.join('; ') }}</p>
  </section>
</template>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--line); background: var(--panel-2); }
.title { font-weight: 650; }
.class { font-weight: 400; color: var(--muted); }
.origin-note { margin: 12px 16px 0; font-size: var(--text-s); color: var(--warn); }
.hazards { margin: 12px 16px 0; padding: 9px 12px 9px 30px; border-radius: var(--radius-s); background: var(--bad-bg); color: var(--bad); font-size: var(--text-s); line-height: 1.45; }
.part { padding: 12px 16px; border-top: 1px solid var(--line); }
.part.removed { opacity: 0.55; }
.part-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.part-name { font-weight: 600; }
.amount { color: var(--muted); font-variant-numeric: tabular-nums; font-size: var(--text-s); }
.chip.easy { background: var(--ok-bg); color: var(--ok); }
.chip.hard { background: var(--warn-bg); color: var(--warn); }
.take { margin-left: auto; }
.material, .detail { font-size: var(--text-s); color: var(--muted); margin-top: 3px; }
.detail.danger { color: var(--bad); }
.uses { margin: 4px 0 2px; padding-left: 20px; font-size: var(--text-s); line-height: 1.45; }
.foot { padding: 12px 16px; border-top: 1px solid var(--line); }
.saved { font-size: var(--text-s); color: var(--ok); }
.sources { padding: 0 16px 12px; font-size: var(--text-xs); color: var(--muted); }
.problem { margin: 0 16px 14px; }
</style>
