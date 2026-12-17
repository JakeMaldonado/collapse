<script setup lang="ts">
import AppIcon from '../components/AppIcon.vue'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { MapBlock as MapBlockData, SuppliesBlock as SuppliesBlockData } from '../../../shared/blocks/types'
import { allTasks, formatMinutes, type Plan, type PlanImport, type PlanSummary, type PlanTask, type PlanView } from '../../../shared/plan'
import type { Citation, SourceRef, SyncSettings } from '../../../shared/types'
import MapBlock from '../blocks/MapBlock.vue'
import SourcesBlock from '../blocks/SourcesBlock.vue'
import SuppliesBlock from '../blocks/SuppliesBlock.vue'
import ArticleReader from '../components/ArticleReader.vue'
import SharedPlansPanel from '../components/SharedPlansPanel.vue'
import { timeAgo } from '../format'
import { goTo, startPlan } from '../nav'
import ManualPlan from '../components/manual/ManualPlan.vue'
import { planToOpen } from '../planNav'
import { planPrintArgs } from '../map/printPlanMap'

const builder = ref<{ plan: Plan | null } | null>(null)
const confirmDelete = ref<string | null>(null)
const listIssue = ref(false)
const plans = ref<PlanSummary[]>([])
const view = ref<PlanView | null>(null)
const problem = ref<string | null>(null)
const notice = ref<string | null>(null)
const reading = ref<Citation | null>(null)
const importNote = ref<string | null>(null)
const sharing = ref<SyncSettings | null>(null)
let stopListening: (() => void) | null = null

const plan = computed(() => view.value?.plan ?? null)
const progress = computed(() => {
  const tasks = plan.value ? allTasks(plan.value) : []
  return { done: tasks.filter((task) => task.done).length, total: tasks.length }
})
const facts = computed(() => {
  const situation = plan.value?.situation
  if (!situation) return []
  return [
    situation.place,
    situation.lat !== null && situation.lon !== null ? `${situation.lat.toFixed(4)}, ${situation.lon.toFixed(4)}` : '',
    situation.date,
    situation.durationDays !== null ? `${situation.durationDays} day${situation.durationDays === 1 ? '' : 's'}` : '',
    situation.people !== null ? `${situation.people} ${situation.people === 1 ? 'person' : 'people'}` : '',
  ].filter(Boolean)
})
const suppliesBlock = computed<SuppliesBlockData | null>(() => (view.value && view.value.supplies.length > 0 ? { type: 'supplies', title: 'Supplies for this plan', lines: view.value.supplies } : null))
const mapBlock = computed<MapBlockData | null>(() => {
  const current = plan.value
  if (!current) return null
  const here = current.situation.lat !== null && current.situation.lon !== null ? [{ lat: current.situation.lat, lon: current.situation.lon, label: current.situation.place || 'Here' }] : []
  const markers = [...here, ...current.map.markers]
  return markers.length + current.map.lines.length + current.map.areas.length > 0 ? { type: 'map', title: current.situation.place || 'Map', markers, lines: current.map.lines, areas: current.map.areas } : null
})

async function loadList(): Promise<void> {
  try {
    plans.value = await window.lbc.listPlans()
    listIssue.value = false
  } catch {
    listIssue.value = true
  }
}

async function saved(next: Plan): Promise<void> {
  builder.value = null
  await loadList()
  await open(next.id)
  if (view.value) notice.value = 'Plan saved on this Mac.'

}

async function loadSharing(): Promise<void> {
  try {
    sharing.value = await window.lbc.syncSettings()
  } catch (error) {
    problem.value = `Shared plans could not be read: ${(error as Error).message}`
  }
}

/** Brings the list and the open plan up to date with what is in the shared folder. */
async function refresh(): Promise<void> {
  await loadList()
  if (plan.value) await open(plan.value.id)
}

function listenForChanges(): void {
  try {
    stopListening = window.lbc.onPlansChanged(() => void refresh())
  } catch (error) {
    problem.value = `Shared plans cannot update by themselves: ${(error as Error).message}`
  }
}

async function setShared(shared: boolean): Promise<void> {
  if (!plan.value) return
  const result = await window.lbc.setPlanShared(plan.value.id, shared)
  if (result.ok) view.value = result.value
  else problem.value = result.reason
  await loadList()
}

const tickedBy = (task: PlanTask): string => (task.doneAt ? `ticked by ${task.doneBy}, ${timeAgo(task.doneAt)}` : `ticked by ${task.doneBy}`)

async function open(id: string): Promise<void> {
  confirmDelete.value = null
  const result = await window.lbc.viewPlan(id)
  notice.value = null
  reading.value = null
  if (result.ok) {
    view.value = result.value
    problem.value = null
  } else {
    view.value = null
    problem.value = result.reason
  }
}

async function toggle(taskId: string, done: boolean): Promise<void> {
  if (!plan.value) return
  const result = await window.lbc.setPlanTask(plan.value.id, taskId, done)
  if (result.ok) view.value = result.value
  else problem.value = result.reason
  await loadList()
}

/** Drawing the map and printing take a while: the print buttons wait until the last one is done. */
const printing = ref(false)

async function print(): Promise<void> {
  if (!plan.value || printing.value) return
  printing.value = true
  try {
    const { args, note } = await planPrintArgs(plan.value)
    if (note) notice.value = note
    const result = await window.lbc.printPlan(plan.value.id, ...args)
    if (!result.ok) problem.value = result.reason
    else if (result.value) notice.value = `Saved as ${result.value}`
  } finally {
    printing.value = false
  }
}

async function remove(): Promise<void> {
  const id = confirmDelete.value
  if (!id || plan.value?.id !== id) return
  confirmDelete.value = null
  try {
    const result = await window.lbc.removePlan(id)
    if (plan.value?.id !== id) return
    if (!result.ok) return void (problem.value = result.reason)
    view.value = null
    problem.value = null
    await loadList()
  } catch {
    problem.value = 'Could not confirm deletion. Check your plans before retrying.'
  }
}

async function exportOpen(): Promise<void> {
  if (!plan.value) return
  const result = await window.lbc.exportPlan(plan.value.id)
  if (!result.ok) problem.value = result.reason
  else notice.value = result.value ? `Saved as ${result.value}` : null
}

async function printCard(): Promise<void> {
  if (!plan.value || printing.value) return
  printing.value = true
  try {
    const { args, note } = await planPrintArgs(plan.value)
    if (note) notice.value = note
    const result = await window.lbc.printPlanCard(plan.value.id, ...args)
    if (!result.ok) problem.value = result.reason
  } finally {
    printing.value = false
  }
}

const describeImport = (result: PlanImport): string =>
  result.kept === 'imported' ? `Kept the imported copy of “${result.plan.title}”.` : `Kept your existing copy of “${result.plan.title}”.`

async function importFile(): Promise<void> {
  const result = await window.lbc.importPlan()
  if (!result.ok) return void (problem.value = result.reason)
  if (!result.value) return
  problem.value = null
  importNote.value = describeImport(result.value)
  await loadList()
  await open(result.value.plan.id)
}

function openSource(source: SourceRef | undefined): void {
  if (source) reading.value = { book: source.book, path: source.path, ...(source.page ? { page: source.page } : {}) }
}
const sourceOf = (ref: number): SourceRef | undefined => plan.value?.sources.find((source) => source.ref === ref)

onMounted(async () => {
  if (startPlan.value) {
    startPlan.value = false
    builder.value = { plan: null }
  }
  listenForChanges()
  await loadSharing()
  await loadList()
  const wanted = planToOpen.value ?? plans.value[0]?.id
  planToOpen.value = null
  if (wanted) await open(wanted)
})
onUnmounted(() => stopListening?.())
watch(planToOpen, async (id) => {
  if (!id) return
  planToOpen.value = null
  await loadList()
  await open(id)
})
</script>

<template>
  <section class="page plans" :class="{ reading }">
    <header class="page-header">
      <div>
        <h1>Plans</h1>
        <p class="lead">Build a checklist, assign tasks and check supplies offline.</p>
      </div>
      <div class="row">
        <button type="button" class="btn primary" data-new-plan @click="builder = { plan: null }"><AppIcon name="plus" :size="16"/>New plan</button>
        <button type="button" class="btn small" data-import-plan @click="importFile">Import plan</button>
      </div>
    </header>
    <ManualPlan v-if="builder" :plan="builder.plan" @close="builder = null" @saved="saved" />
    <p v-if="listIssue" class="notice warn" role="alert">The plan list is unavailable. Check your data folder. <button class="btn small" @click="loadList">Retry</button></p>
    <p v-if="importNote" class="notice ok" data-import-result>{{ importNote }}</p>
    <SharedPlansPanel :settings="sharing" @changed="loadSharing" />

    <div class="body" :class="{ blank: !plans.length }">
      <aside class="list">
        <p v-if="plans.length === 0 && !listIssue" class="empty" data-no-plans>
          <AppIcon name="plans" :size="32"/>
          <strong>No plans yet</strong>
          <span>Start from a blank checklist or a template for staying home, leaving or meeting up. No downloads needed.</span>
          <button type="button" class="btn primary" data-start-checklist @click="builder = { plan: null }">Create a checklist <AppIcon name="send" :size="16"/></button>
          <button type="button" class="btn quiet" @click="goTo('ask')">Use Ask for a suggestion</button>
        </p>
        <button v-for="entry in plans" :key="entry.id" type="button" class="entry" :aria-current="entry.id === plan?.id ? 'true' : undefined" :data-plan="entry.id" @click="open(entry.id)">
          <span class="entry-title">{{ entry.title }}</span>
          <span class="muted">{{ entry.done }} of {{ entry.tasks }} done<template v-if="entry.place"> · {{ entry.place }}</template></span>
        </button>
      </aside>

      <div class="detail">
        <p v-if="problem" class="notice bad" role="alert" data-plan-problem>{{ problem }}</p>
        <template v-if="plan">
          <header class="plan-head">
            <div>
              <h2 class="plan-title" data-plan-title>{{ plan.title }}</h2>
              <p class="muted" data-plan-facts>{{ facts.join(' · ') }}</p>
            </div>
            <div class="row">
              <button type="button" class="btn small primary" data-edit-plan @click="builder = { plan }">Edit plan</button>
              <label class="share-toggle"><input type="checkbox" data-share-plan :checked="plan.shared === true" @change="setShared(($event.target as HTMLInputElement).checked)" /> Shared</label>
              <button type="button" class="btn small" data-export-plan @click="exportOpen">Export</button>
              <button type="button" class="btn small" data-print-field-card :disabled="printing" @click="printCard">Print field card</button>
              <button type="button" class="btn small" data-print-plan :disabled="printing" @click="print">Save as PDF</button>
              <button type="button" class="btn small danger" data-delete-plan @click="confirmDelete = plan.id">Delete</button>
            </div>
          </header>
          <div v-if="confirmDelete === plan.id" class="notice warn" role="alert">
            <p>Delete “{{ plan.title }}”? This can also remove the plan on paired devices.</p>
            <div class="row"><button class="btn small" @click="confirmDelete = null">Keep plan</button>
              <button class="btn small danger" data-confirm-delete @click="remove">Delete plan</button></div>
          </div>
          <p class="privacy muted">Full copies can include names, contacts, locations and private notes. Review before sharing, printing or exporting.</p>
          <p v-if="view?.supplyIssue" class="notice warn" role="alert" data-supply-issue>{{ view.supplyIssue }}</p>
          <p v-if="plan.syncIssue" class="notice warn" role="alert" data-sync-issue>{{ plan.syncIssue }}</p>
          <p v-if="plan.syncPending" class="notice warn" role="status" data-sync-pending>
            {{ plan.shared ? 'Saved on this device. Waiting to update the shared folder.' : 'Stopped sharing here. Other devices may still have access until the folder reconnects.' }}
          </p>
          <p v-else-if="plan.shared && plan.syncedAt && !plan.syncIssue" class="muted" data-sync-delivered>Saved to the shared folder. Other devices may still be catching up.</p>
          <p v-if="plan.unshared" class="notice warn" data-unshared>This plan is no longer shared from this Mac. Other devices may still have copies.</p>
          <p v-if="notice" class="notice ok" data-plan-notice>{{ notice }}</p>
          <p v-if="plan.shared && plan.changedBy" class="muted" data-changed-by>Changed by {{ plan.changedBy }}</p>
          <div class="progress" :aria-label="`${progress.done} of ${progress.total} tasks done`">
            <div class="bar" :style="{ width: progress.total ? `${(progress.done / progress.total) * 100}%` : '0' }"></div>
          </div>
          <p class="muted" data-plan-progress>{{ progress.done }} of {{ progress.total }} tasks done</p>

          <div class="grid spaced">
            <section v-if="plan.situation.constraints.length" class="card">
              <h2 class="card-title">Constraints</h2>
              <ul><li v-for="(constraint, index) in plan.situation.constraints" :key="index">{{ constraint }}</li></ul>
            </section>
            <section class="card">
              <h2 class="card-title">Objectives</h2>
              <ul><li v-for="(objective, index) in plan.objectives" :key="index" data-objective>{{ objective }}</li></ul>
            </section>
          </div>

          <section v-for="(phase, phaseIndex) in plan.phases" :key="phaseIndex" class="card spaced" data-phase>
            <h2 class="card-title">{{ phaseIndex + 1 }}. {{ phase.title }}</h2>
            <label v-for="task in phase.tasks" :key="task.id" class="task" :class="{ done: task.done }" :data-task="task.id" :data-done="task.done">
              <input type="checkbox" :checked="task.done" @change="toggle(task.id, ($event.target as HTMLInputElement).checked)" />
              <span class="task-body">
                <span class="task-head">
                  <span class="task-title">{{ task.title }}</span>
                  <span v-if="task.minutes !== null" class="chip">{{ formatMinutes(task.minutes) }}</span>
                </span>
                <span v-if="task.done && task.doneBy" class="muted" data-done-by>{{ tickedBy(task) }}</span>
                <span v-if="task.who.length" class="who" data-task-who>{{ task.who.join(', ') }}</span>
                <span v-if="task.why" class="why">{{ task.why }}</span>
                <span v-for="(hazard, index) in task.hazards" :key="index" class="notice bad hazard" data-task-hazard><strong>Danger:</strong> {{ hazard }}</span>
                <span v-if="task.supplies.length" class="why">Uses: {{ task.supplies.join(', ') }}</span>
                <span v-if="task.cite.length" class="cites">
                  <button v-for="citation in task.cite" :key="citation" type="button" class="cite" :title="sourceOf(citation)?.title" @click.prevent="openSource(sourceOf(citation))">{{ citation }}</button>
                </span>
              </span>
            </label>
          </section>

          <SuppliesBlock v-if="suppliesBlock && !view?.supplyIssue" class="spaced" :block="suppliesBlock" />
          <section v-if="plan.risks.length" class="card spaced">
            <h2 class="card-title">Risks</h2>
            <ul>
              <li v-for="(entry, index) in plan.risks" :key="index" data-risk><strong>{{ entry.risk }}</strong><template v-if="entry.mitigation"> — {{ entry.mitigation }}</template></li>
            </ul>
          </section>
          <MapBlock v-if="mapBlock" class="spaced" :block="mapBlock" />
          <SourcesBlock v-if="plan.sources.length" class="spaced" :block="{ type: 'sources', sources: plan.sources }" @cite="openSource(sourceOf($event))" />
        </template>
      </div>
      <div v-if="reading" class="reading-pane"><ArticleReader :citation="reading" @close="reading = null" /></div>
    </div>
  </section>
</template>

<style scoped>
.privacy {line-height:1.45;margin:5px 0 9px}
.page-header,.page-header .row {flex-wrap:wrap}
.plan-head > div {min-width:0;overflow-wrap:anywhere}
.plans { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.body { flex: 1; min-height: 0; display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: 22px; }
.plans.reading .body { grid-template-columns: 200px minmax(0, 1fr) minmax(0, 1fr); }
.list, .detail { overflow: auto; min-height: 0; padding-bottom: 24px; }
.reading-pane { min-height: 0; min-width: 0; }
@media (max-width: 900px) {
  .body, .plans.reading .body { grid-template-columns: minmax(0, 1fr); overflow: auto; }
  .list, .detail { overflow: visible; }
}
.muted { font-size: var(--text-s); }
.share-toggle { display: inline-flex; align-items: center; gap: 6px; font-size: var(--text-s); cursor: pointer; }
.entry { display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left; border: 1px solid var(--line); background: var(--panel); border-radius: var(--radius); padding: 10px 12px; margin-bottom: 8px; cursor: pointer; color: var(--text); font: inherit; box-shadow: var(--shadow-1); }
.entry:hover { border-color: var(--line-strong); }
.entry[aria-current] { border-color: var(--accent); box-shadow: inset 3px 0 0 var(--accent); }
.entry-title { font-weight: 650; }
.list .empty { padding: 20px 16px; font-size: var(--text-s); }
.plan-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
.plan-title { font-size: var(--text-2xl); line-height: 1.2; text-transform: none; letter-spacing: -0.015em; color: var(--text); margin: 0 0 4px; font-weight: 650; }
.notice.ok { margin: 10px 0; background: var(--ok-bg); color: var(--ok); overflow-wrap: anywhere; }
.progress { height: 8px; border-radius: 4px; background: var(--idle-bg); margin: 14px 0 6px; overflow: hidden; }
.bar { height: 100%; background: var(--ok); transition: width 0.2s; }
.spaced { margin-top: 14px; }
.card-title { margin: 0 0 8px; }
.card ul { margin: 0; padding-left: 20px; line-height: 1.5; font-size: var(--text-s); }
.task { display: flex; gap: 11px; padding: 10px 0; border-top: 1px solid var(--line); cursor: pointer; align-items: flex-start; }
.task input { margin-top: 3px; width: 16px; height: 16px; flex: none; accent-color: var(--accent); }
.task-body { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1; }
.task-head { display: flex; justify-content: space-between; gap: 10px; align-items: center; }
.task-title { font-weight: 600; }
.task.done .task-title { text-decoration: line-through; color: var(--muted); }
.who { font-size: var(--text-xs); font-weight: 650; color: var(--accent); }
.why { font-size: var(--text-s); color: var(--muted); line-height: 1.45; }
.hazard { font-size: var(--text-s); padding: 6px 10px; margin: 0; border-radius: var(--radius-s); }
.cites { display: flex; flex-wrap: wrap; gap: 4px; }
.body.blank {display:block; overflow:auto}
.blank .empty {display:grid;justify-items:center;gap:15px;padding:clamp(20px,6vh,70px);font-size:15px}
.blank .empty span {max-width:44ch}
.plan-head,.plan-head .row {flex-wrap:wrap;gap:8px}
.plan-head .row {margin-block:6px}
.plans {overflow:auto}
.plans:has(.sharing[open]) .body {min-height:240px}
@media(min-width:901px) and (max-width:1120px) {
 .body {grid-template-columns:200px minmax(0,1fr)}
 .plans.reading .body {grid-template-columns:1fr 1fr}
 .plans.reading .list {display:none}
}
</style>
