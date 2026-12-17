<script setup lang="ts">
import { ref } from 'vue'
import type { VaultCommand, VaultStatus } from '../../../../shared/vault'
defineProps<{ history: NonNullable<VaultStatus['history']>; busy: boolean }>()
const emit = defineEmits<{act:[command:VaultCommand]}>()
const chosen = ref('')
</script>
<template>
  <details class="card">
    <summary>Restore recent changes on this Mac ({{ history.length }})</summary>
    <p>This encrypted local history keeps records replaced or removed by sync. Disconnecting clears it. Restored records sync on the next check.</p>
    <div v-for="row in history" :key="row.id" class="entry">
      <strong>{{ row.key }}</strong>
      <p>Before {{ new Date(row.at).toLocaleString() }}</p>
      <button v-if="chosen !== row.id" class="btn small" :disabled="busy" @click="chosen=row.id">Restore…</button>
      <div v-else>
        <p>Replace the synced change with this earlier copy? A newer edit will block the restore.</p>
        <button class="btn small" @click="chosen=''">Cancel</button>
        <button class="btn small primary" :disabled="busy" @click="emit('act',{action:'restore',id:row.id});chosen=''">Confirm restore</button>
      </div>
    </div>
  </details>
</template>
<style scoped>
summary {cursor:pointer;font-weight:600}
p {color:var(--muted);margin:8px 0}
.entry {border-top:1px solid var(--line);padding:12px 0}
button { margin-right:6px }
</style>
