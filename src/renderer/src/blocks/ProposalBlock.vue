<script setup lang="ts">
import { reactive, ref } from 'vue'
import type { Proposal, ProposalBlock } from '../../../shared/blocks/types'
import { goTo } from '../nav'
import { planToOpen } from '../planNav'
import { planPrintArgs } from '../map/printPlanMap'

const props = defineProps<{ block: ProposalBlock }>()
const emit = defineEmits<{ resolved: [proposal: Proposal] }>()

/** The decision is kept here once made, since the block itself is a record of what was proposed. */
const status = ref<Proposal['status']>(props.block.proposal.status)
const problem = ref<string | null>(null)
const busy = ref(false)
const chosen = reactive(new Set(props.block.proposal.changes.map((_, index) => index)))
const applied = ref(0)

const TARGET: Record<Proposal['kind'], string> = { inventory: 'your supplies', pin: 'your map', plan: 'your plans', note: 'your notes', people: 'your people' }
const isPlan = props.block.proposal.kind === 'plan'

function openPlan(): void {
  planToOpen.value = props.block.proposal.planId ?? null
  goTo('plans')
}

const printing = ref(false)

async function printCard(): Promise<void> {
  const planId = props.block.proposal.planId
  if (!planId || printing.value) return
  printing.value = true
  try {
    const view = await window.lbc.viewPlan(planId)
    if (!view.ok) return void (problem.value = view.reason)
    const { args, note } = await planPrintArgs(view.value.plan)
    if (note) problem.value = note
    const result = await window.lbc.printPlanCard(planId, ...args)
    if (!result.ok) problem.value = result.reason
  } finally {
    printing.value = false
  }
}

const toggle = (index: number): void => void (chosen.has(index) ? chosen.delete(index) : chosen.add(index))

async function decide(accept: boolean): Promise<void> {
  busy.value = true
  problem.value = null
  const result = await window.lbc.resolveProposal(props.block.proposal.id, accept, [...chosen])
  busy.value = false
  if (!result.ok) return void (problem.value = result.reason)
  applied.value = accept ? chosen.size : 0
  status.value = result.value.status
  emit('resolved', result.value)
}
</script>

<template>
  <section class="proposal card flush" data-block="proposal" :data-status="status">
    <header class="head">
      <span class="tag">Suggested change · {{ TARGET[block.proposal.kind] }}</span>
      <span class="summary">{{ block.proposal.summary }}</span>
    </header>
    <ul class="changes">
      <li v-for="(change, index) in block.proposal.changes" :key="index" data-proposal-change>
        <label>
          <input v-if="!block.proposal.atomic" type="checkbox" :checked="chosen.has(index)" :disabled="status !== 'pending' || busy" @change="toggle(index)" />
          <span v-else class="bullet" aria-hidden="true">•</span>
          <span>
            <span class="label">{{ change.label }}</span>
            <span v-if="change.previous" class="detail">{{ change.previous }} → </span>
            <span v-if="change.detail" class="detail">{{ change.detail }}</span>
          </span>
        </label>
      </li>
    </ul>
    <p v-if="problem" class="notice bad" role="alert" data-proposal-problem>{{ problem }}</p>
    <footer v-if="status === 'pending'" class="actions">
      <button type="button" class="btn primary" :disabled="busy || chosen.size === 0" data-proposal-accept @click="decide(true)">
        {{ block.proposal.atomic ? (isPlan ? 'Save plan' : 'Accept') : `Accept ${chosen.size === block.proposal.changes.length ? 'all' : chosen.size}` }}
      </button>
      <button type="button" class="btn" :disabled="busy" data-proposal-reject @click="decide(false)">Reject</button>
      <span class="hint">Nothing changes until you accept.</span>
    </footer>
    <p v-else class="notice" :class="status" data-proposal-outcome>
      <template v-if="status === 'rejected'">Rejected: nothing was changed.</template>
      <template v-else-if="isPlan">Saved to your plans. <button type="button" class="link" data-open-plan @click="openPlan">Open plan</button> · <button type="button" class="link" data-print-field-card :disabled="printing" @click="printCard">Print field card</button></template>
      <template v-else>Accepted: {{ applied }} change{{ applied === 1 ? '' : 's' }} made to {{ TARGET[block.proposal.kind] }}.</template>
    </p>
  </section>
</template>

<style scoped>
.proposal { border-left: 4px solid var(--accent); }
.proposal[data-status='accepted'] { border-left-color: var(--ok); }
.proposal[data-status='rejected'] { border-left-color: var(--line-strong); }
.head { padding: 12px 16px 4px; display: flex; flex-direction: column; gap: 2px; }
.tag { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); font-weight: 600; }
.summary { font-weight: 650; }
.changes { list-style: none; margin: 0; padding: 4px 16px 8px; }
.changes label { display: flex; gap: 9px; padding: 5px 0; cursor: pointer; align-items: flex-start; }
.changes input { margin-top: 4px; accent-color: var(--accent); }
.bullet { color: var(--muted); }
.link { border: 0; background: none; padding: 0; color: inherit; font: inherit; font-weight: 700; text-decoration: underline; cursor: pointer; }
.label { font-weight: 600; }
.detail { display: block; font-size: var(--text-xs); color: var(--muted); }
.actions { display: flex; gap: 8px; align-items: center; padding: 6px 16px 14px; flex-wrap: wrap; }
.hint { font-size: var(--text-xs); color: var(--muted); }
.notice { margin: 0 16px 14px; }
.notice.accepted { background: var(--ok-bg); color: var(--ok); }
.notice.rejected { color: var(--muted); }
</style>
