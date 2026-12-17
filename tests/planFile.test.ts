import { describe, expect, it } from 'vitest'
import { planToFieldCard } from '../src/main/planPrint'
import { createPlanStore, planFromInput } from '../src/main/plans'
import { PLAN_FILE_EXTENSION, planFromFile, planToFile } from '../src/shared/planFile'
import type { Plan } from '../src/shared/plan'
import { planInput } from '../src/shared/planSchema'
import { tempDir } from './helpers'

const NOW = new Date('2027-01-15T12:00:00Z')
const INPUT = planInput.parse({
  title: 'A week in a snow shelter',
  situation: { place: 'North of Longlac', lat: 49.8, lon: -86.5, date: '2027-01-15', duration_days: 7, people: 2 },
  objectives: ['Stay warm'],
  phases: [
    { title: 'Before dark', tasks: [{ title: 'Pile snow', minutes: 90, hazards: ['Sweating soaks your layers'], who: ['Sam'] }, { title: 'Gather firewood', hazards: ['Falling branches'] }] },
    { title: 'First night', tasks: [{ title: 'Hollow out the shelter' }] },
  ],
  supplies: [{ name: 'Shovel', quantity: 1 }, { name: 'Rice', quantity: 4, unit: 'kg' }, { name: 'Tarp' }],
})
const build = (id = 'plan-a', now = NOW): Plan => planFromInput(INPUT, id, now, () => undefined, ['Sam'])
const withTitle = (plan: Plan, title: string): Plan => ({ ...plan, phases: [{ ...plan.phases[0]!, tasks: [{ ...plan.phases[0]!.tasks[0]!, title }] }] })

describe('plan files', () => {
  it('REQ-PLAN-10 a plan is written as one .collapse-plan JSON file that reads back as the same plan', () => {
    const plan = build()
    expect(PLAN_FILE_EXTENSION).toBe('collapse-plan')
    expect(JSON.parse(planToFile(plan))).toEqual({ format: 'collapse-plan', version: 1, plan })
    expect(planFromFile(planToFile(plan))).toEqual(plan)
  })

  it('REQ-PLAN-11 a file that is not JSON, not a Collapse plan, a newer version or an invalid plan is refused with a clear error', () => {
    const plan = build()
    const file = (over: Record<string, unknown>) => JSON.stringify({ format: 'collapse-plan', version: 1, plan, ...over })
    expect(() => planFromFile('{nope')).toThrow(/plan/i)
    expect(() => planFromFile(file({ format: 'something-else' }))).toThrow(/plan/i)
    expect(() => planFromFile(file({ version: 2 }))).toThrow(/version/i)
    expect(() => planFromFile(file({ plan: { ...plan, phases: undefined } }))).toThrow(/plan/i)
    expect(() => planFromFile(file({ plan: { ...plan, situation: { ...plan.situation, lat: 120 } } }))).toThrow(/plan/i)
  })

  it('REQ-PLAN-11 a plan id that is not a safe file name is refused', () => {
    expect(() => planFromFile(planToFile({ ...build(), id: '../x' }))).toThrow(/plan/i)
  })
})

describe('importing a plan', () => {
  const later = new Date('2027-02-01T00:00:00Z')

  it('REQ-PLAN-11 a plan that is new is added to Plans as it is', async () => {
    const store = createPlanStore(await tempDir(), () => NOW)
    const plan = build()
    expect(await store.importPlan(plan)).toEqual({ kept: 'imported', plan })
    expect(await store.get('plan-a')).toEqual(plan)
  })

  it('REQ-PLAN-11 a plan that already exists is replaced when the imported copy changed more recently, keeping its updatedAt', async () => {
    const dir = await tempDir()
    const store = createPlanStore(dir, () => new Date('2030-01-01T00:00:00Z'))
    await store.save(build())
    const newer = { ...withTitle(build('plan-a', later), 'Pile snow, newer'), updatedAt: later.toISOString() }
    const result = await store.importPlan(newer)
    expect(result.kept).toBe('imported')
    expect(result.plan.updatedAt).toBe(later.toISOString())
    expect((await store.get('plan-a')).phases[0]!.tasks[0]!.title).toBe('Pile snow, newer')
  })

  it('REQ-PLAN-11 a plan that already exists keeps the existing copy when the imported one is older or the same age', async () => {
    const store = createPlanStore(await tempDir(), () => NOW)
    const existing = withTitle(build('plan-a', later), 'Mine')
    await store.save(existing)
    const older = withTitle(build('plan-a', NOW), 'Theirs')
    expect(await store.importPlan(older)).toEqual({ kept: 'existing', plan: existing })
    expect(await store.importPlan({ ...existing, phases: older.phases })).toMatchObject({ kept: 'existing' })
    expect((await store.get('plan-a')).phases[0]!.tasks[0]!.title).toBe('Mine')
  })
})

describe('field card', () => {
  const card = planToFieldCard(build())
  const css = card.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? ''

  it('REQ-PLAN-12 is sized for Letter, in black, white and grey only', () => {
    expect(css).toMatch(/@page\s*\{[^}]*size:\s*Letter/i)
    const colours = [...css.matchAll(/#([0-9a-f]{3}|[0-9a-f]{6})\b/gi)].map((match) => match[1]!.toLowerCase())
    const grey = (hex: string) => (hex.length === 3 ? hex[0] === hex[1] && hex[1] === hex[2] : hex.slice(0, 2) === hex.slice(2, 4) && hex.slice(2, 4) === hex.slice(4))
    expect(colours.filter((hex) => !grey(hex))).toEqual([])
    expect(css).not.toMatch(/rgba?\(|hsla?\(/i)
  })

  it('REQ-PLAN-12 sets body text at 13pt or larger', () => {
    const body = css.match(/body\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(Number(body.match(/(\d+(?:\.\d+)?)pt/)?.[1] ?? 0)).toBeGreaterThanOrEqual(13)
  })

  it('REQ-PLAN-12 has a tick box for every task and every supply', () => {
    expect(card.match(/class="[^"]*\bbox\b[^"]*"/g)).toHaveLength(3 + 3)
  })

  it('REQ-PLAN-12 says who does each task', () => {
    expect(card).toMatch(/Who:?[^<]*Sam/)
  })

  it('REQ-PLAN-12 puts each danger in a bordered box', () => {
    expect(css).toMatch(/\.danger\s*\{[^}]*border:/)
    const boxes = [...card.matchAll(/<(\w+)[^>]*class="[^"]*\bdanger\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g)].map((match) => match[2]!)
    expect(boxes).toHaveLength(2)
    expect(boxes[0]).toContain('Sweating soaks your layers')
    expect(boxes[1]).toContain('Falling branches')
  })

  it('REQ-PLAN-12 repeats the title, coordinates and date at the top of every page, with the page number', () => {
    // Page margin boxes print on every page and never overlap the content; a position: fixed
    // header printed over the first lines in Chromium and its page counter always read 0.
    expect(css).not.toMatch(/position:\s*fixed/)
    const top = css.match(/@top-[a-z-]+\s*\{[^}]*\}/g)?.join(' ') ?? ''
    expect(top).toContain('A week in a snow shelter')
    expect(top).toContain('49.80000, -86.50000')
    expect(top).toContain('2027-01-15')
    expect(css).toMatch(/@bottom-[a-z-]+\s*\{[^}]*counter\(page\)/)
  })

  it('REQ-PLAN-12 a title that would break out of the page header is escaped there too', () => {
    const html = planToFieldCard({ ...build(), title: 'Say "hi" \\ </style><b>x' })
    const style = html.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? ''
    expect(style).not.toContain('</style')
    expect(html.match(/<\/style>/g)).toHaveLength(1)
    // The quote and backslash in the title are escaped, so the CSS string does not end early.
    expect(style).toMatch(/content:\s*"Say (\\"|\\22 )hi(\\"|\\22 ) (\\\\|\\5c )/)
  })

  it('REQ-PLAN-12 escapes the plan text', () => {
    const html = planToFieldCard(withTitle(build(), '<script>alert(1)</script>'))
    expect(html).not.toContain('<script')
    expect(html).toContain('alert(1)')
  })
})
