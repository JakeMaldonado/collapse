<script setup lang="ts">
import { ref } from 'vue'
import type { VaultCommand, VaultConflict } from '../../../../shared/vault'

defineProps<{ conflicts: VaultConflict[]; busy: boolean }>()
const emit = defineEmits<{ act: [command: VaultCommand] }>()
const choices = { local: 'This Mac', remote: 'Sync group' } as const
const selected = ref<Extract<VaultCommand, {action:'resolve'}>>()

function readable(text: string) {
  try { return JSON.stringify(JSON.parse(text), null, 2) }
  catch { return text }
}
</script>

<template>
  <section v-if="conflicts.length" class="stack">
    <h3>Review conflicting changes ({{ conflicts.length }})</h3>
    <p class="muted">Both versions are saved here. Choose which version should sync to all devices.</p>
    <details v-for="item in conflicts" :key="item.token" class="card">
      <summary>{{ item.key }}</summary>
      <div v-for="(name, choice) in choices" :key="choice">
        <h2>{{ name }}</h2>
        <pre v-if="item[choice] !== null" tabindex="0">{{ readable(item[choice]) }}</pre>
        <p v-else class="notice warn">Deleted</p>
        <button :disabled="busy" class="btn small" :data-choice="choice" @click="selected = { action:'resolve', key:item.key, token:item.token, choice }">{{ item[choice] === null ? 'Use deletion' : 'Use this version' }}</button>
      </div>
      <div v-if="selected && selected.token === item.token && selected.key === item.key" class="notice warn">
        <p>Apply the choice from {{ choices[selected.choice] }} and discard the other version?</p>
        <button class="btn" :disabled="busy" @click="selected = undefined">Cancel</button>
        <button class="btn primary" :disabled="busy" data-resolve @click="emit('act', selected); selected = undefined">Confirm choice</button>
      </div>
    </details>
  </section>
</template>

<style scoped>
summary { overflow-wrap:anywhere; cursor:pointer; }
pre { max-height:180px; white-space:pre-wrap; overflow-wrap:anywhere; overflow:auto; background:var(--panel-2); font:var(--text-xs)/1.5 var(--mono); padding:12px; }
.btn { margin:8px 8px 0 0; }
.notice { margin-top:10px; }
</style>
