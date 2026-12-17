import { existsSync, readdirSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { freeBytes } from '../setup/disk'
import { selectTier, type Manifest, type MapRegion } from '../shared/manifest'
import { findPmtiles } from '../shared/mapPacks'
import { getOllamaStatus, hasModel, type OllamaStatus } from '../shared/ollama'
import type { OnboardingPlan, OnboardingStatus, SetupRegion } from '../shared/onboarding'
import { dataPaths } from '../shared/paths'
import { deviceNameSchema } from '../shared/planSchema'
import { readState } from '../shared/state'
import { TIERS } from '../shared/types'
import { writeFileAtomic } from './atomicWrite'
import { downloadSelection, localEndpoint, type DownloadOptions } from './onboardingDownloads'
import type { SettingsStore } from './settings'

interface Options extends DownloadOptions {
  readonly settings: SettingsStore
  readonly chooseFolder: () => Promise<boolean>
  readonly onInstalled: () => Promise<void>
  readonly findClaude: () => Promise<string>
  readonly onDeviceChanged?: () => Promise<void>
  readonly reopen?: boolean
}

const name = z.union([z.literal(''), deviceNameSchema])
const profile = z.strictObject({ name })
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('skip') }),
  z.strictObject({ action: z.literal('chooseFolder') }),
  z.strictObject({ action: z.literal('finish'), name, deviceName: deviceNameSchema }),
  z.strictObject({
    action: z.literal('install'), confirmed: z.literal(true), tier: z.enum(TIERS).nullable(),
    regions: z.array(z.string().max(31)).max(128), ai: z.boolean(),
  }),
])
type Action = z.infer<typeof command>
type Job = Pick<OnboardingStatus, 'phase' | 'plan' | 'message'>
const defaultDevice = 'This Mac'
const profileFile = (dataDir: string) => path.join(dataDir, 'onboarding.json')

function freshFolder(dataDir: string): boolean {
  const p = dataPaths(dataDir)
  if ([p.settings, p.people, p.inventory, p.state, p.routes, p.pins, p.places, p.index, profileFile(dataDir)].some(existsSync)) return false
  try {
    return ![p.plans, p.notes, p.maps, p.zim, p.docs, p.conversations].some(dir => existsSync(dir) && readdirSync(dir).length > 0)
  } catch {
    // Inaccessible data may belong to an existing installation.
    return false
  }
}

async function identity({ dataDir, settings }: Options) {
  const file = profileFile(dataDir)
  const value = existsSync(file) ? profile.parse(JSON.parse(await fs.readFile(file, 'utf8'))) : { name: '' }
  const deviceName = existsSync(dataPaths(dataDir).settings) ? (await settings.read()).deviceName : defaultDevice
  return { ...value, deviceName }
}

function choices(manifest: Manifest) {
  const map = ({ id, name, country, sizeGb }: MapRegion): SetupRegion => ({ id, name, country, sizeGb })
  const tiers = TIERS.map(id => {
    const { wanted } = selectTier(manifest, id)
    return { id, sizeGb: wanted.reduce((sum, pack) => sum + pack.sizeGb, 0), packs: wanted.length }
  })
  return {
    tiers, regions: manifest.maps.filter(m => !m.overview).map(map), overviews: manifest.maps.filter(m => m.overview).map(map),
    chat: manifest.model.chat, embedding: manifest.model.embedding,
  }
}

async function probe(options: Options) {
  const { dataDir, manifest, fetchImpl } = options
  const tags = async (): Promise<OllamaStatus> => getOllamaStatus(localEndpoint(), fetchImpl)
  const [space, binary, claude, models] = await Promise.all([
    freeBytes(dataDir).catch(() => null), findPmtiles(dataDir),
    options.findClaude().then(Boolean, () => false), tags().catch(() => ({ reachable: false } as const)),
  ])
  return {
    dataDir, freeBytes: space, pmtiles: !!binary, claude, ollama: models.reachable,
    chatReady: models.reachable && hasModel(models.models, manifest.model.chat),
    embeddingReady: models.reachable && hasModel(models.models, manifest.model.embedding),
  }
}

async function validatePlan(options: Options, plan: OnboardingPlan): Promise<string | null> {
  if (!plan.tier && !plan.regions.length && !plan.ai) return 'Choose at least one download.'
  const valid = new Set(options.manifest.maps.filter(m => !m.overview).map(m => m.id))
  if (new Set(plan.regions).size !== plan.regions.length || plan.regions.some(id => !valid.has(id))) return 'Check your selected regions.'
  if (plan.tier) {
    const { tier } = await readState(dataPaths(options.dataDir).state)
    if (tier && TIERS.indexOf(tier) > TIERS.indexOf(plan.tier)) return 'This folder already has a larger library.'
  }
  return null
}

async function save(options: Options, action: Extract<Action, { action: 'finish' | 'skip' }>) {
  const { dataDir, settings } = options
  const current = await identity(options)
  const selected = action.action === 'skip' ? current : action
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 })
  if (!existsSync(dataPaths(dataDir).settings) || selected.deviceName !== current.deviceName) {
    await settings.setDeviceName(selected.deviceName)
    await options.onDeviceChanged?.()
  }
  await writeFileAtomic(profileFile(dataDir), JSON.stringify({ name: selected.name }))
}

async function provision(options: Options, plan: OnboardingPlan, update: (job: Job) => void,pending:string): Promise<void> {
  const progress = (message: string) => update({ phase: 'running', message, plan })
  try {
    const problem = await downloadSelection(options, plan, progress)
    await options.onInstalled()
    if(!problem)await fs.unlink(pending)
    if (problem) update({ phase: 'failed', message: problem, plan })
    else update({ phase: 'done', message: 'Downloads complete. Reopen Collapse to reload all content.', plan })
  } catch {
    update({ phase: 'failed', message: 'Setup stopped. Check the connection, storage and local tools, then retry.', plan })
  }
}

export function createOnboarding(options: Options) {
  const { dataDir, manifest } = options
  const menu = choices(manifest)
  let firstRun = !!options.reopen || freshFolder(dataDir)
  let changing = false
  let job: Job = { phase: 'idle', plan: null, message: '' }
  const pending = path.join(dataDir,'setup-pending.json')
  const restored = fs.readFile(pending,'utf8').then(text=>{
    const action=command.parse(JSON.parse(text))
    if(action.action!=='install') throw new Error('Invalid selection')
    const plan={tier:action.tier,regions:action.regions,ai:action.ai}
    job={plan,phase:'failed',message:'Unfinished downloads. Review your choices before retrying.'}
  }).catch((error:NodeJS.ErrnoException)=>{
    if(error.code!=='ENOENT') job={phase:'failed',plan:null,message:'Saved selections unreadable. Choose downloads again.'}
  })
  const busy = () => changing || job.phase === 'running'

  async function change(action: Exclude<Action, { action: 'status' }>): Promise<string | null> {
    if (changing || (job.phase === 'running' && ['install', 'chooseFolder'].includes(action.action))) return 'Setup is already in progress.'
    changing = true
    try {
      if (action.action === 'chooseFolder') await options.chooseFolder()
      else if (action.action === 'install') {
        const plan = { tier: action.tier, regions: action.regions, ai: action.ai }
        const error = await validatePlan(options, plan)
        if (error) return error
        await fs.mkdir(dataDir,{recursive:true,mode:0o700})
        await writeFileAtomic(pending,JSON.stringify(action))
        job = { phase: 'running', message: 'Preparing downloads…', plan }
        void provision(options, plan, next => { job = next },pending)
      } else {
        await save(options, action)
        firstRun = false
      }
      return null
    } catch {
      return 'Could not update setup. Check the data folder, its permissions and any folder override.'
    } finally {
      changing = false
    }
  }

  async function run(input: unknown): Promise<OnboardingStatus> {
    await restored
    const parsed = command.safeParse(input)
    const error = !parsed.success ? 'Check names, choices and download confirmation.'
      : parsed.data.action === 'status' ? null : await change(parsed.data)
    const checks = await probe(options)
    try {
      const [names, state] = await Promise.all([identity(options), readState(dataPaths(dataDir).state)])
      return { ...menu, ...checks, ...job, ...names, installedTier: state.tier, firstRun, error }
    } catch {
      return { ...menu, ...checks, ...job, name: '', deviceName: defaultDevice, installedTier: null,
        firstRun: false, error: 'Could not read the saved settings or library state. Check your data folder.' }
    }
  }
  return { run, busy }
}
