<script setup lang="ts">
import { computed, ref } from 'vue'
import type { VaultCommand } from '../../../../shared/vault'
import AppIcon from '../AppIcon.vue'

const props = defineProps<{ busy: boolean; hostedOrigin?: string }>()
const emit = defineEmits<{ act: [command: VaultCommand] }>()
const modes = {
  create: { name: 'Start here', title: 'Set up the first Mac', label: 'Setup token', hint: 'Use the private token from your Cloudflare Worker setup.', button: 'Prepare recovery code' },
  join: { name: 'Join', title: 'Pair with another Mac', label: 'Invitation', hint: 'On the owner Mac, choose Invite a Mac. Paste its invitation here within five minutes.', button: 'Generate pairing proof' },
  recover: { name: 'Recover', title: 'Replace the owner Mac', label: 'Recovery code', hint: 'Enter the code saved when you created the group.', button: 'Recover group' },
}
type Mode = keyof typeof modes
const mode = ref<Mode>('create')
const copy = computed(() => modes[mode.value])
const hosted = ref(!!props.hostedOrigin)
const address = ref('')
const endpoint = computed(() => hosted.value && props.hostedOrigin ? props.hostedOrigin : address.value)
const tokenless = computed(() => hosted.value && mode.value === 'create')
const secret = ref('')
const consent = ref(false)
const replace = ref(false)
const trusted = ref(false)
const codeValid = computed(() => mode.value === 'join' ? !!secret.value.trim() : /^[A-Za-z0-9_-]{43}$/.test(secret.value.trim()))
const valid = computed(() => consent.value && (tokenless.value || codeValid.value) && endpoint.value.trim().startsWith('https://') && (mode.value !== 'join' || trusted.value) && (mode.value !== 'recover' || replace.value))

function switchMode(next: Mode) {
  mode.value = next
  secret.value = ''
  consent.value = false
  replace.value = false
  trusted.value = false
}

function provider(useHosted: boolean) {
  switchMode(mode.value)
  hosted.value = useHosted
  address.value = ''
}

function submit() {
  if (!valid.value) return
  const base = { endpoint: endpoint.value.trim(), consent: true as const }
  const value = secret.value.trim()
  switchMode(mode.value)
  if (mode.value === 'create') emit('act', { action: 'create', ...base, setup: tokenless.value ? 'public' : value })
  if (mode.value === 'join') emit('act', { action: 'join', ...base, invite: value })
  if (mode.value === 'recover') emit('act', { action: 'recover', ...base, recovery: value })
}
</script>

<template>
  <form autocomplete="off" @submit.prevent="submit" data-vault-setup>
    <fieldset class="stack" :disabled="busy">
      <div class="modes" role="group" aria-label="Connect this Mac">
        <button v-for="(option, key) in modes" :key="key" type="button" :aria-pressed="mode === key" :data-mode="key" @click="switchMode(key)">{{ option.name }}</button>
      </div>
      <h3>{{ copy.title }}</h3>
      <div class="modes" role="group" aria-label="Relay">
        <button type="button" :aria-pressed="hosted" data-public @click="provider(true)">Public relay</button>
        <button type="button" :aria-pressed="!hosted" data-private @click="provider(false)">Private Worker</button>
      </div>
      <div v-if="hosted">
        <strong v-if="hostedOrigin" class="origin">{{ hostedOrigin }}</strong>
        <p class="hint">Pair up to 5 Macs per group. After 90 days without a successful sync, the relay copy expires. A one-way group marker remains to block replay. Local files stay on each Mac.</p>
        <p class="hint">Cloudflare handles your IP address, encrypted records and device identifiers. No account needed.</p>
      </div>
      <div v-if="!hosted || !hostedOrigin">
        <label for="endpoint"  class="label">Relay URL</label>
        <input id="endpoint" v-model="address" type="url" class="field" placeholder="https://your-relay.workers.dev" maxlength="256" required spellcheck="false" @input="consent = trusted = replace = false" />
        <p class="hint">Use the same trusted HTTPS address on every Mac.</p>
      </div>
      <div v-if="!tokenless">
        <label for="secret"  class="label">{{ copy.label }}</label>
        <textarea v-if="mode === 'join'" id="secret" v-model="secret" class="field" rows="2" maxlength="32768" @input="consent = trusted = replace = false" required spellcheck="false" />
        <input v-else id="secret" :key="mode" v-model="secret" class="field" type="password" autocomplete="new-password" maxlength="128" placeholder="43 characters" @input="consent = replace = false" required />
        <p class="hint">{{ copy.hint }}</p>
        <p v-if="secret && !codeValid" class="hint" role="alert">Check the code and paste it in full.</p>
      </div>
      <label v-if="mode === 'join'" class="consent notice">
        <input v-model="trusted" type="checkbox" data-trust required />
        I received this invitation directly from the owner Mac and verified its relay URL in person.
      </label>
      <label v-if="mode === 'recover'" class="consent notice warn">
        <input v-model="replace" type="checkbox" data-replace required />
        This Mac will replace all paired devices. I’ll need to invite them again.
      </label>
      <p class="hint">Avoid syncing the same plan via Syncthing. An incoming edit can detach it from its shared folder.</p>
      <label class="consent">
        <input v-model="consent" type="checkbox" data-consent required />
        Sync all plans, notes, people, supplies, pins and routes automatically with every paired Mac.
      </label>
      <button type="submit" class="btn primary" :disabled="!valid" data-connect>{{ busy ? 'Working…' : copy.button }} <AppIcon name="send" :size="16"/></button>
    </fieldset>
  </form>
</template>

<style scoped>
.origin { overflow-wrap:anywhere; font-size:var(--text-s); }
fieldset { border:0; padding:0; margin:0; min-inline-size:0; gap:17px; }
h3 { font:normal 25px/1.15 var(--display); letter-spacing:-.02em; margin:3px 0 0; }
.modes { display:flex; border-radius:10px; padding:4px; background:var(--idle-bg); }
.modes button { font-weight:550; font-size:var(--text-s); background:none; border:none; color:var(--muted); flex:1; padding:7px 4px; border-radius:7px; cursor:pointer; }
.modes button[aria-pressed="true"] { background:var(--panel); color:var(--accent); box-shadow:var(--shadow-1); }
.modes button:enabled:hover { color:var(--text); }
.hint { color:var(--muted); font-size:var(--text-s); margin-top:5px; }
.hint[role="alert"] { color:var(--bad); }
.consent { display:flex; align-items:flex-start; gap:10px; cursor:pointer; font-size:var(--text-s); }
.consent input { margin:2px 0 0; accent-color:var(--accent); width:16px; height:16px; flex:none; }
.btn { min-height:38px; }
textarea { resize:vertical; }
</style>
