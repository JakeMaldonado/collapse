import { reserve } from './fieldPower'
import { printBrief, power, copyRecords } from './fieldActions'
import { localDraft } from './localDrafts'
import { household, inspectPlans, strictPlans, usablePlan } from './fieldRecords'
import { createManualPlan } from './manualPlan'
import { editGuard, screensFor, targets } from './editGuard'
import { DeviceSync } from './vault/service'
import { storage } from './vault/storage'
import { transport } from './vault/network'
import { app, BrowserWindow, dialog, ipcMain, session, safeStorage } from 'electron'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CHANNELS } from '../preload/api'
import { loadLocationProfiles } from '../shared/locations'
import { loadManifest, type Manifest } from '../shared/manifest'
import { breakdownFor, breakdownOfOwned, findObjectClass, loadObjectClasses, loadRecipes, whatCanBeMade } from '../shared/salvage'
import { climatePaths, describeConditions, openClimate, type Climate } from '../shared/climate/conditions'
import { openPlaceIndex, type PlaceIndex } from '../shared/places'
import type { HomeLocation } from '../shared/types'
import { getOllamaStatus, ollamaUrl } from '../shared/ollama'
import { APP_NAME, DATA_DIR_ENV, resolveDataDir, saveDataDir } from '../shared/paths'
import type { HelperReport } from '../shared/types'
import { DEFAULT_NUM_CTX } from './agent/agent'
import { createChat } from './agent/ollamaClient'
import { net as connection } from 'electron'
import { createOnboarding } from './onboarding'
import { askClaude, findClaude } from './claude'
import { createAskService } from './askService'
import { createConversationStore } from './conversations'
import { buildContentReport } from './content'
import { createDocumentLibrary, isDocumentBook, type DocumentLibrary } from './docs/docLibrary'
import { indexPackFiles, isPackDocument, PACK_REPORT_NAME, packIndexReport, type PackProgress } from './docs/packFiles'
import { startDocServer, type DocServer } from './docs/docServer'
import { createEmbedder, type Embedder } from './docs/embedder'
import { indexPending } from './docs/indexer'
import { CARD_PREFIX, indexText, isBuiltInText, NOTE_PREFIX, syncTexts, type TextEntry } from './docs/textIndex'
import { createNoteStore, noteAsMarkdown } from './notes'
import { createPeopleStore } from './people'
import { buildTopicTree, cardAsDocument, loadCards } from '../shared/fieldGuide'
import type { FieldCard, Note } from '../shared/fieldGuideTypes'
import { openDocumentStore, type DocumentStore } from './docs/store'
import { lockDownGuests, READER_PARTITION, restrictReaderSession } from './guestWindows'
import { OLLAMA_HELPER_NAME, ollamaReports } from './health'
import { KIWIX_HELPER_NAME, startKiwix } from './kiwix'
import { ensureOllama } from './ollamaHelper'
import { createLibrary, EMPTY_LIBRARY, topicLookup, type Library } from './library'
import { citationSchema, libraryCall, parseQuery } from './libraryIpc'
import { dataPaths } from '../shared/paths'
import { installedCoverage, type Coverage } from '../shared/coverage'
import { installUsData } from '../setup/datasets/us'
import { readState } from '../shared/state'
import { isLocalRequest } from '../shared/network'
import { startMapServer, type MapServer } from './map/mapServer'
import { createMapService } from './map/mapService'
import { describeNearby, nearbyFeatures, type NearbyKind } from './map/nearby'
import { parseSupplyList, proposeItemChanges } from './agent/supplies'
import { createInventoryStore } from './inventory'
import { createPinStore } from './pins'
import { createRouteStore } from './routes'
import { planToFieldCard, planToHtml } from './planPrint'
import { parsePrintedMap, type PrintedMap } from '../shared/printMap'
import { printMapSheet } from './mapPrint'
import { printerWindow, printWithDialog, withPrintPage } from './printWindow'
import { createPlanStore } from './plans'
import { exportPlanFile, fileNameFor, readPlanFile } from './planTransfer'
import type { Plan } from '../shared/plan'
import fsPromises from 'node:fs/promises'
import { createProposalBook } from './proposals'
import { createSettingsStore, homeInput } from './settings'
import type { Units } from '../shared/units'
import { createSharingService, syncSettingsOf } from './sharingService'
import { withoutSharing } from './planSync'
import fsSync from 'node:fs'
import { CHECKING, checkBooks, damagedPacks, offlineReports, readOptional, searchLocal, usableRegions } from './offline'
import { createPackAccess } from './packAccess'
import { createSupervisor } from './supervisor'

const here = path.dirname(fileURLToPath(import.meta.url))
// The same name in development and when packaged, so both use one settings folder.
app.setName(APP_NAME)
// A second process must stop before resolving (and possibly migrating) a profile.
if (!app.requestSingleInstanceLock()) process.exit(0)
const dataDir = resolveDataDir()
/** A folder shipped with the app: beside the code in development, in the app's Resources when packaged. */
const bundled = (...parts: string[]): string => path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), ...parts)
const bundledManifest = bundled('content', 'manifest.yaml')
// Development overrides are ignored in a packaged app.
const manifestFile = app.isPackaged ? bundledManifest : (process.env.LBC_MANIFEST ?? bundledManifest)
const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL

const packAccess = createPackAccess()
let library: Library | null = null
let documents: DocumentLibrary | null = null
let docServer: DocServer | null = null
let mapServer: MapServer | null = null
let places: PlaceIndex | null = null
let climate: Climate | null = null
let home: HomeLocation | null = null
const settings = createSettingsStore(dataPaths(dataDir).settings)
const inventory = createInventoryStore(dataPaths(dataDir).inventory)
// The assistant's suggestions wait here; accepting one is the only way it changes anything.
const pinStore = createPinStore(dataPaths(dataDir).pins)
const planStore = createPlanStore(dataPaths(dataDir).plans)
const sharing = createSharingService({ settings, planStore, onChanged: () => sendToAllWindows(CHANNELS.plansChanged) })
const routeStore = createRouteStore(dataPaths(dataDir).routes)
const conversationStore = createConversationStore(dataPaths(dataDir).conversations)
let embeddingModel = ''
let embed: Embedder | null = null
const noteEntry = (note: Note): TextEntry => ({ id: `${NOTE_PREFIX}${note.id}`, file: `notes/${note.id}.md`, topic: 'general', markdown: noteAsMarkdown({ title: `Note: ${note.title}`, body: note.body }) })
/** Notes are kept in step with the search index, so the Library search and the assistant find them. */
const noteStore = createNoteStore(dataPaths(dataDir).notes, async ({ saved, removed }) => {
  if (!documents || !embed) return
  if (removed) documents.store.remove(`${NOTE_PREFIX}${removed}`)
  if (saved) void indexText(documents.store, embed, embeddingModel, noteEntry(saved)).catch((error: Error) => console.error(`The note could not be indexed: ${error.message}`))
})
let fieldCards: FieldCard[] = []
const peopleStore = createPeopleStore(dataPaths(dataDir).people)
const edits = editGuard()
function guardedWrite<T>(keys: string[], write: () => Promise<T>): Promise<T> {
  const ensureFresh = edits.check(keys)
  return sharing.withLock(async () => {
    ensureFresh()
    return write()
  })
}

const proposals = createProposalBook(async (kind, payloads, proposedAt) => {
  const ensureFresh = edits.check(targets(kind, payloads), proposedAt)
  if (kind === 'plan') {
    for (const payload of payloads) await sharing.savePlan((payload as { plan: Plan }).plan, ensureFresh)
    return
  }
  await sharing.withLock(async () => {
    ensureFresh()
    if (kind === 'note') for (const note of payloads) await noteStore.save(note)
    else if (kind === 'people') await peopleStore.apply(payloads)
    else if (kind === 'inventory') await inventory.apply(payloads)
    else for (const pin of payloads) await pinStore.add(pin)
  })
}, edits.proposalVersion)
// Both are built by setup, possibly after the app first started, so they are opened when first needed.
const placeIndex = (): PlaceIndex | null => (places ??= readOptional('Place names', () => openPlaceIndex(dataPaths(dataDir).places)))
const climateData = (): Climate | null => (climate ??= readOptional('Climate', () => openClimate(dataDir)))
/** Climate, ecozone and daylight for a point and date, as text for the model; null without climate data. */
const conditionsText = (): ((lat: number, lon: number, date: Date, units?: Units) => string) | null => {
  const data = climateData()
  return data ? (lat, lon, date, units) => describeConditions(data.conditions(lat, lon, date, placeIndex()?.nearestPopulated(lat, lon) ?? null), units) : null
}
const readUnits = async (): Promise<Units> => (await settings.read().catch(() => ({ units: 'metric' as const }))).units
lockDownGuests(app, () => [library?.baseUrl ?? null, docServer?.baseUrl ?? null])

let kiwixReport: HelperReport | null = null
let kiwixUrl: string | null = null
let ollamaRows: HelperReport[] = []
let documentsReport: HelperReport | null = null
let packFilesReport: HelperReport | null = null
let localRows: HelperReport[] = [CHECKING]
let packRows: HelperReport[] = []
let checksumFailures: readonly string[] = []
let checking: Promise<void> | null = null
const allReports = (): HelperReport[] => [...localRows, ...packRows, ...(kiwixReport ? [kiwixReport] : []), ...ollamaRows, ...(documentsReport ? [documentsReport] : []), ...(packFilesReport ? [packFilesReport] : [])]
const sendToAllWindows = (channel: string): void => {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(channel)
}
const broadcast = (): void => {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(CHANNELS.healthChanged, allReports())
}

const supervisor = createSupervisor({
  onChange: (report) => {
    if (report.name === KIWIX_HELPER_NAME) {
      kiwixReport = report
      if (report.state === 'failed') {
        library = null
        packAccess.clear()
        kiwixUrl = null
        packRows = []
      }
    }
    // Until it answers, the Ollama row shows the helper's own state; checkOllama fills in the model.
    else if (report.name === OLLAMA_HELPER_NAME && report.state !== 'healthy') ollamaRows = [report]
    broadcast()
  },
})

/** Starts Ollama when none is running (so it stops with the app), then reports on it and the model. */
async function startOllama(manifest: Manifest): Promise<void> {
  const started = await ensureOllama(supervisor, ollamaUrl())
  if (started && started.state !== 'healthy') {
    ollamaRows = [started]
    broadcast()
    return
  }
  await checkOllama(manifest)
}

async function checkOllama(manifest: Manifest): Promise<void> {
  ollamaRows = ollamaReports(await getOllamaStatus(ollamaUrl()), manifest.model.chat, manifest.model.embedding)
  broadcast()
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'Collapse',
    webPreferences: {
      preload: path.join(here, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // The window only ever shows the app itself; library pages will get their own sandboxed view.
  const stayOnApp = (event: Electron.Event, url: string): void => {
    if (!(devUrl && url.startsWith(devUrl))) event.preventDefault()
  }
  window.webContents.on('will-navigate', stayOnApp)
  window.webContents.on('will-redirect', stayOnApp)
  if (devUrl) void window.loadURL(devUrl)
  else void window.loadFile(path.join(here, '../renderer/index.html'))
  return window
}

function startDeviceSync(window: BrowserWindow, setup: ReturnType<typeof createOnboarding>) {
  const sync = new DeviceSync({
    data:dataDir, lock:sharing.withLock, connect:transport,
    storage:storage(app.getPath('userData'),dataDir,safeStorage),
    onChanged(notes, keys) {
      edits.changed(keys)
      if (!window.isDestroyed()) window.webContents.send(CHANNELS.recordsChanged, screensFor(keys))
      if (notes && documents && embed) {
        const store = documents.store
        const model = embed
        void noteStore.list().then(list=>syncTexts(store,model,embeddingModel,NOTE_PREFIX,list.map(noteEntry)))
          .catch(()=>console.error('Synced note indexing failed. Retry on restart.'))
      }
    },
  })
  const trusted = new URL(devUrl ?? pathToFileURL(path.join(here,'../renderer/index.html'))).href
  function field(channel:string,run:(raw:unknown)=>Promise<unknown>) {
    ipcMain.handle(channel,(event,raw:unknown)=>{
      if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame||
        event.senderFrame.url!==trusted)throw new Error('Untrusted local request')
      return attempt(async()=>run(raw))
    })
  }
  field(CHANNELS.household,raw=>sharing.withLock(()=>household({
    dir:dataDir, plans:planStore, people:()=>peopleStore.list(),stock:()=>inventory.list(),
  },raw)))
  field(CHANNELS.createManualPlan,raw=>{
    const id=(raw as {id?:unknown})?.id
    return guardedWrite(typeof id==='string'?['plan/'+id]:[],async()=>
      createManualPlan(raw,planStore,await peopleStore.list().catch(()=>[]),sharing.savePlanUnlocked))
  })
  field(CHANNELS.copyRecords,raw=>copyRecords(dataDir,raw,async()=>(await settings.read()).sharedPlansFolder,sharing.withLock))
  field(CHANNELS.printBrief,raw=>printBrief(raw,id=>usablePlan(planStore,id,()=>inventory.list())))
  field(CHANNELS.power,power)
  field(CHANNELS.delivery,()=>sync.delivery())
  field(CHANNELS.draft,raw=>sharing.withLock(()=>localDraft(dataDir,raw)))
  ipcMain.on(CHANNELS.beginView, event => {
    if (event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame &&
        event.senderFrame.url === trusted) edits.beginView()
  })
  ipcMain.handle(CHANNELS.onboarding, async (event, raw: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame ||
        event.senderFrame.url !== trusted) throw new Error('Untrusted setup request')
    if (mapJobs && ['install', 'chooseFolder'].includes((raw as { action?: string })?.action ?? '')) {
      const state = await setup.run({ action: 'status' })
      return { ...state, error: 'Wait for the active map operation to finish before continuing.' }
    }
    return setup.run(raw)
  })
  ipcMain.handle(CHANNELS.vault,(event,raw:unknown)=>{
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame ||
        event.senderFrame.url !== trusted) throw new Error('Untrusted device sync request')
    return sync.command(raw)
  })
  app.once('before-quit',()=>sync.stop())
  void sync.start().catch(()=>console.error('Could not restore device sync. Local mode is available.'))
}

const setupFlag = '--collapse-setup'
let mapJobs = 0

async function chooseDataDir(fromSetup: boolean) {
  if (process.env[DATA_DIR_ENV]?.trim()) throw new Error(`The data folder is set by ${DATA_DIR_ENV} for this run, which takes priority. Start the app without it to choose a folder here.`)
  const chosen = await dialog.showOpenDialog({ title: 'Choose the Collapse data folder', defaultPath: dataDir, properties: ['openDirectory', 'createDirectory'] })
  const folder = chosen.filePaths[0]
  if (chosen.canceled || !folder || path.resolve(folder) === path.resolve(dataDir)) return false
  saveDataDir(folder)
  const args = process.argv.slice(1).filter(arg => arg !== setupFlag)
  app.relaunch({ args: fromSetup ? [...args, setupFlag] : args })
  setImmediate(() => app.quit())
  return true
}

async function main(): Promise<void> {
  await app.whenReady()
  // The renderer remains loopback-only. Paired sync uses a separate main process transport.
  const readable = (url: string) => packAccess.requestAllowed(url, kiwixUrl)
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !isLocalRequest(details.url) || !readable(details.url) }))
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  restrictReaderSession(session.fromPartition(READER_PARTITION), () => [library?.baseUrl ?? null, docServer?.baseUrl ?? null], readable)

  const manifest = await loadManifest(manifestFile)
  const setup = createOnboarding({
    manifest, dataDir, settings, findClaude, reopen: process.argv.includes(setupFlag),
    chooseFolder: () => chooseDataDir(true),
    onDeviceChanged: () => sharing.restart(),
    onInstalled: async () => {
      if (checking) await checking
      await refreshChecks(manifest, false)
    },
  })
  home = (await settings.read().catch(() => ({ home: null }))).home
  ipcMain.handle(CHANNELS.getContent, () => buildContentReport(dataDir, manifest, documents?.store ?? null, checksumFailures))
  ipcMain.handle(CHANNELS.getHealth, () => allReports())
  ipcMain.handle(CHANNELS.getCoverage, async () => (await coverageFor(manifest)()).name)
  ipcMain.handle(CHANNELS.recheckHealth, async () => {
    if (checking) await checking
    await refreshChecks(manifest, true)
    return allReports()
  })

  // The Library shows installed packs and added documents together.
  ipcMain.handle(CHANNELS.listBooks, async () => {
    if (!library && !documents) return libraryCall(null, () => [])
    return libraryCall(library ?? EMPTY_LIBRARY, async (lib) => [...(await lib.listBooks()), ...(documents?.books() ?? [])])
  })
  ipcMain.handle(CHANNELS.searchLibrary, (_event, query: unknown) => {
    if (!library && !documents) return libraryCall(null, () => null)
    return libraryCall(library ?? EMPTY_LIBRARY, async (lib) => {
      const text = parseQuery(query)
      const unavailable = [
        ...checksumFailures,
        ...(!library && kiwixReport?.state !== 'idle' ? ['Library packs'] : []),
        ...(documentsReport?.state === 'failed' ? ['Some documents'] : []),
      ]
      return searchLocal(lib, documents, text, unavailable)
    })
  })
  ipcMain.handle(CHANNELS.articleUrl, (_event, raw: unknown) => {
    const checked = citationSchema.safeParse(raw)
    if (!checked.success) return { ok: false, reason: 'That source could not be opened.' }
    const citation = checked.data
    if (isDocumentBook(citation.book)) {
      const url = documents?.url(citation)
      return url ? { ok: true, value: url } : { ok: false, reason: 'That document is no longer in the library.' }
    }
    return libraryCall(library, (lib) => lib.articleUrl(citation))
  })

  const askService = createAskService(() => ({
    chat: createChat(ollamaUrl(),reserve.protect(fetch)),
    citationAllowed: packAccess.citationAllowed,
    library,
    documents,
    places: placeIndex(),
    conditions: conditionsText(),
    home: () => home,
    nearby: async (lat, lon, radiusKm, kinds, units) => {
      const result = await nearbyFeatures(dataDir, manifest, lat, lon, radiusKm, kinds as NearbyKind[] | undefined)
      return result ? describeNearby(result, units) : null
    },
    units: readUnits,
    locations,
    salvage,
    people: () => peopleStore.list(),
    inventory: () => inventory.list(),
    proposals,
    plans: planStore,
    readPlanList:()=>strictPlans(planStore),
    routes: routeStore,
    coverage: coverageFor(manifest),
    model: manifest.model.chat,
    numCtx,
  }), conversationStore, askClaude(() => connection.isOnline()))
  app.once('before-quit', () => askService.stopAll())
  ipcMain.handle(CHANNELS.askSend, (event, conversationId: unknown, question: unknown, provider: unknown) =>
    reserve.enabled()?event.sender.send(CHANNELS.askEvent,conversationId,{type:'error',message:'Reserve mode is on. Turn it off in Power to use AI.'}):
    edits.withModel(() => askService.send(conversationId, question, (id, askEvent) => {
      if (!event.sender.isDestroyed()) event.sender.send(CHANNELS.askEvent, id, askEvent)
    }, provider)),
  )
  ipcMain.handle(CHANNELS.askStop, (_event, conversationId: unknown) => askService.stop(conversationId))
  ipcMain.handle(CHANNELS.askReset, (_event, conversationId: unknown) => askService.reset(conversationId))
  ipcMain.handle(CHANNELS.conversationsList, () => conversationStore.list().catch(() => ({ conversations: [], skipped: 0 })))
  ipcMain.handle(CHANNELS.conversationsGet, (_event, id: unknown) => conversationStore.get(id))
  ipcMain.handle(CHANNELS.conversationsRemove, async (_event, id: unknown) => {
    // Reset first: an answer finishing in between would otherwise save the file again.
    askService.reset(id)
    await conversationStore.remove(id)
  })

  const numCtx = Number(process.env.LBC_NUM_CTX) > 0 ? Number(process.env.LBC_NUM_CTX) : DEFAULT_NUM_CTX
  const { profiles: locations, problems: locationProblems } = await loadLocationProfiles(bundled('content', 'locations'))
  for (const problem of locationProblems) console.error(`Location profile skipped: ${problem}`)
  const contentDir = bundled('content')
  const [objectCatalogue, recipeCatalogue] = await Promise.all([loadObjectClasses(path.join(contentDir, 'objects')), loadRecipes(path.join(contentDir, 'recipes'))])
  for (const problem of [...objectCatalogue.problems, ...recipeCatalogue.problems]) console.error(`Catalogue entry skipped: ${problem}`)
  const salvage = { classes: objectCatalogue.entries, recipes: recipeCatalogue.entries, owned: () => inventory.objects() }
  ipcMain.handle(CHANNELS.salvageObjects, async () => (await inventory.objects().catch(()=>{throw new Error('Equipment unavailable. Check your data folder.')})).map((object) => ({ object, breakdown: breakdownOfOwned(object, salvage.classes) })))
  ipcMain.handle(CHANNELS.salvagePreview, (_event, name: unknown) => {
    const entry = typeof name === 'string' && name.length <= 120 ? findObjectClass(salvage.classes, name) : null
    return entry ? breakdownFor(entry, name as string) : null
  })
  ipcMain.handle(CHANNELS.salvageRecipes, async () => whatCanBeMade(salvage.recipes, await inventory.list().catch(()=>{throw new Error('Supplies unavailable. Check your data folder.')}), await inventory.objects().catch(()=>{throw new Error('Equipment unavailable. Check your data folder.')}), salvage.classes, new Date()))
  const loadedCards = await loadCards(path.join(contentDir, 'field-guide'))
  for (const problem of loadedCards.problems) console.error(`Field Guide card skipped: ${problem}`)
  fieldCards = loadedCards.cards
  ipcMain.handle(CHANNELS.fieldGuide, async () => {
    const report = await buildContentReport(dataDir, manifest, documents?.store ?? null, checksumFailures)
    return buildTopicTree(fieldCards, [
      ...report.packs.map(({ pack, status }) => ({ title: pack.id, topic: pack.topic, kind: 'pack' as const, installed: status === 'installed' })),
      ...report.documents.map((document) => ({ title: document.title, topic: document.topic, kind: 'document' as const, installed: true })),
    ])
  })
  ipcMain.handle(CHANNELS.chooseDataDir, () => attempt(async () => {
    if (setup.busy() || mapJobs) throw new Error('Wait for downloads to finish before changing folders.')
    return chooseDataDir(false)
  }))
  ipcMain.handle(CHANNELS.notesList,event=>noteStore.list(()=>event.sender.send(CHANNELS.incomplete,'Some notes could not be opened. Check your data folder.')).catch(()=>{throw new Error('Notes unavailable. Check your data folder.')}))
  ipcMain.handle(CHANNELS.notesSave, (_event, note: unknown, id: unknown) => attempt(() => guardedWrite(typeof id === 'string' ? [`note/${id}`] : [], () => noteStore.save(note, id))))
  ipcMain.handle(CHANNELS.notesRemove, (_event, id: unknown) => attempt(async () => {
    const fresh=edits.check(['note/'+id])
    const choice=await dialog.showMessageBox({type:'warning',buttons:['Cancel','Delete note'],cancelId:0,defaultId:0,
      message:'Delete this note? The deletion can sync to paired Macs.'})
    if(choice.response!==1)throw new Error('Deletion cancelled. Your note is unchanged.')
    await sharing.withLock(()=>{fresh();return noteStore.remove(id)})
    return null
  }))
  registerMap(manifest, setup.busy)
  sharing.restart().catch((error: Error) => console.log(`Shared plans could not be started: ${error.message}`))
  ipcMain.handle(CHANNELS.plansList,async event=>{
    const {plans,skipped}=await inspectPlans(planStore)
    if(skipped)event.sender.send(CHANNELS.incomplete,'Some plan files could not be opened. Check your data folder.')
    return plans
  })
  ipcMain.handle(CHANNELS.plansView, (_event, id: unknown) => attempt(async () => usablePlan(planStore,id,()=>inventory.list())))
  ipcMain.handle(CHANNELS.plansSetTask, (_event, id: unknown, taskId: unknown, done: unknown) =>
    attempt(async () => {
      await sharing.setTaskDone(id, taskId, done, edits.check([`plan/${id}`]))
      return usablePlan(planStore,id,()=>inventory.list())
    }),
  )
  ipcMain.handle(CHANNELS.plansRemove, (_event, id: unknown) =>
    attempt(async () => {
      await sharing.removePlan(id as string, edits.check([`plan/${id}`]))
      return null
    }),
  )
  ipcMain.handle(CHANNELS.plansSetShared, (_event, id: unknown, shared: unknown) =>
    attempt(async () => {
      if (typeof shared !== 'boolean') throw new Error('That request was not valid.')
      await sharing.setShared(id as string, shared, edits.check([`plan/${id}`]))
      return usablePlan(planStore,id,()=>inventory.list())
    }),
  )
  ipcMain.handle(CHANNELS.syncSettings, async () => syncSettingsOf(await settings.read()))
  ipcMain.handle(CHANNELS.chooseSharedPlansFolder, () => attempt(() => sharing.chooseFolder()))
  ipcMain.handle(CHANNELS.setDeviceName, (_event, name: unknown) => attempt(() => sharing.setDeviceName(name)))
  ipcMain.handle(CHANNELS.plansPrint, (_event, id: unknown, map: unknown) => attempt(async () => printPlan(await planStore.get(id), parsePrintedMap(map), await readUnits())))
  ipcMain.handle(CHANNELS.plansPrintCard, (_event, id: unknown, map: unknown) => attempt(async () => (await printPlanCard(await planStore.get(id), parsePrintedMap(map), await readUnits()), null)))
  ipcMain.handle(CHANNELS.mapPrint, (_event, request: unknown) => attempt(async () => (await printMapSheet(request, await readUnits()), null)))
  ipcMain.handle(CHANNELS.plansExport, (_event, id: unknown) => attempt(async () => exportPlanFile(await planStore.get(id))))
  ipcMain.handle(CHANNELS.plansImport, () =>
    attempt(async () => {
      const plan = await readPlanFile()
      // Sharing belongs to this computer, so an imported copy starts unshared here.
      return plan ? sharing.withLock(() => planStore.importPlan(withoutSharing(plan))) : null
    }),
  )
  ipcMain.handle(CHANNELS.peopleList, () => peopleStore.list().catch(()=>{throw new Error('People unavailable. Check your data folder.')}))
  ipcMain.handle(CHANNELS.peopleApply, (_event, changes: unknown) => attempt(() => guardedWrite(targets('people', changes), () => peopleStore.apply(Array.isArray(changes) ? changes : []))))
  ipcMain.handle(CHANNELS.inventoryList, () => inventory.list().catch(()=>{throw new Error('Supplies unavailable. Check your data folder.')}))
  ipcMain.handle(CHANNELS.inventoryApply, (_event, changes: unknown) => attempt(() => guardedWrite(targets('inventory', changes), () => inventory.apply(Array.isArray(changes) ? changes : []))))
  ipcMain.handle(CHANNELS.inventoryParse, (_event, text: unknown) =>
    edits.withModel(() => attempt(async () => {
      if (typeof text !== 'string' || text.trim() === '' || text.length > 20_000) throw new Error('Paste a list of up to 20,000 characters.')
      const changes = await parseSupplyList(text, createChat(ollamaUrl(),reserve.protect(fetch)), manifest.model.chat, numCtx, AbortSignal.timeout(300_000))
      if (changes.length === 0) throw new Error('No items were found in that text.')
      return proposeItemChanges(proposals, 'Add the items from your list', changes, await inventory.list())
    })),
  )
  ipcMain.handle(CHANNELS.proposalResolve, (_event, id: unknown, accept: unknown, chosen: unknown) => attempt(() => proposals.resolve(id, accept, chosen)))

  const window = createWindow()
  startDeviceSync(window, setup)
  await refreshChecks(manifest, false)
}

async function refreshLibrary(manifest: Manifest, verify: boolean): Promise<void> {
  try {
    if (!kiwixUrl) {
      const kiwix = await startKiwix(supervisor, dataDir)
      kiwixReport = kiwix.report
      kiwixUrl = kiwix.baseUrl
    }
    if (!kiwixUrl) {
      packRows = []
      packAccess.clear()
      return
    }
    const state = await readState(dataPaths(dataDir).state)
    const next = createLibrary({ baseUrl: kiwixUrl, topicOf: topicLookup(manifest, state), bookAllowed: packAccess.bookAllowed })
    const books = await next.catalog()
    if (kiwixReport?.state !== 'healthy' || quitting) return
    packAccess.update(state, books, checksumFailures)
    library = next
    const catalog = await checkBooks(dataDir, manifest, state, books)
    packRows = [catalog]
    if (verify) {
      const name = 'Pack checksums'
      packRows = [catalog, { name, state: 'starting', detail: 'Reading installed packs. You can keep using Collapse.' }]
      broadcast()
      checksumFailures = await damagedPacks(dataDir, state)
      if (!library || quitting) return
      packAccess.update(state, books, checksumFailures)
      const result: HelperReport = checksumFailures.length
        ? { name, state: 'failed', detail: 'Restore these packs before using them. ' + checksumFailures.join(', '), fix: 'scripts/setup verify' }
        : { name, state: 'healthy', detail: Object.keys(state.packs).length + ' recorded checksums matched.' }
      packRows = [catalog, result]
    }
  } catch (error) {
    console.error('Could not check library packs', error)
    packRows = [{ name: 'Library packs', state: 'failed', detail: 'Could not verify the local catalog. Check state.json and the zim folder, then check again.' }]
  } finally {
    broadcast()
  }
}

async function refreshLocal(manifest: Manifest): Promise<void> {
  localRows = [CHECKING]
  broadcast()
  try {
    localRows = await offlineReports(dataDir, manifest)
  } catch (error) {
    console.error('Local readiness checks failed', error)
    localRows = [{ ...CHECKING, state: 'failed', detail: 'Check access to your data folder and try again.' }]
  }
  broadcast()
}

function refreshChecks(manifest: Manifest, verify: boolean): Promise<void> {
  if (checking) return checking
  const model = startOllama(manifest).catch((error) => {
    console.error('Ollama startup failed', error)
    ollamaRows = [{ name: OLLAMA_HELPER_NAME, state: 'failed', detail: 'Cannot start Ollama. Open it manually and check again.' }]
    broadcast()
  })
  checking = Promise.all([refreshLibrary(manifest, verify), refreshLocal(manifest), model.then(() => openDocuments(manifest))])
    .then(() => { if (!quitting) startPackFiles() })
    .finally(() => { checking = null })
  return checking
}

let packFilesRun: Promise<void> | null = null
const packFilesStop = new AbortController()
/** Indexes the PDFs inside installed file-collection packs. Runs behind start-up, one run at a time. */
function startPackFiles(): void {
  if (packFilesRun || !library || !documents || !embed) return
  packFilesRun = indexPackFilesInBackground(library.baseUrl, library.listBooks, documents.store, embed, embeddingModel).finally(() => {
    packFilesRun = null
    broadcast()
  })
}

async function indexPackFilesInBackground(
  baseUrl: string,
  listBooks: () => ReturnType<Library['listBooks']>,
  store: DocumentStore,
  embedder: Embedder,
  model: string,
): Promise<void> {
  let progress: PackProgress | null = null
  try {
    const books = await listBooks()
    const result = await indexPackFiles({
      store,
      embedder,
      embeddingModel: model,
      baseUrl,
      books,
      signal: packFilesStop.signal,
      onProgress: (done, total, outcome) => {
        progress = { done, total, ...outcome }
        packFilesReport = packIndexReport(progress)
        broadcast()
      },
    })
    if (!progress) packFilesReport = packIndexReport({ ...result, done: 0, total: 0 })
    console.log(`Pack files: ${result.indexed.length} indexed, ${result.skipped} already indexed, ${result.failed.length} failed`)
  } catch (error) {
    console.error(`Pack files could not be indexed: ${(error as Error).message}`)
    packFilesReport = { name: PACK_REPORT_NAME, state: 'failed', detail: `Pack files could not be indexed: ${(error as Error).message}` }
  }
}

/** Renders the plan's checklist in a hidden window and saves it as a PDF where the person chooses. */
async function printPlan(plan: Plan, map: PrintedMap | 'missing' | null, units: Units): Promise<string | null> {
  const fileName = fileNameFor(plan.title, 'pdf')
  // A development-only override, so the PDF can be checked without a save dialog.
  const fixedDir = app.isPackaged ? undefined : process.env.LBC_PDF_DIR
  const chosen = fixedDir ? { canceled: false, filePath: path.join(fixedDir, fileName) } : await dialog.showSaveDialog({ title: 'Save the plan as a PDF', defaultPath: fileName, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
  if (chosen.canceled || !chosen.filePath) return null
  await withPrintPage(planToHtml(plan, map, units), async (file) => {
    const printer = printerWindow()
    try {
      await printer.loadFile(file)
      await fsPromises.writeFile(chosen.filePath, await printer.webContents.printToPDF({ pageSize: 'Letter', printBackground: false }))
    } finally {
      printer.destroy()
    }
  })
  return chosen.filePath
}

/** Opens the system print dialog with the plan's field card, and resolves once that dialog has closed. */
async function printPlanCard(plan: Plan, map: PrintedMap | 'missing' | null, units: Units): Promise<void> {
  await printWithDialog(planToFieldCard(plan, map, units))
}

/** Turns a failed call into a reason the window can show. */
const attempt = async <T>(run: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; reason: string }> => {
  try {
    return { ok: true, value: await run() }
  } catch (error) {
    return { ok: false, reason: error instanceof Error && error.name !== 'ZodError' ? error.message : 'That request was not valid.' }
  }
}

/** The place the app covers, worked out from the installed maps: Canada, and the United States once a US map is installed. */
function coverageFor(manifest: Manifest): () => Promise<Coverage> {
  return () => installedCoverage(dataDir, manifest)
}

/**
 * Installs the US place names and climate normals for an in-app download. The cached readers are dropped
 * so that they open again with the new data.
 */
async function installUsSupport(log: (line: string) => void): Promise<string | null> {
  const problem = await installUsData({ dataDir, fetchImpl: fetch, log })
  places?.close()
  places = null
  climate = null
  return problem
}

/** Map tiles, place search and pins. */
function registerMap(manifest: Manifest, setupBusy: () => boolean): void {
  async function mapJob(task: () => Promise<void>) {
    if (setupBusy()) throw new Error('Wait for setup to finish before changing maps.')
    mapJobs++
    try {
      await task()
    } finally {
      mapJobs--
    }
  }
  const sendToWindows = (channel: string, payload: unknown): void => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send(channel, payload)
  }
  const maps = createMapService({ dataDir, manifest, emit: (event) => {
    sendToWindows(CHANNELS.mapEvent, event)
    if (event.type !== 'progress') void refreshLocal(manifest)
  }, installUsData: installUsSupport })
  const pins = pinStore

  ipcMain.handle(CHANNELS.mapConfig, () =>
    attempt(async () => {
      mapServer ??= await startMapServer(dataDir, bundled('resources', 'map'))
      const files = climatePaths(dataDir)
      const overlays = [
        { id: 'ecozones' as const, label: 'Ecozones', file: files.ecozones, name: 'ecozones.geojson' },
        { id: 'stations' as const, label: 'Climate stations', file: files.stationsGeoJson, name: 'stations.geojson' },
      ]
        .filter((overlay) => fsSync.existsSync(overlay.file))
        .map((overlay) => ({ id: overlay.id, label: overlay.label, url: `${mapServer!.baseUrl}/climate/${overlay.name}` }))
      return { serverUrl: mapServer.baseUrl, regions: await usableRegions(dataDir, await maps.regions()), placeSearch: placeIndex() !== null, overlays, home }
    }),
  )
  ipcMain.handle(CHANNELS.mapInstall, (_event, regionId: unknown) => mapJob(() => maps.install(regionId)).catch((error: Error) => sendToWindows(CHANNELS.mapEvent, { type: 'failed', regionId: String(regionId), message: error.message })))
  ipcMain.handle(CHANNELS.mapRemove, (_event, regionId: unknown) => attempt(async () => (await mapJob(() => maps.remove(regionId)), await refreshLocal(manifest), null)))
  ipcMain.handle(CHANNELS.placesSearch, (_event, query: unknown) => (typeof query === 'string' && query.length <= 200 ? (placeIndex()?.search(query) ?? []) : []))
  ipcMain.handle(CHANNELS.pinsList, () => pins.list().catch(()=>{throw new Error('Pins unavailable. Check your data folder.')}))
  ipcMain.handle(CHANNELS.pinsAdd, (_event, pin: unknown) => attempt(() => sharing.withLock(() => pins.add(pin))))
  ipcMain.handle(CHANNELS.pinsUpdate, (_event, id: unknown, pin: unknown) => attempt(() => guardedWrite([`pin/${id}`], () => pins.update(id, pin))))
  ipcMain.handle(CHANNELS.pinsRemove, (_event, id: unknown) => attempt(async () => (await guardedWrite([`pin/${id}`], () => pins.remove(id)), null)))
  ipcMain.handle(CHANNELS.routesList, () => routeStore.list().catch(()=>{throw new Error('Routes unavailable. Check your data folder.')}))
  ipcMain.handle(CHANNELS.routesAdd, (_event, route: unknown) => attempt(() => sharing.withLock(() => routeStore.add(route))))
  ipcMain.handle(CHANNELS.routesUpdate, (_event, id: unknown, route: unknown) => attempt(() => guardedWrite([`route/${id}`], () => routeStore.update(id, route))))
  ipcMain.handle(CHANNELS.routesRemove, (_event, id: unknown) => attempt(async () => (await guardedWrite([`route/${id}`], () => routeStore.remove(id)), null)))
  ipcMain.handle(CHANNELS.setHome, (_event, input: unknown) =>
    attempt(async () => {
      if (input === null) return (home = (await settings.setHome(null)).home)
      const place = homeInput.parse(input)
      // The nearest station and the ecozone are worked out once, here, and stored with the home.
      const data = climateData()
      const next: HomeLocation = { ...place, station: data?.nearestStation(place.lat, place.lon)?.station.name ?? null, ecozone: data?.ecozoneAt(place.lat, place.lon) ?? null }
      return (home = (await settings.setHome(next)).home)
    }),
  )
  ipcMain.handle(CHANNELS.getUnits, readUnits)
  ipcMain.handle(CHANNELS.setUnits, (_event, units: unknown) =>
    attempt(async () => {
      const saved = (await settings.setUnits(units)).units
      sendToWindows(CHANNELS.unitsChanged, saved)
      return saved
    }),
  )
}

/** Opens the document index, serves added documents to the reader, and indexes whatever is waiting. */
async function openDocuments(manifest: Manifest): Promise<void> {
  const name = 'Your documents'
  try {
    if (quitting) return
    const store = documents?.store ?? openDocumentStore(dataPaths(dataDir).index, packAccess.documentAllowed)
    const embedder = createEmbedder(ollamaUrl(), manifest.model.embedding,reserve.protect(fetch))
    try {
      docServer ??= await startDocServer(dataDir, store)
    } catch (error) {
      if (!documents) store.close()
      throw error
    }
    documents = createDocumentLibrary(store, embedder, docServer, () => library?.baseUrl ?? null)
    documentsReport = { name, state: 'starting', detail: 'Indexing…' }
    broadcast()
    embed = embedder
    embeddingModel = manifest.model.embedding
    const summary = await indexPending({ dataDir, store, embedder, embeddingModel })
    // Notes and Field Guide cards are indexed too, so that search and the assistant find them.
    await syncTexts(store, embedder, embeddingModel, NOTE_PREFIX, (await noteStore.list()).map(noteEntry))
    await syncTexts(store, embedder, embeddingModel, CARD_PREFIX, fieldCards.map((card) => ({ id: `${CARD_PREFIX}${card.id}`, file: `content/field-guide/${card.id}.md`, topic: card.topic, markdown: cardAsDocument(card) })))
    const total = store.list().filter((document) => !isBuiltInText(document.id) && !isPackDocument(document.id)).length
    const notes = [
      `${total} indexed`,
      ...(summary.failed.length > 0 ? [`${summary.failed.length} could not be read (${summary.failed.map((failure) => failure.file).join(', ')})`] : []),
      ...(store.list().some((document) => !isBuiltInText(document.id) && !document.embeddingModel && document.textFound) ? ['some are searchable by words only until the embedding model is installed'] : []),
    ]
    documentsReport =
      total === 0 && summary.failed.length === 0
        ? { name, state: 'idle', detail: 'None added yet.', fix: 'scripts/setup add <file> --topic <topic>' }
        : { name, state: summary.failed.length > 0 ? 'failed' : 'healthy', detail: `${notes.join('; ')}.` }
  } catch (error) {
    console.error('Document indexing unavailable', error)
    documentsReport = { name, state: 'failed', detail: 'Could not finish indexing. Check your documents, state.json and index.db. Restore damaged files before retrying.' }
  }
  broadcast()
}

let quitting = false
app.on('before-quit', (event) => {
  if (quitting) return
  event.preventDefault()
  quitting = true
  // Pack indexing stops after the PDF in hand, before the index it writes to is closed.
  packFilesStop.abort()
  sharing.stop()
  void Promise.all([packFilesRun, supervisor.stopAll(), docServer?.close(), mapServer?.close()]).finally(() => {
    documents?.store.close()
    places?.close()
    app.quit()
  })
})
app.on('window-all-closed', () => app.quit())

main().catch(async (error: Error) => {
  // app.exit skips before-quit, so stop the helpers here.
  await Promise.all([supervisor.stopAll(), docServer?.close()])
  documents?.store.close()
  dialog.showErrorBox('Collapse could not start', error.message)
  app.exit(1)
})
