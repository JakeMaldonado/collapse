import { expect,it,vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createOnboarding } from '../src/main/onboarding'
import { createSettingsStore } from '../src/main/settings'
import { loadManifest } from '../src/shared/manifest'
import { printCovered } from '../src/shared/printMapGeometry'
import type { MapRegionStatus } from '../src/shared/types'
const bounds={west:-80,east:-78,north:44,south:43}
const region=(w:number,e:number):MapRegionStatus=>({id:'r',name:'Fixture',bbox:[w,43,e,44],maxzoom:14,overview:false,installed:true,bytes:null})
it('REQ-PRINTMAP-5 rejects centre-only and internal gaps, accepts adjacent detail',()=>{
  expect(printCovered(bounds,[region(-79.1,-78.9)])).toBe(false)
  expect(printCovered(bounds,[region(-80,-79.6),region(-79.5,-78)])).toBe(false)
  expect(printCovered(bounds,[region(-80,-79),region(-79,-78)])).toBe(true)
})
it('REQ-SETUP-2 unfinished jobs survive a restart and require a fresh confirmation',async()=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'field-ready-'))
  const fetchImpl=vi.fn<typeof fetch>().mockRejectedValue(Error('offline'))
  const options={dataDir,manifest:await loadManifest('content/manifest.yaml'),settings:createSettingsStore(path.join(dataDir,'settings.json')),
    chooseFolder:async()=>false,onInstalled:async()=>{},findClaude:async()=>'',fetchImpl}
  const first=createOnboarding(options)
  await first.run({action:'install',tier:null,regions:[],ai:true,confirmed:true})
  await vi.waitFor(()=>expect(first.busy()).toBe(false))
  fetchImpl.mockClear()
  const resumed=await createOnboarding(options).run({action:'status'})
  expect(resumed).toMatchObject({phase:'failed',plan:{ai:true}})
  expect(fetchImpl.mock.calls.every(([url])=>String(url).endsWith('/api/tags'))).toBe(true)
})
