import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { Block } from '../shared/blocks/types'
import type { ConversationListing, SavedConversation } from '../shared/types'
import type { ConversationSnapshot } from './agent/agent'
import type { ChatMessage } from './agent/ollamaClient'

const SAFE_ID = /^[a-z0-9-]{1,100}$/i
const TITLE_MAX_CHARS = 80
const MESSAGE_ROLES = ['system', 'user', 'assistant', 'tool'] as const

export interface ConversationRecord extends SavedConversation {
  readonly memory: ConversationSnapshot
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const blockSchema = z.custom<Block>((value) => isObject(value) && typeof value.type === 'string')
const messageSchema = z.custom<ChatMessage>((value) => isObject(value) && MESSAGE_ROLES.includes(value.role as ChatMessage['role']) && typeof value.content === 'string')
const sourceSchema = z.looseObject({
  ref: z.number().int().positive(),
  book: z.string(),
  bookTitle: z.string(),
  topic: z.string(),
  path: z.string(),
  title: z.string(),
  passage: z.string(),
})
const answerSchema = z.object({
  evidence: z.object({
    checkedAt: z.iso.datetime(),
    current: z.array(z.number().int()), archived: z.array(z.number().int()), missing: z.array(z.number()),
    unavailable: z.array(z.string()), failed: z.array(z.string()),
  }).optional(),
  provider: z.enum(['claude', 'fallback']).optional(),
  text: z.string(),
  blocks: z.array(blockSchema),
  sources: z.array(sourceSchema),
  grounded: z.boolean(),
  medicalUnsourced: z.boolean(),
})
const recordSchema = z.object({
  id: z.string().regex(SAFE_ID),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  turns: z.array(z.object({ question: z.string(), answer: answerSchema })),
  memory: z.object({ pastTurns: z.array(z.array(messageSchema)), sources: z.array(sourceSchema) }),
})

export interface ConversationStore {
  save(record: ConversationRecord): Promise<ConversationRecord>
  list(): Promise<ConversationListing>
  get(id: unknown): Promise<ConversationRecord | null>
  remove(id: unknown): Promise<void>
}

/** The title is the first question, trimmed and cut short. */
const titleOf = (record: ConversationRecord): string => (record.turns[0]?.question ?? record.title).trim().slice(0, TITLE_MAX_CHARS)

/** Saved conversations, one JSON file each, so each can be read or deleted on its own. */
export function createConversationStore(dir: string, _now: () => Date = () => new Date()): ConversationStore {
  const checkedId = (id: unknown): string => {
    if (typeof id !== 'string' || !SAFE_ID.test(id)) throw new Error('That conversation does not exist.')
    return id
  }
  const fileFor = (id: unknown): string => path.join(dir, `${checkedId(id)}.json`)
  const read = async (name: string): Promise<ConversationRecord> => {
    const record = recordSchema.parse(JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')))
    if (`${record.id}.json` !== name) throw new Error('The id in the file does not match its name.')
    return record
  }
  const readOrSkip = async (name: string): Promise<ConversationRecord | null> => {
    try {
      return await read(name)
    } catch (error) {
      console.error(`Conversation ${name} could not be read and is skipped: ${(error as Error).message}`)
      return null
    }
  }

  return {
    async save(record) {
      const parsed = recordSchema.parse({ ...record, title: titleOf(record) })
      const file = fileFor(parsed.id)
      await fs.mkdir(dir, { recursive: true })
      const temp = `${file}.${process.pid}.tmp`
      await fs.writeFile(temp, `${JSON.stringify(parsed, null, 2)}\n`)
      await fs.rename(temp, file)
      return parsed
    },
    async get(id) {
      const name = `${checkedId(id)}.json`
      try {
        return await read(name)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    async remove(id) {
      await fs.rm(fileFor(id), { force: true })
    },
    async list() {
      const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith('.json'))
      const loaded = await Promise.all(names.map(readOrSkip))
      const readable = loaded.filter((record): record is ConversationRecord => record !== null)
      return {
        conversations: readable.map(({ id, title, updatedAt }) => ({ id, title, updatedAt })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        skipped: loaded.length - readable.length,
      }
    },
  }
}
