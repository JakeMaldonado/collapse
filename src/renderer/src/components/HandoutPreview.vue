<script setup lang="ts">
import {computed,ref,onMounted} from 'vue'
import type {PlanView} from '../../../shared/plan'
import {handout} from '../../../shared/handout'
const props=defineProps<{view:PlanView}>()
const emit=defineEmits<{close:[]}>()
const modal=ref<HTMLDialogElement>()
const include=ref(false)
const problem=ref('')
const busy=ref(false)
const preview=computed(()=>handout(props.view,include.value))
onMounted(()=>modal.value?.showModal())
async function print(){
  busy.value=true
  try{
    const result=await window.lbc.printBrief({id:props.view.plan.id,includeText:include.value,preview:preview.value})
    if(!result.ok)problem.value=result.reason
    else modal.value?.close()
  }catch{problem.value='Could not print. Check the selected printer and try again.'}
  finally{busy.value=false}
}
</script>
<template>
  <dialog ref="modal" @close="emit('close')" aria-label="Handout preview">
    <h2>Handout preview</h2>
    <p>Summary only. Check the full plan for hazards, instructions and assignments.</p>
    <label><input type="checkbox" v-model="include"/> Include task text, item names and amounts</label>
    <p class="muted">Review free text for private details. Assignments, personal files, maps and device labels are omitted.</p>
    <section><strong>Tasks</strong>
      <p v-for="(task,i) in preview.tasks" :key="i">{{ task.done?'☑':'☐' }} {{ task.label }}</p>
      <strong>Supplies to check</strong><p v-for="(line,i) in preview.supplies" :key="i">☐ {{line}}</p>
      <p v-if="!preview.supplies.length">{{ preview.unavailable?'Supply check unavailable.':'No outstanding listed items. Check for unlisted needs.' }}</p>
    </section>
    <p v-if="problem" class="notice warn" role="alert">{{problem}}</p>
    <div class="row"><button class="btn" @click="modal?.close()">Cancel</button><button class="btn primary" :disabled="busy" @click="print">Print checklist</button></div>
  </dialog>
</template>
<style scoped>
dialog{width:min(560px,88vw);background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:16px;padding:26px}dialog::backdrop{background:#041b1bb8}section{background:white;color:#17241f;max-height:42vh;overflow:auto;padding:18px;margin:14px 0;overflow-wrap:anywhere}.row{justify-content:end}
</style>
