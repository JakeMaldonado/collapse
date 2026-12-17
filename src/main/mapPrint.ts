import { z } from 'zod'
import { parsePrintedMap } from '../shared/printMap'
import { mapPageHtml, todayIso } from '../shared/printMapSheet'
import type { Units } from '../shared/units'
import { routeInput } from './routes'
import { printWithDialog } from './printWindow'

const MAX_TITLE_CHARS = 120
const DEFAULT_TITLE = 'Map'

const printRequest = z.object({
  title: z.string().trim().min(1).max(MAX_TITLE_CHARS).optional(),
  landscape: z.boolean(),
  route: routeInput.nullable().optional(),
})

/** Prints the map on one Letter page, with its route's waypoints when a route was shown. */
export async function printMapSheet(input: unknown, units: Units): Promise<void> {
  const parsed = printRequest.safeParse(input)
  if (!parsed.success) throw new Error('That map could not be printed: the request was not valid.')
  const map = parsePrintedMap((input as { map?: unknown }).map)
  if (!map) throw new Error('That map could not be printed: no map was sent.')
  await printWithDialog(
    mapPageHtml({
      map,
      title: parsed.data.title ?? DEFAULT_TITLE,
      units,
      date: todayIso(),
      route: parsed.data.route ?? null,
      landscape: parsed.data.landscape,
    }),
  )
}
