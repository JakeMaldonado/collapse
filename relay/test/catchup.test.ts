import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localVault } from '../src/localVault'
import { admit, create, inspect, invite, join, poll, pull, push, recover, revoke, type Send } from '../src/vault'

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const { setup, send, close } = await localVault()
  t.after(close)
  const { session, recovery } = await create(send, setup, 'initial')
  const ticket = invite(session)
  const reply = join(ticket)
  const owner = await admit(send, session, ticket, reply.proof)
  const { session: guest } = await pull(send, reply.session)
  return { send, owner, guest, recovery, session }
}

test('REQ-VAULT-13 signed intermediate headers allow automatic catch-up and reject incomplete proofs', async t => {
  const { send, owner, guest, session } = await fixture(t)
  const second = await push(send, owner, 'one')
  const third = await push(send, second, 'two')
  await push(send, third, 'three')
  const fresh = await poll(send, guest)
  assert.equal(fresh?.transition, 'linked')
  assert.equal(fresh.plaintext, 'three')
  assert.equal((await pull(send, session)).transition, 'gap')
  const broken = (alter: (links: Record<string, unknown>[]) => unknown): Send => async (group, body) => {
    const reply = await send(group, body) as { links: Record<string, unknown>[] }
    return { ...reply, links: alter(reply.links) }
  }
  for (const adapter of [
    broken(links => links.slice(1)),
    broken(links => [links[1], links[0]]),
    broken(links => [{...links[0], payloadHash: guest.head}, links[1]]),
    broken(links => [{...links[0], signature: links[1]?.signature}, links[1]]),
  ]) assert.equal((await pull(adapter, guest)).transition, 'gap')
})

function race(send: Send, change: () => Promise<unknown>): Send {
  let raced = false
  return async (group, body, setup) => {
    if (!raced && body && typeof body === 'object' && 'meta' in body) {
      raced = true
      await change()
    }
    return send(group, body, setup)
  }
}

test('REQ-VAULT-14 revocation validates targets offline and preserves concurrent member writes', async t => {
  const { send, owner, guest } = await fixture(t)
  let calls = 0
  const unavailable: Send = async () => { calls++; throw new Error('offline') }
  await assert.rejects(revoke(unavailable, owner, inspect(owner).id))
  await assert.rejects(revoke(unavailable, owner, 'unknown'))
  assert.equal(calls, 0)
  const a = await push(send, guest, 'first')
  const b = await push(send, a, 'second')
  const revokeRace = race(send, () => push(send, b, 'third'))
  const removed = await revoke(revokeRace, owner, inspect(guest).id)
  assert.equal((await pull(send, removed)).plaintext, 'third')
  await assert.rejects(pull(send, b), /403/)
})

test('REQ-VAULT-15 recovery retries a verified stale CAS without retrying an ambiguous failure', async t => {
  const { send, guest, recovery } = await fixture(t)
  const concurrent = race(send, () => push(send, guest, 'changed'))
  const result = await recover(concurrent, recovery)
  assert.equal((await pull(send, result)).plaintext, 'changed')
  let attempts = 0
  const lost: Send = async (group, body) => {
    const response = await send(group, body)
    if (body && typeof body === 'object' && 'meta' in body) {
      attempts++
      throw new Error('lost')
    }
    return response
  }
  await assert.rejects(recover(lost, recovery), /lost/)
  assert.equal(attempts, 1)
})

test('REQ-VAULT-16 proof retention is bounded even with a maximum-size snapshot', async t => {
  const { LINK_WINDOW } = await import('../src/vaultLinks')
  const { MAX_DATA, MAX_WIRE } = await import('../src/vaultProtocol')
  const { setup, send, close } = await localVault(LINK_WINDOW + 10)
  t.after(close)
  const { session } = await create(send, setup, 'initial')
  let current = session
  for (let i = 1; i < LINK_WINDOW; i++) current = await push(send, current, 'edit ' + i)
  const full = await push(send, current, 'a'.repeat(MAX_DATA))
  const measured: Send = async (group, body) => {
    const data = await send(group, body)
    assert(Buffer.byteLength(JSON.stringify(data)) < MAX_WIRE)
    return data
  }
  assert.equal((await pull(measured, session)).transition, 'linked')
  await push(send, full, 'one more')
  assert.equal((await pull(send, session)).transition, 'gap')
})
