<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'

const props = defineProps<{ code: string; prepared: boolean; confirming: boolean }>()
const emit = defineEmits<{ dismiss: []; cancel: []; confirm: [] }>()
const modal = ref<HTMLDialogElement>()
const saved = ref(false)
onMounted(() => modal.value?.showModal())
watch(() => props.code, () => { saved.value = false })

function cancel() {
  if (props.prepared && !props.confirming) emit('cancel')
}
</script>

<template>
  <dialog ref="modal" @cancel.prevent="cancel" aria-labelledby="save-title">
    <div class="stack" v-if="code">
      <h3 id="save-title">Save your recovery code</h3>
      <p v-if="prepared">Save this code privately before contacting the relay. This Mac will start syncing only when you choose Create sync group.</p>
      <p v-else class="notice warn">Creation wasn’t confirmed. Save this code in case the request reached the relay. Try Recover before creating another group.</p>
      <p>This is the only time it appears. Write it down and store it separately from your devices and relay address.</p>
      <code>{{ code }}</code>
      <p class="notice warn">Anyone with this code can take over the group and read your synced records. Never use it as a pairing invitation.</p>
      <label><input v-model="saved" type="checkbox" data-saved/> I’ve saved the code privately.</label>
      <div v-if="prepared" class="row">
        <button class="btn" type="button" data-cancel-create @click="cancel">Cancel</button>
        <button class="btn primary" type="button" :disabled="!saved" data-create-confirmed @click="saved && emit('confirm')">Create sync group</button>
      </div>
      <button v-else class="btn primary" type="button" :disabled="!saved" data-dismiss @click="emit('dismiss')">Done</button>
    </div>
    <h3 v-else id="save-title" role="status">{{ confirming ? 'Creating your sync group…' : 'Preparing your code…' }}</h3>
  </dialog>
</template>
<style scoped>
dialog { max-width:min(450px,90vw); border:1px solid var(--line); background:var(--panel); color:var(--text); box-shadow:var(--shadow-2); border-radius:var(--radius); padding:26px; }
dialog::backdrop { background:#071512b5; }
h3 { font:normal 25px/1.15 var(--display); }
code { padding:14px; background:var(--panel-2); border-radius:var(--radius-s); font:600 var(--text-m)/1.55 var(--mono); overflow-wrap:anywhere; user-select:all; }
.row { justify-content:flex-end; flex-wrap:wrap; }
</style>
