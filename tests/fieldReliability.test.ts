import { it,expect } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createPlanStore,planFromInput } from '../src/main/plans'
import { usablePlan, inspectPlans, reviewDigest } from '../src/main/fieldRecords'
import { backupRecords, restoreRecords } from '../src/main/fieldBackup'
import { createPeopleStore } from '../src/main/people'
import { readRecords } from '../src/main/vaultRecords'

const temp = () => fs.mkdtemp(path.join(os.tmpdir(),'field-records-'))
const fixture = async () => {
  const dir=await temp()
  const plans=createPlanStore(path.join(dir,'plans'))
  const plan=await plans.save(planFromInput({title:'Drill',situation:{place:'Cabin'}, objectives:['Test'],phases:[{title:'Check',tasks:[{title:'Review'}]}]},'plan-drill',new Date(),()=>undefined))
  const people=await createPeopleStore(path.join(dir,'people.json')).apply([{op:'add',person:{name:'River'}}])
  return {dir,plans,plan,people}
}
it('REQ-FIELD-1 keeps a healthy plan visible beside failing inventory and damaged sibling',async()=>{
  const {plans,plan}=await fixture()
  await fs.writeFile(path.join(plans.directory,'plan-bad.json'),'{')
  const listing=await inspectPlans(plans)
  expect(listing.skipped).toBe(1)
  expect(listing.plans.map(p=>p.id)).toEqual([plan.id])
  const view=await usablePlan(plans,plan.id,async()=>{throw Error('bad inventory')})
  expect(view.plan.title).toBe('Drill')
  expect(view.supplyIssue).toMatch(/unavailable/i)
  expect(view.supplies).toEqual([])
  expect((await usablePlan(plans,plan.id,async()=>[])).supplyIssue).toBeUndefined()
})
it('REQ-FIELD-2 changes roster review when dependencies or identities change, not for progress',async()=>{
  const {plan,people}=await fixture()
  const stamp=reviewDigest(plan,people)
  expect(reviewDigest(plan,[{...people[0]!,needs:['Charger']}])).not.toBe(stamp)
  expect(reviewDigest(plan,[{...people[0]!,id:'other'}])).not.toBe(stamp)
  expect(reviewDigest({...plan,updatedAt:new Date(0).toISOString()},people)).toBe(stamp)
})
it('REQ-FIELD-6 backs up verified records to an isolated folder and rejects tampering',async()=>{
  const {dir}=await fixture()
  await fs.writeFile(path.join(dir,'settings.json'),'private setting')
  const target=await temp()
  const file=await backupRecords(dir,target)
  const restored=await restoreRecords(file.path,target)
  expect(await readRecords(restored.path)).toEqual(await readRecords(dir))
  expect(restored.count).toBe(2)
  await expect(fs.stat(path.join(restored.path,'settings.json'))).rejects.toThrow()
  const text=await fs.readFile(file.path,'utf8')
  expect(text).not.toContain('private setting')
  await fs.writeFile(file.path,text.replace('River','Alice'))
  await expect(restoreRecords(file.path,target)).rejects.toThrow()
})

import { peopleForModel, summarisePeople } from '../src/shared/people'
import { personInput } from '../src/shared/peopleSchema'
it('REQ-FIELD-1 excludes legacy child defaults from unrestricted capacity and separates same-name needs',()=>{
 const child={...personInput.parse({name:'Sky',age:7,needs:['Charger']}),id:'p',addedAt:'fixture'}
 const group=[child,{...child,id:'q'}]
 expect(peopleForModel(group)).not.toContain('able for any work')
 expect(summarisePeople(group).byCapacity.full).toBe(0)
 expect(summarisePeople(group).needs[0]?.who).toHaveLength(2)
})
it('REQ-FIELD-6 refuses a Git working directory even through a symlink',async()=>{
 const {dir}=await fixture()
 const dest=await temp()
 const repo=await temp()
 await fs.mkdir(path.join(repo,'.git'))
 const alias=path.join(dest,'alias')
 await fs.symlink(repo,alias)
 const saved=await backupRecords(dir,dest)
 await expect(backupRecords(dir,alias)).rejects.toThrow(/private folder/)
 await expect(restoreRecords(saved.path,repo)).rejects.toThrow(/private folder/)
})
import { createSourceRegistry } from '../src/main/agent/sources'
it('REQ-FIELD-4 keeps an earlier citation immutable when the snippet repeats across turns',()=>{
 const sources=createSourceRegistry()
 const source={book:'example',title:'Title',path:'page',bookTitle:'Example',topic:'general',passage:'first'}
 const ref=sources.add(source,'snippet')
 sources.beginTurn()
 sources.add(source,'snippet')
 const newRef=sources.add({...source,passage:'different text'},'article')
 expect(newRef).not.toBe(ref)
 expect(sources.get(ref)?.passage).toBe('first')
})
import { copyDestination } from '../src/main/fieldBackup'
it('REQ-FIELD-6 separates backups from the data and shared directories',async()=>{
 const root=await temp()
 const shared=await temp()
 const dest=await temp()
 await expect(copyDestination(shared,root,shared)).rejects.toThrow(/private/)
 await expect(copyDestination(root,root,null)).rejects.toThrow(/private/)
 expect(await copyDestination(dest,root,shared)).toBe(await fs.realpath(dest))
})

import {DeviceSync} from '../src/main/vault/service'
import {vi} from 'vitest'
import * as vault from '../relay/src/vault'
import type {Saved} from '../src/main/vault/storage'
it('REQ-FIELD-6 reports unsent changes, unreadable files and conflicts without network',async()=>{
 const {dir}=await fixture()
 const base=await readRecords(dir)
 const inspect=vi.spyOn(vault,'inspect').mockReturnValue({group:'demo',id:'self',members:[],owner:'self'})
 const connect=vi.fn()
 const state:Saved={profile:'fixture',session:{head:'fixture'} as vault.Session,base,endpoint:'https://example.invalid',paused:true,conflicts:[]}
 const make=(saved:Saved)=>new DeviceSync({data:dir,lock:work=>work(),storage:{read:async()=>saved,write:vi.fn(),archive:vi.fn(),forget:vi.fn()},connect,onChanged:vi.fn()})
 const local=make(state)
 const key=Object.keys(base).find(k=>k.startsWith('person/'))!
 const conflict=make({...state,conflicts:[{key,local:base[key]!,remote:null,token:'x'}]})
 try{
   expect((await local.delivery()).unsent).toBe(0)
   const file=path.join(dir,'people.json')
   const original=await fs.readFile(file,'utf8')
   await fs.writeFile(file,original.replace('River','New name'))
   expect((await local.delivery()).unsent).toBe(1)
   expect(await conflict.delivery()).toMatchObject({conflicts:1,unsent:0})
   await fs.writeFile(file,'{')
   expect((await local.delivery()).unsent).toBeNull()
   await fs.writeFile(file,original)
   expect((await local.delivery()).unsent).toBe(0)
   expect(connect).not.toHaveBeenCalled()
 }finally{local.stop();conflict.stop();inspect.mockRestore()}
})
