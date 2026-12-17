<script setup lang="ts">
import type { RecipesBlock } from '../../../shared/blocks/types'
import type { RecipeStatus } from '../../../shared/salvageTypes'

const STATUS_LABEL: Record<RecipeStatus['status'], string> = { possible: 'Parts may match', 'possible-with-substitute': 'Check substitute', 'missing-inputs': 'Missing inputs' }
const INPUT_LABEL = { have: 'Candidate', substitute: 'Substitute', missing: 'Missing' } as const

defineProps<{ block: RecipesBlock }>()
</script>

<template>
  <section class="recipes card flush" data-block="recipes">
    <header class="head"><span class="title">Potential parts</span><span class="count">{{ block.recipes.filter((recipe) => recipe.status !== 'missing-inputs').length }} of {{ block.recipes.length }} possible</span></header>
    <p class="notice warn">Name matches only. Check tools, quantities, compatibility and whether each part is safe to remove. The same part may appear more than once.</p>
    <article v-for="recipe in block.recipes" :key="recipe.id" class="recipe" :data-recipe="recipe.id" :data-status="recipe.status">
      <div class="recipe-head">
        <span class="name">{{ recipe.name }}</span>
        <span class="chip" :class="recipe.status">{{ STATUS_LABEL[recipe.status] }}</span>
        <span v-if="recipe.origin === 'draft'" class="chip warn" data-origin-label>Unreviewed draft</span>
      </div>
      <p class="makes">{{ recipe.makes }}</p>
      <ul class="inputs">
        <li v-for="(input, index) in recipe.inputs" :key="index" :data-input="input.status">
          <span class="mark" :class="input.status">{{ INPUT_LABEL[input.status] }}</span>
          <span>{{ input.need }}<template v-if="input.from.length"> — {{ input.status === 'substitute' ? 'use' : 'from' }} {{ input.from.join(', ') }}</template></span>
        </li>
      </ul>
      <p v-if="recipe.tools.length" class="detail"><strong>Tools:</strong> {{ recipe.tools.join(', ') }}</p>
      <p class="summary">{{ recipe.summary }}</p>
      <p v-for="(hazard, index) in recipe.hazards" :key="index" class="detail danger" data-recipe-hazard><strong>Danger:</strong> {{ hazard }}</p>
    </article>
  </section>
</template>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--line); background: var(--panel-2); }
.title { font-weight: 650; }
.count { color: var(--muted); font-size: var(--text-xs); }
.recipe { padding: 12px 16px; border-top: 1px solid var(--line); }
.recipe:first-of-type { border-top: 0; }
.recipe-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.name { font-weight: 600; }
.chip.possible { background: var(--ok-bg); color: var(--ok); }
.chip.possible-with-substitute { background: var(--warn-bg); color: var(--warn); }
.chip.missing-inputs { background: var(--bad-bg); color: var(--bad); }
.makes, .detail, .summary { font-size: var(--text-s); line-height: 1.45; margin-top: 3px; }
.makes, .detail { color: var(--muted); }
.detail.danger { color: var(--bad); }
.inputs { list-style: none; margin: 8px 0 4px; padding: 0; font-size: var(--text-s); }
.inputs li { display: flex; gap: 8px; padding: 2px 0; }
.mark { flex: none; width: 78px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; padding-top: 2px; }
.mark.have { color: var(--ok); }
.mark.substitute { color: var(--warn); }
.mark.missing { color: var(--bad); }
</style>
