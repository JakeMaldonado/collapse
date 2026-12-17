<script setup lang="ts">
import AppIcon from '../components/AppIcon.vue'
import { computed, onMounted, ref } from 'vue'
import { CAPACITIES, CAPACITY_LABELS, capacityLabel, needsCapacityCheck, summarisePeople, type Capacity, type Person } from '../../../shared/people'

const CAPACITY_TONE: Record<Capacity, string> = { full: 'ok', light: 'warn', care: 'bad' }

const people = ref<Person[]>([])
const problem = ref<string | null>(null)
/** Id of the person being edited, "new" for a new one, or null when the form is closed. */
const editing = ref<string | null>(null)
const form = ref({ name: '', age: '', role: '', skills: '', conditions: '', needs: '', capacity: '' as Capacity|'', notes: '' })

const unavailable=ref(false)
const load = async (): Promise<void> => {
  try { people.value=await window.lbc.listPeople() }
  catch { unavailable.value=true; problem.value='People unavailable. Check your data folder before editing.' }
}
onMounted(load)
const summary = computed(() => summarisePeople(people.value))

/** Lists are typed one entry per line or separated by commas. */
const toList = (text: string): string[] => [...new Set(text.split(/[\n,;]+/).map((entry) => entry.trim()).filter(Boolean))]

function open(person: Person | null): void {
  editing.value = person?.id ?? 'new'
  problem.value = null
  form.value = {
    name: person?.name ?? '',
    age: person?.age === null || person?.age === undefined ? '' : String(person.age),
    role: person?.role ?? '',
    skills: person?.skills.join(', ') ?? '',
    conditions: person?.conditions.join(', ') ?? '',
    needs: person?.needs.join(', ') ?? '',
    capacity: person && !needsCapacityCheck(person)?person.capacity:'',
    notes: person?.notes ?? '',
  }
}

async function apply(changes: unknown[]): Promise<boolean> {
  const result = await window.lbc.applyPeople(changes)
  if (!result.ok) {
    problem.value = result.reason
    return false
  }
  problem.value = null
  people.value = result.value
  return true
}

async function save(): Promise<void> {
  // A number field hands back a number once typed in, and text when empty.
  const typed = String(form.value.age).trim()
  const age = typed === '' ? null : Number(typed)
  if(!form.value.capacity || (age!==null&&age<18&&form.value.capacity==='full')){
    problem.value='Review capacity. For a minor, choose a limited role or care with a caregiver.'
    return
  }
  const person = { name: form.value.name, age, role: form.value.role, skills: toList(form.value.skills), conditions: toList(form.value.conditions), needs: toList(form.value.needs), capacity: form.value.capacity, notes: form.value.notes }
  if (await apply([editing.value === 'new' ? { op: 'add', person } : { op: 'update', id: editing.value, person }])) editing.value = null
}

async function remove(person: Person): Promise<void> {
  if(!window.confirm('Remove this person? The change can sync to paired Macs.'))return
  if (await apply([{ op: 'remove', id: person.id }]) && editing.value === person.id) editing.value = null
}
</script>

<template>
  <section class="page people-screen" data-people>
    <header class="page-header">
      <div>
        <h1>People</h1>
        <p class="lead">Who is in the group, what they can do and what they need. Confirm participation and assignments in each plan.</p>
      </div>
      <div class="actions">
        <button type="button" class="btn primary" data-add-person :disabled="unavailable" @click="open(null)">Add a person</button>
      </div>
    </header>
    <p v-if="problem" class="notice bad" role="alert">{{ problem }}</p>

    <form v-if="editing" class="card form" data-person-form @submit.prevent="save">
      <label class="label">Name<input v-model="form.name" class="field" required maxlength="80" data-person-name /></label>
      <label class="label">Age<input v-model="form.age" class="field" type="number" min="0" max="120" data-person-age /></label>
      <label class="label">Role<input v-model="form.role" class="field" maxlength="80" placeholder="e.g. partner, neighbour, nurse" data-person-role /></label>
      <label class="label wide">Skills<input v-model="form.skills" class="field" placeholder="e.g. first aid, hunting, engine repair (separate with commas)" data-person-skills /></label>
      <label class="label wide">Health conditions<input v-model="form.conditions" class="field" placeholder="e.g. asthma, sprained ankle, pregnant, allergy to penicillin" data-person-conditions /></label>
      <label class="label wide">Depends on<input v-model="form.needs" class="field" placeholder="e.g. insulin, glasses, inhaler, gluten-free food" data-person-needs /></label>
      <label class="label">Work they can do
        <select v-model="form.capacity" class="field" data-person-capacity required>
          <option value="" disabled>Confirm capacity</option>
          <option v-for="capacity in CAPACITIES" :disabled="capacity==='full' && String(form.age)!=='' && Number(form.age)<18" :key="capacity" :value="capacity">{{ CAPACITY_LABELS[capacity] }}</option>
        </select>
      </label>
      <label class="label wide">Notes<input v-model="form.notes" class="field" maxlength="2000" data-person-notes /></label>
      <div class="row wide">
        <button type="submit" class="btn primary" :disabled="form.name.trim() === ''" data-person-save>Save</button>
        <button type="button" class="btn" @click="editing = null">Cancel</button>
      </div>
    </form>

    <div v-if="people.length" class="card summary" data-people-summary>
      <div class="stat"><span class="stat-value">{{ summary.total }}</span><span class="stat-label">{{ summary.total === 1 ? 'person' : 'people' }}</span></div>
      <div class="stat"><span class="stat-value">{{ summary.byCapacity.full }}</span><span class="stat-label">able for any work</span></div>
      <div class="stat"><span class="stat-value">{{ summary.byCapacity.light }}</span><span class="stat-label">light duties</span></div>
      <div class="stat"><span class="stat-value">{{ summary.byCapacity.care }}</span><span class="stat-label">need care</span></div>
      <div v-if="summary.children" class="stat"><span class="stat-value">{{ summary.children }}</span><span class="stat-label">under 14</span></div>
    </div>
    <div v-else-if="!unavailable" class="empty">
        <AppIcon name="people" :size="32"/>
      <strong>Nobody is recorded yet</strong>
      Add yourself first. The assistant then sizes plans and supplies for the people you list.
    </div>

    <div v-if="people.length" class="grid people">
      <article v-for="person in people" :key="person.id" class="card person" :data-person="person.name">
        <div class="person-head">
          <span class="name">{{ person.name }}</span>
          <span v-if="person.age !== null" class="muted">{{ person.age }}</span>
          <span v-if="person.role" class="muted">{{ person.role }}</span>
          <span class="chip" :class="needsCapacityCheck(person)?'warn':CAPACITY_TONE[person.capacity]"  data-capacity>{{ capacityLabel(person) }}</span>
        </div>
        <p v-if="person.skills.length" class="line"><strong>Skills:</strong> {{ person.skills.join(', ') }}</p>
        <p v-if="person.conditions.length" class="line conditions" data-conditions><strong>Conditions:</strong> {{ person.conditions.join(', ') }}</p>
        <p v-if="person.needs.length" class="line"><strong>Depends on:</strong> {{ person.needs.join(', ') }}</p>
        <p v-if="person.notes" class="line muted">{{ person.notes }}</p>
        <div class="row actions-row">
          <button type="button" class="btn small" data-edit-person @click="open(person)">Edit</button>
          <button type="button" class="btn small quiet danger" data-remove-person @click="remove(person)">Remove</button>
        </div>
      </article>
    </div>

    <div v-if="summary.skills.length || summary.needs.length" class="grid index">
      <div v-if="summary.skills.length" class="card" data-skill-index>
        <h2 class="card-title">Skills in the group</h2>
        <ul><li v-for="entry in summary.skills" :key="entry.skill" :data-skill="entry.skill"><strong>{{ entry.skill }}</strong> — {{ entry.who.join(', ') }}</li></ul>
      </div>
      <div v-if="summary.needs.length" class="card" data-need-index>
        <h2 class="card-title">What the group depends on</h2>
        <ul><li v-for="entry in summary.needs" :key="entry.need" :data-need="entry.need"><strong>{{ entry.need }}</strong> — {{ entry.who.join(', ') }}</li></ul>
      </div>
    </div>
  </section>
</template>

<style scoped>
.form { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 14px; margin-bottom: 14px; }
.form .label { margin-bottom: 0; }
.form .field { display: block; margin-top: 6px; }
.form .wide { grid-column: 1 / -1; }
@media (max-width: 900px) { .form { grid-template-columns: minmax(0, 1fr); } }
.summary { display: flex; flex-wrap: wrap; gap: 28px; padding: 14px 20px; margin-bottom: 14px; }
.stat { display: flex; flex-direction: column; }
.stat-value { font-size: var(--text-2xl); font-weight: 650; line-height: 1.2; }
.stat-label { font-size: var(--text-xs); color: var(--muted); }
.people { grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); }
.person { padding: 14px 16px; }
.person-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.name { font-weight: 650; font-size: var(--text-l); margin-right: auto; }
.person-head .muted { font-size: var(--text-s); }
.line { margin-top: 6px; font-size: var(--text-s); overflow-wrap: anywhere; }
.actions-row { margin-top: 12px; }
.index { margin-top: 14px; }
.card-title { margin: 0 0 8px; }
.index ul { margin: 0; padding: 0; list-style: none; font-size: var(--text-s); }
.index li { padding: 6px 0; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
.index li:first-child { border-top: 0; }
</style>
