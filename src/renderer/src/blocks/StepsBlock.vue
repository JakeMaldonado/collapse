<script setup lang="ts">
import type { StepsBlock } from '../../../shared/blocks/types'
import { renderAnswer } from '../markdown'
import SourceImage from './SourceImage.vue'

const props = defineProps<{ block: StepsBlock; knownRefs: ReadonlySet<number> }>()
const emit = defineEmits<{ cite: [ref: number] }>()

const html = (text: string): string => renderAnswer(text, props.knownRefs)
function onClick(event: MouseEvent): void {
  const button = (event.target as HTMLElement).closest<HTMLElement>('button.cite')
  if (button?.dataset.ref) emit('cite', Number(button.dataset.ref))
}
</script>

<template>
  <section class="steps card flush" data-block="steps" @click="onClick">
    <h3 v-if="block.title" class="steps-title">{{ block.title }}</h3>
    <ol>
      <li v-for="(step, index) in block.steps" :key="index" class="step" data-step>
        <span class="number" aria-hidden="true">{{ index + 1 }}</span>
        <div class="body">
          <div class="step-head">
            <span class="step-title">{{ step.title }}</span>
            <span v-if="step.time" class="time" data-step-time>{{ step.time }}</span>
          </div>
          <p v-if="step.warning" class="step-warning" data-step-warning><strong>Danger:</strong> {{ step.warning }}</p>
          <!-- eslint-disable-next-line vue/no-v-html -- renderAnswer escapes all HTML from the model -->
          <div class="prose instruction" v-html="html(step.instruction)"></div>
          <SourceImage v-if="step.image" class="step-image" :image="step.image" @cite="emit('cite', $event)" />
          <span v-if="step.cite.length" class="cites">
            <button v-for="ref in step.cite" :key="ref" type="button" class="cite" :data-ref="ref" :title="`Open source ${ref}`">{{ ref }}</button>
          </span>
        </div>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.steps-title { font-size: var(--text-l); margin: 0; padding: 14px 18px 4px; font-weight: 650; }
ol { list-style: none; margin: 0; padding: 0 18px; }
.step { display: flex; gap: 14px; padding: 14px 0; border-bottom: 1px solid var(--line); }
.step:last-child { border-bottom: 0; }
.number { flex: none; width: 26px; height: 26px; border-radius: 50%; background: var(--accent-soft); color: var(--accent); font-weight: 700; font-size: var(--text-s); display: grid; place-items: center; font-variant-numeric: tabular-nums; }
.body { min-width: 0; flex: 1; }
.step-head { display: flex; gap: 10px; align-items: baseline; justify-content: space-between; flex-wrap: wrap; }
.step-title { font-weight: 650; font-size: var(--text-l); }
.time { flex: none; font-size: var(--text-xs); color: var(--muted); border: 1px solid var(--line-strong); border-radius: 999px; padding: 0 8px; background: var(--panel-2); }
.step-warning { margin: 8px 0 0; padding: 7px 10px; border-left: 3px solid var(--bad); border-radius: var(--radius-s); background: var(--bad-bg); color: var(--bad); font-size: var(--text-s); }
.instruction { margin-top: 6px; }
.step-image { margin-top: 10px; }
.cites { display: inline-flex; gap: 4px; margin-top: 8px; }
</style>
