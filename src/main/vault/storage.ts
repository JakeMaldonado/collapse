import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { checkpoint } from './durable'
import { conflictSchema } from '../../shared/vault'
import { validateSession } from '../../../relay/src/vault'
import { historical } from './history'
import { endpoint } from './network'

export type Protector = {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(value: string): Promise<Buffer>
  decryptStringAsync(value: Buffer): Promise<{ result: string }>
}
const encoded = z.string().regex(/^[a-zA-Z0-9_-]+$/)
const envelope = z.strictObject({ v: z.literal(1), key: encoded, nonce: encoded, tag: encoded, data: encoded })
const saved = z.strictObject({
  endpoint: z.string().transform(endpoint),
  session: z.unknown().transform(validateSession),
  profile: z.string(),
  verified: z.string().optional(),
  paused: z.boolean(),
  base: z.record(z.string(), z.string()),
  hold: z.boolean().optional(),
  history: z.array(historical).optional(),
  conflicts: z.array(conflictSchema),
  lastSync: z.iso.datetime().optional(),
  joining: z.strictObject({ proof: z.string(), fingerprint: z.string() }).optional(),
})
export type Saved = z.output<typeof saved>
export type Storage = {
  read(): Promise<Saved | null>
  write(value: Saved): Promise<void>
  archive(): Promise<void>
  forget(): Promise<void>
}
export class KeychainError extends Error {}
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const b64 = (value: Buffer) => value.toString('base64url')
const buf = (value: string) => Buffer.from(value, 'base64url')

/** Detect an unmounted or replaced profile before inferring deletions. */
export async function identity(folder: string): Promise<string> {
  const dir = await fs.stat(folder)
  if (!dir.isDirectory()) throw new Error('Data folder missing')
  return hash(JSON.stringify([await fs.realpath(folder), dir.ino, dir.birthtimeMs]))
}

/** Encrypt sync bookkeeping as well as key material, bound to this profile.
 * The recovery secret and creation token are never persisted. */
export function storage(root: string, data: string, protect: Protector): Storage {
  const name = hash(path.resolve(data))
  const dir = path.join(root, 'device-sync')
  const file = path.join(dir, name + '.vault')
  const backup = file + '.previous'
  const context = Buffer.from('collapse-device-v2/' + name)
  async function check() {
    if (!(await protect.isAsyncEncryptionAvailable())) throw new KeychainError('Keychain unavailable')
  }
  return {
    async read() {
      const raw = await fs.readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      if (raw === null) return null
      await check()
      const box = envelope.parse(JSON.parse(raw))
      const key = await protect.decryptStringAsync(buf(box.key)).catch(() => {
        throw new KeychainError()
      })
      const decipher = createDecipheriv('aes-256-gcm', buf(key.result), buf(box.nonce), { authTagLength: 16 })
      decipher.setAAD(context)
      decipher.setAuthTag(buf(box.tag))
      const text = Buffer.concat([decipher.update(buf(box.data)), decipher.final()])
      return saved.parse(JSON.parse(text.toString('utf8')))
    },
    async write(value) {
      await check()
      const key = randomBytes(32)
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce)
      cipher.setAAD(context)
      const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
      const wrapped = await protect.encryptStringAsync(b64(key))
      await fs.mkdir(dir, { recursive: true, mode: 0o700 })
      const old = await fs.readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return null
      })
      // Retain a previous ciphertext for manual recovery only. Automatically accepting
      // an older checkpoint could silently undo a pause or a membership change.
      if (old !== null) await checkpoint(backup, old)
      await checkpoint(
        file,
        JSON.stringify({ v: 1, key: b64(wrapped), nonce: b64(nonce), tag: b64(cipher.getAuthTag()), data: b64(data) })
      )
    },
    async archive() {
      const suffix = '.locked-' + randomBytes(12).toString('hex')
      await fs.rename(backup, backup + suffix).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
      })
      await fs.rename(file, file + suffix)
    },
    async forget() {
      await fs.rm(backup, { force: true })
      await fs.rm(file, { force: true })
    },
  }
}
