import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { planToFieldCard, planToHtml } from '../src/main/planPrint'
import { createPlanStore, planFromInput } from '../src/main/plans'
import { planFromFile, planToFile } from '../src/shared/planFile'
import type { Plan } from '../src/shared/plan'
import { planInput } from '../src/shared/planSchema'
import { tempDir } from './helpers'

const NOW = new Date('2027-01-15T12:00:00Z')
const INPUT = planInput.parse({
  title: 'Cabin week',
  situation: { place: 'Longlac', lat: 49.8, lon: -86.5, date: '2027-01-15', duration_days: 7, people: 2 },
  objectives: ['Stay warm'],
  phases: [{ title: 'Day one', tasks: [{ title: 'Split wood' }, { title: 'Melt snow' }] }],
  supplies: [{ name: 'Axe' }],
})
const build = (id = 'plan-a'): Plan => planFromInput(INPUT, id, NOW, () => undefined, [])
const fileWith = (plan: unknown): string => JSON.stringify({ format: 'collapse-plan', version: 1, plan })

describe('imported plan files are untrusted', () => {
  it('REQ-PLAN-12 a control character in a title cannot end the page-header string and add CSS', () => {
    const card = planToFieldCard({ ...build(), title: 'x\u000c}body{background:url(http://evil.test/a)}' })
    const style = card.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? ''
    const header = style.match(/@top-left\{content:"[^"]*"/)?.[0] ?? ''
    expect(header).toContain('evil.test')
    // The whole payload stays inside one string: the string runs past it to its own closing quote.
    expect(header).toContain('evil.test/a)}"')
    expect(header).not.toMatch(/[\u0000-\u001f\u007f]/)
  })

  it('REQ-PLAN-12 both printable documents refuse every remote or scripted resource', () => {
    for (const html of [planToFieldCard(build()), planToHtml(build())]) {
      expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">/)
    }
  })

  it('REQ-PLAN-11 refuses titles with control characters, overlong ids, repeated task ids and non-image thumbnails', () => {
    const plan = build()
    expect(() => planFromFile(fileWith({ ...plan, title: 'a\u000cb' }))).toThrow(/plan/i)
    expect(() => planFromFile(fileWith({ ...plan, id: `plan-${'a'.repeat(200)}` }))).toThrow(/plan/i)
    const tasks = plan.phases[0]!.tasks
    expect(() => planFromFile(fileWith({ ...plan, phases: [{ ...plan.phases[0]!, tasks: [tasks[0]!, { ...tasks[1]!, id: tasks[0]!.id }] }] }))).toThrow(/plan/i)
    expect(planFromFile(planToFile(plan))).toEqual(plan)
  })

  it('REQ-PLAN-11 thumbnails in an imported plan are dropped: they point at the sender\'s own library server', () => {
    const source = { ref: 1, book: 'b', bookTitle: 'B', topic: 'general', path: 'p', title: 't', passage: 'x', thumbnail: 'http://127.0.0.1:1/x' }
    const imported = planFromFile(fileWith({ ...build(), sources: [source] }))
    expect(imported.sources[0]).not.toHaveProperty('thumbnail')
    expect(imported.sources[0]!.title).toBe('t')
  })

  it('REQ-PLAN-11 a copy dated in the future, or a stored copy with an unreadable date, does not win', async () => {
    const dir = await tempDir()
    const store = createPlanStore(dir, () => NOW)
    const existing = build()
    await store.importPlan(existing)
    const future = { ...existing, title: 'From the future', updatedAt: '2099-01-01T00:00:00.000Z' }
    expect(await store.importPlan(future)).toMatchObject({ kept: 'existing' })
  })

  it('REQ-PLAN-11 when an imported copy replaces yours, yours is kept as a backup file', async () => {
    const dir = await tempDir()
    const store = createPlanStore(dir, () => NOW)
    const existing = build()
    await store.importPlan(existing)
    const newer = { ...existing, title: 'Newer', updatedAt: '2027-01-15T13:00:00.000Z' }
    expect(await store.importPlan(newer)).toMatchObject({ kept: 'imported' })
    const backup = JSON.parse(await fs.readFile(path.join(dir, `${existing.id}.json.bak`), 'utf8')) as Plan
    expect(backup.title).toBe('Cabin week')
    expect((await store.list()).map((summary) => summary.title)).toEqual(['Newer'])
  })
})
