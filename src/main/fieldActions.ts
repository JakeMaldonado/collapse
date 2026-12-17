import { app, dialog, powerMonitor } from 'electron'
import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { PLAN_ID } from '../shared/planSchema'
import { handout } from '../shared/handout'
import type { PlanView } from '../shared/plan'
import { printWithDialog } from './printWindow'
import { backupRecords,restoreRecords,copyDestination } from './fieldBackup'
import { monitor,reserve } from './fieldPower'

const measure=monitor(()=>app.getAppMetrics(),()=>powerMonitor.getCurrentThermalState())
export function power(raw:unknown){
  if(raw!==undefined)reserve.set(z.boolean().parse(raw))
  return measure()
}

export async function copyRecords(dir:string,raw:unknown,shared:()=>Promise<string|null>,lock:<T>(run:()=>Promise<T>)=>Promise<T>){
  const mode=z.enum(['backup','restore']).parse(raw)
  const source=mode==='restore'?await dialog.showOpenDialog({
    title:'Choose a trusted records backup',properties:['openFile'],filters:[{name:'Collapse records',extensions:['collapse-records']}],
  }):null
  if(source?.canceled)return null
  const target=await dialog.showOpenDialog({
    title:source?'Create an isolated restored folder here':'Create a readable backup folder here',
    properties:['openDirectory','createDirectory'],
  })
  const parent=target.filePaths[0]
  if(target.canceled||!parent)return null
  const destination=await copyDestination(parent,dir,await shared())
  if(source){
    if(!source.filePaths[0])return null
    return restoreRecords(source.filePaths[0],destination)
  }
  return lock(()=>backupRecords(dir,destination))
}

const escape=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
export async function printBrief(raw:unknown,load:(id:string)=>Promise<PlanView>){
  const args=z.strictObject({id:z.string().regex(PLAN_ID),includeText:z.boolean(),preview:z.unknown()}).parse(raw)
  const copy=handout(await load(args.id),args.includeText)
  if(!isDeepStrictEqual(copy,args.preview))throw new Error('Checklist changed. Refresh and review your handout again.')
  const tasks=copy.tasks.map(t=>'<p>'+(t.done?'☑ ':'☐ ')+escape(t.label)+'</p>').join('')
  const items=copy.supplies.map(s=>'<p>☐ '+escape(s)+'</p>').join('')
  const fallback=copy.unavailable?'Supply check unavailable.':'No outstanding listed items. Check for unlisted needs.'
  await printWithDialog('<!doctype html><meta charset="utf-8"><title>Offline checklist</title>'+
    '<style>body{font:15pt system-ui;margin:2em}p{break-inside:avoid;overflow-wrap:anywhere}</style>'+
    '<h1>Offline checklist</h1>'+escape(new Date().toLocaleString())+
    '<p>Summary only. Check the full plan for hazards, instructions and assignments.</p>'+
    '<h2>Tasks</h2>'+tasks+'<h2>Supplies to check</h2>'+(items||fallback))
  return null
}
