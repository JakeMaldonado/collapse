import { z } from 'zod'
import { createResolver } from '../setup/catalog'
import { install } from '../setup/commands/install'
import { installMaps } from '../setup/commands/maps'
import { EXIT_NO_SPACE, EXIT_OK, type SetupContext } from '../setup/context'
import { installClimate } from '../setup/datasets/climate'
import { installPlaces } from '../setup/datasets/places'
import { installUsDataIfMapped } from '../setup/datasets/us'
import { DISK_RESERVE_BYTES, formatGb, freeBytes } from '../setup/disk'
import { ensureKiwixTools } from '../setup/tools'
import type { Manifest } from '../shared/manifest'
import { findPmtiles } from '../shared/mapPacks'
import { getOllamaStatus, hasModel, ollamaUrl } from '../shared/ollama'
import type { OnboardingPlan } from '../shared/onboarding'

export interface DownloadOptions {
  readonly dataDir: string
  readonly manifest: Manifest
  readonly fetchImpl?: typeof fetch
}

const pullResponse = z.object({
  status: z.string().max(1024), error: z.never().optional(),
  total: z.number().nonnegative().optional(), completed: z.number().nonnegative().optional(),
})
const pullTimeout = 6 * 60 * 60 * 1000

/** No endpoints, model names or arguments are accepted from the renderer. */
export function localEndpoint(): string {
  const url = new URL(ollamaUrl())
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Ollama needs a local HTTP address.')
  }
  return url.origin
}

async function pull(model: string, fetchImpl: typeof fetch, log: SetupContext['log']) {
  const response = await fetchImpl(`${localEndpoint()}/api/pull`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error',
    body: JSON.stringify({ model, stream: true }), signal: AbortSignal.timeout(pullTimeout),
  })
  if (!response.ok || !response.body) throw new Error('Model download unavailable.')
  let complete = false
  const handleLine = (line: string) => {
    if (!line.trim()) return
    const event = pullResponse.parse(JSON.parse(line))
    if (event.completed && event.total) log(`Downloading ${model} · ${formatGb(event.completed)} of ${formatGb(event.total)}`)
    complete = event.status === 'success'
  }
  let pending = ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      const lines = (pending + decoder.decode(value, { stream: true })).split('\n')
      pending = lines.at(-1) ?? ''
      if (pending.length > 8192) throw new Error('Unexpected model progress data.')
      lines.slice(0, -1).forEach(handleLine)
    }
    handleLine(pending + decoder.decode())
    if (!complete) throw new Error('Model download incomplete.')
  } finally {
    await reader.cancel()
  }
}

function setupContext(options: DownloadOptions, log: SetupContext['log']): SetupContext {
  const { manifest, dataDir, fetchImpl = fetch } = options
  const ctx: SetupContext = {
    manifest, dataDir, fetchImpl, freeBytes, log, now: () => new Date(),
    resolve: createResolver(async url => {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) throw new Error('The library catalog was unavailable.')
      return response.text()
    }),
    ensureTools: () => ensureKiwixTools(dataDir, manifest.kiwixTools, fetchImpl),
    rememberDataDir: () => { /* Only the native folder picker can change the data folder. */ },
    installDatasets: async () => (await installPlaces(ctx)) ?? (await installClimate(ctx)),
    ollamaStatus: () => getOllamaStatus(localEndpoint(), fetchImpl),
    pullModel: model => pull(model, fetchImpl, log),
  }
  return ctx
}

async function models(ctx: SetupContext): Promise<string | null> {
  const before = await ctx.ollamaStatus()
  if (!before.reachable) return 'Install or start Ollama on this Mac and retry.'
  const { chat, embedding } = ctx.manifest.model
  for (const model of [chat, embedding]) {
    if (hasModel(before.models, model)) continue
    ctx.log(`Downloading ${model} through Ollama…`)
    await ctx.pullModel(model)
  }
  const after = await ctx.ollamaStatus()
  return after.reachable && [chat, embedding].every(model => hasModel(after.models, model))
    ? null : 'Ollama could not confirm both models. Check storage and retry.'
}

async function maps(ctx: SetupContext, regions: readonly string[]): Promise<string | null> {
  if (!(await findPmtiles(ctx.dataDir))) return 'Install PMTiles before downloading maps.'
  if (await installMaps(ctx, regions) !== EXIT_OK) return 'Some maps could not be installed. Check space and connection.'
  if (await ctx.installDatasets()) return 'Some Canadian place or climate data could not be installed.'
  if (regions.some(id => ctx.manifest.maps.some(m => m.id === id && m.country === 'us')) && await installUsDataIfMapped(ctx)) {
    return 'Some US place or climate data could not be installed.'
  }
  return null
}

export async function downloadSelection(options: DownloadOptions, plan: OnboardingPlan, progress: SetupContext['log']): Promise<string | null> {
  // Show selected steps and byte counts, never raw helper errors, paths, or catalog responses.
  const ctx = setupContext(options, line => {
    const text = line.trim().replace(/\s+/g, ' ')
    if (/^(Downloading |get |verified |built |done )/.test(text)) progress(text.slice(0, 160))
  })
  if ((plan.tier || plan.regions.length) && await ctx.freeBytes(ctx.dataDir) < DISK_RESERVE_BYTES) {
    return 'Keep at least 10 GB free on the download drive.'
  }
  const jobs: [string,()=>Promise<string|null>][]=[]
  if(plan.tier) {
    const tier=plan.tier
    jobs.push(['Library',async()=>{
      const result = await install(ctx,tier,'library')
      if(result===EXIT_NO_SPACE)return 'The library needs more space, including a 10 GB reserve.'
      return result===EXIT_OK?null:'Some library packs could not be installed. Check your connection and retry.'
    }])
  }
  if(plan.regions.length)jobs.push(['Maps',()=>maps(ctx,plan.regions)])
  if(plan.ai)jobs.push(['Local AI',()=>models(ctx)])
  const results:string[]=[]
  for(const [name,run] of jobs){
    progress([...results,'Checking '+name+'…'].join(' · '))
    const issue=await run().catch(()=> 'Interrupted. Check available space and connectivity.')
    results.push(name+' — '+(issue??'complete'))
  }
  return results.every(result=>result.endsWith(' — complete'))?null:results.join(' · ')
}
