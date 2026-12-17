import type { Manifest } from '../shared/manifest'
import type { OllamaStatus } from '../shared/ollama'
import type { ResolvePack } from './catalog'
import type { FreeBytes } from './disk'

/** Everything a setup command needs from the outside world, so tests can replace each part. */
export interface SetupContext {
  readonly dataDir: string
  readonly manifest: Manifest
  readonly resolve: ResolvePack
  readonly fetchImpl: typeof fetch
  readonly freeBytes: FreeBytes
  readonly ollamaStatus: () => Promise<OllamaStatus>
  readonly pullModel: (model: string) => Promise<void>
  readonly ensureTools: () => Promise<string[]>
  /** Builds the offline datasets (place names). Returns a problem to report, or null. */
  readonly installDatasets: () => Promise<string | null>
  /** Records the data folder in the app's settings, so the app finds it when opened from Finder. */
  readonly rememberDataDir: () => void
  readonly log: (line: string) => void
  readonly now: () => Date
}

/** What the dataset installers need: where data goes, how to download, and where to report progress. */
export type DownloadContext = Pick<SetupContext, 'dataDir' | 'fetchImpl' | 'log'>

export const EXIT_OK = 0
export const EXIT_INCOMPLETE = 1
export const EXIT_NO_SPACE = 2
export const EXIT_USAGE = 64
