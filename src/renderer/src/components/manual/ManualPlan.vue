<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue'
import type { Plan } from '../../../../shared/plan'
import type { InventoryItem } from '../../../../shared/inventory'
import { distinctName, hasContext, type ChecklistRow, type ManualPlanInput, type Participant } from '../../../../shared/manualPlan'
import { templates, blank, checklistRow, readRoster, field, replace } from './draft'
import ManualSupplies from './ManualSupplies.vue'
import AppIcon from '../AppIcon.vue'

const props = defineProps<{ plan: Plan | null }>()
const emit = defineEmits<{ close: []; saved: [plan: Plan] }>()
const dialog = ref<HTMLDialogElement>()
const input = shallowRef(blank(props.plan))
const dirty = ref(false)
const loading = ref(true)
const busy = ref(false)
const problem = ref('')
const confirming = ref(false)
const people = shallowRef<readonly Participant[]>([])
const stock = shallowRef<readonly InventoryItem[]>([])
const missing = shallowRef<string[]>([])
const peopleFailed = ref(false)
const stockFailed = ref(false)
const template = ref('blank')
const phases = props.plan?.phases.map(phase => phase.title) ?? ['Checklist']
const available = computed(() => people.value.filter(p => distinctName(p.name, people.value)))
const selected = computed(() => input.value.participants.map(p => p.name))
const unassigned = computed(() => input.value.tasks.filter(task => !task.who.length).length)
const checkPeople = ref(false)
const review = ref(false)

function patch(changes: Partial<ManualPlanInput>) {
  input.value = { ...input.value, ...changes }
  dirty.value = true
  problem.value = ''
  confirming.value = false
}
function update(index: number, changes: Partial<ChecklistRow>) {
  patch({ tasks: replace(input.value.tasks, index, changes) })
}
function rosterChange(member: Participant) {
  const { participants, tasks } = input.value
  const adding = !selected.value.includes(member.name)
  patch({
    participants: adding ? [...participants, member] : participants.filter(p => p.id !== member.id),
    tasks: adding ? tasks : tasks.map(t => ({...t, who: t.who.filter(name => name !== member.name)})),
  })
  review.value = false
}
function useTemplate(choice: typeof templates[number]) {
  if (choice.id === template.value) return
  const previous = templates.find(t => t.id === template.value)!
  const edited = input.value.tasks.some((task, i) => task.title !== previous.tasks[i] || task.who.length)
  if ((edited || input.value.tasks.length !== previous.tasks.length) && !window.confirm('Replace your checklist with this starting list?')) return
  template.value = choice.id
  const title = input.value.title
  patch({ title: !title || title === previous.name ? choice.name : title, tasks: choice.tasks.map(t => checklistRow(t)) })
}
function original(row: ChecklistRow) {
  return props.plan?.phases[row.phase]?.tasks.find(t => t.id === row.id)
}
function locked(row: ChecklistRow) {
  const task = original(row)
  return !!task && hasContext(task)
}
const grouped = computed(() => phases.map((title, phase) => ({
  title, rows: input.value.tasks.map((task, index) => ({task, index})).filter(row => row.task.phase === phase),
})))
async function add(phase: number) {
  patch({tasks: [...input.value.tasks, checklistRow('', phase)]})
  await nextTick()
  dialog.value?.querySelectorAll<HTMLInputElement>('[data-manual-task="' + phase + '"]')[grouped.value[phase]!.rows.length - 1]?.focus()
}
function assign(index: number, name: string) {
  const who = input.value.tasks[index]!.who
  update(index, { who: who.includes(name) ? who.filter(n => n !== name) : [...who, name] })
  review.value = false
}
function remove(index: number) {
  if (original(input.value.tasks[index]!) && !window.confirm('Remove this saved task and its details when you save the plan?')) return
  patch({ tasks: input.value.tasks.filter((_, i) => i !== index) })
}
function cancel() {
  if (busy.value) return
  if (dirty.value) confirming.value = true
  else emit('close')
}
async function save() {
  if (busy.value || loading.value) return
  if (missing.value.length && !checkPeople.value) {
    problem.value = 'Confirm the missing people in the group section before saving.'
    return
  }
  if (props.plan && selected.value.length && !review.value) {
    problem.value = 'Confirm the current group and assignments in the group section.'
    return
  }
  if (input.value.supplies.some(item => item.quantity !== null && item.quantity <= 0)) {
    problem.value = 'Enter a positive amount or leave it blank.'
    return
  }
  busy.value = true
  try {
    const result = await window.lbc.createManualPlan(input.value)
    if (result.ok) emit('saved', result.value)
    else problem.value = result.reason
  } catch {
    problem.value = 'Could not verify the save. Keep this draft open and check your storage.'
  } finally { busy.value = false }
}
async function load() {
  const [group, items] = await Promise.allSettled([window.lbc.listPeople(), window.lbc.listInventory()])
  if (group.status === 'fulfilled') people.value = group.value.map(({ id, name }) => ({ id, name }))
  else peopleFailed.value = true
  if (items.status === 'fulfilled') stock.value = items.value
  else stockFailed.value = true
  if (props.plan) {
    const { found, missing: unavailable } = readRoster(props.plan, available.value)
    missing.value = unavailable
    input.value = {
      ...input.value, participants: found,
      tasks: input.value.tasks.map(t => ({...t, who: t.who.filter(name => !unavailable.includes(name))})),
    }
  }
  loading.value = false
}
onMounted(async () => {
  dialog.value?.showModal()
  await load()
  await nextTick()
  dialog.value?.querySelector<HTMLInputElement>('[data-manual-title]')?.focus()
})
</script>

<template>
  <dialog ref="dialog" data-manual aria-labelledby="checklist-title" @cancel.prevent="cancel">
    <form @submit.prevent="save">
      <header>
        <div><small>OFFLINE CHECKLIST</small><h1 id="checklist-title">{{ plan ? 'Edit plan' : 'New plan' }}</h1></div>
        <button type="button" class="btn quiet" @click="cancel">Cancel</button>
      </header>
      <fieldset :disabled="busy || loading || confirming">
        <section>
          <div v-if="!plan" class="templates" aria-label="Starting checklist" role="group">
            <button v-for="item in templates" :key="item.id" class="btn" type="button" :data-template="item.id"
              :aria-pressed="template === item.id" @click="useTemplate(item)"><AppIcon :name="item.icon" :size="16"/>{{ item.title }}</button>
          </div>
          <label>Plan name
            <input class="field" :value="input.title" data-manual-title required maxlength="160" placeholder="e.g. Weekend outage" @input="patch({ title: field($event) })" />
          </label>
          <div class="pair">
            <label>Meeting point<input class="field" data-manual-meeting :value="input.meeting" maxlength="285" placeholder="Place and backup" @input="patch({ meeting: field($event) })" /></label>
            <label>Contact plan<input class="field" data-manual-contact :value="input.contact" maxlength="286" placeholder="How and when to check in" @input="patch({ contact: field($event) })" /></label>
          </div>
        </section>
        <section>
          <h3><AppIcon name="people"/>Who is here?<span>{{ selected.length }} selected</span></h3>
          <p v-if="peopleFailed" class="notice warn">People unavailable. New tasks can stay unassigned.</p>
          <p v-else-if="!people.length && !loading" class="muted">Add members in People later. You can save an unassigned checklist now.</p>
          <p v-else class="muted">Select available members. Removing someone clears their assignments.</p>
          <p v-if="available.length !== people.length" class="notice warn">Duplicate names are unavailable. Give each person a distinct name in People.</p>
          <div class="choices">
            <label v-for="person in available" :key="person.id">
              <input type="checkbox" data-manual-person :checked="selected.includes(person.name)" @change="rosterChange(person)">{{ person.name }}
            </label>
          </div>
          <label v-if="missing.length" class="notice warn"><input type="checkbox" v-model="checkPeople">Remove unavailable names and assignments for {{ missing.join(', ') }} from this plan</label>
          <label v-if="plan && selected.length" class="review"><input type="checkbox" v-model="review">I checked the current group and assignments.</label>
        </section>
        <section v-for="(group, phase) in grouped" :key="phase">
          <h3><AppIcon name="plans"/>{{ group.title }}</h3>
          <div v-for="{task, index} in group.rows" :key="task.id || index" class="task-row">
            <span class="number">{{ index + 1 }}</span>
            <div class="task-name">
              <input class="field" required :data-manual-task="phase" :readonly="locked(task)" :aria-label="'Task ' + (index + 1)" maxlength="200" placeholder="What needs to happen?" :value="task.title" @input="update(index,{title: field($event)})" />
              <span class="muted" v-if="locked(task)">{{ original(task)?.done ? 'Completed' : 'Linked details' }} · Add a new task to change this wording.</span>
            </div>
            <details v-if="selected.length">
              <summary>{{ task.who.join(', ') || 'Assign' }}</summary>
              <label v-for="name in selected" :key="name"><input type="checkbox" :aria-label="'Assign task ' + (index + 1) + ' to ' + name" :checked="task.who.includes(name)" @change="assign(index, name)"/>{{ name }}</label>
            </details>
            <button type="button" class="btn quiet danger" :disabled="group.rows.length === 1" :aria-label="'Remove task ' + (index + 1)" @click="remove(index)"><AppIcon name="trash" :size="17"/></button>
          </div>
          <button v-if="group.rows.length < 40" type="button" class="btn" data-manual-add-task @click="add(phase)"><AppIcon name="plus" :size="15"/>Add task</button>
        </section>
        <p v-if="stockFailed" class="notice warn">Stock unavailable. Enter items manually and check quantities later.</p>
        <ManualSupplies :rows="input.supplies" :stock="stock" :plan="plan" @change="patch({supplies: $event})" />
        <p class="muted">Names, places and contact details travel with this plan when shared, synced or exported.</p>
      </fieldset>
      <div v-if="problem" class="notice bad" role="alert">{{ problem }}</div>
      <footer v-if="confirming">
        <strong>Discard your changes?</strong>
        <div class="row"><button class="btn" type="button" @click="confirming = false">Keep editing</button>
        <button class="btn danger" type="button" @click="emit('close')">Discard</button></div>
      </footer>
      <footer v-else>
        <span>{{ input.tasks.length }} {{ input.tasks.length === 1 ? 'task' : 'tasks' }} · {{ unassigned }} unassigned</span>
        <button class="btn primary" data-manual-save type="submit" :disabled="loading || busy">{{ busy ? 'Saving…' : plan ? 'Save changes' : 'Save plan' }}</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
dialog {width:min(754px,94vw); max-height:94vh; padding:0; border:1px solid var(--line); border-radius:var(--radius-l); color:var(--text); background:var(--panel); box-shadow:var(--shadow-2); margin:auto}
dialog::backdrop {background:rgba(5,21,19,.62)}
form {display:flex; flex-direction:column; max-height:90vh; min-height:0}
header,footer{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:17px 24px;background:var(--panel-2);flex-wrap:wrap}
header {border-bottom:1px solid var(--line)}
footer {border-top:1px solid var(--line);font-size:var(--text-s)}
footer span {color:var(--muted)}
h1 {font-size:var(--text-2xl);margin:3px 0 0}
small,.number {font:600 var(--text-xs) var(--mono); color:var(--accent); letter-spacing:.08em}
fieldset {min-height:0;min-width:0;border:0;padding:0 24px 16px;margin:0;overflow-y:auto}
fieldset:disabled {opacity:.7}
:deep(section) {padding:18px 0;border-bottom:1px solid var(--line)}
:deep(section:last-of-type){border-bottom:none}
:deep(h3){display:flex;align-items:center;gap:8px;font-size:var(--text-l);margin:0 0 8px;overflow-wrap:anywhere}
h3 span {margin-left:auto;color:var(--muted);font:500 var(--text-s) system-ui}
:deep(label){display:block;font-size:var(--text-s);font-weight:550;min-width:0;overflow-wrap:anywhere}
:deep(label .field){display:block;margin-top:6px;font-weight:400}
:deep(p.muted),.task-name .muted{font-size:var(--text-s);line-height:1.55;margin:0 0 10px}
.pair {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(225px,100%),1fr));gap:12px;margin-top:12px}
.templates {display:grid;grid-template-columns:repeat(4,1fr);gap:7px;margin-bottom:16px}
.templates .btn[aria-pressed=true],.choices label:has(:checked){background:var(--accent-soft);color:var(--accent);border-color:var(--accent)}
.choices {display:flex;flex-wrap:wrap;gap:8px}
.choices label,summary {border:1px solid var(--line);border-radius:var(--radius-s);padding:8px 10px;cursor:pointer;font-size:var(--text-s)}
input[type=checkbox] {accent-color:var(--accent);margin:0 7px 0 0;vertical-align:-1px}
details {width:154px;max-width:28%;overflow-wrap:anywhere}
details label,.review,.notice.warn{margin-top:10px}
.task-row {display:flex;gap:8px;align-items:flex-start;margin:10px 0}
.task-name {min-width:0;flex:1}
.task-name input[readonly] {color:var(--muted);background:var(--panel-2)}
.number {margin:auto 0;width:20px}
@media(max-width:630px){.templates{grid-template-columns:repeat(2,1fr)}fieldset,header,footer{padding-inline:14px}.task-row{flex-wrap:wrap}.task-name{flex-basis:75%}details{width:auto;min-width:110px;max-width:70%;margin-left:28px}}
</style>
