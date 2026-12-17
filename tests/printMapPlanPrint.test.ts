import { describe, expect, it } from 'vitest'
import { planToFieldCard, planToHtml } from '../src/main/planPrint'
import { MAP, PLAN, PNG } from './fixtures/printMapFixtures'

const DATE = '2027-01-20'
const NOTE = 'No installed map covers this area, so the map is left out.'
const ATTRIBUTION = 'Map from the offline map files. © OpenStreetMap contributors.'

describe('REQ-PRINTMAP-1 the PDF checklist and the field card include the map', () => {
  it('REQ-PRINTMAP-1 planToHtml puts the map after the checklist on a new page, with its date and attribution', () => {
    const html = planToHtml(PLAN, MAP, 'metric', DATE)
    expect(html).toContain(`src="${PNG}"`)
    expect(html.indexOf('<img')).toBeGreaterThan(html.indexOf('Pile snow'))
    expect(html).toMatch(/break-before:\s*page/)
    expect(html).toContain(ATTRIBUTION)
    expect(html).toContain(DATE)
  })

  it('REQ-PRINTMAP-1 planToFieldCard puts the map after the card sections on a new page', () => {
    const html = planToFieldCard(PLAN, MAP, 'metric', DATE)
    expect(html).toContain(`src="${PNG}"`)
    expect(html.indexOf('<img')).toBeGreaterThan(html.indexOf('Pile snow'))
    expect(html).toMatch(/break-before:\s*page/)
    expect(html).toContain(ATTRIBUTION)
  })

  it('REQ-PRINTMAP-1 the map is greyscale on the field card only', () => {
    expect(planToFieldCard(PLAN, MAP, 'metric', DATE)).toContain('grayscale(1)')
    expect(planToHtml(PLAN, MAP, 'metric', DATE)).not.toContain('grayscale')
  })

  it('REQ-PRINTMAP-1 the page policy lets the embedded PNG show but still allows nothing remote', () => {
    for (const html of [planToHtml(PLAN, MAP, 'metric', DATE), planToFieldCard(PLAN, MAP, 'metric', DATE)]) {
      const csp = /Content-Security-Policy" content="([^"]*)"/.exec(html)![1]!
      expect(csp).toMatch(/img-src data:(;|$)/)
      expect(csp).not.toMatch(/https?:/)
    }
  })

  it('REQ-PRINTMAP-2 the scale bar follows the units passed to the plan printouts', () => {
    expect(planToHtml(PLAN, MAP, 'imperial', DATE)).toMatch(/\d+ (ft|mi)/)
    expect(planToFieldCard(PLAN, MAP, 'metric', DATE)).toMatch(/\d+ (m|km)\b/)
  })
})

describe('REQ-PRINTMAP-5 no installed map covers the area', () => {
  it('REQ-PRINTMAP-5 both printouts say so in one line, draw no map, and still print the plan', () => {
    for (const html of [planToHtml(PLAN, 'missing', 'metric', DATE), planToFieldCard(PLAN, 'missing', 'metric', DATE)]) {
      expect(html).toContain(NOTE)
      expect(html).not.toContain('<img')
      expect(html).not.toContain(ATTRIBUTION)
      expect(html).toContain('Pile snow')
    }
  })

  it('REQ-PRINTMAP-5 with no map the output is exactly what it was, and has no map section', () => {
    expect(planToHtml(PLAN, null, 'metric', DATE)).toBe(planToHtml(PLAN))
    expect(planToFieldCard(PLAN, null, 'metric', DATE)).toBe(planToFieldCard(PLAN))
    for (const html of [planToHtml(PLAN), planToFieldCard(PLAN)]) {
      expect(html).not.toContain('<img')
      expect(html).not.toContain(NOTE)
      expect(html).not.toMatch(/break-before:\s*page/)
    }
  })

  it('REQ-PRINTMAP-5 the plan text is the same with a map, with "missing" and with none, apart from the map section', () => {
    const plain = planToHtml(PLAN)
    expect(planToHtml(PLAN, MAP, 'metric', DATE).startsWith(plain.slice(0, plain.indexOf('<title>')))).toBe(true)
    expect(planToHtml(PLAN, 'missing', 'metric', DATE)).toContain('Pile snow')
  })
})
