<script setup lang="ts">
import { computed, ref } from 'vue'
import { TIERS, type Tier } from '../../../../shared/types'
import type { OnboardingPlan, OnboardingStatus } from '../../../../shared/onboarding'
import { gb, summarize } from './selection'
import AppIcon from '../AppIcon.vue'

const props = defineProps<{ info: OnboardingStatus; step: number }>()
const plan = defineModel<OnboardingPlan>({ required:true })
const search = ref('')
const library = {
  lean: 'First aid, food, shelter and repair basics.',
  core: 'Adds Wikipedia, iFixit and technical guides.',
  extended: 'Adds illustrated Wikipedia and classic books.',
}

function lower(id: Tier) {
  return props.info.installedTier && TIERS.indexOf(id) < TIERS.indexOf(props.info.installedTier)
}

function toggle(id: string) {
  const value = plan.value.regions
  plan.value = { ...plan.value, regions:value.includes(id) ? value.filter(key => key !== id) : [...value,id] }
}
const summary = computed(() => summarize(props.info, plan.value))
const ready = computed(() => props.info.chatReady && props.info.embeddingReady)
const visible = computed(() => props.info.regions.filter(item =>
  (item.name + ' ' + item.id).toLowerCase().includes(search.value.trim().toLowerCase())))
</script>

<template>
  <template v-if="step === 1">
    <p>Pick one collection. Larger libraries include the smaller ones. You can add more later.</p>
    <div class="choices" role="radiogroup" aria-label="Offline library">
      <label class="choice" :class="{ chosen: !plan.tier }">
        <input type="radio" name="library" :checked="!plan.tier" @change="plan = {...plan, tier:null}"/>
        <strong>No new library downloads</strong>
      </label>
      <label v-for="tier in info.tiers" :key="tier.id" class="choice" :class="{ chosen:plan.tier === tier.id, disabled:lower(tier.id) }">
        <input type="radio" name="library" :data-tier="tier.id" :checked="plan.tier === tier.id"
          :disabled="!!lower(tier.id)" @change="plan = {...plan, tier:tier.id}"/>
        <div class="description">
          <strong class="tier">{{ tier.id }}</strong>
          <span v-if="info.installedTier === tier.id" class="chip ok">Installed</span>
          <span v-else class="packs">{{ tier.packs }} packs</span>
          <p>{{ library[tier.id] }}</p>
        </div>
        <span class="size">{{ gb(tier.sizeGb) }}</span>
      </label>
    </div>
    <p class="small">{{ summary.free }} · Allow 10 GB of extra space for setup.</p>
  </template>
  <template v-else-if="step === 2">
    <p>Save street maps for the places you travel. Leave the list empty to skip maps.</p>
    <div v-if="!info.pmtiles" class="notice warn">
      Maps need PMTiles. Run <code>brew install pmtiles</code> in Terminal, then recheck.
    </div>
    <div class="row">
      <input v-model="search" class="field" type="search" aria-label="Find a region" placeholder="Search provinces, territories and US states"/>
      <span class="chip">{{ plan.regions.length }} selected</span>
    </div>
    <div class="regions" role="group" aria-label="Map regions">
      <p v-if="!visible.length">No matching regions.</p>
      <template v-for="country in ['ca','us']" :key="country">
        <strong v-if="visible.some(item => item.country === country)">{{ country === 'ca' ? 'Canada' : 'United States' }}</strong>
        <label v-for="region in visible.filter(item => item.country === country)" :key="region.id"
          :class="{ disabled:!info.pmtiles, chosen:plan.regions.includes(region.id) }">
          <input type="checkbox" :data-region="region.id" :checked="plan.regions.includes(region.id)"
            :disabled="!info.pmtiles && !plan.regions.includes(region.id)" @change="toggle(region.id)"/>
          {{ region.name }} <span class="size">{{ gb(region.sizeGb) }}</span>
        </label>
      </template>
    </div>
    <p class="small">Includes the Canada overview, a US overview for US states, place names and climate data.</p>
  </template>
  <template v-else>
    <p>Qwen answers questions on this Mac. The embedding model helps it find relevant passages in your library.</p>
    <div class="local">
      <div class="row">
        <AppIcon name="device"/><strong>Local AI</strong>
        <span class="chip" :class="info.ollama ? 'ok' : 'warn'">{{ info.ollama ? 'Ollama running' : 'Ollama needed' }}</span>
      </div>
      <p v-if="!info.ollama">Start Ollama and recheck. If you need it, run <code>brew install ollama</code> then <code>ollama serve</code> in Terminal.</p>
      <p><code>{{ info.chat }}</code> {{ info.chatReady ? '· Installed' : '' }}</p>
      <p><code>{{ info.embedding }}</code> {{ info.embeddingReady ? '· Installed' : '' }}</p>
      <label v-if="!ready" class="row" :class="{disabled:!info.ollama}">
        <input type="checkbox" data-install-ai :checked="plan.ai" :disabled="!info.ollama && !plan.ai"
          @change="plan = {...plan, ai:!plan.ai}"/>
        <strong>Download missing models</strong>
      </label>
      <p v-if="!ready">Allow tens of GB on the drive Ollama uses.</p>
      <p v-else>Both models are ready for offline use.</p>
    </div>
    <div class="optional">
      <div class="row"><AppIcon name="cloud"/><strong>Claude · Optional</strong></div>
      <p>{{ info.claude ? 'Claude Code found.' : 'Install Claude Code to use it online.' }}
        Sign in through <code>claude</code> in Terminal. Select Claude in Ask to send only your typed question. If it’s unavailable, Ask tries local Qwen.</p>
    </div>
  </template>
</template>

<style scoped>
p {color:var(--muted);}
.small,.local p,.optional p,.description p {font-size:var(--text-s);}
.choices,.local,.optional {display:grid; gap:9px;}
.choice,.local,.regions {border:1px solid var(--line); border-radius:var(--radius); background:var(--panel-2);}
.choice,.regions label {display:flex; align-items:center; gap:12px; padding:11px 14px;}
input:is([type=checkbox],[type=radio]) {margin:0; width:16px; height:16px; flex:none; accent-color:var(--accent);}
label {cursor:pointer;}
label:hover {background:var(--hover);}
.disabled {opacity:.7; cursor:default;}
label.chosen {background:var(--accent-soft); border-color:var(--accent);}
label.chosen p {color:var(--text);}
.size {font:13px var(--mono); margin-left:auto; white-space:nowrap;}
.tier {text-transform:capitalize;}
.packs,.chip.ok {margin-left:10px; font-size:var(--text-xs); color:var(--muted);}
.regions {min-height:130px; max-height:clamp(160px,32vh,270px); overflow:auto; padding:5px; scroll-padding:6px;}
.regions strong {display:block; padding:9px 10px; color:var(--muted);}
.regions label {border-radius:var(--radius-s); padding:7px 10px;}
.local {padding:15px;}
.local .chip {margin-left:auto;}
.local label {border-top:1px solid var(--line); padding-top:10px; margin-top:3px;}
code {color:var(--text); overflow-wrap:anywhere;}
@media(max-height:670px){.choice,.local{padding:8px 10px} .choices,.local,.optional{gap:6px}}
</style>
