import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { createNoteStore } from '../src/main/notes'
import { readRecords, applyRecords } from '../src/main/vaultRecords'
import { createProposalBook } from '../src/main/proposals'
import { editGuard, targets, screensFor } from '../src/main/editGuard'

it('REQ-VAULT-1 keeps a remote note when a mounted editor tries to save or delete stale text', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'collapse-guard-'))
  try {
    const store = createNoteStore(path.join(root, 'notes'))
    const guard = editGuard()
    const draft = await store.save({title:'Supplies', body:'A'})
    guard.beginView()
    const before = await readRecords(root)
    const key = 'note/' + draft.id
    const after = { [key]:JSON.stringify({id:draft.id, markdown:'# Supplies\n\nB\n'}) }
    await applyRecords(root, before, after)
    guard.changed([key])
    const stale = guard.check([key])
    const save = async () => { stale(); return store.save({title:draft.title,body:'A1'},draft.id) }
    const remove = async () => { stale(); await store.remove(draft.id) }
    await expect(save()).rejects.toThrow(/reload/i)
    await expect(remove()).rejects.toThrow(/reload/i)
    expect((await store.list())[0]?.body).toBe('B')
    guard.beginView()
    expect(() => guard.check([key])()).not.toThrow()
    expect(stale).toThrow(/reload/i)
  } finally {
    await fs.rm(root,{recursive:true,force:true})
  }
})

it('REQ-VAULT-1 checks queued writes inside the lock and allows unrelated edits', () => {
  const guard = editGuard()
  guard.beginView()
  const queued = guard.check(['route/one'])
  guard.changed(['route/one','object/x'])
  expect(queued).toThrow(/reload/i)
  expect(guard.check(['route/two'])).not.toThrow()
  expect(guard.check(targets('inventory',[{op:'take_component',objectId:'x'}]))).toThrow()
  expect(guard.check(targets('inventory',[{op:'remove_object',id:'x'}]))).toThrow()
  expect(screensFor(['person/x','pin/one','route/two','plan/p','item/x','object/y','note/n']).sort())
    .toEqual(['map','notes','people','plans','supplies'])
})

it('REQ-VAULT-1 rejects stale model proposals even across a screen refresh and in-flight model call', async () => {
  const guard = editGuard()
  const applied = vi.fn()
  const proposals = createProposalBook(async (kind, changes, at) => {
    guard.check(targets(kind,changes),at)()
    applied()
  }, guard.proposalVersion)
  const proposal = await guard.withModel(async () => {
    guard.changed(['person/p'])
    return proposals.create('people','Rename',[{label:'Edit',detail:'new',payload:{op:'update',id:'p'}}])
  })
  guard.beginView()
  await expect(proposals.resolve(proposal.id,true)).rejects.toThrow(/suggestion/i)
  expect(applied).not.toHaveBeenCalled()
  const next = proposals.create('people','Rename',[{label:'Edit',detail:'new',payload:{op:'update',id:'p'}}])
  await proposals.resolve(next.id,true)
  expect(applied).toHaveBeenCalledOnce()
})
