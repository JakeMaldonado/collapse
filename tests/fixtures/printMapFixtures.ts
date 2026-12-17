import type { Plan } from '../../src/shared/plan'
import type { PrintedMap } from '../../src/shared/printMap'

export const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

export const MAP: PrintedMap = { image: PNG, bounds: { west: -86.6, south: 49.75, east: -86.4, north: 49.85 }, width: 720, height: 672 }

export const PLAN: Plan = {
  id: 'plan-a',
  title: 'A week in a snow shelter',
  createdAt: '2027-01-15T12:00:00.000Z',
  updatedAt: '2027-01-15T12:00:00.000Z',
  situation: { place: 'North of Longlac', lat: 49.8, lon: -86.5, date: '2027-01-15', durationDays: 7, people: 2, constraints: [] },
  objectives: ['Stay warm'],
  phases: [{ title: 'Before dark', tasks: [{ id: 't1', title: 'Pile snow', why: '', minutes: null, supplies: [], hazards: [], cite: [], who: [], done: false }] }],
  supplies: [],
  risks: [],
  map: { markers: [{ lat: 49.81, lon: -86.45, label: 'Cache' }], lines: [{ points: [[49.8, -86.5], [49.82, -86.48]], label: 'Trail' }], areas: [{ points: [[49.79, -86.55], [49.79, -86.52], [49.77, -86.52]], label: 'Marsh' }] },
  sources: [],
}
