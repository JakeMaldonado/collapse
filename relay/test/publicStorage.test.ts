import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { localPublic } from '../src/publicLocal'
import { create, poll, pull } from '../src/vault'
import { hash } from '../src/protocol'

const setup = hash('unused')
const lifetime = 90 * 24 * 60 * 60_000
type Stats = { active: number, parts: number, reads: number, links: number, expires: number, now: number, scheduled: number }

async function fixture(t: TestContext) {
  const { send, server, close } = await localPublic(new URL('../src/publicFixture.ts', import.meta.url))
  t.after(close)
  const namespace = await server.getDurableObjectNamespace('PILOT')
  const object = namespace.get(namespace.idFromName('collapse-pilot-v1'))
  const state = async (action: string, group = '') => {
    const result = await object.fetch('http://localhost/' + action + '?group=' + group)
    return await result.json() as Stats
  }
  return { send, state }
}

test('REQ-VAULT-6 singleton atomically reserves only the final free group under contention', async t => {
  const { send, state } = await fixture(t)
  assert.equal((await state('seed')).active, 99)
  const results = await Promise.allSettled([create(send, setup, 'first'), create(send, setup, 'second')])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const failed = results.find(r => r.status === 'rejected')
  assert.equal(failed?.reason.status, 507)
  assert.equal((await state('stats')).active, 100)
  await state('expire', 'fixture1')
  const a = await create(send, setup, 'after expiry')
  assert.equal((await pull(send, a.session)).plaintext, 'after expiry')
  assert.equal((await state('stats')).active, 100)
})

test('REQ-VAULT-6 global registration throttle applies even when the IP budget is unused', async t => {
  const { send, state } = await fixture(t)
  assert.equal((await state('recent')).active, 12)
  await assert.rejects(create(send, setup, 'busy'), /429/)
  assert.equal((await state('stats')).active, 12)
})

test('REQ-VAULT-6 only fresh authenticated activity renews retention, lazy and alarm cleanup erase all rows', async t => {
  const { send, state } = await fixture(t)
  let original: unknown
  const { session } = await create((group, body) => { original = body; return send(group, body) }, setup, 'one')
  const { group } = session
  const first = await state('stats', group)
  assert.equal(first.scheduled, first.expires)
  assert.ok(Math.abs(first.expires - first.now - lifetime) < 10000)
  const other = await create(send, setup, 'two')
  const near = await state('near', group)
  await send(group, original)
  assert.equal((await state('stats', group)).expires, near.expires)
  let read: unknown
  await poll((id, body) => { read = body; return send(id, body) }, session)
  const renewed = await state('stats', group)
  assert.ok(Math.abs(renewed.expires - renewed.now - lifetime) < 10000)
  assert.ok(renewed.reads && renewed.parts && renewed.links)
  await assert.rejects(send(group, read), /403/)
  assert.equal((await state('stats', group)).expires, renewed.expires)
  await state('expire', group)
  await assert.rejects(pull(send, session), /403/)
  await assert.rejects(send(group, original), /403/)
  const retired = await state('stats', group)
  assert.deepEqual([retired.active, retired.parts, retired.links, retired.reads], [1, 0, 0, 0])
  assert.equal((await pull(send, other.session)).plaintext, 'two')
  await state('expire', other.session.group)
  const empty = await state('alarm', other.session.group)
  assert.deepEqual([empty.active, empty.parts, empty.links, empty.reads], [0, 0, 0, 0])
})
