import type { Person } from './people'
import type { PlanSummary, PlanView } from './plan'
export type ReviewPerson = Pick<Person,'name'|'id'|'needs'|'capacity'|'age'|'role'>
export interface Household {
  plans:PlanSummary[]
  skipped:number
  selected:string|null
  view:PlanView|null
  people:ReviewPerson[]|null
  review:'needed'|'changed'|'current'
  stamp:string|null
  warning:string|null
}
export type FieldAction = {action:'load'}|{action:'select', id:string}|{action:'review',id:string,stamp:string}
export type CopyResult = {path:string,count:number}
export type PowerSample = {at:number, level:number|null, state:string, source:string, thermal:string, cpu:number|null, memory:number|null, reserve:boolean}
export type Drafts = {note?:{title:string,body:string},route?:import('./routes').RouteDraft}
export type DraftRequest = {kind:'note'|'route',data?:Drafts[keyof Drafts]|null}
