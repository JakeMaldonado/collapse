import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { isTier, loadManifest } from '../shared/manifest'
import { getOllamaStatus, ollamaUrl } from '../shared/ollama'
import { appConfigFile, DATA_DIR_ENV, resolveDataDir, saveDataDir, savedDataDir } from '../shared/paths'
import { TIERS } from '../shared/types'
import { createResolver, fetchText } from './catalog'
import { add } from './commands/add'
import { checkModel } from './commands/checkModel'
import { install } from './commands/install'
import { installMaps, listMaps, removeMapCommand } from './commands/maps'
import { status } from './commands/status'
import { verify } from './commands/verify'
import { EXIT_OK, EXIT_USAGE, type SetupContext } from './context'
import { freeBytes } from './disk'
import { installClimate } from './datasets/climate'
import { installPlaces } from './datasets/places'
import { finishUsData } from './datasets/us'
import { ensureKiwixTools } from './tools'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// LBC_MANIFEST points setup at another manifest, for trying it out with a few small packs.
const MANIFEST_FILE = process.env.LBC_MANIFEST ?? path.join(REPO_ROOT, 'content', 'manifest.yaml')

const USAGE = `Usage:
  scripts/setup install --tier <${TIERS.join('|')}>   download a tier (and the tiers below it), the models and maps
                [--provinces on,qc,us-wa]             which maps to install: provinces, or US states such as us-wa (default: Ontario)
  scripts/setup map add|remove <province or state> | list   add or remove one map later (a US state also adds the US place names and climate normals)
  scripts/setup add <file-or-url> --topic <topic>     add a .zim, .pdf, .epub, .md or .pmtiles
  scripts/setup tools                                 install the helper tools only
  scripts/setup sync                                  install Syncthing and print how to share plans with your other computers
  scripts/setup status                                what is installed, partial or missing
  scripts/setup verify                                re-check every installed pack against its checksum
  scripts/setup check-model                           test that the chat model supports tools and JSON output

Content goes to ~/Collapse (an old ~/LastBookCanada is moved there once), or to LBC_DATA_DIR if set.`

const pullModel = (model: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn('ollama', ['pull', model], { stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ollama pull exited with ${code}`))))
  })

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { tier: { type: 'string' }, topic: { type: 'string' }, provinces: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  })
  const [command, ...rest] = positionals
  if (values.help || !command) {
    console.log(USAGE)
    return values.help ? 0 : EXIT_USAGE
  }
  const dataDir = resolveDataDir()
  const baseUrl = ollamaUrl()
  const ctx: SetupContext = {
    dataDir,
    manifest: await loadManifest(MANIFEST_FILE),
    resolve: createResolver(),
    fetchImpl: fetch,
    freeBytes,
    ollamaStatus: () => getOllamaStatus(baseUrl),
    pullModel,
    ensureTools: () => ensureKiwixTools(dataDir, ctx.manifest.kiwixTools),
    rememberDataDir: () => {
      const saved = savedDataDir()
      if (saved === dataDir) return
      // A folder given for one run does not quietly move the app away from the folder it already uses.
      if (saved && process.env[DATA_DIR_ENV]?.trim()) {
        console.log(`The app still uses the data folder ${saved}. To make it use ${dataDir}, choose it on the app's Content screen.`)
        return
      }
      try {
        saveDataDir(dataDir)
        console.log(`The app will use the data folder ${dataDir} (recorded in ${appConfigFile()}).`)
      } catch (error) {
        console.error(`Could not record the data folder for the app: ${(error as Error).message}. Choose it on the app's Content screen instead.`)
      }
    },
    installDatasets: async () => {
      const problems = [await installPlaces(ctx), await installClimate(ctx)].filter(Boolean)
      return problems.length > 0 ? problems.join(' ') : null
    },
    log: (line) => console.log(line),
    now: () => new Date(),
  }
  switch (command) {
    case 'install':
      if (!isTier(values.tier)) {
        console.error(`install needs --tier <${TIERS.join('|')}>`)
        return EXIT_USAGE
      }
      {
        const provinces = values.provinces ? values.provinces.split(',').map((id) => id.trim().toLowerCase()).filter(Boolean) : ctx.manifest.defaultRegions
        const libraryCode = await install(ctx, values.tier)
        // A library that could not be fully installed does not stop the maps from being tried.
        // Once a US state is in, its place names and climate normals follow; a failure there makes the run incomplete.
        const mapCode = await finishUsData(ctx, libraryCode === 2 ? EXIT_OK : await installMaps(ctx, provinces))
        if (libraryCode === 0 || mapCode === 0) ctx.rememberDataDir()
        return libraryCode !== 0 ? libraryCode : mapCode
      }
    case 'add':
      if (!rest[0] || !values.topic) {
        console.error('add needs a file or URL and --topic <topic>')
        return EXIT_USAGE
      }
      return add(ctx, rest[0], values.topic)
    case 'tools':
      for (const line of await ctx.ensureTools()) console.log(`  ${line}`)
      return 0
    case 'map': {
      const [action, id] = rest
      if (action === 'add' && id) {
        return finishUsData(ctx, await installMaps(ctx, [id.toLowerCase()]))
      }
      if (action === 'remove' && id) return removeMapCommand(ctx, id)
      if (action === 'list' || !action) return listMaps(ctx)
      console.error('map needs: add <province or state>, remove <province or state>, or list')
      return EXIT_USAGE
    }
    case 'status':
      return status(ctx)
    case 'verify':
      return verify(ctx)
    case 'check-model':
      return checkModel(ctx, baseUrl)
    default:
      console.error(`Unknown command "${command}".\n${USAGE}`)
      return EXIT_USAGE
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: Error) => {
    console.error(`setup failed: ${error.message}`)
    process.exit(1)
  },
)
