import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { mapArchiveProblem } from '../../shared/mapArchive'
import { dataPaths } from '../../shared/paths'
import { readState, updateState, withUserFile, type UserFile } from '../../shared/state'
import { isTopic, TOPIC_IDS } from '../../shared/topics'
import { EXIT_OK, EXIT_USAGE, type SetupContext } from '../context'

type Kind = UserFile['kind']
const KIND_BY_EXTENSION: Record<string, Kind> = { '.zim': 'zim', '.pdf': 'pdf', '.epub': 'epub', '.md': 'md', '.pmtiles': 'pmtiles' }
const folderFor = (dataDir: string, kind: Kind): string => {
  const paths = dataPaths(dataDir)
  return kind === 'zim' ? paths.zim : kind === 'pmtiles' ? paths.maps : paths.docs
}

const isUrl = (source: string): boolean => /^https?:\/\//i.test(source)
const exists = (file: string): Promise<boolean> => fs.stat(file).then(() => true, () => false)

async function fetchTo(ctx: SetupContext, url: string, destination: string): Promise<void> {
  const response = await ctx.fetchImpl(url, { redirect: 'follow' })
  if (!response.ok || !response.body) throw new Error(`GET ${url} answered ${response.status}`)
  const temp = `${destination}.part`
  try {
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(temp))
    await fs.rename(temp, destination)
  } catch (error) {
    await fs.rm(temp, { force: true })
    throw error
  }
}

export async function add(ctx: SetupContext, source: string, topic: string): Promise<number> {
  if (!isTopic(topic)) {
    ctx.log(`Unknown topic "${topic}". Use one of: ${TOPIC_IDS.join(', ')}`)
    return EXIT_USAGE
  }
  const fileName = path.basename(isUrl(source) ? new URL(source).pathname : source)
  const kind = KIND_BY_EXTENSION[path.extname(fileName).toLowerCase()]
  if (!kind) {
    ctx.log(`Cannot add "${fileName}". Supported types: ${Object.keys(KIND_BY_EXTENSION).join(', ')}`)
    return EXIT_USAGE
  }
  const folder = folderFor(ctx.dataDir, kind)
  const destination = path.join(folder, fileName)
  const paths = dataPaths(ctx.dataDir)
  const id = `${kind}:${fileName}`
  const knownMap = ctx.manifest.maps.some((region) => fileName === region.id + '.pmtiles')
  if (kind === 'pmtiles' && !knownMap && !isUrl(source)) {
    ctx.log('Unsupported map name. Use a region ID from scripts/setup map list, for example on.pmtiles.')
    return EXIT_USAGE
  }
  const recorded = (await readState(paths.state)).userFiles.some((file) => file.id === id)
  const problem = await saveImport(ctx, source, destination, recorded, knownMap)
  if (problem) {
    ctx.log(problem)
    return EXIT_USAGE
  }
  await updateState(paths.state, (state) =>
    withUserFile(state, {
      id,
      file: path.relative(ctx.dataDir, destination),
      kind,
      topic,
      source,
      addedAt: ctx.now().toISOString(),
      indexed: false,
    }),
  )
  if (kind === 'pmtiles') {
    ctx.log(knownMap ? 'Map checked and added. Reopen Map to see it.' : 'Download saved only. This map is unavailable because its filename is not a known region ID. Check scripts/setup map list.')
    return EXIT_OK
  }
  ctx.log(`Added ${fileName} to topic "${topic}". It is queued for indexing the next time the app runs.`)
  return EXIT_OK
}

async function saveImport(ctx: SetupContext, source: string, destination: string, recorded: boolean, knownMap: boolean): Promise<string | null> {
  // A file left by an interrupted transfer is recorded only after the same validation.
  if (await exists(destination)) {
    if (recorded) return destination + ' already exists. Rename the new file or delete the old one first.'
    return knownMap ? mapArchiveProblem(destination) : null
  }
  if (!isUrl(source) && !(await exists(source))) return 'No such file: ' + source
  await fs.mkdir(path.dirname(destination), { recursive: true })
  if (knownMap) return importMap(ctx, source, destination)
  if (isUrl(source)) await fetchTo(ctx, source, destination)
  else await fs.copyFile(source, destination)
  return null
}

/** Validate before publishing to the map folder. Never replace a concurrently installed map. */
async function importMap(ctx: SetupContext, source: string, destination: string): Promise<string | null> {
  const staging = await fs.mkdtemp(destination + '.import-')
  const file = path.join(staging, 'archive')
  try {
    if (isUrl(source)) await fetchTo(ctx, source, file)
    else await fs.copyFile(source, file)
    const problem = await mapArchiveProblem(file)
    if (problem) return problem
    await fs.link(file, destination)
    return null
  } finally {
    await fs.rm(staging, { recursive: true, force: true })
  }
}
