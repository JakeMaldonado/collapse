import type { OnboardingCommand, OnboardingStatus } from '../shared/onboarding'
import type { VaultCommand, VaultReply } from '../shared/vault'
import type { Proposal } from '../shared/blocks/types'
import type { InventoryItem } from '../shared/inventory'
import type { Person } from '../shared/people'
import type { ManualPlanInput } from '../shared/manualPlan'
import type { FieldAction, Household, CopyResult, PowerSample, DraftRequest, Drafts } from '../shared/field'
import type { Plan, PlanImport, PlanSummary, PlanView } from '../shared/plan'
import type { FieldGuideTopic, Note } from '../shared/fieldGuideTypes'
import type { OwnedObject, RecipeStatus, SalvageBreakdown } from '../shared/salvageTypes'
import type { AskEvent, Book, Citation, ContentReport, ConversationListing, HelperReport, LibraryResult, HomeLocation, MapConfig, MapInstallEvent, Pin, PlaceResult, Route, SavedConversation, SearchResponse, SyncSettings } from '../shared/types'
import type { Units } from '../shared/units'
import type { MapPrintRequest, PrintedMap } from '../shared/printMapGeometry'

export const CHANNELS = {
  delivery:'field:delivery',
  incomplete:'field:incomplete',
  household:'field:household',
  createManualPlan:'field:createManualPlan',
  copyRecords:'field:copyRecords',
  printBrief:'field:printBrief',
  power:'field:power',
  draft:'field:draft',
  onboarding: 'setup:onboarding',
  vault: 'device-sync:command',
  beginView: 'device-sync:begin-view',
  recordsChanged: 'device-sync:records-changed',
  getContent: 'content:get',
  getHealth: 'health:get',
  getCoverage: 'coverage:get',
  recheckHealth: 'health:recheck',
  healthChanged: 'health:changed',
  listBooks: 'library:books',
  searchLibrary: 'library:search',
  articleUrl: 'library:article-url',
  askSend: 'ask:send',
  askStop: 'ask:stop',
  askReset: 'ask:reset',
  conversationsList: 'conversations:list',
  conversationsGet: 'conversations:get',
  conversationsRemove: 'conversations:remove',
  askEvent: 'ask:event',
  mapConfig: 'map:config',
  mapInstall: 'map:install',
  mapRemove: 'map:remove',
  mapEvent: 'map:event',
  placesSearch: 'places:search',
  pinsList: 'pins:list',
  pinsAdd: 'pins:add',
  pinsUpdate: 'pins:update',
  pinsRemove: 'pins:remove',
  routesList: 'routes:list',
  routesAdd: 'routes:add',
  routesUpdate: 'routes:update',
  routesRemove: 'routes:remove',
  setHome: 'settings:set-home',
  peopleList: 'people:list',
  peopleApply: 'people:apply',
  inventoryList: 'inventory:list',
  inventoryApply: 'inventory:apply',
  inventoryParse: 'inventory:parse',
  proposalResolve: 'proposals:resolve',
  chooseDataDir: 'app:chooseDataDir',
  fieldGuide: 'fieldGuide:get',
  notesList: 'notes:list',
  notesSave: 'notes:save',
  notesRemove: 'notes:remove',
  salvageObjects: 'salvage:objects',
  salvagePreview: 'salvage:preview',
  salvageRecipes: 'salvage:recipes',
  plansList: 'plans:list',
  plansView: 'plans:view',
  plansSetTask: 'plans:set-task',
  plansRemove: 'plans:remove',
  plansPrint: 'plans:print',
  plansPrintCard: 'plans:print-card',
  mapPrint: 'map:print',
  plansExport: 'plans:export',
  plansImport: 'plans:import',
  plansSetShared: 'plans:set-shared',
  plansChanged: 'plans:changed',
  syncSettings: 'sync:settings',
  chooseSharedPlansFolder: 'sync:choose-folder',
  setDeviceName: 'sync:set-device-name',
  getUnits: 'units:get',
  setUnits: 'units:set',
  unitsChanged: 'units:changed',
} as const

/** The whole surface the renderer can reach. */
export interface LbcApi {
  delivery():Promise<LibraryResult<{state:string,lastSync?:string,message:string,conflicts:number,unsent:number|null}>>
  onIncomplete(listener:(text:string)=>void):()=>void
  household(input:FieldAction):Promise<LibraryResult<Household>>
  createManualPlan(input:ManualPlanInput):Promise<LibraryResult<Plan>>
  copyRecords(input:'backup'|'restore'):Promise<LibraryResult<CopyResult|null>>
  printBrief(input:{id:string,includeText:boolean,preview:unknown}):Promise<LibraryResult<null>>
  power(input?:boolean):Promise<LibraryResult<PowerSample>>
  draft(input:DraftRequest):Promise<LibraryResult<Drafts>>
  beginView(): void
  onRecordsChanged(listener: (screens: string[]) => void): () => void
  onboarding(command: OnboardingCommand): Promise<OnboardingStatus>
  vault(command: VaultCommand): Promise<VaultReply>
  getContent(): Promise<ContentReport>
  getHealth(): Promise<HelperReport[]>
  /** The place the app covers, e.g. "Canada and the United States" once a US map is installed. */
  getCoverage(): Promise<string>
  recheckHealth(): Promise<HelperReport[]>
  onHealthChanged(listener: (reports: HelperReport[]) => void): () => void
  listBooks(): Promise<LibraryResult<Book[]>>
  searchLibrary(query: string): Promise<LibraryResult<SearchResponse>>
  /** The address the reader should load for a citation. */
  articleUrl(citation: Citation): Promise<LibraryResult<string>>
  /** Sends a question; progress and the answer arrive through onAskEvent. Resolves when the turn ends. */
  askSend(conversationId: string, question: string, provider?: 'claude'): Promise<void>
  askStop(conversationId: string): Promise<void>
  /** Forgets a conversation's history. */
  askReset(conversationId: string): Promise<void>
  /** Saved conversations, newest first, with how many could not be read. */
  listConversations(): Promise<ConversationListing>
  /** A saved conversation, or null when there is none with that id. */
  getConversation(id: string): Promise<SavedConversation | null>
  /** Deletes a saved conversation; the caller has asked the person to confirm. */
  removeConversation(id: string): Promise<void>
  onAskEvent(listener: (conversationId: string, event: AskEvent) => void): () => void
  getMapConfig(): Promise<LibraryResult<MapConfig>>
  /** Starts downloading a province map; progress and the outcome arrive through onMapEvent. */
  installMap(regionId: string): Promise<void>
  removeMap(regionId: string): Promise<LibraryResult<null>>
  onMapEvent(listener: (event: MapInstallEvent) => void): () => void
  searchPlaces(query: string): Promise<PlaceResult[]>
  listPins(): Promise<Pin[]>
  addPin(pin: Omit<Pin, 'id' | 'createdAt'>): Promise<LibraryResult<Pin>>
  updatePin(id: string, pin: Omit<Pin, 'id' | 'createdAt'>): Promise<LibraryResult<Pin>>
  removePin(id: string): Promise<LibraryResult<null>>
  listRoutes(): Promise<Route[]>
  addRoute(route: Omit<Route, 'id' | 'createdAt'>): Promise<LibraryResult<Route>>
  updateRoute(id: string, route: Omit<Route, 'id' | 'createdAt'>): Promise<LibraryResult<Route>>
  removeRoute(id: string): Promise<LibraryResult<null>>
  listPeople(): Promise<Person[]>
  /** Adds, changes or removes people. Changes are applied together or not at all. */
  applyPeople(changes: unknown[]): Promise<LibraryResult<Person[]>>
  listInventory(): Promise<InventoryItem[]>
  /** Changes the person makes themselves on the Supplies screen. */
  applyInventory(changes: unknown[]): Promise<LibraryResult<InventoryItem[]>>
  /** Asks the model to read a pasted list. The result is a suggestion to accept or reject. */
  parseSupplyList(text: string): Promise<LibraryResult<Proposal>>
  /** Accepts or rejects a suggestion; `chosen` are the indexes of the changes to apply. */
  resolveProposal(id: string, accept: boolean, chosen?: number[]): Promise<LibraryResult<Proposal>>
  /** The objects the person owns, each with its breakdown when one is known. */
  listObjects(): Promise<{ object: OwnedObject; breakdown: SalvageBreakdown | null }[]>
  /** The catalogue breakdown for an object as named, or null when the catalogue has no entry. */
  previewObject(name: string): Promise<SalvageBreakdown | null>
  /** What the person can make from their supplies and objects, worked out by the app. */
  listRecipes(): Promise<RecipeStatus[]>
  /** The topic tree with its cards and the library sources filed under each topic. */
  getFieldGuide(): Promise<FieldGuideTopic[]>
  /** Asks for another data folder; when one is chosen the app restarts on it. False when nothing changed. */
  chooseDataDir(): Promise<LibraryResult<boolean>>
  listNotes(): Promise<Note[]>
  /** Saves a new note, or replaces the note with the given id. */
  saveNote(note: { title: string; body: string }, id?: string): Promise<LibraryResult<Note>>
  removeNote(id: string): Promise<LibraryResult<null>>
  listPlans(): Promise<PlanSummary[]>
  /** A saved plan, with its supplies checked against the inventory as it is now. */
  viewPlan(id: string): Promise<LibraryResult<PlanView>>
  setPlanTask(id: string, taskId: string, done: boolean): Promise<LibraryResult<PlanView>>
  removePlan(id: string): Promise<LibraryResult<null>>
  /** Saves the plan as a PDF checklist; resolves with the file path, or null if cancelled. */
  printPlan(id: string, map?: PrintedMap | 'missing'): Promise<LibraryResult<string | null>>
  /** Opens the system print dialog with the plan's field card; resolves when that dialog closes. */
  printPlanCard(id: string, map?: PrintedMap | 'missing'): Promise<LibraryResult<null>>
  /** Opens the system print dialog with the map on one Letter page, with its route's waypoints when there is a route. */
  printMap(request: MapPrintRequest): Promise<LibraryResult<null>>
  /** Saves the plan as one .collapse-plan file; resolves with the path, or null if cancelled. */
  exportPlan(id: string): Promise<LibraryResult<string | null>>
  /** Picks a plan file and adds it to Plans, keeping the more recent copy; null if cancelled. */
  importPlan(): Promise<LibraryResult<PlanImport | null>>
  /** The name of this computer and the shared plans folder. */
  syncSettings(): Promise<SyncSettings>
  /** Asks for the shared plans folder; resolves with the settings, or null if cancelled. */
  chooseSharedPlansFolder(): Promise<LibraryResult<SyncSettings | null>>
  setDeviceName(name: string): Promise<LibraryResult<SyncSettings>>
  /** Marks a plan shared (written to the folder) or not (its file is removed from the folder). */
  setPlanShared(id: string, shared: boolean): Promise<LibraryResult<PlanView>>
  /** Calls the listener when shared plans change on disk, so the list can refresh. */
  onPlansChanged(listener: () => void): () => void
  /** Sets where the person is based, or clears it with null. */
  setHome(home: { name: string; lat: number; lon: number } | null): Promise<LibraryResult<HomeLocation | null>>
  /** The units the figures are shown in: metric unless the person chose imperial. */
  getUnits(): Promise<Units>
  setUnits(units: Units): Promise<LibraryResult<Units>>
  /** Calls the listener when the person changes the units, so the screens can update at once. */
  onUnitsChanged(listener: (units: Units) => void): () => void
}
