<script setup lang="ts">
import { ref } from 'vue'
import TransferCode from './TransferCode.vue'
import type { VaultCommand, VaultReply } from '../../../../shared/vault'

const props = defineProps<{ invitation: string; busy: boolean; send: (command: VaultCommand) => Promise<VaultReply | undefined> }>()
const emit = defineEmits<{ close: [] }>()
const proof = ref('')
const expected = ref('')
const typed = ref('')

async function check() {
  const result = await props.send({ action: 'check', proof: proof.value.trim() })
  expected.value = result?.fingerprint ?? ''
  typed.value = ''
}

async function admit() {
  if (!expected.value || typed.value !== expected.value) return
  const result = await props.send({ action: 'admit', fingerprint: typed.value })
  if (result) emit('close')
}
</script>

<template>
  <section class="card stack">
    <h3>Invite a trusted Mac</h3>
    <template v-if="!expected">
      <p>On the other Mac, open Device Sync → Join. Transfer this invitation directly within five minutes. Verify the relay URL together.</p>
      <TransferCode :code="invitation" label="Invitation"/>
      <div>
        <label for="proof" class="label">Proof from the other Mac</label>
        <textarea class="field" id="proof" v-model="proof" rows="2" maxlength="32768" placeholder="Paste its pairing proof" spellcheck="false" :disabled="busy" />
      </div>
    </template>
    <template v-else>
      <p>Read the fingerprint directly from the other Mac. Type it exactly, including capital letters. If you can’t verify it in person, cancel.</p>
      <div>
        <label for="fingerprint" class="label">Fingerprint on the other Mac</label>
        <input id="fingerprint" class="field" v-model="typed" autocomplete="off" spellcheck="false" maxlength="256" :disabled="busy"/>
      </div>
      <p v-if="typed.length >= expected.length && typed !== expected" class="notice bad" role="alert">Fingerprints differ. Check both Macs before continuing.</p>
      <p v-if="typed === expected" class="notice warn">Fingerprints match. Approving grants access to all synced records, including health details and locations.</p>
    </template>
    <div class="row">
      <button class="btn" :disabled="busy" @click="emit('close')">Cancel</button>
      <button v-if="!expected" class="btn primary" :disabled="busy || !proof.trim()" data-check @click="check">Check proof</button>
      <button v-else class="btn primary" :disabled="busy || typed !== expected" data-admit @click="admit">Approve Mac</button>
    </div>
  </section>
</template>
