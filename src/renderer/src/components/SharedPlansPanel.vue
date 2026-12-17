<script setup lang="ts">
import { ref } from 'vue'
import type { SyncSettings } from '../../../shared/types'

defineProps<{ settings: SyncSettings | null }>()
const emit = defineEmits<{ changed: [] }>()
const problem = ref<string | null>(null)
// A repeated change event for the same text must not save the name twice.
let lastSent: string | null = null

async function chooseFolder(): Promise<void> {
  const result = await window.lbc.chooseSharedPlansFolder()
  if (!result.ok) problem.value = result.reason
  else if (result.value) emit('changed')
}

async function renameDevice(event: Event, previous: string): Promise<void> {
  const input = event.target as HTMLInputElement
  if (input.value === lastSent) return
  lastSent = input.value
  const result = await window.lbc.setDeviceName(input.value)
  if (result.ok) {
    problem.value = null
    emit('changed')
  } else {
    problem.value = result.reason
    input.value = previous
  }
}
</script>

<template>
  <details class="sharing card" data-sharing>
    <summary>Shared folder with Syncthing</summary>
    <p class="muted">
      Syncthing copies shared plans between computers. Anyone with folder access can read the files, including locations and names. Use a dedicated folder. For encrypted syncing of personal records, use Device Sync in the sidebar.
    </p>
    <p v-if="problem" class="notice bad" role="alert" data-sharing-problem>{{ problem }}</p>
    <div class="sharing-row">
      <div class="sharing-folder">
        <span class="muted">Shared plans folder</span>
        <span v-if="settings?.sharedPlansFolder" class="path" data-shared-folder>{{ settings.sharedPlansFolder }}</span>
        <span v-else class="muted">None chosen yet</span>
      </div>
      <button type="button" class="btn small" data-choose-shared-folder @click="chooseFolder">{{ settings?.sharedPlansFolder ? 'Change folder' : 'Choose folder' }}</button>
    </div>
    <label class="sharing-name">
      <span class="muted">This computer's name</span>
      <input class="field" type="text" maxlength="60" data-device-name :value="settings?.deviceName ?? ''" @change="renameDevice($event, settings?.deviceName ?? '')" />
    </label>
  </details>
</template>

<style scoped>
.sharing { margin-bottom: 16px; }
.sharing summary { cursor: pointer; font-weight: 650; }
.sharing p { margin: 8px 0; font-size: var(--text-s); }
.sharing-row { display: flex; justify-content: space-between; gap: 12px; align-items: center; flex-wrap: wrap; }
.sharing-folder { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.path { font-family: var(--mono, monospace); font-size: var(--text-s); overflow-wrap: anywhere; }
.sharing-name { display: flex; flex-direction: column; gap: 4px; margin-top: 12px; max-width: 360px; font-size: var(--text-s); }
</style>
