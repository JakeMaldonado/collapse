import { rm } from 'node:fs/promises'
import { expect, it, vi } from 'vitest'
import { RelayError } from '../src/main/vault/network'
import { DeviceSync } from '../src/main/vault/service'
import { tempDir } from './helpers'

it('REQ-VAULT-1 reports unavailable storage without enrolling the Mac or implying a group quota', async () => {
  const data = await tempDir()
  const write = vi.fn()
  const send = vi.fn(async () => { throw new RelayError(507) })
  const sync = new DeviceSync({
    data, storage: { read: async () => null, write, archive: vi.fn(), forget: vi.fn() },
    lock: work => work(), onChanged: vi.fn(), connect: () => send,
  })
  try {
    const prepared = await sync.command({
      action: 'create', endpoint: 'https://relay.example.org', consent: true, setup: 'public',
    })
    expect(prepared.prepared).toBe(true)
    expect(send).not.toHaveBeenCalled()
    const result = await sync.command({ action: 'createConfirmed' })
    expect(send).toHaveBeenCalledOnce()
    expect(result.error).toContain('Relay storage is unavailable')
    expect(result.error).not.toMatch(/pilot|group limit/i)
    expect(result.status.state).toBe('off')
    expect(write).not.toHaveBeenCalled()
  } finally {
    sync.stop()
    await rm(data, { recursive: true, force: true })
  }
})
