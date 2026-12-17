import assert from 'node:assert/strict'
import { test } from 'node:test'
import { localPublic } from '../src/publicLocal'
import { create, pull, push } from '../src/vault'
import { hash } from '../src/protocol'

const fixture = new URL('../src/publicFixture.ts', import.meta.url)
const legacy = 'collapse-pilot-v1'

test('REQ-VAULT-6 a full legacy database still allows new isolated groups', async t => {
  const { server, send, close } = await localPublic(fixture)
  t.after(close)
  const ns = await server.getDurableObjectNamespace('PILOT')
  const old = ns.get(ns.idFromName(legacy))
  await old.fetch('https://fixture/seed')
  const a = await create(send, undefined, 'alpha')
  const b = await create(send, undefined, 'beta')
  assert.equal((await pull(send, a.session)).plaintext, 'alpha')
  assert.equal((await pull(send, b.session)).plaintext, 'beta')
  const result = await old.fetch('https://fixture/stats')
  assert.equal((await result.json() as { active: number }).active, 99)
})

test('REQ-VAULT-6 internal admission requests are unreachable from the Internet', async t => {
  const { server, close } = await localPublic()
  t.after(close)
  const group = hash('fixture')
  for (const method of ['PUT', 'GET', 'DELETE']) {
    assert.equal((await server.dispatchFetch('https://fixture/' + group, { method })).status, 403)
  }
})

test('REQ-VAULT-6 older groups stay writable in place and can never re-register in a new shard', async t => {
  const { server, send, close } = await localPublic(fixture)
  t.after(close)
  const ns = await server.getDurableObjectNamespace('PILOT')
  const old = ns.get(ns.idFromName(legacy))
  let first: unknown
  const { session } = await create(async (group, body) => {
    first = body
    const response = await old.fetch('https://fixture/legacy?group=' + group, {
      method: 'POST', body: JSON.stringify(body),
    })
    return response.json()
  }, undefined, 'legacy')
  assert.deepEqual(await send(session.group, first), { accepted: session.head })
  assert.equal((await pull(send, session)).plaintext, 'legacy')
  const updated = await push(send, session, 'updated')
  assert.equal((await pull(send, updated)).plaintext, 'updated')
  await assert.rejects(send(session.group, first), /403/)
  await old.fetch('https://fixture/expire?group=' + session.group)
  await assert.rejects(pull(send, updated), /403/)
  await assert.rejects(send(session.group, first), /403/)
})

test('REQ-VAULT-6 the global burst budget is shared across shards and retries are idempotent', async t => {
  const { admissionUrl, shardName } = await import('../src/publicRouting')
  const { server, close } = await localPublic()
  t.after(close)
  const ns = await server.getDurableObjectNamespace('PILOT')
  const gate = ns.get(ns.idFromName(legacy))
  const groups = Array.from({ length: 13 }, (_, i) => hash(['fixture', i]))
  assert.ok(new Set(groups.map(shardName)).size > 1)
  const admit = async (group: string) => {
    const url = admissionUrl(group, hash(['head', group]))
    return (await gate.fetch(url, { method: 'PUT' })).status
  }
  const results = await Promise.all(groups.map(admit))
  assert.equal(results.filter(code => code === 204).length, 12)
  assert.equal(results.filter(code => code === 429).length, 1)
  assert.equal(await admit(groups[results.indexOf(204)]!), 204)
  assert.equal(await admit(groups[results.indexOf(429)]!), 429)
  const internal = new URL(admissionUrl(groups[0]!, hash('test')))
  assert.equal((await server.dispatchFetch(internal.href, { method: 'PUT' })).status, 403)
})
