import { expect, it } from 'vitest'
import { mkdtemp, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { localDraft } from '../src/main/localDrafts'
import { readRecords } from '../src/main/vaultRecords'

it('REQ-VAULT-1 disk drafts remain outside the synced record set after reopening the folder', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'field-drafts-'))
  const note = { title: 'Contact', body: 'Review' }
  const route = { id: null, name: 'Trail', note: '', waypoints: [{ lat: 41, lon: -75 }] }
  await localDraft(dir, { kind: 'note', data: note })
  await localDraft(dir, { kind: 'route', data: route })
  expect(await readRecords(dir)).toEqual({})
  expect(await localDraft(dir, {kind:'note'})).toEqual({note})
  expect(await localDraft(dir, {kind:'route'})).toEqual({route})
  await localDraft(dir,{kind:'note',data:null})
  expect(await localDraft(dir,{kind:'note'})).toEqual({})
  expect(await localDraft(dir,{kind:'route'})).toEqual({route})
  expect(await readFile(path.join(dir, 'draft-note-local.json'),'utf8')).toBe('null')
})
it('REQ-ROUTE-2 invalid coordinates and paths cannot replace a valid local draft',async()=>{
  const dir = await mkdtemp(path.join(os.tmpdir(), 'field-drafts-'))
  const route = { id: null, name: 'Trail', note: '', waypoints: [{ lat: 41, lon: -75 }] }
  await localDraft(dir,{kind:'route',data:route})
  await expect(localDraft(dir,{kind:'route',data:{...route, waypoints:[{lat:200,lon:500}]}})).rejects.toThrow()
  await expect(localDraft(dir,{kind:'../route',data:null})).rejects.toThrow()
  expect(await localDraft(dir,{kind:'route'})).toEqual({route})
})
