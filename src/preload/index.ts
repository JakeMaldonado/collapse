import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AskEvent, HelperReport, MapInstallEvent } from '../shared/types'
import type { Units } from '../shared/units'
import { CHANNELS, type LbcApi } from './api'

const api: LbcApi = {
  delivery:()=>ipcRenderer.invoke(CHANNELS.delivery),
  onIncomplete:listener=>{
    const receive=(_event:IpcRendererEvent,text:string)=>listener(text)
    ipcRenderer.on(CHANNELS.incomplete,receive)
    return ()=>ipcRenderer.removeListener(CHANNELS.incomplete,receive)
  },
  household: input=>ipcRenderer.invoke(CHANNELS.household,input),
  createManualPlan: input=>ipcRenderer.invoke(CHANNELS.createManualPlan,input),
  copyRecords: input=>ipcRenderer.invoke(CHANNELS.copyRecords,input),
  printBrief: input=>ipcRenderer.invoke(CHANNELS.printBrief,input),
  power: input=>ipcRenderer.invoke(CHANNELS.power,input),
  draft: input=>ipcRenderer.invoke(CHANNELS.draft,input),
  beginView: () => ipcRenderer.send(CHANNELS.beginView),
  onRecordsChanged: (listener) => {
    const handler = (_event: IpcRendererEvent, screens: string[]) => listener(screens)
    ipcRenderer.on(CHANNELS.recordsChanged, handler)
    return () => ipcRenderer.removeListener(CHANNELS.recordsChanged, handler)
  },
  onboarding: (command) => ipcRenderer.invoke(CHANNELS.onboarding, command),
  vault: (command) => ipcRenderer.invoke(CHANNELS.vault, command),
  getContent: () => ipcRenderer.invoke(CHANNELS.getContent),
  getHealth: () => ipcRenderer.invoke(CHANNELS.getHealth),
  getCoverage: () => ipcRenderer.invoke(CHANNELS.getCoverage),
  recheckHealth: () => ipcRenderer.invoke(CHANNELS.recheckHealth),
  listBooks: () => ipcRenderer.invoke(CHANNELS.listBooks),
  searchLibrary: (query) => ipcRenderer.invoke(CHANNELS.searchLibrary, query),
  articleUrl: (citation) => ipcRenderer.invoke(CHANNELS.articleUrl, citation),
  askSend: (conversationId, question, provider) => ipcRenderer.invoke(CHANNELS.askSend, conversationId, question, provider),
  askStop: (conversationId) => ipcRenderer.invoke(CHANNELS.askStop, conversationId),
  askReset: (conversationId) => ipcRenderer.invoke(CHANNELS.askReset, conversationId),
  listConversations: () => ipcRenderer.invoke(CHANNELS.conversationsList),
  getConversation: (id) => ipcRenderer.invoke(CHANNELS.conversationsGet, id),
  removeConversation: (id) => ipcRenderer.invoke(CHANNELS.conversationsRemove, id),
  onAskEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, conversationId: string, event: AskEvent) => listener(conversationId, event)
    ipcRenderer.on(CHANNELS.askEvent, handler)
    return () => ipcRenderer.removeListener(CHANNELS.askEvent, handler)
  },
  getMapConfig: () => ipcRenderer.invoke(CHANNELS.mapConfig),
  installMap: (regionId) => ipcRenderer.invoke(CHANNELS.mapInstall, regionId),
  removeMap: (regionId) => ipcRenderer.invoke(CHANNELS.mapRemove, regionId),
  onMapEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, mapEvent: MapInstallEvent) => listener(mapEvent)
    ipcRenderer.on(CHANNELS.mapEvent, handler)
    return () => ipcRenderer.removeListener(CHANNELS.mapEvent, handler)
  },
  searchPlaces: (query) => ipcRenderer.invoke(CHANNELS.placesSearch, query),
  listPins: () => ipcRenderer.invoke(CHANNELS.pinsList),
  addPin: (pin) => ipcRenderer.invoke(CHANNELS.pinsAdd, pin),
  updatePin: (id, pin) => ipcRenderer.invoke(CHANNELS.pinsUpdate, id, pin),
  removePin: (id) => ipcRenderer.invoke(CHANNELS.pinsRemove, id),
  listRoutes: () => ipcRenderer.invoke(CHANNELS.routesList),
  addRoute: (route) => ipcRenderer.invoke(CHANNELS.routesAdd, route),
  updateRoute: (id, route) => ipcRenderer.invoke(CHANNELS.routesUpdate, id, route),
  removeRoute: (id) => ipcRenderer.invoke(CHANNELS.routesRemove, id),
  setHome: (home) => ipcRenderer.invoke(CHANNELS.setHome, home),
  getUnits: () => ipcRenderer.invoke(CHANNELS.getUnits),
  setUnits: (units) => ipcRenderer.invoke(CHANNELS.setUnits, units),
  onUnitsChanged: (listener) => {
    const handler = (_event: IpcRendererEvent, units: Units) => listener(units)
    ipcRenderer.on(CHANNELS.unitsChanged, handler)
    return () => ipcRenderer.removeListener(CHANNELS.unitsChanged, handler)
  },
  listObjects: () => ipcRenderer.invoke(CHANNELS.salvageObjects),
  previewObject: (name) => ipcRenderer.invoke(CHANNELS.salvagePreview, name),
  listRecipes: () => ipcRenderer.invoke(CHANNELS.salvageRecipes),
  getFieldGuide: () => ipcRenderer.invoke(CHANNELS.fieldGuide),
  chooseDataDir: () => ipcRenderer.invoke(CHANNELS.chooseDataDir),
  listNotes: () => ipcRenderer.invoke(CHANNELS.notesList),
  saveNote: (note, id) => ipcRenderer.invoke(CHANNELS.notesSave, note, id),
  removeNote: (id) => ipcRenderer.invoke(CHANNELS.notesRemove, id),
  listPlans: () => ipcRenderer.invoke(CHANNELS.plansList),
  viewPlan: (id) => ipcRenderer.invoke(CHANNELS.plansView, id),
  setPlanTask: (id, taskId, done) => ipcRenderer.invoke(CHANNELS.plansSetTask, id, taskId, done),
  removePlan: (id) => ipcRenderer.invoke(CHANNELS.plansRemove, id),
  printPlan: (id, map) => ipcRenderer.invoke(CHANNELS.plansPrint, id, map),
  printPlanCard: (id, map) => ipcRenderer.invoke(CHANNELS.plansPrintCard, id, map),
  printMap: (request) => ipcRenderer.invoke(CHANNELS.mapPrint, request),
  exportPlan: (id) => ipcRenderer.invoke(CHANNELS.plansExport, id),
  importPlan: () => ipcRenderer.invoke(CHANNELS.plansImport),
  syncSettings: () => ipcRenderer.invoke(CHANNELS.syncSettings),
  chooseSharedPlansFolder: () => ipcRenderer.invoke(CHANNELS.chooseSharedPlansFolder),
  setDeviceName: (name) => ipcRenderer.invoke(CHANNELS.setDeviceName, name),
  setPlanShared: (id, shared) => ipcRenderer.invoke(CHANNELS.plansSetShared, id, shared),
  onPlansChanged: (listener) => {
    const handler = () => listener()
    ipcRenderer.on(CHANNELS.plansChanged, handler)
    return () => ipcRenderer.removeListener(CHANNELS.plansChanged, handler)
  },
  listPeople: () => ipcRenderer.invoke(CHANNELS.peopleList),
  applyPeople: (changes) => ipcRenderer.invoke(CHANNELS.peopleApply, changes),
  listInventory: () => ipcRenderer.invoke(CHANNELS.inventoryList),
  applyInventory: (changes) => ipcRenderer.invoke(CHANNELS.inventoryApply, changes),
  parseSupplyList: (text) => ipcRenderer.invoke(CHANNELS.inventoryParse, text),
  resolveProposal: (id, accept, chosen) => ipcRenderer.invoke(CHANNELS.proposalResolve, id, accept, chosen),
  onHealthChanged: (listener) => {
    const handler = (_event: IpcRendererEvent, reports: HelperReport[]) => listener(reports)
    ipcRenderer.on(CHANNELS.healthChanged, handler)
    return () => ipcRenderer.removeListener(CHANNELS.healthChanged, handler)
  },
}

contextBridge.exposeInMainWorld('lbc', api)
