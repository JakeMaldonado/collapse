import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { DeviceSync } from '../../src/main/vault/service'
import { storage } from '../../src/main/vault/storage'
import { localVault } from '../src/localVault'
import type { VaultCommand } from '../../src/shared/vault'

const endpoint = 'https://unit.example.com'
const consent = true
// Temporary test double only. No macOS credentials or real user profile.
const protector = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (text: string) => Buffer.from(text),
  decryptStringAsync: async (data: Buffer) => ({ result: data.toString() }),
}
const sync = (device: DeviceSync) => device.command({ action: 'sync' })
async function run(device: DeviceSync, command: VaultCommand) {
  const result = await device.command(command)
  assert.equal(result.error, undefined)
  return result
}

async function fixture() {
  const relay = await localVault()
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'devices-'))
  const running = new Set<DeviceSync>()
  let offline = false
  const start = async (name: string) => {
    const data = path.join(root, name)
    await fs.mkdir(path.join(data, 'notes'), { recursive: true })
    const instance = new DeviceSync({
      storage: storage(path.join(root, 'profiles'), data, protector),
      data,
      lock: (fn) => fn(),
      onChanged: () => {},
      connect: (url) => async (group, body, secret) => {
        assert.equal(url, endpoint)
        if (offline) throw new Error('No connection')
        assert(!JSON.stringify(body).includes('PRIVATE TEXT'))
        return relay.send(group, body, secret)
      },
    })
    running.add(instance)
    return instance
  }
  const note = (name: string, file = 'demo') => path.join(root, name, 'notes', file + '.md')
  const close = async () => {
    for (const device of running) device.stop()
    await relay.close()
    await fs.rm(root, { recursive: true, force: true })
  }
  return {
    start,
    note,
    close,
    setup: relay.setup,
    root,
    setOffline: (value: boolean) => {
      offline = value
    },
  }
}

async function pair(owner: DeviceSync, guest: DeviceSync) {
  const { invite } = await run(owner, { action: 'invite' })
  const join = await run(guest, { action: 'join', endpoint, invite: invite!, consent })
  const { fingerprint } = await run(owner, { action: 'check', proof: join.proof! })
  assert.equal(fingerprint, join.fingerprint)
  assert((await owner.command({ action: 'admit', fingerprint: 'wrong' })).error)
  await run(owner, { action: 'admit', fingerprint: fingerprint! })
  assert((await owner.command({ action: 'admit', fingerprint: fingerprint! })).error)
  const waiting = await run(guest, { action: 'sync' })
  assert.equal(waiting.status.approved, true)
  assert((await guest.command({ action: 'confirm', fingerprint: 'wrong' })).error)
  return fingerprint!
}

test('REQ-VAULT-2 mutual pairing, automatic restart, outage, conflict, revoke and recovery', async (t) => {
  const fx = await fixture()
  t.after(fx.close)
  const a = await fx.start('a')
  const b = await fx.start('b')
  await fs.writeFile(fx.note('a'), '# PRIVATE TEXT')
  await fs.writeFile(fx.note('b', 'second'), '# PRIVATE TEXT B')
  const { recovery } = await run(a, { action: 'create', setup: fx.setup, endpoint, consent })
  assert.equal((await a.command({ action: 'status' })).status.state, 'off')
  await run(a, { action: 'createConfirmed' })
  const fingerprint = await pair(a, b)
  await run(a, { action: 'sync' })
  await assert.rejects(fs.stat(fx.note('b')))
  await assert.rejects(fs.stat(fx.note('a', 'second')))
  const { status } = await run(b, { action: 'confirm', fingerprint })
  assert.equal(await fs.readFile(fx.note('b'), 'utf8'), '# PRIVATE TEXT')
  await run(a, { action: 'sync' })
  assert.equal(await fs.readFile(fx.note('a', 'second'), 'utf8'), '# PRIVATE TEXT B')
  fx.setOffline(true)
  await fs.writeFile(fx.note('b'), '# Offline edit')
  assert.equal((await sync(b)).status.state, 'pending')
  b.stop()
  fx.setOffline(false)
  const c = await fx.start('b')
  await c.start()
  for (let i = 0; i < 80; i++) {
    await wait(80)
    await run(a, { action: 'sync' })
    if ((await fs.readFile(fx.note('a'), 'utf8')) === '# Offline edit') break
  }
  assert.equal(await fs.readFile(fx.note('a'), 'utf8'), '# Offline edit')
  await fs.unlink(fx.note('a'))
  await fs.writeFile(fx.note('b'), '# Concurrent')
  await run(a, { action: 'sync' })
  const conflict = (await run(c, { action: 'sync' })).status.conflicts[0]!
  assert.equal(conflict.remote, null)
  assert.equal(conflict.key, 'note/demo')
  await run(c, { action: 'resolve', key: conflict.key, token: conflict.token, choice: 'local' })
  await run(a, { action: 'sync' })
  assert.equal(await fs.readFile(fx.note('a'), 'utf8'), '# Concurrent')
  await run(a, { action: 'revoke', id: status.id! })
  assert((await sync(c)).error)
  const replacement = await fx.start('new')
  await run(replacement, { action: 'recover', endpoint, recovery: recovery!, consent })
  await run(replacement, { action: 'sync' })
  assert.equal(await fs.readFile(fx.note('new'), 'utf8'), '# Concurrent')
  assert((await sync(a)).error)
  assert.equal(await fs.readFile(fx.note('b'), 'utf8'), '# Concurrent')
})

test('REQ-VAULT-3 pause, local encryption, damaged state and disconnect', async (t) => {
  const fx = await fixture()
  t.after(fx.close)
  const owner = await fx.start('owner')
  await fs.writeFile(fx.note('owner'), '# PRIVATE TEXT')
  const { recovery } = await run(owner, { action: 'create', setup: fx.setup, endpoint, consent })
  await run(owner, { action: 'createConfirmed' })
  await run(owner, { action: 'pause' })
  owner.stop()
  const next = await fx.start('owner')
  assert.equal((await next.command({ action: 'status' })).status.state, 'paused')
  const directory = path.join(fx.root, 'profiles', 'device-sync')
  const disk = path.join(
    directory,
    (await fs.readdir(directory)).find((file) => file.endsWith('.vault'))!
  )
  assert((await fs.stat(disk + '.previous')).size > 0)
  const text = await fs.readFile(disk, 'utf8')
  assert(!text.includes('PRIVATE TEXT') && !text.includes(recovery!) && !text.includes(fx.setup))
  await fs.writeFile(disk, text.slice(0, -5))
  const broken = await fx.start('owner')
  assert.equal((await broken.command({ action: 'status' })).status.state, 'locked')
  assert((await broken.command({ action: 'create', endpoint, setup: fx.setup, consent })).error)
  await fs.writeFile(disk, text)
  await run(next, { action: 'disconnect' })
  assert.equal((await next.command({ action: 'status' })).status.state, 'off')
  assert.equal(await fs.readFile(fx.note('owner'), 'utf8'), '# PRIVATE TEXT')
})

test('REQ-VAULT-5 setup before acknowledgement never creates a group and a locked pairing can be archived', async (t) => {
  const fx = await fixture()
  t.after(fx.close)
  const device = await fx.start('owner')
  const request = { action: 'create', setup: fx.setup, endpoint, consent } as const
  const prepared = await run(device, request)
  assert.equal(prepared.prepared, true)
  await run(device, { action: 'cancelCreate' })
  assert((await device.command({ action: 'createConfirmed' })).error)
  await run(device, request)
  device.stop()
  const other = await fx.start('owner')
  assert((await other.command({ action: 'createConfirmed' })).error)
  await run(other, request)
  await run(other, { action: 'createConfirmed' })
  other.stop()
  const dir = path.join(fx.root, 'profiles', 'device-sync')
  const file = (await fs.readdir(dir)).find((name) => name.endsWith('.vault'))!
  await fs.writeFile(path.join(dir, file), 'damaged')
  const locked = await fx.start('owner')
  assert.equal((await locked.command({ action: 'status' })).status.state, 'locked')
  const reset = await run(locked, { action: 'archive' })
  assert.equal(reset.status.state, 'off')
  const archived = (await fs.readdir(dir)).find((name) => name.includes('.locked-'))!
  assert.equal(await fs.readFile(path.join(dir, archived), 'utf8'), 'damaged')
})

test('REQ-VAULT-6 automatically retries an outage while open and keeps a local undo copy', async (t) => {
  const fx = await fixture()
  t.after(fx.close)
  const a = await fx.start('first')
  const b = await fx.start('second')
  await fs.writeFile(fx.note('first'), '# First')
  await run(a, { action: 'create', setup: fx.setup, endpoint, consent })
  await run(a, { action: 'createConfirmed' })
  const fingerprint = await pair(a, b)
  await run(b, { action: 'confirm', fingerprint })
  fx.setOffline(true)
  await fs.writeFile(fx.note('first'), '# Second')
  assert((await sync(a)).error)
  fx.setOffline(false)
  // The sending Mac has no more manual calls until the receiver sees the new record.
  const until = Date.now() + 45000
  while (Date.now() < until && (await fs.readFile(fx.note('second'), 'utf8')) !== '# Second') {
    await wait(1500)
    await run(b, { action: 'sync' })
  }
  assert.equal(await fs.readFile(fx.note('second'), 'utf8'), '# Second')
  const snapshot = (await b.command({ action: 'status' })).status
  const previous = snapshot.history!.find((item) => item.key === 'note/demo')!
  await run(b, { action: 'restore', id: previous.id })
  assert.equal(await fs.readFile(fx.note('second'), 'utf8'), '# First')
  await run(b, { action: 'sync' })
  await run(a, { action: 'sync' })
  assert.equal(await fs.readFile(fx.note('first'), 'utf8'), '# First')
})

test('REQ-VAULT-6 two successive offline updates catch up without user intervention', async (t) => {
  const fx = await fixture()
  t.after(fx.close)
  const a = await fx.start('owner')
  const b = await fx.start('offline')
  await fs.writeFile(fx.note('owner'), '# Start')
  await run(a, { action: 'create', setup: fx.setup, endpoint, consent })
  await run(a, { action: 'createConfirmed' })
  const fingerprint = await pair(a, b)
  await run(b, { action: 'confirm', fingerprint })
  await run(b, { action: 'pause' })
  for (const text of ['# First edit', '# Second edit']) {
    await fs.writeFile(fx.note('owner'), text)
    await run(a, { action: 'sync' })
  }
  const { status } = await run(b, { action: 'resume' })
  assert.equal(status.conflicts.length, 0)
  assert.equal(await fs.readFile(fx.note('offline'), 'utf8'), '# Second edit')
})
