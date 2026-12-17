import { afterEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { create } from '../relay/src/vault'
import { commandSchema } from '../src/shared/vault'
import { transport } from '../src/main/vault/network'

const origin = 'https://relay.example.org'
afterEach(() => { vi.unstubAllGlobals() })

it('REQ-PILOT requires explicit consent for tokenless registration', () => {
  const signup = { action: 'create', endpoint: origin, setup: 'public' }
  expect(commandSchema.safeParse(signup).success).toBe(false)
  expect(commandSchema.safeParse({ ...signup, consent: true }).success).toBe(true)
})

it('REQ-PILOT stamps only a public registration and never attaches credentials', async () => {
  const send = vi.fn(async (_url: string, _opts: RequestInit) => new Response(null, {status:507}))
  vi.stubGlobal('fetch', send)
  await expect(create(transport(origin), undefined, 'fixture')).rejects.toMatchObject({status:507})
  const [url, opts] = send.mock.calls[0]!
  const group = url.slice(origin.length + 1)
  const headers = new Headers(opts.headers)
  const stamp = headers.get('X-Collapse-Work')
  expect(stamp).toMatch(/^\d{8,10}\.\d{1,10}$/)
  const proof = createHash('sha256').update('collapse-registration-v1:' + group + ':' + stamp).digest()
  expect(proof.readUIntBE(0, 3)).toBeLessThan(64)
  expect(headers.has('Authorization')).toBe(false)
  expect(opts).toMatchObject({credentials:'omit', redirect:'error'})
  await expect(transport(origin)(group, {})).rejects.toMatchObject({status:507})
  expect(new Headers(send.mock.calls[1]![1].headers).has('X-Collapse-Work')).toBe(false)
  await expect(create(transport(origin), 'A'.repeat(43), 'fixture')).rejects.toMatchObject({status:507})
  const privateHeaders = new Headers(send.mock.calls[2]![1].headers)
  expect(privateHeaders.has('X-Collapse-Work')).toBe(false)
  expect(privateHeaders.get('Authorization')).toBe('Bearer ' + 'A'.repeat(43))
}, 20000)

it('REQ-PILOT leaves headroom for a client clock ahead of the relay', async () => {
  const { pull } = await import('../relay/src/vault')
  const { headOf, snapshot } = await import('../relay/src/vaultProtocol')
  const { session } = await create(async (_, raw) => ({ accepted: headOf(snapshot.parse(raw)) }), undefined, 'fixture')
  const read = vi.fn(async (_group: string, _raw: unknown) => { throw new Error('observed') })
  await expect(pull(read, session)).rejects.toThrow('observed')
  const { body } = read.mock.calls[0]![1] as { body: { expiresAt: number } }
  expect(body.expiresAt - Date.now()).toBeLessThanOrEqual(20_000)
})
