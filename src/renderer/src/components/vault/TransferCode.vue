<script setup lang="ts">
import { ref, watch } from 'vue'
const props = defineProps<{ code: string; label: string }>()
const area = ref<HTMLTextAreaElement>()
const feedback = ref('')
watch(() => props.code, () => { feedback.value = '' })
async function copy() {
  try {
    await navigator.clipboard.writeText(props.code)
    feedback.value = 'Copied'
  } catch {
    area.value?.select()
    feedback.value = 'Press ⌘C to copy'
  }
}
</script>
<template>
  <label class="label">
    <span>{{ label }}</span>
    <textarea class="field" readonly spellcheck="false" rows="2" ref="area" :value="code" @focus="area?.select()"/>
  </label>
  <div class="row">
    <button class="btn small" type="button" @click="copy">Copy {{ label.toLowerCase() }}</button>
    <span role="status">{{ feedback }}</span>
  </div>
</template>
<style scoped>
label.label { margin:0; }
textarea.field { margin-top:5px; font:var(--text-xs)/1.5 var(--mono); resize:vertical; }
[role="status"] { font-size:var(--text-s); color:var(--muted); }
</style>
