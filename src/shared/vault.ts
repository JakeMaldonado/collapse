import { z } from 'zod'

const code = z.string().regex(/^[a-zA-Z0-9_-]{43}$/)
const origin = z.string().min(1).max(256)
const ticket = z.string().min(1).max(32768)
const enroll = { endpoint: origin, consent: z.literal(true) }
export const commandSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.enum(['createConfirmed', 'cancelCreate', 'archive', 'status', 'invite', 'pause', 'resume', 'disconnect', 'sync']),
  }),
  z.strictObject({ action: z.literal('create'), ...enroll, setup: code.or(z.literal('public')) }),
  z.strictObject({ action: z.literal('join'), ...enroll, invite: ticket }),
  z.strictObject({ action: z.literal('recover'), ...enroll, recovery: code }),
  z.strictObject({ action: z.literal('check'), proof: ticket }),
  z.strictObject({ action: z.enum(['admit', 'confirm']), fingerprint: z.string().min(1).max(256) }),
  z.strictObject({ action: z.literal('revoke'), id: code }),
  z.strictObject({ action: z.literal('restore'), id: z.uuid() }),
  z.strictObject({
    action: z.literal('resolve'),
    key: z.string().min(1).max(1024),
    token: code,
    choice: z.enum(['local', 'remote']),
  }),
])
export type VaultCommand = z.infer<typeof commandSchema>
export const conflictSchema = z.strictObject({
  key: z.string(),
  token: code,
  local: z.string().nullable(),
  remote: z.string().nullable(),
})
export type VaultConflict = z.infer<typeof conflictSchema>
export type VaultStatus = {
  state: 'off' | 'joining' | 'paused' | 'working' | 'ready' | 'pending' | 'locked'
  history?: { id: string; key: string; at: string }[]
  checkpoint?: string
  approved?: boolean
  hostedOrigin?: string
  endpoint?: string
  id?: string
  owner?: string
  members: string[]
  lastSync?: string
  message: string
  conflicts: VaultConflict[]
}
export type VaultReply = {
  status: VaultStatus
  prepared?: boolean
  error?: string
  invite?: string
  proof?: string
  recovery?: string
  fingerprint?: string
}
