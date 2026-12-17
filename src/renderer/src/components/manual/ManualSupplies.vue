<script setup lang="ts">
import { nextTick, ref } from 'vue'
import type { InventoryItem } from '../../../../shared/inventory'
import type { Plan } from '../../../../shared/plan'
import type { Requirement } from '../../../../shared/manualPlan'
import { field, replace } from './draft'
import AppIcon from '../AppIcon.vue'

const props = defineProps<{ rows: readonly Requirement[]; plan: Plan | null; stock: readonly InventoryItem[] }>()
const emit = defineEmits<{ change: [rows: readonly Requirement[]] }>()
const container = ref<HTMLElement>()
function update(index: number, patch: Partial<Requirement>) {
  emit('change', replace(props.rows, index, patch))
}
function named(item: Requirement) {
  const prev = item.original === undefined ? null : props.plan?.supplies[item.original]
  return Boolean(prev?.why || prev?.substitutes.length)
}
async function add(unit = '', name = '') {
  emit('change', [...props.rows, { name, quantity: null, unit, priority: 'important' }])
  await nextTick()
  const selector = name ? '[data-manual-quantity]' : '[data-manual-stock-name]'
  container.value?.querySelectorAll<HTMLInputElement>(selector)[props.rows.length - 1]?.focus()
}
function pick(ev: Event) {
  const select = ev.target as HTMLSelectElement
  const item = props.stock.find(row => row.id === select.value)
  if (item) void add(item.unit, item.name)
  select.value = ''
}
</script>

<template>
  <section ref="container">
    <h3><AppIcon name="supplies" />Supplies needed</h3>
    <p class="muted">Use the unit on the item. Leave the amount blank if it still needs checking.</p>
    <div v-for="(item, i) in rows" :key="i" class="supply-row">
      <label>Item
        <input class="field" data-manual-stock-name :value="item.name" required maxlength="120" :readonly="named(item)"
          placeholder="Item name" @input="update(i, { name: field($event) })" />
      </label>
      <label>Amount
        <input class="field" data-manual-quantity :value="item.quantity ?? ''" type="number" step="any" min="0" max="1000000"
          placeholder="?" @input="update(i, { quantity: field($event) === '' ? null : Number(field($event)) })" />
      </label>
      <label>Unit
        <input class="field" :value="item.unit" maxlength="30" placeholder="e.g. L" @input="update(i, { unit: field($event) })" />
      </label>
      <label>Priority
        <select class="field" :value="item.priority" @change="update(i, { priority: field($event) as Requirement['priority'] })">
          <option value="critical">Critical</option><option value="important">Important</option><option value="useful">Useful</option>
        </select>
      </label>
      <button type="button" class="btn quiet danger" :aria-label="'Remove supply ' + (i + 1)" @click="emit('change', rows.filter((_, j) => j !== i))"><AppIcon name="trash" /></button>
    </div>
    <p v-if="rows.some(named)" class="muted">Items with notes or alternatives keep their names. Add a new item to replace one.</p>
    <div v-if="rows.length < 80" class="actions">
      <button class="btn" type="button" data-manual-add-stock @click="add()"><AppIcon name="plus" :size="15"/>Add item</button>
      <select v-if="stock.length" class="field" aria-label="Add from Supplies" data-manual-from-stock @change="pick">
        <option value="">Add from Supplies…</option>
        <option v-for="item in stock" :key="item.id" :value="item.id">{{ item.name }} {{ item.unit ? '(' + item.unit + ')' : '' }} {{ item.location }}</option>
      </select>
    </div>
  </section>
</template>

<style scoped>
.supply-row {display:grid; grid-template-columns:minmax(130px,1fr) 90px 84px 130px 48px; align-items:end; gap:8px; margin-bottom:12px}
.actions{display:flex;gap:12px;flex-wrap:wrap}
.actions .field{flex:1;min-width:175px}
@media(max-width:710px){
 .supply-row {grid-template-columns:1fr 1fr 44px}
 .supply-row label:first-child {grid-column:span 2}
 .supply-row label:nth-child(2){grid-row:2}
 .supply-row label:nth-child(3){grid-row:2}
 .supply-row label:nth-child(4){grid-row:3;grid-column:span 2}
 .supply-row button{grid-row:1;grid-column:3}
}
</style>
