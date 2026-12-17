<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { Citation, ConversationListing, SourceRef } from '../../../shared/types'
import { ask, newChat, sendQuestion, showConversation, visibleBlocks, type AssistantTurn } from '../askStore'
import BlockList from '../blocks/BlockList.vue'
import ArticleReader from '../components/ArticleReader.vue'
import AppIcon from '../components/AppIcon.vue'
import ConversationList from '../components/ConversationList.vue'

import AnswerEvidence from '../components/AnswerEvidence.vue'
import { goTo } from '../nav'
import NorthLake from '../components/NorthLake.vue'
import QuestionBar from '../components/QuestionBar.vue'

const historyMenu = ref<HTMLDetailsElement | null>(null)
const closeMenu = () => historyMenu.value?.removeAttribute('open')
const categories = ['First aid', 'Water', 'Field skills']
const symbols = ['cold', 'drop', 'knot']
const SNIPPET_MAX_CHARS = 600
const EXAMPLES = ['How do I treat frostbite?', 'How do I make lake water safe to drink?', 'How do I tie a bowline?']

const open = ref<Citation | null>(null)
const scroller = ref<HTMLElement | null>(null)
const listing = ref<ConversationListing>({ conversations: [], skipped: 0 })

async function refreshListing(): Promise<void> {
  listing.value = await window.lbc.listConversations()
}

async function openConversation(id: string): Promise<void> {
  if (ask.busy) return
  const saved = await window.lbc.getConversation(id)
  if (!saved) {
    await refreshListing()
    return
  }
  open.value = null
  closeMenu()
  showConversation(saved)
}

async function removeConversation(id: string): Promise<void> {
  if (!window.confirm('Delete this conversation? It cannot be undone.')) return
  await window.lbc.removeConversation(id)
  if (id === ask.conversationId) await startOver()
  await refreshListing()
}

/** A short run of words from a search snippet, for the reader to find and highlight. */
function highlightFor(source: SourceRef): string | undefined {
  if (source.passage.length > SNIPPET_MAX_CHARS) return undefined
  const words = source.passage.replace(/^\W+/, '').split(/\s+/).filter(Boolean)
  return words.length >= 6 ? words.slice(1, 6).join(' ') : undefined
}

function openSource(source: SourceRef): void {
  const highlight = highlightFor(source)
  open.value = { book: source.book, path: source.path, ...(highlight ? { highlight } : {}), ...(source.page ? { page: source.page } : {}) }
}

/** Source numbers a turn may link to: all of them once the answer is done. */
const refsOf = (turn: AssistantTurn): number[] => turn.answer?.sources.map((source) => source.ref) ?? []

function checkedBlocks(turn: AssistantTurn) {
  return visibleBlocks(turn).map(block => {
    if (block.type !== 'supplies' || (block.lines.length && block.lines.every(line => line.check))) return block
    return { type: 'warning' as const, title: 'Archived supplies', text: 'This list has no verified quantities. Recheck the current inventory in Supplies.' }
  })
}

function openRef(turn: AssistantTurn, ref: number): void {
  const source = turn.answer?.sources.find((candidate) => candidate.ref === ref)
  if (source) openSource(source)
}

async function startOver(): Promise<void> {
  open.value = null
  closeMenu()
  await newChat()
}

const lastText = computed(() => {
  const last = ask.turns[ask.turns.length - 1]
  if (!last) return ''
  return last.role === 'user' ? `u${ask.turns.length}` : `${JSON.stringify(last.blocks).length}:${last.activity.length}:${ask.turns.length}`
})
watch(lastText, async () => {
  await nextTick()
  scroller.value?.scrollTo({ top: scroller.value.scrollHeight })
})
// A finished answer is saved by the time the question returns, so the list is read again then.
watch(() => ask.busy, (busy) => {
  if (!busy) void refreshListing()
})
onMounted(refreshListing)
</script>

<template>
  <section class="ask" :class="{ reading: open }">
    <div class="chat" @keydown.esc="closeMenu">
      <header class="head">
        <div class="title"><AppIcon name="ask" :size="20"/> Ask</div>
        <div class="tools">
          <button type="button" class="btn quiet" @click="goTo('library')">Search without AI</button>
          <details ref="historyMenu" class="history-box">
            <summary class="btn quiet"><AppIcon name="clock" :size="16" /> History {{ listing.skipped ? '!' : '' }}</summary>
    <ConversationList
      :conversations="listing.conversations"
      :skipped="listing.skipped"
      :active-id="ask.conversationId"
      @new="startOver"
      @open="openConversation"
      @remove="removeConversation"
    />
          </details>
          <button class="btn" @click="startOver"><AppIcon name="plus" :size="16"/> New chat</button>
        </div>
      </header>
      <div ref="scroller" class="turns" :class="{welcome: !ask.turns.length}" @click="closeMenu">
        <div v-if="!ask.turns.length" class="intro">
          <NorthLake/>
          <h1>Ask Collapse</h1>
          <p>Search your offline library for practical answers and sources.</p>
        </div>
        <template v-for="(turn, index) in ask.turns" :key="index">
          <div v-if="turn.role === 'user'" class="user" data-turn="user">{{ turn.text }}</div>
          <article v-else class="assistant" data-turn="assistant" :data-status="turn.status">
            <div v-if="turn.answer" class="provider" data-answered-by>{{ turn.answer.provider === 'claude' ? 'Claude · Online' : turn.answer.provider === 'fallback' ? 'Qwen · Local fallback' : 'Qwen · Local' }}</div>
            <AnswerEvidence :turn="turn" />
            <ul v-if="turn.activity.length"  class="activity">
              <li v-for="(line, lineIndex) in turn.activity" :key="lineIndex" data-activity>{{ line }}</li>
            </ul>
            <p v-if="turn.status === 'working' && visibleBlocks(turn).length === 0" class="working">{{ turn.activity.length ? 'Reading…' : 'Thinking…' }}</p>
            <BlockList v-else :blocks="checkedBlocks(turn)" :refs="refsOf(turn)" data-answer @cite="openRef(turn, $event)" />

            <p v-if="turn.error" class="notice bad" role="alert" data-ask-error>{{ turn.error }}</p>
            <p v-if="turn.status === 'stopped'" class="notice">Stopped.</p>
          </article>
        </template>
      </div>

      <div class="question" @focusin="closeMenu"><QuestionBar/></div>
      <section v-if="!ask.turns.length" class="suggestions">
        <h2>Try the local library</h2>
        <div class="starters">
          <button v-for="(example,i) in EXAMPLES" :key="example" type="button" class="starter" @click="closeMenu();sendQuestion(example)">
            <span class="starter-top"><AppIcon :name="symbols[i]!" :size="20"/>{{ categories[i] }}<AppIcon name="send" :size="16"/></span>
            {{ example }}
          </button>
        </div>
      </section>
    </div>
    <div v-if="open" class="reading-pane">
      <ArticleReader :citation="open" @close="open = null" />
    </div>
  </section>
</template>

<style scoped src="./ask.css"></style>
<style scoped>
.user { align-self: flex-end; width: fit-content; margin: 0 0 0 auto; max-width: 80%; background: var(--accent-soft); color: var(--text); padding: 10px 14px; border-radius: var(--radius) var(--radius) var(--radius-s) var(--radius); white-space: pre-wrap; overflow-wrap: anywhere; }
.assistant { min-width: 0; }
.activity { list-style: none; margin: 0 0 8px; padding: 0; font-size: var(--text-xs); color: var(--faint); display: flex; flex-direction: column; gap: 2px; }
.activity li::before { content: '· '; }
.working { color: var(--muted); font-style: italic; }
.notice { margin-top: 10px; }
</style>
