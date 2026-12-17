import { test } from 'node:test'
import assert from 'node:assert/strict'
import { snapshot } from '../src/vaultProtocol'
import { vaultHeaders } from '../src/vaultHeaders'
import { testWork, localPublic } from '../src/publicLocal'
import { admit, create, inspect, invite, join, poll, pull, push, revoke } from '../src/vault'
import { hash } from '../src/protocol'

// A synthetic token exercises rejection of private Worker credentials.
const setup = hash('unused')

test('REQ-VAULT-2 hosted groups register independently and enforce membership', async t => {
  const { send, close, server } = await localPublic()
  t.after(close)
  const health = await server.dispatchFetch('http://localhost/health')
  assert.deepEqual(await health.json(), { service: 'collapse-sync', version: 1 })
  const a = await create(send, undefined, 'first')
  const b = await create(send, undefined, 'second')
  const ticket = invite(a.session)
  const reply = join(ticket)
  const owner = await admit(send, a.session, ticket, reply.proof)
  const { session: guest } = await pull(send, reply.session)
  const later = await push(send, owner, 'third')
  const latest = await push(send, later, 'fourth')
  const update = await poll(send, guest)
  assert.equal(update?.transition, 'linked')
  assert.equal(update.plaintext, 'fourth')
  await revoke(send, latest, inspect(guest).id)
  await assert.rejects(pull(send, guest), /403/)
  assert.equal((await pull(send, b.session)).plaintext, 'second')
  await assert.rejects(pull((_, body) => send(b.session.group, body), owner), /403/)
})

test('REQ-VAULT-2 creation needs both fresh group-bound work and a valid signed owner packet', async t => {
  const { send, close, server } = await localPublic()
  t.after(close)
  await create(async (group, body) => {
    const packet = snapshot.parse(body)
    const post = async (headers: Record<string, string>, value = packet) => {
      const response = await server.dispatchFetch('http://localhost/' + group, {
        method: 'POST', headers: { ...vaultHeaders(value), ...headers }, body: JSON.stringify(value),
      })
      return response.status
    }
    assert.equal(await post({}), 403)
    assert.equal(await post({ Authorization: 'Bearer ' + setup }), 403)
    const stamp = testWork(group)
    const stale = testWork(group, Math.floor(Date.now() / 60_000) - 10)
    assert.equal(await post({ 'X-Collapse-Work': stale }), 403)
    const altered = { ...packet, payload: { ...packet.payload, ciphertext: 'A'.repeat(32) } }
    assert.equal(await post({ 'X-Collapse-Work': stamp }, altered), 403)
    assert.equal(await post({}), 403)
    return send(group, packet)
  }, setup, 'valid')
})

test('REQ-VAULT-2 malformed stamps exhaust the per-source creation budget without authenticating', async t => {
  const { close, server } = await localPublic()
  t.after(close)
  const request = async () => {
    const response = await server.dispatchFetch('http://localhost/' + setup, {
      method: 'POST', body: '{}', headers: {
        'X-Vault-Sender': setup, 'X-Vault-Kind': 'write', 'X-Collapse-Work': 'invalid',
      },
    })
    return response.status
  }
  const results = await Promise.all(Array.from({ length: 10 }, request))
  assert.ok(results.every(status => status === 403 || status === 429))
  assert.ok(results.includes(429))
})
