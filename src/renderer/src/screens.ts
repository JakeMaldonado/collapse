export interface ScreenInfo {
  readonly id: string
  readonly label: string
  readonly summary: string
  /** Milestone that delivers the screen; null when it works today. */
  readonly milestone: number | null
  /** Sidebar group heading; screens with none sit on their own. */
  readonly group?: string
}

export const SCREENS: readonly ScreenInfo[] = [
  { id: 'today', label: 'Today', summary: 'Your active plan and household checks.', milestone: null, group: 'Workspace' },
  { id: 'ask', label: 'Ask', summary: 'Chat with the local model, with cited sources, steps and maps.', milestone: null, group: 'Workspace' },
  { id: 'plans', label: 'Plans', summary: 'Plans built around where you are, the season and what you have.', milestone: null, group: 'Workspace' },
  { id: 'supplies', label: 'Supplies', summary: 'Your inventory, whole objects and what can be salvaged from them.', milestone: null, group: 'Your group' },
  { id: 'people', label: 'People', summary: 'Who is in the group, what they can do and what they need.', milestone: null, group: 'Your group' },
  { id: 'library', label: 'Library', summary: 'Browse and search everything installed.', milestone: null, group: 'Knowledge' },
  { id: 'field-guide', label: 'Field Guide', summary: 'Short topic cards for Canada, by region and season.', milestone: null, group: 'Knowledge' },
  { id: 'notes', label: 'Notes', summary: 'Your own markdown notes.', milestone: null, group: 'Knowledge' },
  { id: 'map', label: 'Map', summary: 'Offline map with place search, pins and climate overlays.', milestone: null },
  { id: 'sync', label: 'Device Sync', summary: 'Keep personal records in sync between trusted Macs.', milestone: null },
  { id: 'power', label: 'Power', summary: 'Device status and Reserve mode.', milestone: null },
  { id: 'content', label: 'Content', summary: 'What is installed, what is missing, and disk use.', milestone: null },
]
