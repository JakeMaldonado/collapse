<script setup lang="ts">
import { computed } from 'vue'
import type { TextBlock } from '../../../shared/blocks/types'
import { renderAnswer } from '../markdown'

const props = defineProps<{ block: TextBlock; knownRefs: ReadonlySet<number> }>()
const emit = defineEmits<{ cite: [ref: number] }>()
const html = computed(() => renderAnswer(props.block.markdown, props.knownRefs))

function onClick(event: MouseEvent): void {
  const button = (event.target as HTMLElement).closest<HTMLElement>('button.cite')
  if (button) emit('cite', Number(button.dataset.ref))
}
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- renderAnswer escapes all HTML from the model -->
  <div class="prose" data-block="text" @click="onClick" v-html="html"></div>
</template>
