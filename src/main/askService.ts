import { answerOnline, type CloudQuestion } from './claude'
import { z } from 'zod'
import { pullCommand, START_OLLAMA_COMMAND } from '../shared/ollama'
import type { Answer, AskEvent, ConversationTurn } from '../shared/types'
import { createConversation, type AgentOptions, type Conversation } from './agent/agent'
import { OllamaError } from './agent/ollamaClient'
import type { ConversationStore } from './conversations'

const MAX_QUESTION_CHARS = 8_000
const idSchema = z.string().min(1).max(100)
const questionSchema = z.string().trim().min(1).max(MAX_QUESTION_CHARS)

/** Turns a failure into something the person can act on. */
export function explainAskError(error: unknown, model: string): string {
  if (error instanceof OllamaError) {
    if (error.status === 404 || /not found/i.test(error.message)) return `The model ${model} is not installed. Install it with: ${pullCommand(model)}`
    return `Ollama reported a problem: ${error.message}`
  }
  if (error instanceof z.ZodError) return 'That question could not be sent: it is empty or too long.'
  const message = (error as Error)?.message ?? String(error)
  if (/fetch failed|ECONNREFUSED|ECONNRESET/i.test(message)) return `Ollama is not running. Start it with: ${START_OLLAMA_COMMAND}`
  return `Something went wrong: ${message}`
}

export interface AskService {
  send(conversationId: unknown, question: unknown, emit: (conversationId: string, event: AskEvent) => void, provider?: unknown): Promise<void>
  stopAll(): void
  stop(conversationId: unknown): void
  reset(conversationId: unknown): void
}

const STOPPED_TEXT = 'This answer was stopped before it was finished.'
const unfinished = (message: string): Answer => ({ text: `(Not finished: ${message})`, blocks: [{ type: 'text', markdown: `*Not finished: ${message}*` }], sources: [], grounded: false, medicalUnsourced: false })

interface Session {
  readonly conversation: Conversation
  readonly turns: readonly ConversationTurn[]
  readonly createdAt: string
}

/** Keeps one conversation per id, restores saved ones when they are asked about again, and lets a running turn be stopped. */
export function createAskService(agentOptions: () => AgentOptions, store: ConversationStore | null = null, cloud?: CloudQuestion): AskService {
  const sessions = new Map<string, Session>()
  const running = new Map<string, AbortController>()

  const sessionFor = async (id: string, options: AgentOptions): Promise<Session> => {
    const existing = sessions.get(id)
    if (existing) {
      const conversation = createConversation({ ...options, protocol: existing.conversation.protocol() }, existing.conversation.snapshot())
      const refreshed = { ...existing, conversation }
      sessions.set(id, refreshed)
      return refreshed
    }
    const saved = await store?.get(id)
    const session: Session = saved
      ? { conversation: createConversation(options, saved.memory), turns: saved.turns, createdAt: saved.createdAt }
      : { conversation: createConversation(options), turns: [], createdAt: new Date().toISOString() }
    sessions.set(id, session)
    return session
  }

  /** Saves the turn that just ended. A failed save is logged; the answer has already been given. */
  const remember = async (id: string, session: Session, turn: ConversationTurn): Promise<void> => {
    // A conversation removed while its answer was being written is not brought back.
    if (sessions.get(id) !== session) return
    const turns = [...session.turns, turn]
    sessions.set(id, { ...session, turns })
    if (!store) return
    try {
      await store.save({ id, title: turn.question, createdAt: session.createdAt, updatedAt: new Date().toISOString(), turns, memory: session.conversation.snapshot() })
    } catch (error) {
      console.error(`Conversation ${id} could not be saved: ${(error as Error).message}`)
    }
  }

  return {
    async send(rawId, rawQuestion, emit, provider) {
      const id = idSchema.parse(rawId)
      const options = agentOptions()
      const controller = new AbortController()
      let started: { session: Session; question: string } | null = null
      try {
        const question = questionSchema.parse(rawQuestion)
        if (running.has(id)) throw new Error('An answer is already being written.')
        running.set(id, controller)
        const session = await sessionFor(id, options)
        started = { session, question }
        const useClaude = provider === 'claude' && cloud !== undefined
        const notify = (event: AskEvent): void => emit(id, event)
        controller.signal.throwIfAborted()
        const remote = useClaude ? await answerOnline(cloud, question, controller.signal, notify) : null
        if (remote) {
          session.conversation.rememberOnline(question, remote.text)
          notify({ type: 'done', answer: remote })
          await remember(id, session, { question, answer: remote })
          return
        }
        const local = await session.conversation.send(question, (event) => {
          if (!useClaude || event.type !== 'done') notify(event)
        }, controller.signal)
        const answer: Answer = useClaude ? { ...local, provider: 'fallback' } : local
        if (useClaude) notify({ type: 'done', answer })
        await remember(id, session, { question, answer })
      } catch (error) {
        const message = controller.signal.aborted ? STOPPED_TEXT : explainAskError(error, options.model)
        // The model remembers a stopped or failed turn, so the saved history keeps it too.
        if (started) await remember(id, started.session, { question: started.question, answer: unfinished(message) })
        emit(id, controller.signal.aborted ? { type: 'stopped' } : { type: 'error', message })
      } finally {
        if (running.get(id) === controller) running.delete(id)
      }
    },
    stopAll() {
      for (const controller of running.values()) controller.abort()
    },
    stop(rawId) {
      running.get(idSchema.parse(rawId))?.abort()
    },
    reset(rawId) {
      const id = idSchema.parse(rawId)
      running.get(id)?.abort()
      sessions.delete(id)
    },
  }
}
