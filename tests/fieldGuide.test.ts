import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createConversation } from '../src/main/agent/agent'
import type { Chat, ToolCall } from '../src/main/agent/ollamaClient'
import type { Embedder } from '../src/main/docs/embedder'
import { openDocumentStore, type DocumentStore } from '../src/main/docs/store'
import { CARD_PREFIX, indexText, isBuiltInText, NOTE_PREFIX, syncTexts } from '../src/main/docs/textIndex'
import { createNoteStore, noteAsMarkdown } from '../src/main/notes'
import { createProposalBook } from '../src/main/proposals'
import type { ProposalBlock } from '../src/shared/blocks/types'
import { buildTopicTree, cardAsDocument, loadCards, parseCard } from '../src/shared/fieldGuide'
import { cardMatches, type Note } from '../src/shared/fieldGuideTypes'
import { TOPIC_IDS } from '../src/shared/topics'
import { tempDir } from './helpers'

const CARD = `---
title: Frostbite
topic: cold
regions: [on, qc]
seasons: [winter]
sources:
  - "WikiMed: Frostbite"
status: draft
---
Rewarm in warm water.

## Do not
- Rub it.
`
const noEmbedder: Embedder = async () => null

describe('Field Guide cards', () => {
  it('REQ-FG-2 a card is markdown with front matter: title, topic, regions, seasons, sources and status', () => {
    expect(parseCard('cold/frostbite', CARD)).toEqual({ id: 'cold/frostbite', title: 'Frostbite', topic: 'cold', regions: ['on', 'qc'], seasons: ['winter'], sources: ['WikiMed: Frostbite'], status: 'draft', body: 'Rewarm in warm water.\n\n## Do not\n- Rub it.' })
    expect(() => parseCard('x', 'Just text')).toThrow(/no front matter/)
    expect(() => parseCard('x', CARD.replace('topic: cold', 'topic: knitting'))).toThrow(/topic/)
    expect(() => parseCard('x', CARD.replace('regions: [on, qc]', 'regions: [texas]'))).toThrow(/regions/)
    // A card must say where its content comes from, and must say whether it has been reviewed.
    expect(() => parseCard('x', CARD.replace('  - "WikiMed: Frostbite"\n', '').replace('sources:', 'sources: []'))).toThrow(/sources/)
    expect(() => parseCard('x', CARD.replace('status: draft\n', ''))).toThrow(/status/)
    expect(() => parseCard('x', CARD.replace('status: draft', 'status: draft\nauthor: me'))).toThrow(/author/)
  })

  it('REQ-FG-2 every card shipped in content/field-guide loads, cites its sources and starts as a draft', async () => {
    const { cards, problems } = await loadCards(path.join(__dirname, '..', 'content', 'field-guide'))
    expect(problems).toEqual([])
    expect(cards.length).toBeGreaterThanOrEqual(5)
    for (const card of cards) {
      expect(card.status, card.id).toBe('draft')
      expect(card.sources.length, card.id).toBeGreaterThan(0)
      expect(card.id.split('/')[0], card.id).toBe(card.topic)
    }
  })

  it('REQ-FG-2 a card that cannot be read is skipped and reported, not fatal', async () => {
    const dir = await tempDir()
    await fs.mkdir(path.join(dir, 'cold'))
    await fs.writeFile(path.join(dir, 'cold', 'frostbite.md'), CARD)
    await fs.writeFile(path.join(dir, 'cold', 'broken.md'), 'no front matter')
    const { cards, problems } = await loadCards(dir)
    expect(cards.map((card) => card.id)).toEqual(['cold/frostbite'])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('broken.md')
    expect(await loadCards(path.join(dir, 'missing'))).toEqual({ cards: [], problems: [] })
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('REQ-FG-1 the topic tree lists every topic of the spec with its cards and the library sources filed under it', () => {
    const card = parseCard('cold/frostbite', CARD)
    const tree = buildTopicTree([card], [
      { title: 'wikimed', topic: 'medical', kind: 'pack', installed: true },
      { title: 'Winter manual', topic: 'cold', kind: 'document', installed: true },
      { title: 'cold-pack', topic: 'cold', kind: 'pack', installed: false },
    ])
    expect(tree.map((topic) => topic.id)).toEqual(TOPIC_IDS.filter((id) => id !== 'general'))
    const cold = tree.find((topic) => topic.id === 'cold')!
    expect(cold.label).toBe('Cold and winter')
    expect(cold.cards).toEqual([card])
    expect(cold.sources).toEqual([{ title: 'Winter manual', kind: 'document', installed: true }, { title: 'cold-pack', kind: 'pack', installed: false }])
    expect(tree.find((topic) => topic.id === 'water')).toMatchObject({ cards: [], sources: [] })
  })

  it('REQ-FG-3 a draft card carries its label into the search index, so it is never quoted as settled', () => {
    const text = cardAsDocument(parseCard('cold/frostbite', CARD))
    expect(text.split('\n')[0]).toBe('# Field Guide: Frostbite (unreviewed draft)')
    expect(text).toContain('Unreviewed draft Field Guide card. Check its sources before relying on it.')
    expect(text).toContain('## Sources\n- WikiMed: Frostbite')
    expect(cardAsDocument({ ...parseCard('cold/frostbite', CARD), status: 'reviewed' }).split('\n')[0]).toBe('# Field Guide: Frostbite')
  })

  it('REQ-FG-4 a card matches a region or season filter only when it applies there, or everywhere', () => {
    const card = { regions: ['on', 'qc'], seasons: ['winter'] }
    expect(cardMatches(card, '', '')).toBe(true)
    expect(cardMatches(card, 'on', '')).toBe(true)
    expect(cardMatches(card, 'bc', '')).toBe(false)
    expect(cardMatches(card, 'on', 'winter')).toBe(true)
    expect(cardMatches(card, 'on', 'summer')).toBe(false)
    expect(cardMatches({ regions: ['all'], seasons: ['all'] }, 'nu', 'summer')).toBe(true)
  })
})

describe('notes', () => {
  let dir: string
  let store: DocumentStore
  beforeEach(async () => {
    dir = await tempDir()
    store = openDocumentStore(path.join(dir, 'index.db'))
  })
  afterEach(async () => {
    store.close()
    await fs.rm(dir, { recursive: true, force: true })
  })
  const entry = (note: Note) => ({ id: `${NOTE_PREFIX}${note.id}`, file: `notes/${note.id}.md`, topic: 'general', markdown: noteAsMarkdown({ title: `Note: ${note.title}`, body: note.body }) })
  const indexed = () =>
    createNoteStore(path.join(dir, 'notes'), async ({ saved, removed }) => {
      if (removed) store.remove(`${NOTE_PREFIX}${removed}`)
      if (saved) await indexText(store, noEmbedder, 'fake', entry(saved))
    })

  it('REQ-NOTE-1 a note is saved as a markdown file in <data>/notes and is found by search', async () => {
    const notes = indexed()
    const note = await notes.save({ title: 'Cache by the Creek!', body: 'Buried the spare axe under the leaning spruce.' })
    expect(note).toMatchObject({ id: 'cache-by-the-creek', title: 'Cache by the Creek!', body: 'Buried the spare axe under the leaning spruce.' })
    expect(await fs.readFile(path.join(dir, 'notes', 'cache-by-the-creek.md'), 'utf8')).toBe('# Cache by the Creek!\n\nBuried the spare axe under the leaning spruce.\n')
    const hits = store.search('leaning spruce', null)
    expect(hits.map((hit) => [hit.document.id, hit.document.title])).toEqual([['note:cache-by-the-creek', 'Note: Cache by the Creek!']])
    expect(isBuiltInText(hits[0]!.document.id)).toBe(true)
  })

  it('REQ-NOTE-1 editing a note replaces its file and its index entry; deleting removes both', async () => {
    const notes = indexed()
    const first = await notes.save({ title: 'Water', body: 'The spring is north of camp.' })
    const second = await notes.save({ title: 'Water', body: 'Second note with the same title.' })
    expect(second.id).toBe('water-2')
    const edited = await notes.save({ title: 'Water sources', body: 'The spring froze; use the lake.' }, first.id)
    expect(edited).toMatchObject({ id: 'water', title: 'Water sources' })
    expect((await notes.list()).map((note) => note.id).sort()).toEqual(['water', 'water-2'])
    expect(store.search('camp', null).map((hit) => hit.document.id)).not.toContain('note:water')
    expect(store.search('lake', null).map((hit) => hit.document.id)).toEqual(['note:water'])
    await notes.remove('water')
    expect(store.search('lake', null)).toEqual([])
    expect((await notes.list()).map((note) => note.id)).toEqual(['water-2'])
  })

  it('REQ-NOTE-1 refuses an empty title and an id that is not a note, and reads notes written by another program', async () => {
    const notes = createNoteStore(path.join(dir, 'notes'))
    await expect(notes.save({ title: '  ', body: 'x' })).rejects.toThrow()
    await expect(notes.save({ title: 'x', body: 'y' }, '../state')).rejects.toThrow(/not a note/)
    await expect(notes.save({ title: 'x', body: 'y' }, 'gone')).rejects.toThrow(/no longer exists/)
    await expect(notes.remove('../../etc/passwd')).rejects.toThrow(/not a note/)
    await fs.mkdir(path.join(dir, 'notes'), { recursive: true })
    await fs.writeFile(path.join(dir, 'notes', 'by-hand.md'), 'No heading here.\n')
    expect(await notes.list()).toMatchObject([{ id: 'by-hand', title: 'by-hand', body: 'No heading here.' }])
  })

  it('REQ-NOTE-1 at startup the index is brought in step: new and changed texts are indexed, removed ones dropped, unchanged ones left', async () => {
    const texts = [{ id: `${CARD_PREFIX}cold/frostbite`, file: 'f', topic: 'cold', markdown: '# Frostbite\n\nRewarm in warm water.' }]
    expect(await indexText(store, noEmbedder, 'fake', texts[0]!)).toBe('indexed')
    expect(await indexText(store, noEmbedder, 'fake', texts[0]!)).toBe('unchanged')
    expect(await indexText(store, noEmbedder, 'fake', { ...texts[0]!, markdown: '# Frostbite\n\nDo not rub it.' })).toBe('indexed')
    store.put({ id: 'note:old', file: 'n', kind: 'md', topic: 'general', title: 'Old', pageCount: 0, textFound: false, embeddingModel: 'fake' }, [], null)
    store.put({ id: 'manual', file: 'docs/manual.pdf', kind: 'pdf', topic: 'repair', title: 'Manual', pageCount: 0, textFound: false, embeddingModel: 'fake' }, [], null)
    await syncTexts(store, noEmbedder, 'fake', NOTE_PREFIX, [])
    await syncTexts(store, noEmbedder, 'fake', CARD_PREFIX, texts)
    // Only entries of the kind being synced are touched: the person's own documents stay.
    expect(store.list().map((document) => document.id).sort()).toEqual(['card:cold/frostbite', 'manual'])
    expect(store.get('card:cold/frostbite')).toMatchObject({ topic: 'cold', title: 'Frostbite' })
  })

  it('REQ-AI-8 propose_note only suggests the note; it is saved when the person accepts, not before', async () => {
    const notes = indexed()
    const book = createProposalBook(async (kind, payloads) => {
      if (kind === 'note') for (const payload of payloads) await notes.save(payload)
    })
    const call: ToolCall = { function: { name: 'propose_note', arguments: { title: 'Frostbite steps', markdown: '1. Get out of the cold.\n2. Rewarm in warm water.' } } }
    let turn = 0
    const chat: Chat = async (_request, onDelta) => {
      turn += 1
      if (turn === 1) return { content: '', toolCalls: [call] }
      onDelta('I have suggested a note.')
      return { content: 'I have suggested a note.', toolCalls: [] }
    }
    const conversation = createConversation({ chat, library: null, inventory: async () => [], proposals: book, model: 'm' })
    const answer = await conversation.send('Save that as a note.', () => {}, new AbortController().signal)
    const proposal = answer.blocks.find((block): block is ProposalBlock => block.type === 'proposal')!.proposal
    expect(proposal).toMatchObject({ kind: 'note', status: 'pending', summary: 'Save the note “Frostbite steps”' })
    expect(await notes.list()).toEqual([])
    await book.resolve(proposal.id, true)
    expect(await notes.list()).toMatchObject([{ title: 'Frostbite steps', body: '1. Get out of the cold.\n2. Rewarm in warm water.' }])
  })
})
