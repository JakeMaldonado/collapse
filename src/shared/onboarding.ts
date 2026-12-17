import type { Country, Tier } from './types'

export interface OnboardingPlan {
  readonly tier: Tier | null
  readonly regions: readonly string[]
  readonly ai: boolean
}

export type OnboardingCommand =
  | { readonly action: 'status' | 'skip' | 'chooseFolder' }
  | { readonly action: 'finish'; readonly name: string; readonly deviceName: string }
  | ({ readonly action: 'install'; readonly confirmed: true } & OnboardingPlan)

export interface SetupRegion {
  readonly id: string
  readonly name: string
  readonly country: Country
  readonly sizeGb: number | null
}

export interface OnboardingStatus {
  readonly firstRun: boolean
  readonly name: string
  readonly deviceName: string
  readonly dataDir: string
  readonly freeBytes: number | null
  readonly tiers: readonly { readonly id: Tier; readonly sizeGb: number; readonly packs: number }[]
  readonly installedTier: Tier | null
  readonly regions: readonly SetupRegion[]
  readonly overviews: readonly SetupRegion[]
  readonly pmtiles: boolean
  readonly chat: string
  readonly embedding: string
  readonly chatReady: boolean
  readonly embeddingReady: boolean
  readonly ollama: boolean
  readonly claude: boolean
  readonly plan: OnboardingPlan | null
  readonly phase: 'idle' | 'running' | 'failed' | 'done'
  readonly message: string
  readonly error: string | null
}
