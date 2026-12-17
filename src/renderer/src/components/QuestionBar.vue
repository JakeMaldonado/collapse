<script setup lang="ts">
import { ref } from 'vue'
import { ask, askDraft, sendQuestion, stopAnswer } from '../askStore'
import AppIcon from './AppIcon.vue'

const mode = ref<'local' | 'claude'>('local')
const fromMap = ref(askDraft.value.startsWith('I am at '))
async function submit() {
  const text = askDraft.value.trim()
  if (!text || ask.busy) return
  const provider = mode.value === 'claude' && !fromMap.value ? 'claude' : undefined
  askDraft.value = ''
  fromMap.value = false
  await sendQuestion(text, provider)
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    void submit()
  }
}
</script>
<template>
  <form class="composer" @submit.prevent="submit">
    <textarea v-model="askDraft" rows="2" maxlength="8000" placeholder="What would you like to know?" aria-label="Your question" data-ask-input @keydown="onKeydown" />
    <div class="controls">
      <label>
        <AppIcon :name="mode === 'claude' ? 'cloud' : 'device'" :size="17" />
        <select v-model="mode" :disabled="ask.busy || fromMap" aria-label="Answer with" data-provider>
          <option value="local">Qwen · Local</option>
          <option value="claude">Claude · Online</option>
        </select>
      </label>
      <small v-if="fromMap">Location prompts stay local</small>
      <small v-else-if="mode === 'local'">On this Mac</small>
      <small v-else>Only this question goes to Claude. Qwen takes over offline.</small>
      <button v-if="ask.busy" type="button" class="btn" data-ask-stop @click="stopAnswer">Stop</button>
      <button v-else type="submit" class="btn primary" :disabled="!askDraft.trim()" data-ask-send>
        {{ mode === 'claude' ? 'Ask Claude' : 'Ask' }} <AppIcon name="send" :size="18"/>
      </button>
    </div>
  </form>
</template>
<style scoped>
.composer { padding: 18px 18px 14px; background: var(--panel); border: 1px solid var(--line-strong); border-radius: 17px; box-shadow: var(--shadow-2); }
.composer:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--focus); }
textarea { display:block; width:100%; padding:0 3px; background:none; resize:none; border:0; outline:none; font-size:17px; line-height:1.5; }
textarea::placeholder { color:var(--faint); }
.controls, label { display:flex; align-items:center; gap:10px; }
.controls { margin-top:12px; }
label { padding:6px 9px; color:var(--text); background:var(--panel-2); border:1px solid var(--line); border-radius:8px; gap:5px; }
label svg { color:var(--accent); }
select { background:transparent; border:0; cursor:pointer; font-size:13px; font-weight:550; }
small { font-size:12px; color:var(--muted); }
.btn { margin-left:auto; height:36px; border-radius:9px; }
@container (max-width:520px) { .controls {flex-wrap:wrap} small {order:3;width:100%} }
</style>
