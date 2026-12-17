import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localVault } from '../src/localVault'
import {
  admit, checkProof, create, inspect, invite, join, poll, pull, push, recover, revoke,
  validateSession, type Send, type Session,
} from '../src/vault'
import { MAX_DATA } from '../src/vaultProtocol'

const flip = (text: string) => (text[0] === 'A' ? 'B' : 'A') + text.slice(1)
const sample = 'Synthetic kit, sector 25'

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const worker = await localVault()
  t.after(worker.close)
  return worker
}

async function pair(send: Send, session: Session) {
  const inviteText = invite(session)
  const response = join(inviteText)
  assert.equal(checkProof(session, inviteText, response.proof), response.fingerprint)
  const owner = await admit(send, session, inviteText, response.proof)
  const guest = await pull(send, response.session)
  return { owner, guest: guest.session, inviteText, response }
}

test('REQ-VAULT-1 creation requires setup, pairing requires a fresh ticket and a signed proof', async t => {
  const { setup, send } = await fixture(t)
  await assert.rejects(create(send, flip(setup), sample), /403/)
  const { session } = await create(send, setup, sample)
  await assert.rejects(create(send, setup, sample), /403/)
  const ticket = invite(session)
  assert.throws(() => join(JSON.stringify({ ...JSON.parse(ticket), expiresAt: 1 })), /Expired/)
  const response = join(ticket)
  await assert.rejects(pull(send, response.session), /403/)
  const forged = JSON.parse(response.proof)
  assert.throws(() => checkProof(session, ticket, JSON.stringify({ ...forged, signature: flip(forged.signature) })))
  assert.throws(() => checkProof(session, invite(session), response.proof), /Wrong invitation/)
  const first = await admit(send, session, ticket, response.proof)
  await assert.rejects(admit(send, session, ticket, response.proof), /Stale/)
  await assert.rejects(admit(send, first, ticket, response.proof), /Stale/)
  const guest = await pull(send, response.session)
  assert.equal(guest.plaintext, sample)
  assert.throws(() => invite(guest.session), /Owner/)
  assert.deepEqual(validateSession(JSON.parse(JSON.stringify(guest.session))), guest.session)
})

test('REQ-VAULT-2 latest-only snapshots exceed 32 edits, allow offline catchup and keep revocation possible', async t => {
  const { setup, send } = await fixture(t)
  const { session } = await create(send, setup, sample)
  const { owner, guest } = await pair(send, session)
  let writer = owner
  for (let i = 1; i <= 34; i++) writer = await push(send, writer, 'update ' + i)
  const current = await pull(send, guest)
  assert.equal(current.plaintext, 'update 34')
  const revoked = await revoke(send, writer, inspect(guest).id)
  assert.equal((await pull(send, revoked)).plaintext, current.plaintext)
  await assert.rejects(pull(send, guest), /403/)
  await assert.rejects(push(send, current.session, 'stale'), /403/)
  assert.deepEqual(inspect(revoked).members, [inspect(writer).id])
})

test('REQ-VAULT-3 reject altered snapshots, read replay, stale writes and rollback', async t => {
  const { setup, send } = await fixture(t)
  const { session } = await create(send, setup, sample)
  const recorded: unknown[] = []
  const spy: Send = async (group, body) => {
    assert(!JSON.stringify(body).includes(sample))
    const result = await send(group, body)
    recorded.push(result)
    return result
  }
  const once: Send = async (group, body) => {
    const result = await spy(group, body)
    await assert.rejects(send(group, body), /403/)
    return result
  }
  await pull(once, session)
  const first = recorded[0] as Record<string, unknown>
  assert(!JSON.stringify(first).includes(sample))
  const payload = first.payload as { ciphertext: string }
  const tampered = { ...first, payload: { ...payload, ciphertext: flip(payload.ciphertext) } }
  await assert.rejects(pull(async () => tampered, session), /signature/)
  const next = await push(spy, session, sample + ' changed')
  await assert.rejects(push(send, session, 'stale'), /403/)
  await assert.rejects(pull(async () => first, next), /rollback/)
  await assert.rejects(push(send, next, 'x'.repeat(MAX_DATA + 1)), /too large/)
})

test('REQ-VAULT-4 recovery replaces every device and preserves a multi-part snapshot', async t => {
  const { setup, send } = await fixture(t)
  const data = sample.repeat(12_000)
  const { session, recovery } = await create(send, setup, data)
  const { owner, guest } = await pair(send, session)
  await assert.rejects(recover(send, flip(recovery)), /403/)
  const replacement = await recover(send, recovery)
  assert.equal((await pull(send, replacement)).plaintext, data)
  assert.deepEqual(inspect(replacement).members, [inspect(replacement).id])
  await assert.rejects(pull(send, owner), /403/)
  await assert.rejects(pull(send, guest), /403/)
})

test('REQ-VAULT-5 a lost setup acknowledgement can be recovered without sending the recovery seed', async t => {
  const { setup, send } = await fixture(t)
  const { base64urlnopad } = await import('@scure/base')
  const backup = base64urlnopad.encode(crypto.getRandomValues(new Uint8Array(32)))
  const lose: Send = async (group, body, token) => {
    assert(!JSON.stringify([group, body, token]).includes(backup))
    await send(group, body, token)
    throw new Error('Acknowledgement lost')
  }
  await assert.rejects(create(lose, setup, sample, backup), /lost/)
  const restored = await recover(send, backup)
  assert.equal((await pull(send, restored)).plaintext, sample)
  await assert.rejects(push(lose, restored, 'updated kit'), /lost/)
  assert.equal((await pull(send, restored)).plaintext, 'updated kit')
})

test('REQ-VAULT-6 conditional reads bind the local checkpoint, reject wrong heads, and verify updates', async t => {
  const { setup, send } = await fixture(t)
  const { session } = await create(send, setup, sample)
  assert.equal(await poll(send, session), null)
  await assert.rejects(poll(async () => ({ unchanged: flip(session.head) }), session), /Wrong checkpoint/)
  const next = await push(send, session, 'revised kit')
  const update = await poll(send, session)
  assert.deepEqual(update?.session, next)
  assert.equal(update?.plaintext, 'revised kit')
  assert.equal(await poll(send, next), null)
})

test('REQ-VAULT-7 malicious relay cannot reinstate an older grant using a higher signed sequence', async t => {
  const { setup, send } = await fixture(t)
  const { session } = await create(send, setup, sample)
  const { owner, guest } = await pair(send, session)
  const revoked = await revoke(send, owner, inspect(guest).id)
  const { headOf } = await import('../src/vaultProtocol')
  const { snapshot } = await import('../src/vaultProtocol')
  const fork: unknown[] = []
  const forkSend: Send = async (_group, body) => {
    fork.push(body)
    return { accepted: headOf(snapshot.parse(body)) }
  }
  const stale = await push(forkSend, guest, 'old fork')
  await push(forkSend, stale, 'newer fork')
  await assert.rejects(pull(async () => fork[1], revoked), /predecessor|rollback/)
  await assert.rejects(send(revoked.group, fork[1]), /403/)
})
