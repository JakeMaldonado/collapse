import { describe, expect, it } from 'vitest'
import { reconcile, decodeSnapshot, encodeSnapshot } from '../src/main/vault/merge'
import { endpoint } from '../src/main/vault/network'
import { commandSchema } from '../src/shared/vault'

describe('REQ-VAULT-1 reconcile offline records', () => {
  it('transmits additions, local deletion and remote edits independently', () => {
    const result = reconcile({ a: 'A', b: 'B' }, { b: 'B', c: 'C' }, { a: 'A', b: 'new', d: 'D' })
    expect(result).toEqual({ local: { b: 'new', c: 'C', d: 'D' }, remote: { b: 'new', c: 'C', d: 'D' }, conflicts: [] })
  })
  it('retains both sides of an edit against a deletion through restart', () => {
    const merged = reconcile({ a: 'A' }, { a: 'edit' }, {})
    expect(merged.local).toEqual({ a: 'edit' })
    expect(merged.remote).toEqual({})
    expect(merged.conflicts[0]).toMatchObject({ key: 'a', local: 'edit', remote: null })
    const next = reconcile({}, merged.local, {}, merged.conflicts)
    expect(next).toEqual(merged)
    const decision = { key: 'a', token: merged.conflicts[0]!.token, choice: 'local' as const }
    expect(reconcile({}, merged.local, {}, next.conflicts, decision).remote).toEqual({ a: 'edit' })
    expect(() => reconcile({}, { a: 'changed' }, {}, next.conflicts, decision)).toThrow()
  })
  it('protects a fresh join with pre-existing local data', () => {
    expect(reconcile({}, { a: 'left' }, { a: 'right' }).conflicts).toHaveLength(1)
    expect(reconcile({ a: 'x' }, { a: 'y' }, { a: 'y' }).conflicts).toEqual([])
  })
  it('round trips bounded data and rejects malformed envelopes', () => {
    expect(decodeSnapshot(encodeSnapshot({ x: '🌲' }))).toEqual({ x: '🌲' })
    expect(() => decodeSnapshot('broken')).toThrow()
  })
  it('checks consent and a bare secure relay origin', () => {
    for (const url of [
      'http://example.com',
      'https://localhost',
      'https://127.0.0.1',
      'https://abc@foo.example',
      'https://foo.example/q',
      'https://foo.example?x',
    ])
      expect(() => endpoint(url)).toThrow()
    expect(endpoint('https://sync.example.com/')).toBe('https://sync.example.com')
    expect(commandSchema.safeParse({ action: 'join', invite: 'x', endpoint: 'https://sync.example.com' }).success).toBe(false)
  })
})

it('REQ-VAULT-5 does not erase disputed copies on the following pass', () => {
  const base = { 'note/a': 'original' }
  const first = reconcile(base, base, {})
  expect(first.local).toEqual(base)
  const next = reconcile({}, first.local, {}, first.conflicts)
  expect(next.local).toEqual(base)
  expect(next.remote).toEqual({})
  const accepted = reconcile({}, first.local, {}, first.conflicts, { ...first.conflicts[0]!, choice: 'remote' })
  expect(accepted.local).toEqual({})
})
