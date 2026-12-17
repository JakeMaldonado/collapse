<script setup lang="ts">
import {computed, onMounted, onUnmounted, ref, shallowRef} from 'vue'
import type {FieldAction, Household} from '../../../shared/field'
import {allTasks, type PlanTask} from '../../../shared/plan'
import {participantNames, nameKey, distinctName, arrangement, MEETING, CONTACT} from '../../../shared/manualPlan'
import {checkedSupplies} from '../../../shared/inventoryAllocation'
import {goTo,startPlan} from '../nav'
import {planToOpen} from '../planNav'
import {usePower} from '../power'
import AppIcon from '../components/AppIcon.vue'
import HandoutPreview from '../components/HandoutPreview.vue'

const state=shallowRef<Household>()
const plan=computed(()=>state.value?.view?.plan)
const {latest}=usePower()
const busy=ref(false),showNeeds=ref(false),printing=ref(false),error=ref('')
const delivery=ref('')
const date=new Date().toLocaleDateString(undefined,{day:'numeric',month:'long',weekday:'long'})
const tasks=computed(()=>plan.value?allTasks(plan.value):[])
const remaining=computed(()=>tasks.value.filter(t=>!t.done))
const gaps=computed(()=>checkedSupplies(state.value?.view?.supplies??[]).filter(line=>line.status!=='have'))
const roster=computed(()=>state.value?.people??[])
const members=computed(()=>plan.value?participantNames(plan.value):[])
const people=computed(()=>roster.value.filter(p=>!members.value.length||members.value.some(n=>nameKey(n)===nameKey(p.name))))
const supplySection=ref<HTMLElement>()
const dependencies=computed(()=>people.value.flatMap(p=>p.needs.map(need=>({name:p.name,need}))))
const concerns=computed(()=>{
  const names=[...new Set([...members.value,...tasks.value.flatMap(t=>t.who)])]
  const ambiguous=names.filter(n=>!distinctName(n,roster.value)||!people.value.some(p=>nameKey(p.name)===nameKey(n)))
  if(ambiguous.length)return 'Check missing or ambiguous names · '+ambiguous.join(', ')
  if(plan.value?.situation.people&&plan.value.situation.people!==people.value.length)return 'Headcount differs from the roster.'
  return ''
})
const sensitive=computed(()=>people.value.filter(p=>p.capacity!=='full'||(p.age!==null&&p.age<18)))
const arrangements=computed(()=>plan.value?[MEETING,CONTACT].flatMap(key=>{
  const text=arrangement(plan.value!,key)
  return text?[key+text]:[]
}):[])

async function refresh(action:FieldAction={action:'load'}){
  if(!window.lbc.household)return
  busy.value=true
  error.value=''
  try {
    const result=await window.lbc.household(action)
    if(result.ok)state.value=result.value
    else {error.value=result.reason;state.value=undefined}
  } catch {error.value='Could not read Today. Open Plans for individual checklists.';state.value=undefined}
  finally{busy.value=false}
}
async function checkDelivery(){
  if(!window.lbc.delivery)return
  try{
    const reply=await window.lbc.delivery()
    if(!reply.ok)throw new Error(reply.reason)
    const s=reply.value
    const stamp=s.lastSync?' · Last exchange '+new Date(s.lastSync).toLocaleString():''
    delivery.value=(s.conflicts?s.conflicts+' conflicts to review':s.state==='off'?'This Mac only · Device Sync off':s.message)+(s.unsent==null?'':' · '+s.unsent+' unsent')+stamp
  }catch{delivery.value='Sync status unavailable. Check Device Sync.'}
}
function select(id:string){
  showNeeds.value=false
  void refresh({action:'select',id})
}
function review(){
  const stamp=state.value?.stamp
  if(stamp&&plan.value)void refresh({action:'review',id:plan.value.id,stamp})
}
function open(){
  planToOpen.value=plan.value?.id??null
  goTo('plans')
}
function create(){
  startPlan.value=true
  goTo('plans')
}
async function complete(task:PlanTask){
  if(!plan.value||busy.value)return
  busy.value=true
  try{
    const result=await window.lbc.setPlanTask(plan.value.id,task.id,true)
    if(!result.ok){error.value=result.reason;return}
    await refresh()
    void checkDelivery()
  }catch{error.value='Could not verify this change. Refresh to check progress.'}
  finally{busy.value=false}
}
let stop:(()=>void)|undefined,timer:ReturnType<typeof setInterval>
onMounted(()=>{
  void refresh()
  void checkDelivery()
  timer=setInterval(()=>{if(!document.hidden)void checkDelivery()},30000)
  stop=window.lbc.onPlansChanged?.(()=>{if(!printing.value&&!busy.value)void refresh()})
})
onUnmounted(()=>{clearInterval(timer);stop?.()})
</script>

<template>
  <section class="page today">
    <header class="page-header">
      <div><h1>Today</h1><p class="lead">{{date}}</p></div>
      <div class="row">
        <button class="btn" @click="goTo('power')" data-power-link><AppIcon name="power" :size="17"/>{{latest?.level!=null?latest.level+'%':'Power'}}{{latest?.reserve?' · Reserve':''}}</button>
        <button class="btn" :disabled="busy" @click="refresh()">Refresh</button>
      </div>
    </header>
    <p role="alert" class="notice bad" v-if="error">{{error}} <button class="btn small" @click="open">Open plans</button></p>
    <p v-if="state?.skipped" class="notice warn">{{state.skipped}} plan file(s) unreadable. Check the data folder.</p>
    <p v-if="state?.warning" class="notice warn">{{state.warning}}</p>
    <div class="hero" v-if="state">
      <svg class="terrain" viewBox="0 0 520 245" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
        <g fill="none" stroke="currentColor"><path v-for="n in 25" :key="n" :transform="'translate('+n*5+' '+n*6+')'" d="M-110 210Q65 206 112 123C150 54 175 165 235 75S308 76 359 32S448 81 538 -75"/></g>
        <circle cx="410" cy="61" r="28" fill="#ffcc87"/>
        <path d="M0 248 105 217 190 206 261 153 292 177 345 115 366 129 426 86 490 137 520 116V250Z" fill="#28554c"/>
        <path d="M110 250 242 211 303 222 389 169 423 174 520 137V250Z" fill="#102c2b"/>
      </svg>
      <div class="copy">
        <strong class="eyebrow">{{plan?'Active plan':'Offline workspace'}}</strong>
        <h3>{{plan?.title??(state.plans.length?'Choose a plan':'Start with your household')}}</h3>
        <template v-if="plan">
          <p>{{tasks.length-remaining.length}} of {{tasks.length}} tasks done · {{members.length?members.length+' on roster':'Review participants'}}<span v-if="plan.syncPending"> · Shared folder pending</span></p>
          <button v-if="state.view?.supplyIssue||gaps.length" class="shortage" @click="supplySection?.scrollIntoView({block:'center'})">
            {{state.view?.supplyIssue?'Supply check unavailable':gaps.length+(gaps.length===1?' supply gap':' supply gaps')+' · '+gaps[0]?.name}} ↓
          </button>
          <progress :max="tasks.length||1" :value="tasks.length-remaining.length" aria-label="Plan completion"></progress>
        </template>
        <p v-else>Build a checklist around your people and supplies. You can start without downloads or AI.</p>
        <div class="row">
          <button class="btn gold" v-if="plan" @click="open">Open plan ↗</button>
          <button class="btn" :class="plan?'outline':'gold'" data-today-new @click="create">+ New plan</button>
          <button class="btn outline" v-if="plan" @click="printing=true" data-handout>Print handout</button>
          <button class="btn outline" v-else @click="open">Import or browse</button>
        </div>
      </div>
    </div>
    <div class="picker" v-if="state?.plans.length">
      <label>Switch plan <select class="field" :value="plan?.id??''" :disabled="busy" @change="select(($event.target as HTMLSelectElement).value)">
        <option disabled value="">Select a plan</option><option v-for="p in state.plans" :key="p.id" :value="p.id">{{p.title}}</option>
      </select></label>
    </div>
    <div v-if="state" class="columns">
      <div>
        <section v-if="plan" class="card">
          <div class="head"><h2>Next tasks</h2><span>{{remaining.length}} left</span></div>
          <p v-if="!remaining.length">All listed tasks are checked. Review supplies and group changes separately.</p>
          <div class="line" v-for="task in remaining.slice(0,4)" :key="task.id">
            <button class="tick" data-today-task :aria-label="'Complete '+task.title" :disabled="busy" @click="complete(task)"></button>
            <div><strong>{{task.title}}</strong><p>{{task.who.join(', ')||'Unassigned'}}</p>
              <p class="caution" v-for="h in task.hazards" :key="h">{{h}}</p>
              <button v-if="task.why||task.cite?.length||task.supplies?.length" class="inline" @click="open">Review task details ↗</button>
            </div>
          </div>
          <button class="btn small" @click="open">All tasks &amp; progress</button>
        </section>
        <section ref="supplySection" class="card">
          <div class="head"><h2>Supplies</h2><button class="inline" @click="goTo('supplies')">Manage ↗</button></div>
          <p v-if="state.view?.supplyIssue" class="notice warn">{{state.view.supplyIssue}}</p>
          <p v-else-if="!plan">Record quantities, storage places and equipment condition before checking a plan.</p>
          <p v-else-if="!state.view?.supplies.length">No requirements listed. Add supplies in Plans.</p>
          <p v-else-if="!gaps.length">No shortfall in listed quantities. Check access and personal needs separately.</p>
          <template v-else>
            <div v-for="(s,i) in gaps.slice(0,4)" class="line" :key="i">
              <div><strong>{{s.name}}</strong><p>{{s.priority}} · {{s.missingQuantity==null?'Verify quantity':s.missingQuantity+' '+s.unit+' short'}}</p>
              <p v-if="s.check?.review.length" class="caution">{{s.check.review.length}} possible match(es) need review</p></div>
            </div>
            <button class="btn small" @click="open">Review all {{gaps.length}} gaps</button>
          </template>
        </section>
      </div>
      <div>
        <section class="card">
          <div class="head"><h2>Your people</h2><button class="inline" @click="goTo('people')">People ↗</button></div>
          <p v-if="!state.people" class="notice warn">Roster unavailable. Check your data folder.</p>
          <p v-else-if="!people.length">Add people, skills and individual needs. Confirm who is present before assigning work.</p>
          <template v-else>
            <b>{{people.map(p=>p.name).join(' · ')}}</b>
            <p>{{dependencies.length}} personal {{dependencies.length===1?'dependency':'dependencies'}} · {{sensitive.length}} capacity {{sensitive.length===1?'check':'checks'}}</p>
            <p v-if="plan && state.review!=='current'" class="notice warn">{{state.review==='changed'?'Plan or household changed.':'Review the group.'}} Confirm availability, tasks and needs.</p>
            <button class="btn small" data-needs :aria-expanded="showNeeds" @click="showNeeds=!showNeeds">{{showNeeds?'Hide details':'Review private details'}}</button>
            <div v-if="showNeeds">
              <p v-for="p in people" :key="p.id">{{p.name}} · {{p.needs.join(', ')||'No needs recorded'}} · {{p.age!==null&&p.age<18?'Check with caregiver':p.capacity==='care'?'Needs care':p.capacity==='light'?'Light duties':'Confirm ability'}}</p>

              <button class="btn primary small" v-if="plan && !concerns && state.review!=='current'" :disabled="busy" @click="review">I reviewed this group</button>
            </div>
          </template>
          <details v-if="arrangements.length" class="private"><summary>Meeting &amp; contact details</summary><p v-for="a in arrangements" :key="a">{{a}}</p></details>
          <p v-if="concerns" class="notice warn">{{concerns}}</p>
        </section>
        <section class="card">
          <h2>Offline tools</h2>
          <button v-for="[id,label] in [['field-guide','Search the field guide'],['map','View maps and routes'],['content','Check downloads & backups']]" :key="id" class="link" @click="goTo(id!)"><AppIcon :name="id!" :size="18"/>{{label}}<span>↗</span></button>
        </section>
      </div>
    </div>
    <button v-if="delivery" class="link muted" @click="goTo('sync')"><AppIcon name="sync" :size="17"/>{{delivery}}<span>↗</span></button>
    <HandoutPreview v-if="printing && state?.view" :view="state.view" @close="printing=false"/>
  </section>
</template>
<style scoped>
.today{max-width:1060px;overflow-wrap:anywhere}.hero{position:relative;isolation:isolate;overflow:hidden;background:linear-gradient(110deg,#0e302e,#17483f);color:#f9f4df;border-radius:17px;padding:clamp(18px,2.2vw,30px)}
.terrain{position:absolute;right:0;top:0;width:56%;height:100%;z-index:-1;color:#80b39360;mask-image:linear-gradient(to right,transparent,#000 55%)}
.copy{max-width:69%}.hero h3{font:normal clamp(27px,3.1vw,44px)/1.09 var(--display);letter-spacing:-.032em;margin:8px 0}
.eyebrow{font:600 11px var(--mono);letter-spacing:.13em;color:#ffd599;text-transform:uppercase}
.hero p{color:#d6e8da;max-width:440px;margin:6px 0}.hero .row{margin-top:15px}
.shortage{display:block;font:inherit;font-weight:600;text-align:left;border:0;border-bottom:1px solid #ffce8e70;background:transparent;color:#ffce8e;padding:0 0 3px;cursor:pointer;max-width:100%;overflow-wrap:anywhere}
progress{display:block;width:min(360px,100%);height:6px;border:0;margin:12px 0 18px}
@media (prefers-reduced-motion:no-preference){progress::-webkit-progress-value{transition:width .22s ease-out}}
progress::-webkit-progress-bar{background:#446763;border-radius:5px}progress::-webkit-progress-value{background:#ffcb85;border-radius:5px}
.gold{background:#ffce8e;border-color:transparent;color:#222a22}.outline{background:#133331;color:#fff;border-color:#70938b}
.private{margin-top:12px}.private summary{cursor:pointer}.picker label{display:flex;align-items:center;gap:14px;color:var(--muted);font-size:13px;margin-top:14px}.picker .field{width:min(340px,60%);text-overflow:ellipsis}
.columns{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:16px}.card{margin:16px 0 0}.head,.line,.link{display:flex;align-items:center;gap:12px}.head{justify-content:space-between;margin-bottom:12px}.head h2{margin:0}.head span,.line p,.card>p:not(.notice){color:var(--muted);font-size:13px}.line{border-top:1px solid var(--line);padding:12px 0;align-items:flex-start}.line p{margin:3px 0}.line p.caution{color:var(--warn)}.tick{height:22px;width:22px;flex-shrink:0;border:1.6px solid var(--line-strong);border-radius:6px;background:var(--panel-2);cursor:pointer}.tick:enabled:hover{background:var(--ok-bg);border-color:var(--ok)}.tick:enabled:hover:before{content:'✓';color:var(--ok)}
.link,.inline{background:none;color:var(--accent);border:0;padding:0;cursor:pointer;font:inherit;text-align:left}.inline{font-size:13px}.link{padding:12px 0;color:var(--text);width:100%;border-top:1px solid var(--line)}.link:hover,.inline:hover{text-decoration:underline}.link span{margin-left:auto}.today>.link{color:var(--muted);margin-top:18px;font-size:13px}
@media(max-width:1040px){.copy{max-width:85%}.columns{gap:10px}.card{padding:14px}.terrain{opacity:.72}}
@media(max-width:850px){.columns{grid-template-columns:1fr}.copy{max-width:100%}}
</style>
