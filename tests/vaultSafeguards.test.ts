import { it, expect } from 'vitest'
import { reconcile } from '../src/main/vault/merge'
import { remember, restore } from '../src/main/vault/history'

it('REQ-VAULT-5 quarantines removing a whole category and bulk deletions', () => {
  const before = { 'note/a': 'x', 'note/b': 'y', 'item/c': 'keep' }
  const result = reconcile(before, before, { 'item/c': 'keep' })
  expect(result.local).toEqual(before)
  expect(result.conflicts).toHaveLength(2)
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['note/' + i, 'old']))
  expect(reconcile(many, many, { 'note/0': 'old' }).conflicts).toHaveLength(11)
})
it('REQ-VAULT-5 skipped history leaves local edits and deletes pending review', () => {
  const before = { 'note/a': 'x', 'note/b': 'y' }
  const result = reconcile(before, before, { 'note/b': 'changed' }, [], undefined, true)
  expect(result.local).toEqual(before)
  expect(result.conflicts).toHaveLength(2)
})
it('REQ-VAULT-5 preserves replaced and removed records and rejects stale restores', () => {
  const before = { x: 'old', y: 'gone' }
  const after = { x: 'new' }
  const history = remember([], before, after)
  const id = history.find((row) => row.key === 'x')!.id
  expect(restore(history, after, id)).toEqual({ x: 'old' })
  expect(() => restore(history, { x: 'another' }, id)).toThrow()
  expect(restore(history, after, history.find((row) => row.key === 'y')!.id)).toEqual({ ...after, y: 'gone' })
})

it('REQ-VAULT-5 holds new records from an unlinked gap for review', () => {
  const result = reconcile({}, {}, { 'note/new': 'foreign' }, [], undefined, true)
  expect(result.local).toEqual({})
  expect(result.conflicts[0]).toMatchObject({ key: 'note/new', local: null, remote: 'foreign' })
  const restart = reconcile(result.remote, result.local, result.remote, result.conflicts)
  expect(restart).toEqual(result)
})
