import { legLengthsKm, type Waypoint } from './routes'
import { distance, type Units } from './units'
import { formatGridLabel, gridLines, projectX, projectY, scaleBar, type PrintedMap, type PrintRoute } from './printMapGeometry'

export const ATTRIBUTION = 'Map from the offline map files. © OpenStreetMap contributors.'
export const NO_MAP_LINE = 'No installed map covers this area, so the map is left out.'
/** Nothing may load in a print. A page with a picture allows only the embedded data: PNG. */
const PLAIN_CSP = "default-src 'none'; style-src 'unsafe-inline'"
const PICTURE_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'"
export const printCspMeta = (picture: boolean): string => `<meta http-equiv="Content-Security-Policy" content="${picture ? PICTURE_CSP : PLAIN_CSP}">`
/** Keeps a map and its route list on one page; the picture keeps its shape. */
const MAP_MAX_HEIGHT = '5.2in'
const LABEL_INSET = 4
/** Grid lines closer than this to the picture's edge are left out, so their labels never run off it. */
export const GRID_EDGE_PX = 24
const LABEL_BASELINE = 13
const SCALE_LEFT = 12
const SCALE_BOTTOM_GAP = 20
const ARROW_WIDTH = 30
const ARROW_MARGIN = 8

export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

const pad = (value: number): string => String(value).padStart(2, '0')
/** Today's date on this computer, as YYYY-MM-DD. */
export const todayIso = (now: Date = new Date()): string => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

export interface SheetRoute {
  readonly waypoints: readonly Waypoint[]
}

export interface SheetOptions {
  readonly units: Units
  readonly date: string
  readonly greyscale: boolean
  readonly title?: string
  readonly route?: SheetRoute | null
}

/** One row per waypoint with its coordinates and the leg from the one before, then the total. */
export function routeTable(route: SheetRoute, units: Units): string[] {
  const legs = legLengthsKm(route.waypoints)
  const rows = route.waypoints.map((point, index) => {
    const leg = index === 0 ? '' : ` · ${distance(legs[index - 1]!, units)} from ${index}`
    return `${index + 1}. ${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}${leg}`
  })
  const total = legs.reduce((sum, leg) => sum + leg, 0)
  return [...rows, `Total ${distance(total, units)}`]
}

function routeList(route: SheetRoute | null | undefined, units: Units): string {
  if (!route) return ''
  const items = routeTable(route, units).map((row) => `<li style="break-inside:avoid">${escapeHtml(row)}</li>`).join('')
  return `<ul style="columns:3;font-size:9pt;list-style:none;padding:0;margin:6pt 0">${items}</ul>`
}

export interface GridLine {
  readonly value: number
  /** Where the line lies in the picture: a y for latitude, an x for longitude, in CSS pixels. */
  readonly at: number
}

const inside = (at: number, size: number): boolean => at >= GRID_EDGE_PX && at <= size - GRID_EDGE_PX

/** The grid lines of a picture that are far enough from its edges to be drawn and labelled. */
export function visibleGrid(map: PrintedMap): { lats: GridLine[]; lons: GridLine[]; latStep: number; lonStep: number } {
  const { bounds, width, height } = map
  const grid = gridLines(bounds)
  const lats = grid.lats.map((value) => ({ value, at: projectY(value, bounds, height) })).filter((line) => inside(line.at, height))
  const lons = grid.lons.map((value) => ({ value, at: projectX(value, bounds, width) })).filter((line) => inside(line.at, width))
  return { lats, lons, latStep: grid.latStep, lonStep: grid.lonStep }
}

function gridSvg(map: PrintedMap, units: Units): string {
  const { bounds, width, height } = map
  const grid = visibleGrid(map)
  const lines = [
    ...grid.lats.map((line) => `<line x1="0" x2="${width}" y1="${line.at}" y2="${line.at}"/>`),
    ...grid.lons.map((line) => `<line x1="${line.at}" x2="${line.at}" y1="0" y2="${height}"/>`),
  ].join('')
  const labels = [
    ...grid.lats.map((line) => `<text x="${LABEL_INSET}" y="${line.at - LABEL_INSET}">${formatGridLabel(line.value, 'lat', grid.latStep)}</text>`),
    ...grid.lons.map((line) => labelLon(line, width, grid.lonStep)),
  ].join('')
  const scale = scaleBar(bounds, width, units)
  return (
    `<g stroke="#000" stroke-width="0.8" stroke-opacity="0.45" stroke-dasharray="6 4">${lines}</g>` +
    `<g font-family="Helvetica,Arial,sans-serif" font-size="12" font-weight="700" fill="#000" stroke="#fff" stroke-width="3" paint-order="stroke">${labels}</g>` +
    northArrow(width) +
    scaleBarSvg(scale.px, scale.label, height)
  )
}

/** Room a longitude label needs at 12 px bold, e.g. "123.456° W", plus the north arrow's corner. */
const LON_LABEL_ROOM_PX = 90

/** Longitude labels sit right of their line, or left of it when there is no room before the edge, so they stay on the picture without colliding. */
function labelLon(line: GridLine, width: number, step: number): string {
  const onRight = line.at > width - LON_LABEL_ROOM_PX
  const x = onRight ? line.at - LABEL_INSET : line.at + LABEL_INSET
  return `<text x="${x}" y="${LABEL_BASELINE}" text-anchor="${onRight ? 'end' : 'start'}">${formatGridLabel(line.value, 'lon', step)}</text>`
}

function northArrow(width: number): string {
  const x = width - ARROW_WIDTH - ARROW_MARGIN
  return (
    `<g transform="translate(${x} ${ARROW_MARGIN})">` +
    `<rect width="${ARROW_WIDTH}" height="50" fill="#fff" stroke="#000"/>` +
    '<polygon points="15,6 25,32 15,27 5,32" fill="#000"/>' +
    '<text x="15" y="46" text-anchor="middle" font-family="Helvetica,Arial,sans-serif" font-size="13" font-weight="700" fill="#000">N</text>' +
    '</g>'
  )
}

function scaleBarSvg(px: number, label: string, height: number): string {
  const barY = height - SCALE_BOTTOM_GAP
  return (
    '<g font-family="Helvetica,Arial,sans-serif" font-size="12" font-weight="700" fill="#000">' +
    `<rect x="${SCALE_LEFT - 6}" y="${barY - 22}" width="${px + 12}" height="36" fill="#fff" fill-opacity="0.85"/>` +
    `<text x="${SCALE_LEFT}" y="${barY - 6}">${escapeHtml(label)}</text>` +
    `<rect x="${SCALE_LEFT}" y="${barY}" width="${px / 2}" height="6" fill="#000" stroke="#000"/>` +
    `<rect x="${SCALE_LEFT + px / 2}" y="${barY}" width="${px / 2}" height="6" fill="#fff" stroke="#000"/>` +
    '</g>'
  )
}

function picture(map: PrintedMap, options: SheetOptions): string {
  const filter = options.greyscale ? ';filter:grayscale(1)' : ''
  return (
    '<div style="position:relative;width:fit-content;margin:0 auto">' +
    `<img src="${escapeHtml(map.image)}" width="${map.width}" height="${map.height}" alt="Offline map of the area" style="display:block;max-width:100%;max-height:${MAP_MAX_HEIGHT};width:auto;height:auto${filter}">` +
    `<svg viewBox="0 0 ${map.width} ${map.height}" aria-hidden="true" style="position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden">${gridSvg(map, options.units)}</svg>` +
    '</div>' +
    `<p style="font-size:8.5pt;color:#333;margin:4pt 0">${escapeHtml(options.date)} · ${ATTRIBUTION}</p>`
  )
}

/** The map as an HTML fragment: picture, grid, north arrow, scale bar, date, attribution and any route list. */
export function mapSheetHtml(map: PrintedMap | 'missing', options: SheetOptions): string {
  const title = options.title ? `<h2 style="font:700 14pt Helvetica,Arial,sans-serif;margin:0 0 6pt">${escapeHtml(options.title)}</h2>` : ''
  const body = map === 'missing' ? `<p style="margin:6pt 0">${NO_MAP_LINE}</p>` : picture(map, options)
  return `<section>${title}${body}<small>Check detail before travel. Overview areas may lack detail. Distances are straight lines.</small>${routeList(options.route, options.units)}</section>`
}

export interface MapPageOptions {
  readonly map: PrintedMap | 'missing'
  readonly title: string
  readonly units: Units
  readonly date: string
  readonly route?: PrintRoute | null
  readonly landscape: boolean
}

/** One Letter page with the map, in landscape or portrait. */
export function mapPageHtml(options: MapPageOptions): string {
  const sheet = mapSheetHtml(options.map, { units: options.units, date: options.date, greyscale: false, title: options.title, route: options.route })
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    `<title>${escapeHtml(options.title)}</title>` +
    printCspMeta(options.map !== 'missing') +
    `<style>@page{size:Letter ${options.landscape ? 'landscape' : 'portrait'};margin:12mm}body{margin:0;color:#000;font:10.5pt/1.35 Helvetica,Arial,sans-serif}</style>` +
    `</head><body>${sheet}</body></html>`
  )
}
