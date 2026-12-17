import { test } from 'node:test'
import assert from 'node:assert/strict'
import { basePlan } from '../../tests/syncFixtures'
import { planToFile } from '../../src/shared/planFile'
import { bootstrap, preview, publish, receive } from '../src/companion'
import { confirm, invite, join, read, recover, revoke } from '../src/companion'
import { device } from '../src/keys'
import { hash, type Packet } from '../src/protocol'
import { localRelay } from '../src/local'
import { deliver } from '../src/delivery'

const fixture = planToFile({ ...basePlan(), shared: true })

test('REQ-RELAY-1 only explicitly shared plans can cross the boundary and title stays secret', () => {
  const { owner, initial, anchor } = bootstrap()
  assert.throws(() => preview(planToFile(basePlan())), /shared/)
  const state = receive(owner, [initial], anchor)
  const view = preview(fixture)
  const packet = publish(owner, state, fixture, view.fingerprint)
  assert.ok(fixture.includes('Cabin week'))
  assert.ok(!JSON.stringify(packet).includes('Cabin week'))
})


const flip = (value: string) => (value.startsWith('A') ? 'B' : 'A') + value.slice(1)
const signFixture = (who: ReturnType<typeof device>, body: Packet['body']) =>
  ({ body, signature: who.sign(body) })

function groupFixture() {
  const group = bootstrap()
  const start = receive(group.owner, [group.initial], group.anchor)
  return { ...group, start, guest: device() }
}

async function pair() {
  const group = groupFixture()
  const { owner, guest, initial, start } = group
  const { scan } = await invite(owner, start)
  const reply = join(guest, scan)
  const admit = confirm(owner, start, scan, reply, reply.fingerprint)
  const paired = receive(guest, [initial, admit], start)
  return { ...group, paired, admit }
}

test('REQ-RELAY-2 QR requires a fresh owner confirmation and independently verified peer fingerprint', async () => {
  const { owner, start, guest, initial } = groupFixture()
  const { qr, scan } = await invite(owner, start)
  assert.ok(qr.length > scan.length)
  const reply = join(guest, scan)
  const forged = join(device(), scan)
  assert.throws(() => confirm(owner, start, scan, forged, reply.fingerprint), /Fingerprint/)
  assert.throws(() => confirm(owner, start, scan, { ...reply, signature: flip(reply.signature) }, reply.fingerprint), /signature/)
  const expired = JSON.stringify({ ...JSON.parse(scan), expiresAt: Date.now() - 1 })
  assert.throws(() => join(guest, expired), /Expired/)
  const admit = confirm(owner, start, scan, reply, reply.fingerprint)
  const paired = receive(owner, [initial, admit], start)
  assert.throws(() => confirm(owner, paired, scan, forged, forged.fingerprint), /Stale/)
  assert.throws(() => revoke(guest, paired, owner.id), /Owner/)
  await assert.rejects(invite(guest, paired), /owner/)
})

test('REQ-RELAY-3 reject a forged signature, reordered history, rollback and authenticated but corrupted ciphertext', async () => {
  const { owner, start, initial, admit, paired, guest } = await pair()
  const packet = publish(owner, paired, fixture, preview(fixture).fingerprint)
  const versions = [initial, admit, packet]
  const current = receive(guest, versions, paired)
  assert.deepEqual(current.versions, [fixture])
  assert.throws(() => receive(guest, [initial, admit], current), /Rollback/)
  assert.throws(() => receive(guest, [initial, packet, admit], start), /reordered/)
  assert.throws(() => receive(guest, [...versions, packet], current), /reordered/)
  assert.throws(() => receive(guest, versions), /checkpoint/)
  assert.throws(() => receive(device(), versions, start), /Revoked/)
  assert.throws(() => receive(guest, [initial, admit, { ...packet, signature: flip(packet.signature) }], paired), /signature/)
  const op = packet.body.op
  assert.equal(op.action, 'publish')
  const bad = signFixture(owner, { ...packet.body, op: { ...op, ciphertext: flip(op.ciphertext) } })
  assert.throws(() => receive(guest, [initial, admit, bad], paired), /tag/i)
})

test('REQ-RELAY-4 recovery decrypts history and replaces every active key without transmitting the recovery code', async () => {
  const { owner, group, guest, recoveryCode, paired, initial, admit } = await pair()
  const previous = publish(guest, paired, fixture, preview(fixture).fingerprint)
  const root = device(recoveryCode)
  const history = [initial, admit, previous]
  assert.equal(root.id, group)
  const restored = receive(root, history)
  assert.deepEqual(restored.versions, [fixture])
  const replacement = device()
  const reset = recover(root, restored, replacement)
  assert.ok(!JSON.stringify([...history, reset]).includes(recoveryCode))
  const state = receive(replacement, [...history, reset], restored)
  assert.equal(state.members.length, 1)
  assert.equal(hash(state.owner), replacement.id)
  assert.throws(() => recover(device(), restored, replacement), /revoked/)
  assert.throws(() => publish(owner, state, fixture, preview(fixture).fingerprint), /revoked/)
  assert.throws(() => publish(guest, state, fixture, preview(fixture).fingerprint), /revoked/)
  assert.throws(() => device(''))
})

test('REQ-RELAY-5 client can prepare an edit without a relay, but a changed preview or unrelated file cannot be sent', () => {
  const { start, owner } = groupFixture()
  const expected = preview(fixture).fingerprint
  assert.throws(() => publish(owner, start, fixture.replace('Cabin week', 'Private'), expected), /Review/)
  assert.throws(() => preview(JSON.stringify({ notes: [], conversations: [] })), /plan/)
  assert.throws(() => preview(planToFile({ ...basePlan(), shared: true, unshared: true })), /shared/)
  assert.throws(() => preview('x'.repeat(100_000)), /size/)
  const raw = planToFile({ ...basePlan(), shared: true, syncPending: true, syncFolder: 'private' })
  assert.ok(!preview(raw).portable.includes('private'))
  const pending = publish(owner, start, raw, preview(raw).fingerprint)
  assert.equal(pending.body.op.action, 'publish')
})

test('REQ-RELAY-6 local Worker and SQLite Durable Object deduplicate a lost acknowledgement and enforce revocation', async () => {
  const { group, initial, owner, guest, admit, paired, recoveryCode } = await pair()
  const relay = await localRelay()
  try {
    await relay.push(initial)
    await relay.push(admit)
    const pull = read(guest, group)
    const history = await relay.send(pull)
    assert.deepEqual(history, [initial, admit])
    await assert.rejects(relay.send(pull), /403/)
    await assert.rejects(relay.send(read(device(), group)), /403/)
    const packet = publish(guest, paired, fixture, preview(fixture).fingerprint)
    await assert.rejects(relay.push({ ...packet, signature: flip(packet.signature) }), /403/)
    await relay.push(packet)
    await relay.push(packet)
    const prior = await relay.send(read(owner, group))
    assert.deepEqual(prior, [initial, admit, packet])
    const current = receive(owner, prior, paired)
    const stale = publish(guest, current, fixture, preview(fixture).fingerprint)
    const remove = revoke(owner, current, guest.id)
    await relay.push(remove)
    await assert.rejects(relay.push(stale), /403/)
    await assert.rejects(relay.send(read(guest, group)), /403/)
    const after = receive(owner, await relay.send(read(owner, group)), current)
    const fresh = publish(owner, after, fixture, preview(fixture).fingerprint)
    const op = fresh.body.op
    assert.equal(op.action, 'publish')
    assert.ok(!op.boxes.some(box => box.recipient === guest.id))
    await relay.push(fresh)
    const root = device(recoveryCode)
    const restored = receive(root, await relay.send(read(root, group)))
    assert.deepEqual(restored.versions, [fixture, fixture])
    const replacement = device()
    await relay.push(recover(root, restored, replacement))
    await assert.rejects(relay.send(read(owner, group)), /403/)
    const reset = receive(replacement, await relay.send(read(replacement, group)), restored)
    assert.equal(hash(reset.owner), replacement.id)
  } finally {
    await relay.close()
  }
})

test('REQ-RELAY-7 outage retains a sealed edit and reconnect delivers once after a lost acknowledgement', async () => {
  const { group, start, initial, owner } = groupFixture()
  const packet = publish(owner, start, fixture, preview(fixture).fingerprint)
  const paused = await deliver(packet, async () => { throw new Error('offline') })
  assert.equal(paused.status, 'pending')
  assert.equal(paused.reason, 'offline')
  const saved = JSON.stringify(paused.packet)
  assert.ok(!saved.includes('Cabin week'))
  assert.equal(preview(fixture).portable, fixture)
  const relay = await localRelay()
  try {
    await relay.push(initial)
    const uncertain = await deliver(JSON.parse(saved), async entry => {
      await relay.push(entry)
      return { accepted: hash(initial) }
    })
    assert.equal(uncertain.status, 'pending')
    assert.equal((await deliver(uncertain.packet, relay.send)).status, 'accepted')
    const current = receive(owner, await relay.send(read(owner, group)), start)
    assert.deepEqual(current.versions, [fixture])
  } finally {
    await relay.close()
  }
})

test('REQ-RELAY-8 concurrent writers cannot overwrite each other. Losing packet stays pending for review', async () => {
  const { initial, owner, group, guest, admit, paired } = await pair()
  const changed = fixture.replace('Cabin week', 'Cabin weekend')
  const a = publish(owner, paired, fixture, preview(fixture).fingerprint)
  const b = publish(guest, paired, changed, preview(changed).fingerprint)
  const relay = await localRelay()
  try {
    await relay.push(initial)
    await relay.push(admit)
    const results = await Promise.all([deliver(a, relay.send), deliver(b, relay.send)])
    assert.equal(results.filter(r => r.status === 'accepted').length, 1)
    const pending = results.find(r => r.status === 'pending')
    assert.ok(pending)
    assert.match(pending.reason, /403/)
    const remote = receive(owner, await relay.send(read(owner, group)), paired)
    assert.equal(remote.versions.length, 1)
    assert.equal(hash(pending.packet), remote.versions[0] === fixture ? hash(b) : hash(a))
  } finally {
    await relay.close()
  }
})
