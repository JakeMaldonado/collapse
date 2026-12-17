import fs from 'node:fs/promises'
import path from 'node:path'
import { selectTier } from '../../shared/manifest'
import { hasModel, pullCommand, START_OLLAMA_COMMAND } from '../../shared/ollama'
import { dataPaths } from '../../shared/paths'
import { partFileFor, reportPack } from '../../shared/report'
import { isSafeZimName, readState, updateState, withPack, withoutPack, type State } from '../../shared/state'
import { TIERS, type Pack, type Tier } from '../../shared/types'
import type { ResolvedPack } from '../catalog'
import { EXIT_INCOMPLETE, EXIT_NO_SPACE, EXIT_OK, type SetupContext } from '../context'
import { formatGb, planFit } from '../disk'
import { downloadResumable, existingBytes, sha256Of } from '../download'

interface Pending {
  readonly pack: Pack
  readonly resolved: ResolvedPack
  /** Bytes still to download, after what a usable partial file already holds. */
  readonly bytes: number
}

const higherTier = (a: Tier | null, b: Tier): Tier => (a && TIERS.indexOf(a) > TIERS.indexOf(b) ? a : b)

/** Records which file a partial download belongs to, so a newer release never gets appended to an old partial. */
const partTagFor = (partFile: string): string => `${partFile}.sha256`
const readPartTag = (partFile: string): Promise<string | null> =>
  fs.readFile(partTagFor(partFile), 'utf8').then((text) => text.trim(), () => null)
const removePart = async (partFile: string): Promise<void> => {
  await fs.rm(partFile, { force: true })
  await fs.rm(partTagFor(partFile), { force: true })
}

/** Bytes of the partial file that can be resumed: zero unless it was started for this exact file. */
async function usablePartBytes(partFile: string, resolved: ResolvedPack): Promise<number> {
  if ((await readPartTag(partFile)) !== resolved.sha256) return 0
  return Math.min(await existingBytes(partFile), resolved.bytes)
}

async function resolvePending(ctx: SetupContext, state: State, wanted: readonly Pack[]) {
  const pending: Pending[] = []
  const failures: string[] = []
  for (const pack of wanted) {
    const report = await reportPack(ctx.dataDir, state, pack)
    if (report.status === 'installed') {
      ctx.log(`  ok       ${pack.id} (already verified, skipping)`)
      continue
    }
    try {
      const resolved = await ctx.resolve(pack)
      const partial = await usablePartBytes(partFileFor(ctx.dataDir, pack), resolved)
      pending.push({ pack, resolved, bytes: resolved.bytes - partial })
    } catch (error) {
      failures.push(`${pack.id}: ${(error as Error).message}`)
    }
  }
  return { pending, failures }
}

async function installOne(ctx: SetupContext, item: Pending, mode: InstallMode): Promise<void> {
  const { pack, resolved } = item
  // Checked here as well as where the metalink is parsed: this name becomes a path on disk.
  if (!isSafeZimName(resolved.fileName)) throw new Error(`refused: ${JSON.stringify(resolved.fileName)} is not a plain .zim file name`)
  const paths = dataPaths(ctx.dataDir)
  const partFile = partFileFor(ctx.dataDir, pack)
  const stale = (await readState(paths.state)).packs[pack.id]
  if (mode === 'library' && stale?.file !== resolved.fileName) {
    const target = await fs.lstat(path.join(paths.zim, resolved.fileName)).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    })
    if (target) throw new Error('An existing file has the same name as this pack.')
  }
  if (stale && mode === 'full') await fs.rm(path.join(paths.zim, stale.file), { force: true })
  if ((await readPartTag(partFile)) !== resolved.sha256) await removePart(partFile)
  await fs.writeFile(partTagFor(partFile), `${resolved.sha256}\n`)

  ctx.log(`  get      ${pack.id} (${formatGb(resolved.bytes)}${item.bytes < resolved.bytes ? ', resuming' : ''})`)
  const onProgress = mode === 'library' ? (received: number, total: number) =>
    ctx.log(`Downloading ${pack.id} · ${formatGb(received)} of ${formatGb(total)}`) : undefined
  await downloadResumable({ url: resolved.url, partFile, totalBytes: resolved.bytes, fetchImpl: ctx.fetchImpl, onProgress })
  const actual = await sha256Of(partFile)
  if (actual !== resolved.sha256) {
    await removePart(partFile)
    throw new Error(`checksum mismatch (expected ${resolved.sha256}, got ${actual}); the download was deleted`)
  }
  await fs.rename(partFile, path.join(paths.zim, resolved.fileName))
  await fs.rm(partTagFor(partFile), { force: true })
  await updateState(paths.state, (state) =>
    withPack(state, pack.id, {
      file: resolved.fileName,
      bytes: resolved.bytes,
      sha256: resolved.sha256,
      url: resolved.url,
      status: 'verified',
      installedAt: ctx.now().toISOString(),
    }),
  )
  ctx.log(`  verified ${pack.id}`)
}

/** Deletes packs, and leftover partial downloads, that a now-verified pack replaces. */
async function removeSuperseded(ctx: SetupContext, wanted: readonly Pack[], superseded: readonly Pack[]): Promise<void> {
  const paths = dataPaths(ctx.dataDir)
  for (const old of superseded) {
    const state = await readState(paths.state)
    const replacer = wanted.find((pack) => pack.replaces === old.id)
    if (!replacer || state.packs[replacer.id]?.status !== 'verified') continue
    await removePart(partFileFor(ctx.dataDir, old))
    const recorded = state.packs[old.id]
    if (!recorded) continue
    await fs.rm(path.join(paths.zim, recorded.file), { force: true })
    await updateState(paths.state, (current) => withoutPack(current, old.id))
    ctx.log(`  removed  ${old.id} (replaced by ${replacer.id})`)
  }
}

async function ensureModels(ctx: SetupContext): Promise<string[]> {
  const status = await ctx.ollamaStatus()
  if (!status.reachable) return [`Ollama is not running. Start it with: ${START_OLLAMA_COMMAND}`]
  const failures: string[] = []
  for (const model of [ctx.manifest.model.chat, ctx.manifest.model.embedding]) {
    if (hasModel(status.models, model)) {
      ctx.log(`  ok       model ${model} (already in Ollama, skipping)`)
      continue
    }
    try {
      ctx.log(`  pull     model ${model}`)
      await ctx.pullModel(model)
    } catch (error) {
      failures.push(`model ${model}: ${(error as Error).message}. Retry with: ${pullCommand(model)}`)
    }
  }
  return failures
}

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Takes the data folder's install lock; returns the pid holding it when another install is still running. */
async function takeLock(lockFile: string): Promise<number | null> {
  try {
    await fs.writeFile(lockFile, `${process.pid}\n`, { flag: 'wx' })
    return null
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const holder = Number((await fs.readFile(lockFile, 'utf8')).trim())
  if (Number.isInteger(holder) && holder > 0 && isRunning(holder)) return holder
  // The install that left it has exited: take it over.
  await fs.writeFile(lockFile, `${process.pid}\n`)
  return null
}

// Desktop setup asks separately about models and maps, and leaves superseded packs in place.
type InstallMode = 'full' | 'library'
export async function install(ctx: SetupContext, requested: Tier, mode: InstallMode = 'full'): Promise<number> {
  await fs.mkdir(dataPaths(ctx.dataDir).zim, { recursive: true })
  // Two installs appending to the same partial files corrupt them, so only one may run per folder.
  const lockFile = path.join(ctx.dataDir, 'install.lock')
  const holder = await takeLock(lockFile)
  if (holder !== null) {
    ctx.log(`Another install (process ${holder}) is already running in ${ctx.dataDir}. Wait for it to finish, then run this again.`)
    return EXIT_INCOMPLETE
  }
  try {
    return await installLocked(ctx, requested, mode)
  } finally {
    await fs.rm(lockFile, { force: true })
  }
}

async function installLocked(ctx: SetupContext, requested: Tier, mode: InstallMode): Promise<number> {
  const paths = dataPaths(ctx.dataDir)
  const before = await readState(paths.state)
  // Asking for a lower tier than is installed never downgrades: it tops up the installed tier.
  const tier = higherTier(before.tier, requested)
  if (mode === 'library' && tier !== requested) return EXIT_INCOMPLETE
  const { wanted, superseded } = selectTier(ctx.manifest, tier)

  ctx.log(`Installing tier "${tier}" into ${ctx.dataDir}`)
  if (tier !== requested) ctx.log(`  note     tier "${tier}" is already installed and includes "${requested}"`)
  for (const line of await ctx.ensureTools()) ctx.log(`  tool     ${line}`)

  const { pending, failures } = await resolvePending(ctx, before, wanted)
  const fit = planFit(pending, await ctx.freeBytes(ctx.dataDir))
  if (!fit.fits) {
    ctx.log(`Not enough disk space: ${formatGb(fit.neededBytes)} to download plus a 10 GB reserve is more than is free.`)
    ctx.log(fit.fitting.length > 0 ? 'These packs would fit:' : 'No pack fits.')
    for (const item of fit.fitting) ctx.log(`  ${item.pack.id} (${formatGb(item.bytes)})`)
    ctx.log('Nothing was downloaded. Free some space or set LBC_DATA_DIR to a larger drive.')
    return EXIT_NO_SPACE
  }

  const markInstalled = () => updateState(paths.state, state => ({ ...state, tier: higherTier(state.tier, tier) }))
  if (mode === 'full') await markInstalled()
  for (const item of pending) {
    try {
      await installOne(ctx, item, mode)
    } catch (error) {
      failures.push(`${item.pack.id}: ${(error as Error).message}`)
    }
  }
  if (mode === 'library') {
    if (failures.length) return EXIT_INCOMPLETE
    await markInstalled()
    return EXIT_OK
  }
  await removeSuperseded(ctx, wanted, superseded)

  const datasetProblem = await ctx.installDatasets()
  const allFailures = [...failures, ...(datasetProblem ? [datasetProblem] : []), ...(await ensureModels(ctx))]
  if (allFailures.length === 0) {
    ctx.log(`Done. Tier "${tier}" is installed.`)
    return EXIT_OK
  }
  ctx.log('Finished with problems:')
  for (const failure of allFailures) ctx.log(`  ${failure}`)
  ctx.log('Run the same command again to retry; finished packs are skipped and downloads resume.')
  return EXIT_INCOMPLETE
}
