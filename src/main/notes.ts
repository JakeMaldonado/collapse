import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { Note } from '../shared/fieldGuideTypes'

export const noteInput = z.object({ // A title is one line: it becomes the first heading of the file.
  title: z.string().trim().min(1).max(120).regex(/^[^\r\n]*$/, 'A title is one line.'), body: z.string().max(200_000).default('') })
export const ID = /^[a-z0-9][a-z0-9-]{0,79}$/

export interface NoteStore {
  list(): Promise<Note[]>
  /** Creates a note, or replaces the note with the given id. */
  save(input: unknown, id?: unknown): Promise<Note>
  remove(id: unknown): Promise<void>
}

const slug = (title: string): string => title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'note'

/** The note as a markdown file: its title as the first heading, then its text. */
export const noteAsMarkdown = (note: Pick<Note, 'title' | 'body'>): string => `# ${note.title}\n\n${note.body.trim()}\n`

function parseNote(id: string, text: string, updatedAt: string): Note {
  const match = /^#\s+(.*)\r?\n?([\s\S]*)$/.exec(text)
  return match ? { id, title: match[1]!.trim() || id, body: match[2]!.trim(), updatedAt } : { id, title: id, body: text.trim(), updatedAt }
}

/**
 * The person's notes, one markdown file each in `<data>/notes`, so they can be read and edited
 * with any other program. `onChange` is told after a note is saved or removed, to keep the search
 * index in step.
 */
export function createNoteStore(dir: string, onChange: (change: { saved?: Note; removed?: string }) => Promise<void> | void = () => {}): NoteStore {
  const fileOf = (id: string): string => path.join(dir, `${id}.md`)
  const checkedId = (id: unknown): string => {
    if (typeof id !== 'string' || !ID.test(id)) throw new Error('That is not a note.')
    return id
  }
  const read = async (id: string): Promise<Note> => {
    const file = fileOf(id)
    const [text, stats] = await Promise.all([fs.readFile(file, 'utf8'), fs.stat(file)])
    return parseNote(id, text, stats.mtime.toISOString())
  }
  const names = async (): Promise<string[]> => {
    const entries = await fs.readdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [] as string[]
      throw error
    })
    return entries.filter((name) => name.endsWith('.md')).map((name) => name.slice(0, -3))
  }
  /** Notes the app can address. A file made by hand with another kind of name is left alone. */
  const ids = async (): Promise<string[]> => (await names()).filter((id) => ID.test(id))
  /** One save at a time, so two notes never choose the same file. */
  let queue: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work, work)
    queue = result.catch(() => {})
    return result
  }

  return {
    async list() {
      const notes = await Promise.all((await ids()).map((id) => read(id).catch(() => null)))
      return notes.filter((note): note is Note => note !== null).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },
    save: (input, id) =>
      inTurn(async () => {
        const parsed = noteInput.parse(input)
        await fs.mkdir(dir, { recursive: true })
        let target: string
        if (id === undefined || id === null) {
          // Names are compared without regard to case: on a Mac, "Cache.md" and "cache.md" are one file.
          const taken = new Set((await names()).map((name) => name.toLowerCase()))
          const base = slug(parsed.title)
          target = base
          for (let count = 2; taken.has(target); count += 1) target = `${base}-${count}`
        } else {
          target = checkedId(id)
          if (!(await ids()).includes(target)) throw new Error('That note no longer exists.')
        }
        const temp = `${fileOf(target)}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
        await fs.writeFile(temp, noteAsMarkdown(parsed))
        await fs.rename(temp, fileOf(target))
        const saved = await read(target)
        await onChange({ saved })
        return saved
      }),
    remove: (id) =>
      inTurn(async () => {
        const target = checkedId(id)
        await fs.rm(fileOf(target), { force: true })
        await onChange({ removed: target })
      }),
  }
}
