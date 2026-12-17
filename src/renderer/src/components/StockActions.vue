<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ITEM_CONDITIONS, type InventoryItem, type ItemCondition } from '../../../shared/inventory'
import { unavailableReason } from '../../../shared/inventoryAllocation'
import { displayPlace, inaccessible, pinLabel } from '../../../shared/inventoryLocations'
import { adjustStock, duration, type StockAction } from '../../../shared/inventoryOperations'
import type { Pin } from '../../../shared/types'

const props = defineProps<{
  items: readonly InventoryItem[]
  pins: readonly Pin[]
  today: Date
  apply: (changes: unknown[]) => Promise<boolean>
}>()
const actions = { use: 'Use', move: 'Transfer', check: 'Inspect', access: 'Access' }
const mode = ref<keyof typeof actions>('use')
const id = ref('')
const input = ref<number | ''>('')
const daily = ref<number | ''>('')
const destination = ref('')
const condition = ref<ItemCondition>('good')
const message = ref('')
const problem = ref('')
const busy = ref(false)
const lot = computed(() => props.items.find(item => item.id === id.value))
const reason = computed(() => lot.value ? unavailableReason(lot.value, props.today) : '')
const days = computed(() => lot.value && daily.value !== '' ? duration(lot.value, daily.value, props.today) : null)
const label = (item: InventoryItem) => [
  item.name, displayPlace(item.location, props.pins) || 'No place', item.quantity + ' ' + item.unit, item.id.slice(-5),
].join(' · ')
const submitLabel = computed(() => {
  if (mode.value !== 'access') return { use:'Record use', move:'Move stock', check:'Save inspection' }[mode.value]
  return inaccessible(lot.value?.location ?? '') ? 'Mark accessible' : 'Mark unavailable'
})

watch(() => props.items, items => {
  if (!items.some(item => item.id === id.value)) id.value = items[0]?.id ?? ''
}, { immediate:true })
watch(id, () => { daily.value = ''; mode.value = 'use' })
watch([id, mode], () => {
  input.value = ''
  destination.value = ''
  condition.value = lot.value?.condition ?? 'unknown'
  message.value = ''
  problem.value = ''
}, { immediate: true })

function change(): StockAction {
  switch (mode.value) {
    case 'move': return { kind:'move', quantity:Number(input.value), destination:destination.value }
    case 'use': return { kind:'use', quantity:Number(input.value) }
    case 'check': return { kind:'check', condition:condition.value }
    case 'access': return { kind:'access' }
  }
}

const preview = computed(() => {
  if (!lot.value) return { error:'Choose an item.' }
  try {
    return { edits:adjustStock(lot.value, change(), props.today) }
  } catch (error) {
    return { error:error instanceof Error ? error.message : 'Check the amount and destination.' }
  }
})

async function submit() {
  const item = lot.value
  const edits = preview.value.edits
  if (busy.value || !item || !edits) return
  busy.value = true
  problem.value = ''
  message.value = ''
  try {
    if (!await props.apply(edits)) {
      problem.value = 'Could not record this change. Check the message above.'
      return
    }
    input.value = ''
    destination.value = ''
    message.value = item.name + ' updated on this Mac.'
  } catch {
    problem.value = 'Check the saved quantity before trying again.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="card operations" data-stock-actions>
    <div class="heading">
      <h2 class="card-title">Track a supply</h2>
      <span class="chip">{{ items.length }} lot{{ items.length === 1 ? '' : 's' }}</span>
    </div>
    <label class="label">Item and location
      <select v-model="id" class="field" :disabled="busy" data-stock-lot>
        <option v-for="item in items" :key="item.id" :value="item.id">{{ label(item) }}</option>
      </select>
    </label>
    <template v-if="lot">
      <div class="numbers">
        <div><span>Recorded</span><strong>{{ lot.quantity }} {{ lot.unit }}</strong></div>
        <div><span>Condition</span><strong>{{ lot.condition }}</strong></div>
      </div>
      <p v-if="reason" class="notice warn">Excluded from plan totals · {{ reason }}.</p>
      <div v-if="lot.category !== 'medical'" class="forecast">
        <label class="label">Group use per day {{ lot.unit ? '(' + lot.unit + ')' : '' }}
          <input v-model.number="daily" type="number" class="field" min="0" step="any" placeholder="Enter rate" :disabled="!lot.unit || busy" data-rate>
        </label>
        <output data-duration>
          <strong>{{ days === null ? 'Unknown' : days + ' full day' + (days === 1 ? '' : 's') }}</strong>
          <span v-if="days !== null">{{ lot.quantity }} ÷ {{ daily }} per day</span>
          <span v-else>{{ lot.unit ? 'Use an explicit rate and checked stock.' : 'Add a unit to estimate.' }}</span>
        </output>
      </div>
      <p v-if="days !== null" class="muted">This lot only. Rate resets when you leave. Check expiry{{ lot.expiry ? ' (' + lot.expiry + ')' : '' }} before use.</p>
      <form data-stock-action @submit.prevent="submit">
        <div class="choice" role="group" aria-label="Stock action">
          <button v-for="(name, key) in actions" :key="key" type="button" class="btn small" :aria-pressed="mode === key"
            :disabled="busy" :data-action="key" @click="mode = key">{{ name }}</button>
        </div>
        <label v-if="mode==='check'" class="label">Condition after inspection
          <select v-model="condition" class="field" :disabled="busy">
            <option v-for="choice in ITEM_CONDITIONS" :key="choice" :value="choice">{{ choice }}</option>
          </select>
        </label>
        <p v-else-if="mode==='access'" class="muted">Only this lot changes. Unavailable stock stays recorded and is excluded from plan totals.</p>
        <template v-else>
          <label class="label">{{ mode==='use' ? 'Amount used' : 'Amount to move' }} {{ lot.unit ? '(' + lot.unit + ')' : '' }}
            <input v-model.number="input" type="number" class="field" min="0" :max="lot.quantity" step="any" :disabled="busy" required data-amount>
          </label>
          <label v-if="mode==='move'" class="label">Destination
            <input v-model="destination" class="field" placeholder="Bag, truck, cabin…" list="stock-places" required maxlength="120" :disabled="busy" data-destination>
            <datalist id="stock-places"><option v-for="pin in pins" :key="pin.id" :value="pinLabel(pin)">{{ pin.name }}</option></datalist>
          </label>
        </template>
        <p v-if="preview.error && (input !== '' || mode==='access' || mode==='check')" class="notice warn">{{ preview.error }}</p>
        <div class="commit">
          <span v-if="preview.edits && (mode==='move' || mode==='use')" data-balance>Left here · {{ preview.edits[0]?.item.quantity ?? 0 }} {{ lot.unit }}</span>
          <button type="submit" class="btn primary" :disabled="busy || !preview.edits" data-apply-stock>{{ submitLabel }}</button>
        </div>
        <p v-if="message" role="status" class="muted">{{ message }}</p>
        <p v-if="problem" role="alert" class="notice bad">{{ problem }}</p>
      </form>
    </template>
  </section>
</template>

<style scoped>
.operations, form { display:grid; gap:12px; grid-template-columns:minmax(0,1fr); }
.heading,.commit,.choice { display:flex; flex-wrap:wrap; gap:6px; align-items:center; justify-content:space-between; }
.card-title,.label { margin:0; }
.field { display:block; margin-top:4px; max-width:100%; }
.numbers,.forecast { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; align-items:center; }
.numbers { padding:12px; border-radius:var(--radius-s); background:var(--panel-2); }
.numbers span,output span,.muted { font-size:var(--text-xs); color:var(--muted); }
strong { display:block; overflow-wrap:anywhere; font-size:var(--text-m); font-variant-numeric:tabular-nums; }
.choice { padding-top:12px; border-top:1px solid var(--line); }
.choice button { flex:auto; }
.choice button[aria-pressed=true] { background:var(--accent-soft); border-color:var(--accent); color:var(--accent); }
.commit { font-size:var(--text-s); }
.commit .btn { margin-left:auto; }
</style>
