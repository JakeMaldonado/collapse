<script setup lang="ts">
import AppIcon from '../components/AppIcon.vue'
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from 'vue'
import type { Pin } from '../../../shared/types'
import { displayPlace, inaccessible, pinLabel } from '../../../shared/inventoryLocations'
import StockActions from '../components/StockActions.vue'
import type { Proposal } from '../../../shared/blocks/types'
import { CATEGORY_LABELS, expiryStatus, ITEM_CATEGORIES, ITEM_CONDITIONS, type InventoryItem, type ItemCategory, type ItemCondition } from '../../../shared/inventory'
import type { OwnedObject, RecipeStatus, SalvageBreakdown } from '../../../shared/salvageTypes'
import ProposalBlock from '../blocks/ProposalBlock.vue'
import RecipesBlock from '../blocks/RecipesBlock.vue'
import SalvageBlock from '../blocks/SalvageBlock.vue'

const EXPIRY_LABEL = { expired: 'Expired', soon: 'Expires within 30 days' } as const
const FLAG_TONE = { expired: 'bad', soon: 'warn' } as const
const blank = () => ({ id: null as string | null, name: '', category: 'other' as ItemCategory, quantity: 1, unit: '', condition: 'unknown' as ItemCondition, location: '', expiry: '', notes: '' })

const items = ref<InventoryItem[]>([])
const problem = ref<string | null>(null)
const form = reactive({ open: false, ...blank() })
const pasted = ref('')
const reading = ref(false)
const proposal = ref<Proposal | null>(null)
const filter = ref('')
const objects = ref<{ object: OwnedObject; breakdown: SalvageBreakdown | null }[]>([])
const recipes = ref<RecipeStatus[]>([])
const objectName = ref('')
const objectNotice = ref<string | null>(null)
const openObject = ref<string | null>(null)
const showRecipes = ref(false)

const today = ref(new Date())
const pins = ref<Pin[]>([])
const inventoryError = ref('')
const objectsError = ref('')
const pinError = ref('')
const loading = ref(true)
const saving = ref(false)
const place = ref('')
const places = computed(() => [...new Set(items.value.map(item => item.location))].filter(Boolean).sort())
const placeName = (location:string) => displayPlace(location, pins.value) || 'No place'
const refreshDate = () => { today.value = new Date() }
const flagOf = (item: InventoryItem): 'expired' | 'soon' | null => {
  const status = expiryStatus(item.expiry, today.value)
  return status === 'expired' || status === 'soon' ? status : null
}
const flagged = computed(() => items.value.filter((item) => flagOf(item)).length)
const groups = computed(() => {
  const text = filter.value.trim().toLowerCase()
  const shown = items.value.filter(item => !place.value || item.location === place.value).filter((item) => text === '' || `${item.name} ${item.location} ${item.notes}`.toLowerCase().includes(text))
  return ITEM_CATEGORIES.map((category) => ({ category, label: CATEGORY_LABELS[category], items: shown.filter((item) => item.category === category).sort((a, b) => a.name.localeCompare(b.name)) })).filter((group) => group.items.length > 0)
})

async function loadExtras(): Promise<void> {
  try {
    const [owned, makeable] = await Promise.all([window.lbc.listObjects(), window.lbc.listRecipes()])
    objects.value = owned
    recipes.value = makeable
    objectsError.value = ''
  } catch {
    objectsError.value = 'Object or parts data unavailable. Check your inventory and try again.'
    objects.value = []
    recipes.value = []
  }
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const lots = await window.lbc.listInventory()
    if (new Set(lots.map(item => item.id)).size !== lots.length || lots.some(item => !item.id))
      throw new Error('Ambiguous supply records.')
    items.value = lots
    inventoryError.value = ''
  } catch {
    inventoryError.value = 'Supplies unavailable. Check the inventory file and folder permissions. Saved plans remain separate.'
    loading.value = false
    return
  }
  try {
    pins.value = await window.lbc.listPins()
    pinError.value = ''
  } catch {
    pins.value = []
    pinError.value = 'Map pins unavailable. Check stored locations.'
  }
  await loadExtras()
  loading.value = false
}

/** Adds a whole object. If the catalogue knows what it is, its breakdown is shown straight away. */
async function addObject(): Promise<void> {
  const name = objectName.value.trim()
  if (name === '') return
  let known
  try {
    known = await window.lbc.previewObject(name)
  } catch {
    problem.value = 'Object catalogue unavailable. Try reopening Supplies.'
    return
  }
  if (!(await apply([{ op: 'add_object', name }]))) return
  objectName.value = ''
  objectNotice.value = known ? null : `The catalogue has no breakdown for “${name}”. Ask on the Ask screen what can be got out of it; the assistant will draft one for you to accept.`
  await load()
  openObject.value = objects.value.at(-1)?.object.id ?? null
}

async function removeObject(id: string): Promise<void> {
  if (window.confirm('Remove this object and its list of parts?') && await apply([{ op: 'remove_object', id }])) await load()
}

function edit(item: InventoryItem | null): void {
  Object.assign(form, item ? { ...item } : blank(), { open: true })
  void nextTick(() => document.querySelector<HTMLInputElement>('[data-item-name]')?.focus())
}

async function apply(changes: unknown[]): Promise<boolean> {
  if (saving.value || inventoryError.value || loading.value) return false
  saving.value = true
  try {
    const result = await window.lbc.applyInventory(changes)
    if (!result.ok) {
      problem.value = result.reason
      return false
    }
    problem.value = null
    items.value = result.value
    if (!places.value.includes(place.value)) place.value = ''
    await loadExtras()
    return true
  } catch {
    problem.value = 'Could not verify the change. Reopen Supplies before retrying.'
    return false
  } finally {
    saving.value = false
  }
}

async function save(): Promise<void> {
  const { id, open: _open, ...item } = form
  if (await apply([id ? { op: 'update', id, item } : { op: 'add', item }])) form.open = false
}

async function remove(): Promise<void> {
  if (form.id && window.confirm('Remove this lot from your inventory?') && (await apply([{ op: 'remove', id: form.id }]))) form.open = false
}

/** Has the model read a pasted list. What comes back is only a suggestion, shown for confirmation. */
async function readList(): Promise<void> {
  reading.value = true
  problem.value = null
  proposal.value = null
  try {
    const result = await window.lbc.parseSupplyList(pasted.value)
    if (result.ok) proposal.value = result.value
    else problem.value = result.reason
  } catch {
    problem.value = 'Could not read this list. Add each item manually.'
  } finally {
    reading.value = false
  }
}

async function onResolved(resolved: Proposal): Promise<void> {
  if (resolved.status === 'accepted') pasted.value = ''
  await load()
}

onMounted(() => {
  window.addEventListener('focus', refreshDate)
  void load()
})
onUnmounted(() => window.removeEventListener('focus', refreshDate))
</script>

<template>
  <section class="page supplies-screen">
    <header class="page-header">
      <div>
        <h1>Supplies</h1>
        <p v-if="loading || inventoryError" class="lead">{{ loading ? 'Reading supplies…' : 'Inventory unavailable' }}</p>
        <p v-else class="lead" data-inventory-summary>
          {{ items.length }} item{{ items.length === 1 ? '' : 's' }}<template v-if="flagged"> · {{ flagged }} expired or expiring soon</template>. Plan totals count good and new stock. Expiry uses this Mac’s local date.
        </p>
      </div>
      <div class="actions">
        <button type="button" class="btn primary" data-add-item :disabled="!!inventoryError || saving || loading" @click="edit(null)">Add an item</button>
      </div>
    </header>
    <p v-if="problem" class="notice bad" role="alert" data-supplies-problem>{{ problem }}</p>

    <p v-if="inventoryError" role="alert" class="notice bad">{{ inventoryError }}
      <button type="button" class="btn small" @click="load">Retry</button>
    </p>
    <p v-if="objectsError || pinError" role="alert" class="notice warn">{{ objectsError }} {{ pinError }}</p>
    <div v-if="!inventoryError && !loading" class="layout">
      <div class="stack">
        <StockActions v-if="items.length && !form.open" :items="items" :pins="pins" :today="today" :apply="apply" />
        <details class="card" :open="!items.length || !!proposal">
          <summary class="card-title">Paste a list · local AI</summary>
          <p class="muted">Type or paste what you have in any form. The model turns it into items for you to check before anything is saved.</p>
          <div class="stack paste">
            <textarea v-model="pasted" class="field paste-list" rows="4" placeholder="2 sleeping bags, 20 L water in the truck, about 3 kg rice, first aid kit, axe…" data-paste-list></textarea>
            <div class="row">
              <button type="button" class="btn" :disabled="reading || pasted.trim() === ''" data-read-list @click="readList">{{ reading ? 'Reading…' : 'Read the list' }}</button>
            </div>
          </div>
          <ProposalBlock v-if="proposal" :key="proposal.id" class="block" :block="{ type: 'proposal', proposal }" @resolved="onResolved" />
        </details>

        <section v-if="!objectsError" class="card" data-objects>
          <h2 class="card-title">Whole objects</h2>
          <p class="muted">A vehicle, a laptop, a generator: add it whole and see what it can be broken down into.</p>
          <form class="row object-form" @submit.prevent="addObject">
            <input v-model="objectName" class="field" placeholder="e.g. RAV4 hybrid, laptop, generator" aria-label="Name of the object" data-object-name />
            <button type="submit" class="btn" :disabled="objectName.trim() === ''" data-add-whole-object>Add object</button>
          </form>
          <p v-if="objectNotice" class="notice warn" data-object-notice>{{ objectNotice }}</p>
          <div v-for="entry in objects" :key="entry.object.id" class="object" :data-object="entry.object.name">
            <div class="row">
              <button type="button" class="object-name" data-toggle-object :aria-expanded="openObject === entry.object.id" @click="openObject = openObject === entry.object.id ? null : entry.object.id">
                {{ entry.object.name }}
                <span class="muted">{{ entry.breakdown ? `${entry.breakdown.components.filter((part) => !part.removed).length} of ${entry.breakdown.components.length} parts still in it` : 'no breakdown yet' }}</span>
              </button>
              <button type="button" class="btn quiet small danger" data-remove-object @click="removeObject(entry.object.id)">Remove</button>
            </div>
            <SalvageBlock v-if="openObject === entry.object.id && entry.breakdown" class="block" :block="{ type: 'salvage', breakdown: entry.breakdown }" :object-id="entry.object.id" @changed="load" />
          </div>
          <button v-if="recipes.length" type="button" class="btn quiet make" data-show-recipes @click="showRecipes = !showRecipes">
            {{ showRecipes ? 'Hide' : 'What can I make?' }} ({{ recipes.filter((recipe) => recipe.status !== 'missing-inputs').length }} of {{ recipes.length }} potential matches)
          </button>
          <RecipesBlock v-if="showRecipes" class="block" :block="{ type: 'recipes', recipes }" />
        </section>
      </div>

      <div class="stack">
        <form v-if="form.open" class="card item-form" data-item-form @submit.prevent="save">
          <label class="label wide">Name<input v-model="form.name" class="field" required data-item-name /></label>
          <label class="label">Category
            <select v-model="form.category" class="field" data-item-category><option v-for="category in ITEM_CATEGORIES" :key="category" :value="category">{{ CATEGORY_LABELS[category] }}</option></select>
          </label>
          <label class="label">Quantity<input v-model.number="form.quantity" class="field" type="number" min="0" step="any" required data-item-quantity /></label>
          <label class="label">Unit<input v-model="form.unit" class="field" placeholder="L, kg, cans…" data-item-unit /></label>
          <label class="label">Condition
            <select v-model="form.condition" class="field"><option v-for="condition in ITEM_CONDITIONS" :key="condition" :value="condition">{{ condition }}</option></select>
          </label>
          <label class="label">Where it is kept<input v-model="form.location" class="field" data-item-location list="lot-places" maxlength="120" />
            <datalist id="lot-places"><option v-for="pin in pins" :key="pin.id" :value="pinLabel(pin)">{{ pin.name }}</option></datalist>
          </label>
          <label class="label">Expiry date<input v-model="form.expiry" class="field" type="date" data-item-expiry /></label>
          <label class="label wide">Notes<textarea v-model="form.notes" class="field" rows="3" maxlength="1000"></textarea></label>
          <div class="row wide">
            <button type="submit" class="btn primary" data-item-save>{{ form.id ? 'Save' : 'Add' }}</button>
            <button type="button" class="btn" @click="form.open = false">Cancel</button>
            <button v-if="form.id" type="button" class="btn danger end" data-item-remove @click="remove">Remove</button>
          </div>
        </form>

        <label v-if="places.length" class="label">Storage location
          <select v-model="place" class="field" data-place-filter>
            <option value="">All locations</option>
            <option v-for="label in places" :key="label" :value="label">{{ placeName(label) }}{{ inaccessible(label) ? ' · unavailable' : '' }}{{ label.includes('[') ? ' · ' + label.slice(-6,-1) : '' }}</option>
          </select>
        </label>
        <input v-if="items.length > 6" v-model="filter" class="field" type="search" placeholder="Filter your supplies" aria-label="Filter your supplies" />
        <div v-if="items.length === 0" class="empty">
        <AppIcon name="supplies" :size="32"/>
          <strong>Nothing recorded yet</strong>
          Add items one at a time, or paste a list.
        </div>

        <div v-for="group in groups" :key="group.category" class="card flush" :data-category="group.category">
          <div class="group-head"><span class="group-name">{{ group.label }}</span><span class="muted">{{ group.items.length }}</span></div>
          <button v-for="item in group.items" :key="item.id" type="button" class="item" :disabled="saving" :data-item="item.name" :data-flag="flagOf(item) ?? ''" @click="edit(item)">
            <span class="item-main">
              <span class="item-name">{{ item.name }}</span>
              <span class="muted">{{ [item.condition !== 'unknown' ? item.condition : '', item.location ? placeName(item.location) : '', inaccessible(item.location) ? 'Unavailable' : '', item.notes].filter(Boolean).join(' · ') }}</span>
            </span>
            <span v-if="flagOf(item)" class="chip" :class="FLAG_TONE[flagOf(item)!]" data-expiry-flag>{{ EXPIRY_LABEL[flagOf(item)!] }} ({{ item.expiry }})</span>
            <span v-else-if="item.expiry" class="muted expiry">expires {{ item.expiry }}</span>
            <span class="quantity">{{ item.quantity }}{{ item.unit ? ` ${item.unit}` : '' }}</span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
summary { cursor:pointer; }
.item-main { overflow-wrap:anywhere; }
.label .field { margin-top:4px; }

.layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); gap: 20px; align-items: start; }
@media (max-width: 900px) { .layout { grid-template-columns: minmax(0, 1fr); } }
.card-title { margin: 0 0 10px; }
.paste { margin-top: 12px; }
.paste-list { resize: vertical; }
.block { margin-top: 12px; }
.object-form { margin: 12px 0; }
.object-form .field { flex: 1; min-width: 0; width: auto; }
.object { border-top: 1px solid var(--line); padding: 10px 0; }
.object-name { flex: 1; min-width: 0; text-align: left; border: 0; background: none; color: var(--text); font: inherit; font-weight: 650; cursor: pointer; display: flex; flex-direction: column; gap: 2px; padding: 2px 0; }
.object-name .muted { font-weight: 400; font-size: var(--text-xs); }
.make { margin-top: 10px; }
.notice.warn { margin-top: 8px; }
.item-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 14px; }
.item-form .wide { grid-column: 1 / -1; }
.item-form .field { display: block; margin-top: 0; }
.end { margin-left: auto; }
.group-head { display: flex; justify-content: space-between; padding: 12px 18px; border-bottom: 1px solid var(--line); background: var(--panel-2); }
.group-name { font-weight: 650; }
.item { display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; border: 0; border-bottom: 1px solid var(--line); background: none; padding: 10px 18px; cursor: pointer; color: var(--text); font: inherit; }
.item:last-child { border-bottom: 0; }
.item:enabled:hover { background: var(--hover); }
.item-main { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.item-name { font-weight: 600; }
.item-main .muted, .expiry { font-size: var(--text-xs); }
.quantity { font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
</style>
