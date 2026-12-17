import { formatMinutes, type Plan, type PlanNeed, type PlanPhase, type PlanTask } from '../shared/plan'
import type { PrintedMap } from '../shared/printMapGeometry'
import { escapeHtml as escape, mapSheetHtml, printCspMeta, todayIso } from '../shared/printMapSheet'
import type { Units } from '../shared/units'

const list = (items: readonly string[]): string => (items.length > 0 ? `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>` : '')

/** The map on a page of its own after the plan, or the one line when no installed map covers it. */
const mapSection = (map: PrintedMap | 'missing', units: Units, date: string, greyscale: boolean): string =>
  map === 'missing' ? mapSheetHtml(map, { units, date, greyscale }) : `<div style="break-before:page">${mapSheetHtml(map, { units, date, greyscale })}</div>`

/** The plan as a printable checklist: plain HTML with empty boxes to tick by hand. */
export function planToHtml(plan: Plan, map: PrintedMap | 'missing' | null = null, units: Units = 'metric', date: string = todayIso()): string {
  const situation = plan.situation
  const facts = [
    situation.place ? `Place: ${situation.place}` : null,
    situation.lat !== null && situation.lon !== null ? `Coordinates: ${situation.lat.toFixed(5)}, ${situation.lon.toFixed(5)}` : null,
    situation.date ? `Date: ${situation.date}` : null,
    situation.durationDays !== null ? `Duration: ${situation.durationDays} day${situation.durationDays === 1 ? '' : 's'}` : null,
    situation.people !== null ? `People: ${situation.people}` : null,
  ].filter((fact): fact is string => fact !== null)
  const phases = plan.phases
    .map(
      (phase) =>
        `<h2>${escape(phase.title)}</h2>` +
        phase.tasks
          .map(
            (task) =>
              `<div class="task"><span class="box">${task.done ? '&#10003;' : ''}</span><div><strong>${escape(task.title)}</strong>${task.minutes !== null ? ` <span class="time">${formatMinutes(task.minutes)}</span>` : ''}` +
              (task.who?.length ? `<p class="uses">Who: ${escape(task.who.join(', '))}</p>` : '') +
              (task.why ? `<p>${escape(task.why)}</p>` : '') +
              (task.hazards.length > 0 ? `<p class="hazard">Danger: ${escape(task.hazards.join('; '))}</p>` : '') +
              (task.supplies.length > 0 ? `<p class="uses">Uses: ${escape(task.supplies.join(', '))}</p>` : '') +
              '</div></div>',
          )
          .join(''),
    )
    .join('')
  const supplies = plan.supplies.map((need) => `<div class="task"><span class="box"></span><div>${escape(need.name)}${need.quantity !== null ? ` — ${need.quantity} ${escape(need.unit)}` : ''}</div></div>`).join('')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(plan.title)}</title>${printCspMeta(map !== null && map !== 'missing')}<style>
    body{font:12pt/1.45 -apple-system,system-ui,sans-serif;color:#111;margin:18mm}
    h1{font-size:20pt;margin:0 0 4pt}h2{font-size:13pt;margin:16pt 0 6pt;border-bottom:1px solid #999;padding-bottom:2pt}
    p{margin:2pt 0}.facts{color:#444}.task{display:flex;gap:9pt;margin:6pt 0;break-inside:avoid}
    .box{flex:none;width:12pt;height:12pt;border:1.2pt solid #111;margin-top:2pt;text-align:center;line-height:11pt;font-size:10pt}
    .time{color:#555;font-size:10pt}.hazard{font-weight:600}.uses{color:#444;font-size:10.5pt}ul{margin:2pt 0 2pt 16pt;padding:0}
  </style></head><body><h1>${escape(plan.title)}</h1><p class="facts">${escape(facts.join(' · '))}</p>
  ${situation.constraints.length > 0 ? `<h2>Constraints</h2>${list(situation.constraints)}` : ''}
  <h2>Objectives</h2>${list(plan.objectives)}${phases}
  ${supplies ? `<h2>Supplies</h2>${supplies}` : ''}
  ${plan.risks.length > 0 ? `<h2>Risks</h2>${list(plan.risks.map((entry) => (entry.mitigation ? `${entry.risk} — ${entry.mitigation}` : entry.risk)))}` : ''}
  ${map ? mapSection(map, units, date, false) : ''}</body></html>`
}

/** Text for a CSS string: quotes, backslashes, line breaks and `<` (which could end the style element) are escaped. */
const cssString = (text: string): string => `"${text.replace(/[^\x20-\x7e\u00a0-\uffff]|[\\"<]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `)}"`

/** Printed in the page margins, so they repeat on every page and never cover the plan itself. */
const pageBoxes = (plan: Plan): string =>
  `@page{size:Letter;margin:24mm 16mm 20mm;` +
  `@top-left{content:${cssString(plan.title)};font:700 13pt Helvetica,Arial,sans-serif;vertical-align:bottom;border-bottom:2.5pt solid #000;padding-bottom:3pt}` +
  `@top-right{content:${cssString(`${coordinates(plan)} · ${plan.situation.date || 'No date'}`)};font:700 11pt Helvetica,Arial,sans-serif;vertical-align:bottom;border-bottom:2.5pt solid #000;padding-bottom:3pt}` +
  `@bottom-right{content:"Page " counter(page) " of " counter(pages);font:700 12pt Helvetica,Arial,sans-serif;vertical-align:top;border-top:2pt solid #000;padding-top:3pt}}`

const CARD_CSS = `
  body{font:14pt/1.4 Helvetica,Arial,sans-serif;color:#000;background:#fff;margin:0}
  header{border-bottom:3pt solid #000;padding-bottom:4pt;margin-bottom:6pt;font-weight:700}
  header .title{display:block;font-size:24pt;line-height:1.15}
  header .meta{display:block;font-size:14pt}
  h2{font-size:20pt;margin:0;padding:8pt 0 4pt;border-top:5pt solid #000;break-after:avoid;text-transform:uppercase}
  p{margin:0}
  ul{margin:0;padding-left:18pt}
  li{margin:2pt 0}
  .facts{margin:6pt 0}
  .task{display:flex;gap:12pt;padding:8pt 0;border-top:1.5pt solid #000;break-inside:avoid}
  .box{flex:none;width:16pt;height:16pt;border:2pt solid #000;margin-top:3pt}
  .body-col{display:flex;flex-direction:column;gap:3pt;min-width:0}
  .task-title{font-size:16pt;font-weight:700}
  .who{font-weight:700}
  .danger{border:2.5pt solid #000;padding:3pt 7pt;font-weight:700}
  .sources{font-size:13pt}
`

const cardList = (items: readonly string[]): string => `<ul>${items.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>`

const coordinates = (plan: Plan): string => {
  const { lat, lon } = plan.situation
  return lat !== null && lon !== null ? `${lat.toFixed(5)}, ${lon.toFixed(5)}` : 'No coordinates'
}

const cardHeader = (plan: Plan): string =>
  `<header><span class="title">${escape(plan.title)}</span><span class="meta">${escape(coordinates(plan))} · ${escape(plan.situation.date || 'No date')}</span></header>`

const cardFacts = (plan: Plan): string => {
  const { place, durationDays, people, constraints } = plan.situation
  const facts = [
    place ? `Place: ${place}` : null,
    durationDays !== null ? `Duration: ${durationDays} day${durationDays === 1 ? '' : 's'}` : null,
    people !== null ? `People: ${people}` : null,
  ].filter((fact): fact is string => fact !== null)
  return `<section><p class="facts">${escape(facts.join(' · '))}</p>${constraints.length > 0 ? `<h2>Constraints</h2>${cardList(constraints)}` : ''}</section>`
}

const cardTask = (task: PlanTask): string =>
  '<div class="task"><span class="box"></span><div class="body-col">' +
  `<div class="task-title">${escape(task.title)}${task.minutes !== null ? ` (${escape(formatMinutes(task.minutes))})` : ''}</div>` +
  `<p class="who">Who: ${task.who.length > 0 ? escape(task.who.join(', ')) : '______________________'}</p>` +
  task.hazards.map((hazard) => `<div class="danger">Danger: ${escape(hazard)}</div>`).join('') +
  (task.why ? `<p>${escape(task.why)}</p>` : '') +
  (task.supplies.length > 0 ? `<p>Uses: ${escape(task.supplies.join(', '))}</p>` : '') +
  '</div></div>'

const cardPhase = (phase: PlanPhase, index: number): string => `<section><h2>${index + 1}. ${escape(phase.title)}</h2>${phase.tasks.map(cardTask).join('')}</section>`

const cardSupply = (need: PlanNeed): string => {
  const amount = need.quantity !== null ? ` — ${need.quantity}${need.unit ? ` ${need.unit}` : ''}` : ''
  return `<div class="task"><span class="box"></span><div class="task-title">${escape(need.name + amount)}</div></div>`
}

const cardRisks = (plan: Plan): string =>
  plan.risks.length === 0
    ? ''
    : `<section><h2>Risks</h2><ul>${plan.risks.map((entry) => `<li><strong>${escape(entry.risk)}</strong>${entry.mitigation ? ` — ${escape(entry.mitigation)}` : ''}</li>`).join('')}</ul></section>`

const cardSources = (plan: Plan): string =>
  plan.sources.length === 0
    ? ''
    : `<section class="sources"><h2>Sources</h2><ul>${plan.sources.map((source) => `<li>[${source.ref}] ${escape(source.title)}${source.bookTitle ? `, ${escape(source.bookTitle)}` : ''}</li>`).join('')}</ul></section>`

/** The plan as a field card for a laminated sheet: large type, tick boxes, dangers boxed, a running header and page number. */
export function planToFieldCard(plan: Plan, map: PrintedMap | 'missing' | null = null, units: Units = 'metric', date: string = todayIso()): string {
  const supplies = plan.supplies.length > 0 ? `<section><h2>Supplies</h2>${plan.supplies.map(cardSupply).join('')}</section>` : ''
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(plan.title)}</title>${printCspMeta(map !== null && map !== 'missing')}<style>${pageBoxes(plan)}${CARD_CSS}</style></head><body>` +
    `${cardHeader(plan)}<main>${cardFacts(plan)}<section><h2>Objectives</h2>${cardList(plan.objectives)}</section>` +
    `${plan.phases.map(cardPhase).join('')}${supplies}${cardRisks(plan)}${cardSources(plan)}</main>${map ? mapSection(map, units, date, true) : ''}</body></html>`
  )
}
