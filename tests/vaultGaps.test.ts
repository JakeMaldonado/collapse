import { afterEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { exchange, type Context } from '../src/main/vault/exchange'
import { identity, type Saved } from '../src/main/vault/storage'
import { encodeSnapshot } from '../src/main/vault/merge'
import { readRecords } from '../src/main/vaultRecords'
import * as vault from '../relay/src/vault'

const profiles: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(profiles.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

it('REQ-VAULT-5 a gap never creates a new category or republishes it while awaiting a decision', async () => {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'pending-'))
  profiles.push(data)
  const records = { 'note/incoming': JSON.stringify({ id: 'incoming', markdown: 'Test' }) }
  const session = { head: 'current' } as Awaited<ReturnType<typeof vault.pull>>['session']
  const pull = vi.spyOn(vault, 'pull').mockResolvedValue({ session, transition: 'gap', plaintext: encodeSnapshot(records) })
  const push = vi.spyOn(vault, 'push').mockResolvedValue(session)
  let latest: Saved = {
    profile: await identity(data),
    session: { head: 'initial' } as vault.Session,
    base: {},
    endpoint: 'https://unit.example.com',
    paused: false,
    conflicts: [],
  }
  const ctx: Context = {
    data,
    send: vi.fn(),
    onChanged: vi.fn(),
    lock: (work) => work(),
    commit: async (value) => {
      latest = value
    },
  }
  await exchange(ctx, latest)
  expect(await readRecords(data)).toEqual({})
  expect(latest.conflicts).toHaveLength(1)
  pull.mockResolvedValue({ session, transition: 'same', plaintext: encodeSnapshot(records) })
  await exchange(ctx, latest)
  expect(push).not.toHaveBeenCalled()
  await exchange(ctx, latest, { ...latest.conflicts[0]!, choice: 'remote' })
  expect(await readRecords(data)).toEqual(records)
})
