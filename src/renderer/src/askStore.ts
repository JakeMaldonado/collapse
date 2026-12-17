import { reactive, ref } from 'vue'
import type { Block, PendingBlock } from '../../shared/blocks/types'
import type { Answer, AskEvent, ConversationTurn, SavedConversation } from '../../shared/types'

export interface UserTurn {
  readonly role: 'user'
  readonly text: string
}

export interface AssistantTurn {
  readonly role: 'assistant'
  /** Blocks as they arrive, by position; replaced by the final list when the answer is done. */
  blocks: (Block | PendingBlock | undefined)[]
  activity: string[]
  status: 'working' | 'done' | 'stopped' | 'error'
  answer: Answer | null
  error: string | null
}

export type Turn = UserTurn | AssistantTurn

/** Text waiting in the question box; another screen can put a starting point here. */
export const askDraft = ref('')

const newId = (): string => `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

/** The chat lives here, outside the screen, so it survives switching to another screen and back. */
export const ask = reactive({
  conversationId: newId(),
  turns: [] as Turn[],
  busy: false,
})

/** The blocks of a turn that exist so far, in order. */
export const visibleBlocks = (turn: AssistantTurn): (Block | PendingBlock)[] => turn.blocks.filter((block) => block !== undefined)

const currentAnswer = (): AssistantTurn | null => {
  const last = ask.turns[ask.turns.length - 1]
  return last?.role === 'assistant' ? last : null
}

/** Blocks that were still being written when a turn ended have nothing to show. */
const dropPending = (turn: AssistantTurn): void => {
  turn.blocks = turn.blocks.filter((block) => block?.type !== 'pending')
}

function apply(event: AskEvent, turn: AssistantTurn | null = currentAnswer()): void {
  if (!turn) return
  switch (event.type) {
    case 'activity':
      turn.activity.push(event.text)
      break
    case 'text': {
      const existing = turn.blocks[event.index]
      turn.blocks[event.index] = { type: 'text', markdown: (existing?.type === 'text' ? existing.markdown : '') + event.delta }
      break
    }
    case 'pending':
      turn.blocks[event.index] = { type: 'pending', kind: event.kind }
      break
    case 'block':
      turn.blocks[event.index] = event.block
      break
    case 'discard':
      turn.blocks = []
      break
    case 'done':
      turn.blocks = [...event.answer.blocks]
      turn.answer = event.answer
      turn.status = 'done'
      break
    case 'error':
      turn.error = event.message
      turn.status = 'error'
      dropPending(turn)
      break
    case 'stopped':
      turn.status = 'stopped'
      dropPending(turn)
      break
  }
}

let listening = false
function listen(): void {
  if (listening) return
  listening = true
  window.lbc.onAskEvent((conversationId, event) => {
    if (conversationId === ask.conversationId) apply(event)
  })
}

export async function sendQuestion(text: string, provider?: 'claude'): Promise<void> {
  const question = text.trim()
  if (question === '' || ask.busy) return
  listen()
  // This call owns exactly this conversation and this turn: a chat started meanwhile is not touched.
  const conversationId = ask.conversationId
  ask.turns.push({ role: 'user', text: question })
  ask.turns.push({ role: 'assistant', blocks: [], activity: [], status: 'working', answer: null, error: null })
  const turn = ask.turns[ask.turns.length - 1] as AssistantTurn
  ask.busy = true
  try {
    if (provider === 'claude') await window.lbc.askSend(conversationId, question, provider)
    else await window.lbc.askSend(conversationId, question)
  } catch (cause) {
    apply({ type: 'error', message: `The question could not be sent: ${(cause as Error).message}` }, turn)
  } finally {
    // A turn that ended without any closing event must not spin forever.
    if (turn.status === 'working') apply({ type: 'stopped' }, turn)
    if (ask.conversationId === conversationId) ask.busy = false
  }
}

export const stopAnswer = (): Promise<void> => window.lbc.askStop(ask.conversationId)

/** Shows a saved conversation as it was, and makes it the one the next question continues. */
export function showConversation(saved: SavedConversation): void {
  ask.conversationId = saved.id
  ask.turns = saved.turns.flatMap(restoredExchange)
}

const restoredExchange = (turn: ConversationTurn): Turn[] => [
  { role: 'user', text: turn.question },
  { role: 'assistant', blocks: [...turn.answer.blocks], activity: [], status: 'done', answer: turn.answer, error: null },
]

export async function newChat(): Promise<void> {
  await window.lbc.askReset(ask.conversationId)
  ask.conversationId = newId()
  ask.turns = []
  ask.busy = false
}
