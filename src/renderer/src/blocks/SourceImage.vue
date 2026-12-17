<script setup lang="ts">
import { ref } from 'vue'
import type { ImageRef } from '../../../shared/blocks/types'

defineProps<{ image: ImageRef; caption?: string }>()
const emit = defineEmits<{ cite: [ref: number] }>()
/** An image that fails to load is hidden rather than shown broken. */
const failed = ref(false)
</script>

<template>
  <figure v-if="!failed" class="figure" data-source-image>
    <img :src="image.url" :alt="image.alt || caption || ''" loading="lazy" @error="failed = true" />
    <figcaption>
      <span>{{ caption || image.caption || image.alt }}</span>
      <button type="button" class="cite" :title="`Open source ${image.sourceRef}`" @click="emit('cite', image.sourceRef)">{{ image.sourceRef }}</button>
    </figcaption>
  </figure>
</template>

<style scoped>
.figure { margin: 0; }
img { display: block; max-width: 100%; max-height: 320px; border-radius: var(--radius-s); border: 1px solid var(--line); background: var(--panel-2); }
figcaption { margin-top: 6px; font-size: var(--text-xs); color: var(--muted); display: flex; gap: 6px; align-items: center; }
</style>
