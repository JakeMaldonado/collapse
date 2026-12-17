import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as vault from '../src/vault'
import { localVault } from '../src/localVault'
import { snapshot, headOf } from '../src/vaultProtocol'

async function pair(send: vault.Send, session: vault.Session) {
  const ticket = vault.invite(session)
  const response = vault.join(ticket)
  const owner = await vault.admit(send, session, ticket, response.proof)
  const guest = await vault.pull(send, response.session)
  return { owner, guest: guest.session }
}

test('REQ-VAULT-8 a peer missing revocation can quarantine a fork and still accept the true owner grant', async t => {
  const { setup, send, close } = await localVault()
  t.after(close)
  const vaultStart = await vault.create(send, setup, 'saved kit')
  const pairOne = await pair(send, vaultStart.session)
  const { owner, guest: target } = await pair(send, pairOne.owner)
  const former = (await vault.pull(send, pairOne.guest)).session
  await vault.revoke(send, owner, vault.inspect(former).id)
  const fake: unknown[] = []
  const suppress: vault.Send = async (_group, packet) => {
    fake.push(packet)
    return { accepted: headOf(snapshot.parse(packet)) }
  }
  const step = await vault.push(suppress, former, 'revision')
  await vault.push(suppress, step, 'empty')
  const suspect = await vault.pull(async () => fake[1], target)
  const restored = await vault.pull(send, suspect.session)
  assert.equal(suspect.transition, 'gap')
  assert.equal(restored.transition, 'superseded')
  assert.equal(restored.plaintext, 'saved kit')
  await assert.rejects(vault.pull(async () => fake[1], restored.session), vault.VaultForkError)
  await assert.rejects(vault.revoke(async () => fake[1], owner, vault.inspect(former).id), vault.VaultForkError)
})

test('REQ-VAULT-9 intervening writes require a fresh invitation and a typed retry', async t => {
  const { setup, send, close } = await localVault()
  t.after(close)
  const { session } = await vault.create(send, setup, 'before')
  const ticket = vault.invite(session)
  const reply = vault.join(ticket)
  const updated = await vault.push(send, session, 'after')
  await assert.rejects(vault.admit(send, session, ticket, reply.proof), error => error instanceof vault.StaleInviteError)
  assert.throws(() => vault.checkProof(updated, ticket, reply.proof), vault.StaleInviteError)
})

test('REQ-VAULT-10 reads are bounded and missing rate limit binding fails closed before dispatch', async () => {
  const { default: worker } = await import('../src/vaultWorker')
  const { HEADER } = await import('../src/vaultHeaders')
  const { hash } = await import('../src/protocol')
  const group = hash('test')
  let calls = 0
  const env = { VAULT: { idFromName() { calls++; throw new Error('Unexpected dispatch') } } }
  const request = (size: number) => new Request('https://example.invalid/' + group, {
    method: 'POST', headers: { [HEADER.kind]: 'read', [HEADER.sender]: group, 'content-length': String(size) },
  })
  const response = (size: number) => worker.fetch(request(size) as never, env as never)
  assert.equal((await response(8193)).status, 413)
  assert.equal((await response(512)).status, 403)
  assert.equal(calls, 0)
})

test('REQ-VAULT-11 reject unknown senders and unproven writes before reading request bytes', async t => {
  const { setup, send, close } = await localVault()
  t.after(close)
  const { session } = await vault.create(send, setup, 'private')
  const { Vault } = await import('../src/vaultWorker')
  const { HEADER } = await import('../src/vaultHeaders')
  const { hash } = await import('../src/protocol')
  const { head, roster, sequence, group } = session
  const row = { state: JSON.stringify({ head, roster, sequence }) }
  const context = { storage: { sql: { exec: () => ({ toArray: () => [row] }) } } }
  const worker = new Vault(context as never, {} as never)
  let buffered = false
  const response = (kind: string, sender: string) => worker.fetch({
    url: 'https://example.invalid/' + group,
    headers: new Headers({ [HEADER.kind]: kind, [HEADER.sender]: sender }),
    arrayBuffer: () => { buffered = true; throw new Error('Unexpected buffering') },
  } as never)
  assert.equal((await response('read', hash('unknown'))).status, 403)
  assert.equal((await response('write', vault.inspect(session).id)).status, 403)
  assert.equal(buffered, false)
  assert.equal((await vault.pull(send, session)).plaintext, 'private')
})

test('REQ-VAULT-12 Miniflare enforces a per-source write budget without blocking reads', async t => {
  const { setup, send, close } = await localVault(1)
  t.after(close)
  const { session } = await vault.create(send, setup, 'starter')
  await assert.rejects(vault.push(send, session, 'extra'), /429/)
  assert.equal((await vault.pull(send, session)).plaintext, 'starter')
})
