import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { DurableObjectStorage } from '@cloudflare/workers-types'
import { Busy, IDLE_MS, PublicStore } from '../src/publicStore'
import { hash, READ_MS } from '../src/protocol'
import { create, poll, push } from '../src/vault'
import { signedRead } from '../src/vaultProtocol'

// Run the store's real SQL in an ephemeral database. Measure changed rows
// independently of the store, with no network, deploy or real account.
async function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const sql = {
    exec(statement: string, ...values: SQLInputValue[]) {
      if (/^\s*CREATE/i.test(statement)) return db.exec(statement)
      const rows = db.prepare(statement).all(...values)
      return { one: () => rows[0], toArray: () => rows }
    },
  }
  const alarms: number[] = []
  const restart = () => new PublicStore({
    sql, transactionSync: (fn: () => unknown) => fn(),
    setAlarm: async (when: number) => alarms.push(when),
  } as unknown as DurableObjectStorage)
  const store = restart()
  const { session } = await create(async (group, body) => store.store(group, undefined, body).json(), undefined, 'demo')
  const read = async () => {
    let request: unknown
    await poll(async (_, body) => { request = body; return { unchanged: session.head } }, session)
    return signedRead.parse(request)
  }
  const changes = () => Number(db.prepare('SELECT total_changes() AS count').get()?.count)
  const { group } = session
  const accept = (request: Awaited<ReturnType<typeof read>>, current = store) =>
    current.pull(group, current.checkpoint(group)!, request)
  return { db, group, changes, session, read, accept, store, restart, alarms }
}

test('REQ-VAULT-6 one changed row per idle poll, with persisted replay rejection and exact expiry', async t => {
  const { db, group, read, accept, changes, restart, alarms } = await fixture(t)
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(READ_MS)
    const request = await read()
    const before = changes()
    assert.deepEqual(await accept(request).json(), { unchanged: request.body.known })
    assert.equal(changes() - before, 1)
    assert.throws(() => accept(request, restart()), /Duplicate/)
    assert.equal(changes() - before, 1)
  }
  const current = restart()
  await current.schedule()
  assert.equal(alarms.at(-1), Date.now() + IDLE_MS)
  t.mock.timers.tick(IDLE_MS - 1)
  assert.ok(current.checkpoint(group))
  t.mock.timers.tick(1)
  assert.throws(() => current.checkpoint(group), /Expired/)
  await current.alarm()
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM poll_activity').get()?.n, 0)
  assert.throws(() => current.checkpoint(group), /Retired/)
})

test('REQ-VAULT-6 accepts no live legacy replay and keeps read protection through a newer write', async t => {
  const { db, read, accept, changes, group, session, store, restart, alarms } = await fixture(t)
  const legacy = await read()
  db.prepare('INSERT INTO reads VALUES (?, ?, ?)').run(group, legacy.body.nonce, legacy.body.expiresAt)
  const before = changes()
  assert.throws(() => accept(legacy, restart()), /Duplicate/)
  assert.equal(changes(), before)
  const fresh = await read()
  accept(fresh)
  t.mock.timers.tick(1000)
  await push(async (id, body) => store.store(id, store.checkpoint(id), body).json(), session, 'updated')
  const current = restart()
  assert.throws(() => accept(legacy, current), /Duplicate/)
  assert.throws(() => accept(fresh, current), /Duplicate/)
  await current.schedule()
  assert.equal(alarms.at(-1), Date.now() + IDLE_MS)
  t.mock.timers.tick(IDLE_MS - 1)
  assert.ok(current.checkpoint(group))
})

test('REQ-VAULT-6 saturation refuses new polls without evicting live nonces', async t => {
  const { db, group, accept, read, changes, restart } = await fixture(t)
  const first = await read()
  accept(first)
  const extra = Array.from({ length: 255 }, (_, i) => ({ nonce: hash(i), expiresAt: first.body.expiresAt }))
  const nonces = [{ nonce: first.body.nonce, expiresAt: first.body.expiresAt }, ...extra]
  db.prepare('UPDATE poll_activity SET nonces = ? WHERE gid = ?').run(JSON.stringify(nonces), group)
  const next = await read()
  const before = changes()
  assert.throws(() => accept(next), Busy)
  assert.throws(() => accept(first, restart()), /Duplicate/)
  assert.equal(changes(), before)
  t.mock.timers.tick(READ_MS)
  accept(await read())
  assert.equal(db.prepare('SELECT json_array_length(nonces) AS n FROM poll_activity WHERE gid = ?').get(group)?.n, 1)
})

test('REQ-VAULT-6 alarm cleanup proceeds in batches and preserves an active poll past its original expiry', async t => {
  const { db, store, read, accept, group, alarms } = await fixture(t)
  t.mock.timers.tick(READ_MS)
  accept(await read())
  t.mock.timers.tick(IDLE_MS - READ_MS)
  for (let i = 0; i < 33; i++) {
    const id = hash(i)
    db.prepare('INSERT INTO groups_v2 VALUES (?, ?, ?, ?)').run(id, '{}', Date.now() - IDLE_MS, Date.now())
    db.prepare('INSERT INTO poll_activity VALUES (?, ?, ?)').run(id, Date.now(), '[]')
  }
  await store.alarm()
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM poll_activity').get()?.n, 2)
  assert.ok(alarms.at(-1)! <= Date.now())
  await store.alarm()
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM poll_activity').get()?.n, 1)
  assert.equal(alarms.at(-1), Date.now() + READ_MS)
  assert.ok(store.checkpoint(group))
})
