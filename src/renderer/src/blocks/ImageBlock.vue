<script setup lang="ts">
import type { ImageBlock } from '../../../shared/blocks/types'
import SourceImage from './SourceImage.vue'

defineProps<{ block: ImageBlock }>()
const emit = defineEmits<{ cite: [ref: number] }>()
</script>

<template>
  <div data-block="image">
    <SourceImage :image="block.image" :caption="block.caption" @cite="emit('cite', $event)" />
  </div>
</template>
