<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { VaultCommand, VaultReply, VaultStatus } from '../../../shared/vault'
import AppIcon from '../components/AppIcon.vue'
import SaveRecovery from '../components/vault/SaveRecovery.vue'
import SyncScope from '../components/vault/SyncScope.vue'
import TransferCode from '../components/vault/TransferCode.vue'
import VaultConflicts from '../components/vault/VaultConflicts.vue'
import VaultHistory from '../components/vault/VaultHistory.vue'
import VaultInvite from '../components/vault/VaultInvite.vue'
import VaultSetup from '../components/vault/VaultSetup.vue'

const headings = {
  off: 'Local only', joining: 'Awaiting approval', paused: 'Sync paused', working: 'Syncing…',
  ready: 'Connected', pending: 'Waiting to sync', locked: 'Sync locked',
}
const POLL_MS = 5000
const status = shallowRef<VaultStatus>()
const issue = ref('')
const pollIssue = ref(false)
const busy = ref<VaultCommand['action']>()
const active = computed(() => status.value?.state === 'ready' || status.value?.state === 'pending')
const invitation = ref('')
const guest = ref<{ proof: string; fingerprint: string }>()
const recovery = ref('')
const prepared = ref(false)
const approvedGuest = ref('')
const confirmation = ref<{ action: 'disconnect' | 'archive' } | { action: 'revoke'; id: string }>()
let timer: ReturnType<typeof setInterval> | undefined
let polling = false
let generation = 0

function receive(reply: VaultReply) {
  status.value = reply.status
  pollIssue.value = false
  if (reply.status.state === 'off') approvedGuest.value = ''
  if (reply.invite) invitation.value = reply.invite
  if (reply.status.conflicts.length || ['paused', 'off', 'locked', 'joining'].includes(reply.status.state)) invitation.value = ''
  if (reply.proof && reply.fingerprint) guest.value = { proof: reply.proof, fingerprint: reply.fingerprint }
  if (reply.status.state !== 'joining') guest.value = undefined
}

async function refresh() {
  if (polling || busy.value) return
  const revision = generation
  polling = true
  try {
    const reply = await window.lbc.vault({ action: 'status' })
    if (revision !== generation) return
    receive(reply)
    if (reply.error) issue.value = reply.error
  } catch {
    if (revision === generation) pollIssue.value = true
  } finally {
    polling = false
  }
}

async function send(command: VaultCommand) {
  if (busy.value) return
  generation++
  busy.value = command.action
  issue.value = ''
  confirmation.value = undefined
  try {
    const reply = await window.lbc.vault({ ...command })
    receive(reply)
    if (command.action === 'create' && reply.recovery) {
      recovery.value = reply.recovery
      prepared.value = !!reply.prepared && !reply.error && reply.status.state === 'off'
    }
    if (reply.error) issue.value = reply.error
    else {
      if (command.action === 'admit') approvedGuest.value = command.fingerprint
      if (command.action === 'revoke') approvedGuest.value = ''
      return reply
    }
  } catch {
    issue.value = 'Could not confirm the result. Check sync status before trying again.'
  } finally {
    busy.value = undefined
  }
}

async function finishSetup(action: 'createConfirmed' | 'cancelCreate') {
  if (!prepared.value || busy.value) return
  recovery.value = ''
  prepared.value = false
  const result = await send({ action })
  if (action === 'createConfirmed' && !result) {
    issue.value += ' If the relay received your request, choose Recover with your saved code before starting again.'
  }
}

function guard(event: BeforeUnloadEvent) {
  if (recovery.value || busy.value === 'create') event.preventDefault()
}

onMounted(() => {
  void refresh()
  timer = setInterval(refresh, POLL_MS)
  window.addEventListener('beforeunload', guard)
})
onBeforeUnmount(() => {
  generation++
  clearInterval(timer)
  if (prepared.value || busy.value === 'create') {
    void window.lbc.vault({ action:'cancelCreate' }).catch(() => {
      console.warn('Could not discard pending setup. Restart Collapse to clear it.')
    })
  }
  window.removeEventListener('beforeunload', guard)
})
</script>

<template>
  <section class="page vault" data-vault>
    <header class="page-header">
      <div>
        <h1>Device Sync</h1>
        <p class="lead">Keep trusted Macs in sync without a Collapse account. Edits save locally and sync when Collapse reconnects.</p>
      </div>
      <span v-if="status" class="chip" :class="{ ok: status.state === 'ready', warn: status.state === 'pending', bad: status.state === 'locked' }" data-vault-state>
        {{ status.approved && status.state === 'joining' ? 'Check fingerprint' : headings[status.state] }}
      </span>
    </header>

    <p v-if="issue" class="notice bad problem" role="alert">{{ issue }}</p>
    <p v-if="pollIssue" class="notice warn problem" role="alert">Status may be out of date. Checking again…</p>
    <p v-if="!status" role="status">Checking this Mac…</p>
    <div v-else class="layout">
      <VaultSetup v-if="status.state === 'off'" class="card setup" :hosted-origin="status.hostedOrigin" :busy="!!busy" @act="send" />
      <div v-else class="stack">
        <section class="card stack">
          <h3>{{ status.state === 'locked' ? 'Check this Mac' : 'Sync activity' }}</h3>
          <p role="status">{{ status.message }}</p>
          <p v-if="status.endpoint" class="muted detail">{{ status.endpoint }}</p>
          <p v-if="status.lastSync" class="detail">Last sync · {{ new Date(status.lastSync).toLocaleString() }}</p>
          <div v-if="status.checkpoint" class="detail">
            <strong>Sync checkpoint</strong>
            <code class="checkpoint" data-checkpoint>{{ status.checkpoint }}</code>
            <p class="muted">Compare this value on both Macs. If one is out of date, choose Sync now on each Mac.</p>
          </div>
          <p v-if="status.state === 'pending'" class="notice warn">If checkpoints still differ after a successful sync with no new edits, the relay may be showing different histories (a fork). Pause both Macs and compare your records before resuming.</p>
          <p v-if="status.state === 'pending'" class="detail muted">If access was revoked, ask the owner for a fresh invitation. Disconnect this Mac before joining again.</p>
          <button v-if="status.state === 'locked'" class="btn" :disabled="!!busy" @click="send({action:'sync'})">Retry Keychain access</button>
          <div v-else class="row">
            <button v-if="status.state === 'paused'" class="btn primary" :disabled="!!busy" data-resume @click="send({action:'resume'})">Resume sync</button>
            <template v-else>
              <button class="btn" data-sync-now :disabled="!!busy || status.state === 'working'" @click="send({action:'sync'})">
                <AppIcon name="sync" :size="16"/> {{ status.state === 'joining' ? 'Check approval' : 'Sync now' }}
              </button>
              <button v-if="status.state !== 'joining'" class="btn quiet" :disabled="!!busy" data-pause @click="send({action:'pause'})">Pause</button>
            </template>
          </div>
        </section>

        <section v-if="status.state === 'joining' && guest" class="card stack">
          <h3>Finish pairing in person</h3>
          <p v-if="status.approved">Check that the owner Mac shows the exact same approved fingerprint in person. If it differs, disconnect without enabling sync.</p>
          <p v-else>Check the relay address on both Macs. Return the proof directly to the owner Mac and compare the fingerprint in person before approving.</p>
          <div>
            <h2>Fingerprint on this Mac</h2>
            <code class="fingerprint" data-fingerprint>{{ guest.fingerprint }}</code>
          </div>
          <button v-if="status.approved" class="btn primary" :disabled="!!busy" data-confirm-guest @click="send({action:'confirm',fingerprint:guest.fingerprint})">Fingerprints match · Enable sync</button>
          <TransferCode v-else :code="guest.proof" label="Pairing proof" />
          <p v-if="!status.approved" class="muted detail">Expired invitation? Disconnect this Mac and start again with a fresh invitation.</p>
        </section>

        <section v-if="approvedGuest && status.id === status.owner" class="stack notice">
          <strong>Approved fingerprint</strong>
          <code data-approved class="fingerprint">{{ approvedGuest }}</code>
          <p>Keep this visible. Compare it in person on the other Mac before enabling sync there.</p>
          <button class="btn small" @click="approvedGuest = ''">Dismiss</button>
        </section>
        <p v-if="invitation" class="notice">If the invitation expires or the group changes, cancel and start again with a fresh invitation.</p>
        <p v-if="status.id === status.owner && status.conflicts.length" class="notice warn">Resolve conflicts before inviting another Mac. Start again with a fresh invitation after review.</p>
        <VaultInvite v-if="invitation" :invitation="invitation" :busy="!!busy || !active" :send="send" @close="invitation = ''"/>

        <VaultConflicts :conflicts="status.conflicts" :busy="!!busy || !active" @act="send"/>
        <VaultHistory v-if="active && status.history?.length" :history="status.history" :busy="!!busy" @act="send" />

        <section v-if="status.id && status.owner && !guest && status.state !== 'joining'" class="card stack">
          <div class="row between">
            <h3>Trusted Macs</h3>
            <button v-if="status.id === status.owner && active && !status.conflicts.length && !invitation && !approvedGuest" class="btn small primary" :disabled="!!busy" data-invite @click="send({action:'invite'})">
              <AppIcon name="plus" :size="15"/> Invite a Mac
            </button>
          </div>
          <div v-for="id in status.members" :key="id" class="device">
            <AppIcon name="device" :size="24"/>
            <div>
              <strong>{{ id === status.id ? 'This Mac' : 'Paired Mac' }}</strong>
              <span v-if="id === status.owner" class="chip">Owner</span>
              <code>{{ id }}</code>
            </div>
            <button v-if="status.id === status.owner && id !== status.id" class="btn small danger" :disabled="!!busy || !active" data-revoke @click="confirmation = {action:'revoke', id}">Revoke</button>
          </div>
          <p class="muted detail">Check the full device ID on the other Mac before revoking access.</p>
        </section>

        <section v-if="confirmation" class="stack notice warn" role="alert">
          <template v-if="confirmation.action === 'revoke'">
            <strong>Revoke access for this Mac?</strong>
            <code>{{ confirmation.id }}</code>
            <p>It will lose access to future changes but keep records already received. Send a fresh invitation to restore access.</p>
          </template>
          <template v-else-if="confirmation.action === 'archive'">
            <strong>Set the locked pairing aside?</strong>
            <p>Retry Keychain access first. This keeps the encrypted file and local records, and stops sync here. Use Recover with your private code or request another invitation. It does not revoke the old device.</p>
          </template>
          <template v-else>
            <strong>Disconnect this Mac?</strong>
            <p>Local records stay here. Disconnecting removes this Mac’s sync setup without revoking it or deleting relay data. Keep your recovery code if this is the owner.</p>
          </template>
          <div class="row">
            <button class="btn" @click="confirmation = undefined">Cancel</button>
            <button class="btn danger" data-confirm :disabled="!!busy || (confirmation.action === 'revoke' && !active)" @click="send(confirmation)">
              {{ confirmation.action === 'revoke' ? 'Revoke access' : confirmation.action === 'archive' ? 'Archive pairing' : 'Disconnect' }}
            </button>
          </div>
        </section>
        <button v-else-if="status.state === 'locked'" class="btn quiet leave" :disabled="!!busy" data-archive @click="confirmation = {action:'archive'}">Archive locked pairing and start over</button>
        <button v-else class="btn quiet danger leave" data-disconnect :disabled="!!busy" @click="confirmation = {action:'disconnect'}">Disconnect this Mac</button>
      </div>
      <SyncScope/>
    </div>
    <SaveRecovery
      v-if="busy === 'create' || busy === 'createConfirmed' || recovery"
      :code="recovery" :prepared="prepared" :confirming="busy === 'createConfirmed'"
      @dismiss="recovery = ''"
      @cancel="finishSetup('cancelCreate')"
      @confirm="finishSetup('createConfirmed')"
    />
  </section>
</template>

<style scoped>
.layout { display:grid; grid-template-columns:minmax(0,1.65fr) minmax(225px,1fr); align-items:start; gap:clamp(20px,3vw,46px); }
.vault { max-width:960px; overflow-wrap:anywhere; }
.page-header .lead { max-width:58ch; }
.page-header .chip { padding:5px 12px; height:auto; }
.setup { padding:clamp(18px,2vw,28px); }
.problem { margin-bottom:18px; }
.row { flex-wrap:wrap; }
.between { justify-content:space-between; }
.leave { align-self:flex-start; }
.detail { font-size:var(--text-s); }
.checkpoint { display:block; margin:5px 0; user-select:all; overflow-wrap:anywhere; }
h2 { margin:0 0 6px; }
.device { display:flex; align-items:center; border-top:1px solid var(--line); padding-top:14px; gap:14px; }
.device svg { color:var(--muted); flex-shrink:0; }
.device .chip { margin-left:7px; }
.device code { display:block; margin-top:4px; color:var(--muted); }
.fingerprint { user-select:all; font:600 var(--text-l)/1.45 var(--mono); color:var(--accent); }
@media(max-width:1080px){.layout{grid-template-columns:minmax(0,1fr) 218px;gap:17px}.page-header .lead{max-width:53ch}.page-header{flex-wrap:nowrap}}
</style>
