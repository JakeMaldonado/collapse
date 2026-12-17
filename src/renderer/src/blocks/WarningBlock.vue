<script setup lang="ts">
import type { WarningBlock } from '../../../shared/blocks/types'

defineProps<{ block: WarningBlock }>()
</script>

<template>
  <aside class="warning" role="note" data-block="warning">
    <span class="sign" aria-hidden="true">!</span>
    <div>
      <p class="title">{{ block.title || 'Warning' }}</p>
      <p class="text">{{ block.text }}</p>
    </div>
  </aside>
</template>

<style scoped>
.warning { display: flex; gap: 12px; padding: 12px 14px; border-radius: var(--radius); background: var(--warn-bg); color: var(--warn); border: 1px solid var(--line); border-left: 4px solid var(--warn); }
.sign { flex: none; width: 22px; height: 22px; border-radius: 50%; background: var(--warn); color: var(--panel); font-weight: 800; font-size: var(--text-s); display: grid; place-items: center; }
.title { font-weight: 700; }
.text { margin-top: 2px; line-height: 1.5; white-space: pre-wrap; color: var(--text); }
</style>
