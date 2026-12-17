<script setup lang="ts">
import { ref } from 'vue'
import { UNITS, type Units } from '../../../shared/units'
import { units } from '../units'

defineEmits<{ setup: [] }>()
const LABELS: Record<Units, string> = { metric: 'Metric', imperial: 'Imperial' }
const error = ref('')

async function choose(choice: Units, input: HTMLInputElement): Promise<void> {
  const result = await window.lbc.setUnits(choice)
  if (result.ok) {
    units.value = result.value
    error.value = ''
  } else {
    error.value = result.reason
    // The browser already ticked the clicked option; put the tick back on the saved choice.
    const saved = input.closest('fieldset')?.querySelector<HTMLInputElement>(`[data-units="${units.value}"]`)
    if (saved) saved.checked = true
  }
}
</script>

<template>
  <div class="options" data-options-panel>
    <button class="setup" data-open-setup @click="$emit('setup')">Open setup <span aria-hidden="true">↗</span></button>
    <fieldset class="units">
      <legend>Units</legend>
      <label v-for="choice in UNITS" :key="choice" class="choice">
        <input type="radio" name="units" :value="choice" :checked="units === choice" :data-units="choice" @change="choose(choice, $event.target as HTMLInputElement)" />
        <span>{{ LABELS[choice] }}</span>
      </label>
    </fieldset>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.options { margin: 4px 6px 8px; padding: 8px 10px; border-radius: var(--radius-s); background: var(--sidebar-hover); color: var(--sidebar-text); font-size: var(--text-s); }
.setup { display:flex; justify-content:space-between; width:100%; cursor:pointer; padding:4px 0 9px; margin-bottom:9px; color:#ffda9c; background:none; border:0; border-bottom:1px solid #ffffff26; }
.setup:hover { text-decoration:underline; }
.units { border: 0; margin: 0; padding: 0; }
.units legend { padding: 0; margin-bottom: 4px; color: var(--sidebar-muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; }
.choice { display: flex; align-items: center; gap: 8px; padding: 3px 0; cursor: pointer; }
.error { margin: 6px 0 0; color: var(--sidebar-text); }
</style>
