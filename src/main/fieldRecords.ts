import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { Household } from '../shared/field'
import type { Person } from '../shared/people'
import type { Plan, PlanView } from '../shared/plan'
import type { InventoryItem } from '../shared/inventory'
import { PLAN_ID } from '../shared/planSchema'
import { checkpoint } from './vault/durable'
import type { PlanStore } from './plans'
import { summarise } from '../shared/plan'
import { planSupplies } from './plans'

const identifier=z.string().regex(PLAN_ID)
const signature=z.string().regex(/^[0-9a-f]{64}$/)
const preferences=z.strictObject({selected:identifier.nullable(),reviewed:z.record(identifier,signature)})
const command=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('load')}),
  z.strictObject({action:z.literal('select'),id:identifier}),
  z.strictObject({action:z.literal('review'),id:identifier,stamp:signature}),
])
type Stock = ()=>Promise<InventoryItem[]>
export async function inspectPlans(store:PlanStore) {
  const names=await fs.readdir(store.directory).catch((error:NodeJS.ErrnoException)=>{
    if(error.code==='ENOENT')return []
    throw new Error('Plans folder unavailable. Check the data folder and its permissions.')
  })
  const files=names.filter(name=>name.endsWith('.json'))
  const results=await Promise.allSettled(files.map(async name=>summarise(await store.get(name.slice(0,-5)))))
  const plans=results.flatMap(result=>result.status==='fulfilled'?[result.value]:[]).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))
  return {plans, skipped:files.length-plans.length}
}
export async function strictPlans(store:PlanStore) {
  const listing=await inspectPlans(store)
  if(listing.skipped)throw new Error('Some plans are unreadable.')
  return listing.plans
}
export async function usablePlan(store:PlanStore,id:unknown,stock:Stock):Promise<PlanView>{
  const plan=await store.get(id)
  try {
    return {plan,supplies:planSupplies(plan,await stock(),new Date())}
  } catch {
    return {plan,supplies:[],supplyIssue:'Supply check unavailable. Your plan is intact. Check Supplies and your data folder.'}
  }
}
export function reviewDigest(plan:Plan,people:Person[]){
  const assignments=plan.phases.flatMap(p=>p.tasks.map(t=>[t.id,t.title,t.who]))
  return createHash('sha256').update(JSON.stringify([plan.id,plan.situation,assignments,people])).digest('hex')
}

type Sources={dir:string,plans:PlanStore,people:()=>Promise<Person[]>,stock:Stock}
async function readPrefs(file:string) {
  try { return preferences.parse(JSON.parse(await fs.readFile(file,'utf8'))) }
  catch(error){
    if((error as NodeJS.ErrnoException).code==='ENOENT')return preferences.parse({selected:null,reviewed:{}})
    throw new Error('Saved plan selection unavailable. Open Plans to access individual plans.')
  }
}

export async function household({dir,plans,people,stock}:Sources,raw:unknown):Promise<Household>{
  const request=command.parse(raw)
  const file=path.join(dir,'today-local.json')
  const prefs=await readPrefs(file)
  const listing=await inspectPlans(plans)
  const selected=request.action==='select'?request.id:prefs.selected
  const id=selected??listing.plans[0]?.id
  const roster=await people().catch(()=>null)
  const view=id&&listing.plans.some(p=>p.id===id)?await usablePlan(plans,id,stock):null
  const stamp=view&&roster?reviewDigest(view.plan,roster):null
  const before=id?prefs.reviewed[id]:undefined
  const warning=id&&!view?'Selected plan unavailable. Open Plans or select a different plan.':null
  if(request.action==='select'&&!view)throw new Error('This plan is no longer available.')
  if(request.action==='review'&&(id!==request.id||!stamp||stamp!==request.stamp))
    throw new Error('The plan or group changed. Reload before confirming.')
  const reviewed=request.action==='review'?{...prefs.reviewed,[request.id]:request.stamp}:prefs.reviewed
  if(request.action!=='load')await checkpoint(file,JSON.stringify({selected:id,reviewed}))
  if(request.action==='load'&&!selected&&view){
    try {await checkpoint(file,JSON.stringify({selected:id,reviewed}))}
    catch {return { ...listing,view,selected:id??null,stamp,review:'needed',people:roster?.map(({id,name,age,role,needs,capacity})=>({id,name,age,role,needs,capacity}))??null,
      warning:'Could not remember this selection. The plan is still available.' }}
  }
  return {...listing,view,warning,selected:id??null,stamp,
    review:request.action==='review'||(stamp&&before===stamp)?'current':before?'changed':'needed',
    people:roster?.map(({id,name,age,role,needs,capacity})=>({id,name,age,role,needs,capacity}))??null}
}
