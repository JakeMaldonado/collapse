<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SuppliesBlock, SupplyLine } from '../../../shared/blocks/types'

const STATUS_LABEL: Record<SupplyLine['status'], string> = { missing: 'Missing', partial: 'Not enough', substitute: 'Have a substitute', have: 'Have' }
const PRIORITY_LABEL: Record<SupplyLine['priority'], string> = { critical: 'Critical', important: 'Important', useful: 'Useful' }

const props = defineProps<{ block: SuppliesBlock }>()
const showCovered = ref(false)

/** What is still to get: missing, short, or only covered by a stand-in. */
const toGet = computed(() => props.block.lines.filter((line) => line.status !== 'have'))
const covered = computed(() => props.block.lines.filter((line) => line.status === 'have'))
const amount = (quantity: number | null, unit: string): string => (quantity === null ? '' : `${quantity}${unit ? ` ${unit}` : ''}`)
</script>

<template>
  <section class="supplies card flush" data-block="supplies">
    <header class="head">
      <span class="title">{{ block.title || 'Supplies' }}</span>
      <span class="count" data-supplies-count>{{ toGet.length }} to get · {{ covered.length }} already have</span>
    </header>
    <p v-if="toGet.length === 0" class="all-set" data-supplies-all-set>Your supplies already cover everything on this list.</p>
    <table v-else>
      <thead>
        <tr><th>Item</th><th>Need</th><th>Have</th><th>Still to get</th></tr>
      </thead>
      <tbody>
        <tr v-for="(line, index) in toGet" :key="index" :data-supply="line.name" :data-status="line.status">
          <td>
            <span class="name">{{ line.name }}</span>
            <span class="chip" :class="line.priority">{{ PRIORITY_LABEL[line.priority] }}</span>
            <span class="chip" :class="line.status">{{ STATUS_LABEL[line.status] }}</span>
            <p v-if="line.why" class="why">{{ line.why }}</p>
            <p v-if="line.status === 'substitute'" class="why" data-substitute-have>You have {{ line.matched.join(', ') }}, which can stand in.</p>
            <p v-else-if="line.substitutes.length" class="why">Could substitute: {{ line.substitutes.join('; ') }}</p>
          </td>
          <td class="num">{{ amount(line.quantity, line.unit) || '—' }}</td>
          <td class="num">{{ line.status === 'substitute' ? 'substitute' : amount(line.haveQuantity, line.unit) || '0' }}</td>
          <td class="num missing">{{ line.status === 'substitute' ? '—' : amount(line.missingQuantity, line.unit) || 'yes' }}</td>
        </tr>
      </tbody>
    </table>
    <template v-if="covered.length">
      <div class="toggle-row">
        <button type="button" class="btn quiet small" data-toggle-covered @click="showCovered = !showCovered">
          {{ showCovered ? 'Hide' : 'Show' }} the {{ covered.length }} item{{ covered.length === 1 ? '' : 's' }} you already have
        </button>
      </div>
      <ul v-if="showCovered" class="covered">
        <li v-for="(line, index) in covered" :key="index" :data-covered="line.name">
          <span class="name">{{ line.name }}</span>
          <span class="why">from your supplies: {{ line.matched.join(', ') }}</span>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.head { display: flex; justify-content: space-between; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--line); flex-wrap: wrap; background: var(--panel-2); }
.title { font-weight: 650; }
.count { color: var(--muted); font-size: var(--text-xs); }
.all-set { padding: 14px 16px; color: var(--ok); }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); padding: 10px 16px 4px; font-weight: 600; }
th:not(:first-child), .num { text-align: right; white-space: nowrap; width: 1%; padding-left: 16px; }
td { padding: 10px 16px; border-top: 1px solid var(--line); vertical-align: top; }
.name { font-weight: 600; margin-right: 6px; }
.why { margin-top: 3px; font-size: var(--text-xs); color: var(--muted); line-height: 1.4; }
.chip { margin-right: 4px; font-size: 11px; }
.chip.critical { background: var(--bad-bg); color: var(--bad); }
.chip.important { background: var(--warn-bg); color: var(--warn); }
.chip.missing { background: var(--bad-bg); color: var(--bad); }
.chip.substitute { background: var(--ok-bg); color: var(--ok); }
.num { font-variant-numeric: tabular-nums; }
.num.missing { font-weight: 650; color: var(--bad); }
.toggle-row { padding: 6px 12px 8px; border-top: 1px solid var(--line); }
.covered { list-style: none; margin: 0; padding: 0 16px 12px; font-size: var(--text-s); }
.covered li { padding: 4px 0; }
</style>
