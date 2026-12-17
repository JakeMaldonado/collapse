<script setup lang="ts">
import { computed } from 'vue'
import type { Block, PendingBlock } from '../../../shared/blocks/types'
import ImageBlock from './ImageBlock.vue'
import MapBlock from './MapBlock.vue'
import ProposalBlock from './ProposalBlock.vue'
import RecipesBlock from './RecipesBlock.vue'
import SalvageBlock from './SalvageBlock.vue'
import SearchPlanBlock from './SearchPlanBlock.vue'
import SuppliesBlock from './SuppliesBlock.vue'
import SourcesBlock from './SourcesBlock.vue'
import StepsBlock from './StepsBlock.vue'
import TextBlock from './TextBlock.vue'
import WarningBlock from './WarningBlock.vue'

const PENDING_LABEL: Record<PendingBlock['kind'], string> = { steps: 'Writing the steps…', warning: 'Writing a warning…', image: 'Choosing a picture…', map: 'Drawing the map…', supplies: 'Checking the list against your supplies…', search_plan: 'Writing the search plan…', salvage: 'Working out what it can be broken down into…' }

const props = defineProps<{ blocks: readonly (Block | PendingBlock)[]; refs: readonly number[] }>()
const emit = defineEmits<{ cite: [ref: number] }>()
const knownRefs = computed(() => new Set(props.refs))
</script>

<template>
  <div class="blocks">
    <template v-for="(block, index) in blocks" :key="index">
      <TextBlock v-if="block.type === 'text'" :block="block" :known-refs="knownRefs" @cite="emit('cite', $event)" />
      <StepsBlock v-else-if="block.type === 'steps'" :block="block" :known-refs="knownRefs" @cite="emit('cite', $event)" />
      <WarningBlock v-else-if="block.type === 'warning'" :block="block" />
      <ImageBlock v-else-if="block.type === 'image'" :block="block" @cite="emit('cite', $event)" />
      <MapBlock v-else-if="block.type === 'map'" :block="block" />
      <SuppliesBlock v-else-if="block.type === 'supplies'" :block="block" />
      <ProposalBlock v-else-if="block.type === 'proposal'" :block="block" />
      <SearchPlanBlock v-else-if="block.type === 'search_plan'" :block="block" />
      <SalvageBlock v-else-if="block.type === 'salvage'" :block="block" />
      <RecipesBlock v-else-if="block.type === 'recipes'" :block="block" />
      <SourcesBlock v-else-if="block.type === 'sources'" :block="block" @cite="emit('cite', $event)" />
      <p v-else class="pending" data-block="pending">{{ PENDING_LABEL[block.kind] }}</p>
    </template>
  </div>
</template>

<style scoped>
.blocks { display: flex; flex-direction: column; gap: 14px; }
.pending { color: var(--muted); font-style: italic; padding: 10px 14px; border: 1px dashed var(--line-strong); border-radius: var(--radius); background: var(--panel-2); }
</style>
