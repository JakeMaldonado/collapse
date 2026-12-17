<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { cardMatches, REGION_IDS, REGION_LABELS, SEASON_IDS, type FieldCard, type FieldGuideTopic } from '../../../shared/fieldGuideTypes'
import { goTo } from '../nav'
import { containsAll, requestReference } from '../keywordSearch'
import { renderMarkdown } from '../markdown'

const topics = ref<FieldGuideTopic[]>([])
const loaded = ref(false)
const region = ref('')
const query = ref('')
const failed = ref(false)
const season = ref('')
const openTopic = ref<string | null>(null)
const openCard = ref<FieldCard | null>(null)

async function loadGuide(): Promise<void> {
  failed.value = false
  try {
    topics.value = await window.lbc.getFieldGuide()
    loaded.value = true
  } catch {
    failed.value = true
  }
}
onMounted(loadGuide)

function findSource(source: string): void {
  requestReference(source)
  goTo('library')
}

/** Each topic with only the cards that apply to the chosen region and season. */
const shown = computed(() => topics.value.map(topic => ({
  ...topic,
  cards: topic.cards.filter(card => cardMatches(card, region.value, season.value)
    && containsAll(query.value, topic.label, card.title, card.body, ...card.sources)),
})).filter(topic => !query.value.trim() || topic.cards.length > 0))
const cardCount = computed(() => shown.value.reduce((sum, topic) => sum + topic.cards.length, 0))
const totalCards = computed(() => topics.value.reduce((sum, topic) => sum + topic.cards.length, 0))
const label = (values: readonly string[], names: Record<string, string>, all: string): string => (values.includes('all') ? all : values.map((value) => names[value] ?? value).join(', '))
const SEASON_LABELS: Record<string, string> = { winter: 'Winter', spring: 'Spring', summer: 'Summer', fall: 'Fall' }
</script>

<template>
  <section class="page guide" data-field-guide>
    <template v-if="openCard">
      <div class="back">
        <button type="button" class="btn quiet small" data-card-back @click="openCard = null">← Field Guide</button>
      </div>
      <article class="card reading" :data-card-open="openCard.id">
        <header class="card-top">
          <h1>{{ openCard.title }}</h1>
          <span v-if="openCard.status === 'draft'" class="chip warn" data-draft-label>Unreviewed draft</span>
        </header>
        <p v-if="openCard.status === 'draft'" class="notice warn draft-note">Nobody has checked this card against its sources yet. Open the sources in the Library before relying on it.</p>
        <p class="facts muted">{{ label(openCard.regions, REGION_LABELS, 'All of Canada') }} · {{ label(openCard.seasons, SEASON_LABELS, 'All seasons') }}</p>
        <!-- renderMarkdown escapes any HTML in the card. -->
        <div class="prose" v-html="renderMarkdown(openCard.body)"></div>
        <footer class="sources">
          <h2>Sources</h2>
          <p class="muted">Search installed books and documents for these references. Some may be missing from this Mac.</p>
          <ul>
            <li v-for="(source, index) in openCard.sources" :key="index">
              <span data-card-source>{{ source }}</span>
              <button type="button" class="btn small quiet" data-source-lookup :aria-label="`Find ${source} in Library`" @click="findSource(source)">Find in Library</button>
            </li>
          </ul>
        </footer>
      </article>
    </template>

    <template v-else>
      <header class="page-header">
        <div>
          <h1>Field Guide</h1>
          <p class="lead">Short cards for Canadian conditions, by topic. Each one names its sources.</p>
        </div>
      </header>
      <p v-if="failed" class="notice warn" role="alert">Guide unavailable. <button class="btn small" @click="loadGuide">Try again</button></p>
      <div class="card filters">
        <label class="label filter">Find a card
          <input type="search" v-model="query" class="field" placeholder="Title, topic or words" data-guide-search />
        </label>
        <label class="label filter">Region
          <select v-model="region" class="field" data-filter-region>
            <option value="">Anywhere in Canada</option>
            <option v-for="id in REGION_IDS" :key="id" :value="id">{{ REGION_LABELS[id] }}</option>
          </select>
        </label>
        <label class="label filter">Season
          <select v-model="season" class="field" data-filter-season>
            <option value="">Any season</option>
            <option v-for="id in SEASON_IDS" :key="id" :value="id">{{ SEASON_LABELS[id] }}</option>
          </select>
        </label>
        <span class="count muted" data-card-count>{{ cardCount }} of {{ totalCards }} card{{ totalCards === 1 ? '' : 's' }}</span>
      </div>
      <div v-if="loaded && totalCards === 0" class="empty">No cards have been written yet.</div>

      <p v-if="loaded && totalCards && !cardCount" class="notice">No card matches these filters.</p>
      <section v-for="topic in shown" :key="topic.id" class="card flush topic" :data-topic="topic.id">
        <button type="button" class="topic-head" :aria-expanded="openTopic === topic.id" data-topic-toggle @click="openTopic = openTopic === topic.id ? null : topic.id">
          <span class="topic-name">{{ topic.label }}</span>
          <span class="topic-count muted">{{ topic.cards.length }} card{{ topic.cards.length === 1 ? '' : 's' }} · {{ topic.sources.length }} source{{ topic.sources.length === 1 ? '' : 's' }}</span>
        </button>
        <div v-if="topic.cards.length" class="cards">
          <button v-for="card in topic.cards" :key="card.id" type="button" class="card card-item" :data-card="card.id" @click="openCard = card">
            <span class="card-name">{{ card.title }}</span>
            <span v-if="card.status === 'draft'" class="chip warn" data-draft-label>Unreviewed draft</span>
            <span class="card-facts muted">{{ label(card.regions, REGION_LABELS, 'All of Canada') }} · {{ label(card.seasons, SEASON_LABELS, 'All seasons') }}</span>
          </button>
        </div>
        <div v-if="openTopic === topic.id" class="topic-sources" data-topic-sources>
          <p v-if="topic.sources.length === 0" class="muted">No library pack or document is filed under this topic. Check Library for any installed references.</p>
          <ul v-else>
            <li v-for="(source, index) in topic.sources" :key="index" :data-source-installed="source.installed">
              {{ source.title }}
              <span class="muted">{{ source.kind === 'document' ? 'your document' : source.installed ? 'installed' : 'not installed' }}</span>
            </li>
          </ul>
        </div>
      </section>
    </template>
  </section>
</template>

<style scoped>
.back { margin-bottom: 14px; }
.filters { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 14px; padding: 14px 20px; margin-bottom: 18px; }
.filter { flex: 1 1 200px; margin: 0; }
.count { margin-left: auto; font-size: var(--text-s); }
.topic { margin-top: 12px; }
.topic-head { width: 100%; display: flex; justify-content: space-between; align-items: baseline; gap: 10px; padding: 14px 20px; border: 0; background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.topic-head:hover { background: var(--hover); }
.topic-name { font-weight: 650; }
.topic-count { font-size: var(--text-s); }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px; padding: 0 20px 16px; }
.card-item { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; text-align: left; font: inherit; color: var(--text); padding: 12px 14px; cursor: pointer; }
.card-item:hover { border-color: var(--accent); }
.card-name { font-weight: 600; }
.card-facts { font-size: var(--text-xs); }
.topic-sources { padding: 0 20px 14px; font-size: var(--text-s); }
.topic-sources ul, .sources ul { margin: 0; padding-left: 20px; line-height: 1.6; }
.reading { padding: 24px 28px; }
.card-top { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.facts { margin: 8px 0 16px; font-size: var(--text-s); }
.notice { margin-bottom: 14px; }
.sources { margin-top: 22px; padding-top: 14px; border-top: 1px solid var(--line); font-size: var(--text-s); }
.sources h2 { margin: 0 0 6px; }
.topic-name {display:flex;align-items:center;gap:10px;font:normal 20px var(--display)}
.topic-name::before {content:"";width:6px;height:6px;border-top:1.5px solid var(--accent);border-right:1.5px solid var(--accent);transform:rotate(45deg)}
.topic-head[aria-expanded=true] .topic-name::before {transform:rotate(135deg)}
.topic .card-item {background:var(--panel-2);padding:15px;gap:9px}
.topic .card-name {font-size:16px}
.topic .cards {grid-template-columns:repeat(auto-fit,minmax(235px,1fr))}
</style>
