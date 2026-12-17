<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import type { CopyResult } from '../../../shared/field'
import AppIcon from './AppIcon.vue'

type Action = 'backup' | 'restore'
const busy = ref<Action | null>(null)
const complete = shallowRef<{ mode: Action; copy: CopyResult } | null>(null)
const error = ref('')
const emit = defineEmits<{ busy: [value: boolean] }>()

async function copy(mode: Action) {
  if (busy.value) return
  busy.value = mode
  emit('busy', true)
  complete.value = null
  error.value = ''
  try {
    const result = await window.lbc.copyRecords(mode)
    if (!result.ok) {
      error.value = result.reason.includes('integrity') ? 'This copy failed its integrity check. Try a different backup.'
        : mode === 'backup' ? 'Could not verify the backup. Check the records, folder permissions and available space. The limit is 64 MiB.'
          : 'Restore failed. Check the backup file and destination. Your current records are unchanged.'
    } else if (result.value) {
      complete.value = { mode, copy: result.value }
    }
  } catch {
    error.value = 'Could not confirm the copy. Check the selected folder before retrying.'
  } finally {
    busy.value = null
    emit('busy', false)
  }
}
</script>

<template>
  <section class="card" data-recovery aria-label="Records backup and recovery">
    <h3><AppIcon name="content" /> Record backups</h3>
    <p>Save plans, people, supplies, notes, pins and routes in a new folder. Restore into a separate folder without replacing current records.</p>
    <p class="privacy"><strong>Unencrypted.</strong> Choose a private location outside shared and synced folders. Only restore files you trust.</p>
    <div class="buttons">
      <button class="btn" data-backup :disabled="!!busy" @click="copy('backup')">{{ busy === 'backup' ? 'Verifying…' : 'Back up records…' }}</button>
      <button class="btn" data-restore :disabled="!!busy" @click="copy('restore')">{{ busy === 'restore' ? 'Restoring…' : 'Restore a copy…' }}</button>
    </div>
    <p v-if="error" role="alert" class="notice bad">{{ error }}</p>
    <div v-if="complete" role="status" class="notice ok" data-copy-result>
      <strong>{{ complete.mode === 'backup' ? 'Verified backup' : 'Verified restore' }} · {{ complete.copy.count }} {{ complete.copy.count === 1 ? 'record' : 'records' }}</strong>
      <code>{{ complete.copy.path }}</code>
      <p v-if="complete.mode === 'restore'">Open this folder in Finder to inspect the records. To switch profiles, note your current folder first, then use Change folder below. Collapse restarts on the restored copy.</p>
    </div>
    <details>
      <summary>What stays on this Mac?</summary>
      <p>Conversations, drafts, downloaded maps, books, documents, models, preferences, pairing keys and sync history stay out of this backup. Keep a separate copy of your offline resources.</p>
      <p>Choose a <code>.collapse-records</code> file to rehearse recovery. Collapse checks the contents and reads the restored records back. This checks for damage and cannot verify the sender.</p>
    </details>
  </section>
</template>

<style scoped>
h3, .buttons { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
h3 { margin: 0 0 6px; font-size: var(--text-xl); }
h3 svg { color: var(--accent); }
p, details { color: var(--muted); font-size: var(--text-s); margin: 6px 0 0; }
.privacy { color: var(--warn); }
.buttons { margin: 14px 0 10px; }
.notice { margin: 12px 0; }
.notice code { display: block; margin-top: 5px; overflow-wrap: anywhere; }
.notice p { color: inherit; }
summary { cursor: pointer; }
</style>
