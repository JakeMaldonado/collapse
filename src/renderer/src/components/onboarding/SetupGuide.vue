<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { OnboardingCommand, OnboardingPlan, OnboardingStatus } from '../../../../shared/onboarding'
import { DEVICE_NAME_MAX, validDeviceName } from '../../../../shared/deviceName'
import AppIcon from '../AppIcon.vue'
import DownloadChoices from './DownloadChoices.vue'
import SetupTrail from './SetupTrail.vue'
import { summarize } from './selection'

const emit = defineEmits<{ sync: []; installed: [] }>()
const titles = ['Welcome to Collapse', 'Your offline library', 'Where do you need maps?', 'Set up your assistant', 'Review your choices', 'Profile saved']
const REVIEW = 4
const FINAL = 5
const POLL_MS = 2000
const blank = ():OnboardingPlan => ({tier:null, regions:[], ai:false})
const modal = ref<HTMLDialogElement>()
const heading = ref<HTMLElement>()
const info = shallowRef<OnboardingStatus>()
const name = ref('')
const deviceName = ref('')
const plan = shallowRef(blank())
const step = ref(0)
const visible = ref(false)
const job = ref(false)
const busy = ref(false)
const error = ref('')
const summary = computed(() => info.value && summarize(info.value, plan.value))
const valid = computed(() => validDeviceName(deviceName.value) &&
  (!name.value.trim() || validDeviceName(name.value)))
const running = computed(() => info.value?.phase === 'running')
const failed = computed(() => job.value && info.value?.phase === 'failed')
const ready = computed(() => job.value && info.value?.phase === 'done')
let timer: ReturnType<typeof setInterval> | undefined
let requestId = 0
let polling = false

async function run(command: OnboardingCommand, poll = false) {
  const id = ++requestId
  if (poll) polling = true
  else busy.value = true
  try {
    const reply = await window.lbc.onboarding(command)
    if (id !== requestId) return
    if (reply.phase === 'done' && info.value?.phase !== 'done') emit('installed')
    info.value = reply
    error.value = reply.error ?? ''
    if (!reply.error) return reply
  } catch {
    if (id === requestId) error.value = 'Setup could not connect to the app. Reopen setup from Options to try again.'
  } finally {
    if (poll) polling = false
    else busy.value = false
  }
}

async function open(startup = false) {
  if (busy.value || !window.lbc.onboarding) return
  const state = await run({ action:'status' })
  if (startup && !state?.firstRun) return
  info.value = state
  job.value = !!state?.plan && ['running','failed'].includes(state.phase)
  step.value = job.value ? REVIEW : 0
  plan.value = job.value && state?.plan ? state.plan : blank()
  name.value = state?.name ?? ''
  deviceName.value = state?.deviceName ?? ''
  visible.value = true
  await nextTick()
  modal.value?.showModal()
  heading.value?.focus()
}

function close(sync = false) {
  modal.value?.close()
  visible.value = false
  if (sync) emit('sync')
}

async function skip() {
  if (busy.value) return
  if (running.value && step.value !== FINAL) {
    const changed = info.value?.name !== name.value.trim() || info.value?.deviceName !== deviceName.value.trim()
    if ((changed || info.value?.firstRun) && !(await saveNames())) return
  } else if (step.value !== FINAL && info.value?.firstRun && !(await run({action:'skip'}))) return
  close()
}

async function install() {
  const { tier, regions, ai } = plan.value
  if (await run({action:'install', confirmed:true, tier, regions:[...regions], ai})) job.value = true
}

function saveNames() {
  if (!valid.value) return
  return run({action:'finish', name:name.value.trim(), deviceName:deviceName.value.trim()})
}

async function finish() {
  if (await saveNames()) step.value = FINAL
}

watch(step, async () => {
  error.value = ''
  await nextTick()
  heading.value?.focus()
  heading.value?.parentElement?.scrollTo(0,0)
})

watch(() => visible.value && running.value && step.value >= REVIEW, active => {
  clearInterval(timer)
  if (active) timer = setInterval(() => {
    if (!busy.value && !polling) void run({action:'status'}, true)
  }, POLL_MS)
})
onMounted(() => open(true))
onBeforeUnmount(() => { clearInterval(timer); requestId++ })
defineExpose({ open: () => open() })
</script>

<template>
  <dialog v-if="visible" ref="modal" data-welcome aria-labelledby="setup-title" @cancel.prevent="skip">
    <SetupTrail :step="step"/>
    <section>
      <header>
        <span>Setup &nbsp;/&nbsp; 0{{ step + 1 }} of 0{{ titles.length }}</span>
        <button v-if="step < FINAL" class="btn quiet" data-skip-setup :disabled="busy" @click="skip">
          {{ running ? 'Save & close' : info?.firstRun ? 'Skip setup' : 'Close' }}
        </button>
      </header>
      <div class="body">
        <h1 id="setup-title" ref="heading" tabindex="-1">{{ titles[step] }}</h1>
        <template v-if="info && summary">
          <template v-if="step === 0">
            <p>Build a library you can use without internet. Choose what to keep on this Mac and review every download before it starts.</p>
            <div class="names">
              <label>Your name <span>Optional</span>
                <input v-model="name" class="field" data-setup-name placeholder="First name or alias" :maxlength="DEVICE_NAME_MAX"/>
                <small>Saved only on this Mac.</small>
              </label>
              <label>Device name
                <input v-model="deviceName" class="field" data-device-name required :maxlength="DEVICE_NAME_MAX"/>
                <small>Visible to people you share plans with.</small>
              </label>
            </div>
            <p v-if="!valid" class="notice warn">Use a device name. Avoid invisible formatting characters in either name.</p>
            <div class="folder">
              <div>
                <strong>Data &amp; downloads</strong>
                <code>{{ info.dataDir }}</code>
                <p>{{ summary.free }}</p>
              </div>
              <button class="btn" data-choose-folder :disabled="busy" @click="run({action:'chooseFolder'})">Choose folder</button>
            </div>
            <p class="hint">Switching folders restarts Collapse and leaves existing files in place. Use a private folder outside cloud drives and source checkouts.</p>
          </template>
          <DownloadChoices v-else-if="step < REVIEW" v-model="plan" :step="step" :info="info"/>
          <template v-else-if="step === REVIEW">
            <div v-if="job" class="notice" :class="{warn:failed}" role="status">
              <strong>{{ running ? 'Downloading' : failed ? 'Setup interrupted' : 'Downloads complete' }}</strong>
              <progress v-if="running" aria-label="Installing selections"/>
              <p>{{ info.message }}</p>
              <button v-if="failed" type="button" class="btn" @click="job=false;step=1">Change downloads</button>
              <p v-if="running">Keep Collapse open. Check progress from Options while you work.</p>
            </div>
            <p v-else-if="summary.requested">Downloads need an internet connection. You can also save your names and get these files later from Options.</p>
            <p v-else>You can start offline with your local records. Open setup from Options to add downloads later.</p>
            <dl>
              <dt>This Mac</dt><dd>{{ [name.trim(), deviceName.trim()].filter(Boolean).join(' · ') }}</dd>
              <dt>Folder</dt><dd>{{ info.dataDir }}</dd>
              <dt>Library</dt><dd>{{ summary.tier ? summary.tier.id.charAt(0).toUpperCase() + summary.tier.id.slice(1) + ' · ' + summary.tier.packs + ' packs and Kiwix' : 'No new packs' }}</dd>
              <dt>Maps</dt>
              <dd>{{ summary.maps.map(item => item.name).join(', ') || 'No new regions' }}
                <p v-if="summary.maps.length">Plus {{ summary.extra.map(item => item.name).join(', ') }}, place names and climate data.</p>
              </dd>
              <dt>Local AI</dt><dd>{{ plan.ai ? info.chat + ' + ' + info.embedding : 'No new models' }}</dd>
            </dl>
            <div v-if="summary.requested" class="estimate">
              <div v-if="summary.tier || summary.maps.length" class="row">
                <strong>Library &amp; maps ≈ {{ summary.storage }}{{ summary.unknown ? ' + unknown sizes' : '' }}</strong>
                <span>{{ summary.free }}</span>
              </div>
              <p v-if="summary.tier || summary.maps.length">Allow extra space for tools, datasets and a 10 GB reserve.</p>
              <p v-if="plan.ai">Models need up to tens of GB separately on the Ollama drive.</p>
              <p v-if="summary.warn && !job" class="notice warn">The full selection may exceed free space. Setup checks missing files before downloading.</p>
            </div>
          </template>
          <template v-else>
            <p>Your names are saved. You can return to setup anytime from Options.</p>
            <p class="notice" :class="{warn:!ready}" data-availability>{{ running ? 'Downloads still running. Keep Collapse open.' : failed ? 'Setup interrupted. Retry from Options when connected.' : ready ? 'Downloads complete. Reopen Collapse and verify them in Content.' : 'Local records are available. No new downloads were completed.' }}</p>
            <p>Check Content for installed books and maps. Local AI {{ info.chatReady ? 'model detected. Test it in Ask.' : 'model unavailable.' }}</p>
            <div class="sync">
              <div class="row"><AppIcon name="sync"/><strong>Device Sync</strong><span class="chip">Optional</span></div>
              <p>Pair trusted Macs without an account to sync encrypted plans, notes, people, supplies, pins and routes. Conversations stay on this Mac.</p>
              <p>Review the relay and approve pairing in Device Sync. You can keep working offline.</p>
              <button class="btn" data-view-sync @click="close(true)">Review Device Sync ↗</button>
            </div>
          </template>
        </template>
      </div>
      <p v-if="error" class="notice bad" role="alert">{{ error }}</p>
      <footer>
        <button v-if="error" class="btn quiet" @click="close()">Close for now</button>
        <button v-else-if="step && step < FINAL && !running && !ready" class="btn quiet" :disabled="busy"
          data-back @click="job = false; step--">← Back</button>
        <div class="spacer"/>
        <button v-if="!info || step === 2 || step === 3" class="btn" :disabled="busy"
          data-recheck @click="info ? run({ action:'status' }) : open()">{{ busy ? 'Checking…' : 'Recheck' }}</button>
        <button v-if="info && step < REVIEW" class="btn primary" data-next :disabled="busy || !valid"
          @click="step++">{{ step === 3 ? 'Review' : 'Continue' }} →</button>
        <template v-else-if="info && step === REVIEW">
          <button class="btn" data-finish :class="{primary: ready || !summary?.requested || running}" :disabled="busy || !valid" @click="finish">
            {{ running || ready || !summary?.requested ? 'Save & continue' : failed ? 'Finish for now' : 'Save without downloads' }}
          </button>
          <button v-if="failed" class="btn primary" :disabled="busy" data-retry @click="install">Retry</button>
          <button v-else-if="!job && summary?.requested" class="btn primary" data-download :disabled="busy" @click="install">Start downloads</button>
        </template>
        <button v-else-if="step === FINAL" class="btn primary" data-close-setup @click="close()">Open Collapse →</button>
      </footer>
    </section>
  </dialog>
</template>

<style scoped>
dialog {width:min(960px,95vw); height:min(690px,93vh); max-width:none; max-height:none; padding:0; border:0; border-radius:21px; background:var(--panel); color:var(--text); overflow:hidden; box-shadow:0 24px 90px #0006;}
dialog[open] {display:grid; grid-template-columns:29% minmax(0,1fr);}
dialog::backdrop {background:#061b1bee; backdrop-filter:blur(8px);}
section {display:flex; flex-direction:column; min-height:0; min-width:0; --pad:clamp(24px,4vw,50px);}
header,footer {display:flex; align-items:center; gap:10px; padding:clamp(14px,2.8vh,26px) var(--pad); flex-shrink:0;}
header {justify-content:space-between; color:var(--accent); text-transform:uppercase; font:600 12px var(--mono); letter-spacing:.09em;}
header button {font-family:system-ui; margin-right:-12px;}
.body {display:flex; flex-direction:column; gap:clamp(12px,2.1vh,20px); padding:4px var(--pad) 18px; flex:1; overflow:auto; overflow-wrap:anywhere;}
.body > * {flex-shrink:0;}
h1 {font:normal clamp(31px,3.5vw,42px)/1.12 var(--display); letter-spacing:-.04em; outline:none;}
p {color:var(--muted);}
.body > p:first-of-type:not(.hint) {font-size:15px; line-height:1.55;}
.names {display:grid; grid-template-columns:1fr 1fr; gap:18px; margin:7px 0;}
.names label {font-weight:600;}
.names span,small {font-size:12px; color:var(--muted); font-weight:400;}
.names span {margin-left:4px;}
.names input {margin:7px 0; min-height:40px; font-weight:400;}
.folder,.sync,.estimate {padding:16px 18px; background:var(--panel-2); border-radius:var(--radius); border:1px solid var(--line);}
.folder {display:flex; align-items:center; justify-content:space-between; gap:14px;}
.folder code {display:block; margin:6px 0;}
.folder p,.hint,.estimate,.notice {font-size:var(--text-s);}
.sync,.estimate {display:grid; gap:9px;}
.sync {padding:23px; margin-top:12px; gap:16px; justify-items:start;}
.sync svg {color:var(--accent);}
dl {display:grid; grid-template-columns:auto 1fr; gap:12px 22px; margin:4px 0;}
dt {font-weight:600;}
dd {margin:0;}
dd::first-letter {text-transform:uppercase;}
.estimate .row {justify-content:space-between; flex-wrap:wrap;}
.notice p {color:inherit;}
progress {display:block; width:100%; margin:6px 0; accent-color:var(--accent);}
section > .notice {margin:8px var(--pad);}
footer {border-top:1px solid var(--line); background:var(--panel-2);}
footer .btn {height:39px;}
.spacer {flex:1;}
@media(max-height:680px){
  header,footer {padding-block:12px;}
  .body {gap:11px;}
  .names {margin:0;}
  .folder,.estimate {padding:12px;}
  dl {gap:8px 16px;}
}
</style>
