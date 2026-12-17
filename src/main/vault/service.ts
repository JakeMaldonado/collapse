import { randomBytes } from 'node:crypto'
import * as vault from '../../../relay/src/vault'
import { commandSchema, type VaultCommand, type VaultReply, type VaultStatus } from '../../shared/vault'
import { KeychainError, identity, type Saved, type Storage } from './storage'
import { restorePrevious } from './exchange'
import { exchange, type Context } from './exchange'
import { endpoint, RelayError } from './network'
import { encodeSnapshot, SizeError } from './merge'
import { readRecords } from '../vaultRecords'

declare const __COLLAPSE_PUBLIC_RELAY__: string
function configuredOrigin() {
  if (typeof __COLLAPSE_PUBLIC_RELAY__ !== 'string' || !__COLLAPSE_PUBLIC_RELAY__) return undefined
  try {
    return endpoint(__COLLAPSE_PUBLIC_RELAY__)
  } catch {
    console.warn('Invalid built-in sync address. Use manual relay selection.')
    return undefined
  }
}
const hostedOrigin = configuredOrigin()

type Options = Pick<Context, 'data' | 'lock' | 'onChanged'> & {
  storage: Storage
  connect: (url: string) => vault.Send
}
type Reply = Omit<VaultReply, 'status'>
type Enroll = Extract<VaultCommand, { endpoint: string }>
const INTERVAL = 30_000
const JOIN_INTERVAL = 6_000
const disabled: VaultStatus = { state: 'off', message: 'Device sync is off.', members: [], conflicts: [] }

function explain(error: unknown, action: VaultCommand['action']): string {
  if (error instanceof vault.StaleInviteError) return 'The group changed. Generate a fresh invitation and pair again.'
  if (error instanceof vault.VaultForkError)
    return 'Checkpoint mismatch. Compare both devices, sync and review changes before retrying. If it persists, pause and restore from a trusted copy.'
  if (error instanceof SizeError) return 'The records exceed the sync size limit. Your local copies are still available.'
  if (error instanceof RelayError) {
    if (error.status === 507) return 'Relay storage is unavailable. Try again later. You can still edit locally.'
    if (error.status === 429) return 'Relay temporarily busy. Wait a minute before trying again.'
    if (error.status === 403) return 'Relay declined the request. Check access, the setup code, device clock and pairing status.'
    return 'Cannot reach the relay. Your local changes are safe. Sync will retry while enabled.'
  }
  if (['admit', 'check', 'join'].includes(action)) return 'Check the codes and fingerprint or request a fresh invitation.'
  if (action === 'resolve') return 'The versions may have changed. Sync again and review the current copies.'
  if (action === 'recover') return 'Recovery could not be confirmed. Check the recovery code and relay address before retrying.'
  if (action === 'restore') return 'This record has changed or is in conflict. Sync again before restoring.'
  if (action === 'createConfirmed' || action === 'create')
    return 'Could not confirm setup. Check the relay, setup code and Keychain access.'
  return 'Sync could not finish. Check access, local files and Keychain. Local editing still works.'
}

export class DeviceSync {
  private state: Saved | null = null
  private staged?: { url: string; setup: string; recovery: string; profile: string; expires: number }
  private expiry?: ReturnType<typeof setTimeout>
  private locked = false
  private keyBlocked = false
  private busy = false
  private issue = ''
  private ticket = ''
  private proof = ''
  private timer?: ReturnType<typeof setTimeout>
  private stopped = false
  private initialized?: Promise<void>
  private chain = Promise.resolve()
  constructor(private readonly options: Options) {}

  private async load() {
    try {
      this.state = await this.options.storage.read()
      this.locked = false
    } catch (error) {
      this.keyBlocked = error instanceof KeychainError
      this.locked = true
    }
  }
  private async commit(next: Saved) {
    await this.options.storage.write(next)
    this.state = next
  }
  private resetTicket() {
    this.proof = ''
    this.ticket = ''
  }

  private status(): VaultStatus {
    if (this.locked)
      return {
        ...disabled,
        state: 'locked',
        message: this.keyBlocked
          ? 'Unlock your Keychain and retry.'
          : 'The saved pairing is unreadable. Retry or archive it to recover.',
      }
    const current = this.state
    if (!current) return disabled
    const { id, owner, members } = vault.inspect(current.session)
    const history = current.history?.map(({ id, key, at }) => ({ id, key, at }))
    const view = {
      history,
      checkpoint: current.session.head,
      id,
      owner,
      members,
      lastSync: current.lastSync,
      endpoint: current.endpoint,
      conflicts: current.conflicts,
    }
    if (current.paused) return { ...view, state: 'paused', message: 'Paused on this Mac. Changes stay here until you resume.' }
    if (current.joining)
      return {
        ...view,
        state: 'joining',
        approved: !!current.session.roster,
        message: current.session.roster
          ? 'Compare the fingerprint on both Macs before syncing.'
          : 'Waiting for the owner to approve this Mac.',
      }
    if (current.hold)
      return {
        ...view,
        state: 'pending',
        message:
          'Missing or replaced history. Compare checkpoints on both Macs. Uploads wait for review of the differences below.',
      }
    if (this.busy) return { ...view, state: 'working', message: 'Checking for changes…' }
    if (this.issue || !current.lastSync)
      return { ...view, state: 'pending', message: this.issue || 'Waiting for the first sync.' }
    return {
      ...view,
      state: 'ready',
      message: current.conflicts.length ? 'Review the differences below.' : 'Automatic sync is on while Collapse is open.',
    }
  }

  private reply(extra: Reply = {}): VaultReply {
    return { status: { ...this.status(), hostedOrigin }, ...this.state?.joining, ...extra }
  }

  private async enroll(command: Enroll): Promise<Reply> {
    if (this.state) throw new Error('Already paired')
    const url = endpoint(command.endpoint)
    if (command.action === 'create' && url === hostedOrigin && command.setup !== 'public')
      throw new Error('A private setup token cannot be used with the hosted relay')
    const send = this.options.connect(url)
    const profile = await identity(this.options.data)
    const fresh = { profile, endpoint: url, base: {}, paused: false, conflicts: [] }
    if (command.action === 'join') {
      const { session, ...joining } = vault.join(command.invite)
      await this.commit({ ...fresh, session, joining })
      return joining
    }
    if (command.action === 'recover') {
      const session = await vault.recover(send, command.recovery)
      await this.commit({ ...fresh, session })
      return {}
    }
    this.clearSetup()
    const recovery = randomBytes(32).toString('base64url')
    const lifetime = 10 * 60_000
    this.staged = { url, profile, setup: command.setup, recovery, expires: Date.now() + lifetime }
    this.expiry = setTimeout(() => this.clearSetup(), lifetime)
    this.expiry.unref()
    return { recovery, prepared: true }
  }

  private clearSetup() {
    clearTimeout(this.expiry)
    this.staged = undefined
  }

  private async create(): Promise<Reply> {
    const staged = this.staged
    this.clearSetup()
    if (!staged || staged.expires <= Date.now() || this.state) throw new Error('No pending setup')
    const { url, profile, setup, recovery } = staged
    if (profile !== (await identity(this.options.data))) throw new Error('Profile changed')
    const send = this.options.connect(url)
    const base = await this.options.lock(() => readRecords(this.options.data))
    const plaintext = encodeSnapshot(base)
    const { session } = await vault.create(send, setup === 'public' ? undefined : setup, plaintext, recovery)
    await this.commit({
      profile,
      endpoint: url,
      paused: false,
      conflicts: [],
      session,
      base,
      verified: session.head,
      lastSync: new Date().toISOString(),
    })
    return {}
  }

  private async membership(command: VaultCommand, current: Saved, send: vault.Send): Promise<Reply> {
    const session = current.session
    if (current.conflicts.length && command.action !== 'revoke')
      return { error: 'Review conflicting changes before inviting another Mac.' }
    if (command.action === 'invite') {
      this.resetTicket()
      this.ticket = vault.invite(session)
      return { invite: this.ticket }
    }
    if (command.action === 'check') {
      this.proof = ''
      const fingerprint = vault.checkProof(session, this.ticket, command.proof)
      this.proof = command.proof
      return { fingerprint }
    }
    if (command.action === 'admit') {
      const fingerprint = vault.checkProof(session, this.ticket, this.proof)
      if (fingerprint !== command.fingerprint) throw new Error('Wrong fingerprint')
      const next = await vault.admit(send, session, this.ticket, this.proof)
      this.resetTicket()
      await this.commit({ ...current, session: next })
      return {}
    }
    if (command.action !== 'revoke') throw new Error('Invalid action')
    this.resetTicket()
    const next = await vault.revoke(send, session, command.id)
    await this.commit({ ...current, session: next })
    return {}
  }

  private async guest(command: VaultCommand, current: Saved, send: vault.Send): Promise<Reply> {
    if (command.action === 'confirm' && current.session.roster && current.joining?.fingerprint === command.fingerprint) {
      const confirmed = { ...current, joining: undefined }
      const context = { ...this.options, send, commit: (s: Saved) => this.commit(s) }
      await this.commit(confirmed)
      this.issue = ''
      await exchange(context, confirmed)
      return {}
    }
    if (command.action !== 'sync' && command.action !== 'resume') throw new Error('Not approved')
    if (!current.session.roster) {
      const { session } = await vault.pull(send, current.session)
      await this.commit({ ...current, session })
    }
    return {}
  }

  private async act(command: VaultCommand): Promise<Reply> {
    if (this.locked && command.action === 'archive') {
      await this.options.storage.archive()
      this.locked = false
      this.state = null
      this.resetTicket()
      return {}
    }
    if (this.locked && command.action === 'sync') {
      await this.load()
      if (!this.locked) return {}
    }
    if (this.locked) throw new Error('Keychain unavailable')
    if (command.action === 'createConfirmed') return this.create()
    if (command.action === 'cancelCreate') {
      this.clearSetup()
      return {}
    }
    if ('endpoint' in command) {
      this.clearSetup()
      return this.enroll(command)
    }
    const current = this.state
    if (!current) throw new Error('Not paired')
    if (command.action === 'disconnect') {
      await this.options.storage.forget()
      this.state = null
      this.resetTicket()
      return {}
    }
    if (command.action === 'pause') {
      this.resetTicket()
      await this.commit({ ...current, paused: true })
      return {}
    }
    if (command.action === 'resume') await this.commit({ ...current, paused: false })
    else if (current.paused) throw new Error('Paused')
    const send = this.options.connect(current.endpoint)
    if (current.joining) return this.guest(command, { ...current, paused: false }, send)
    if (command.action === 'restore') {
      await restorePrevious({ ...this.options, send, commit: (s) => this.commit(s) }, current, command.id)
      return {}
    }
    if (['sync', 'resume', 'resolve'].includes(command.action)) {
      const context = { ...this.options, send, commit: (s: Saved) => this.commit(s) }
      await exchange(context, { ...current, paused: false }, command.action === 'resolve' ? command : undefined)
      return {}
    }
    return this.membership(command, current, send)
  }

  private async run(command: VaultCommand): Promise<VaultReply> {
    if (this.stopped) return this.reply({ error: 'Collapse is closing.' })
    clearTimeout(this.timer)
    this.busy = true
    let result: Reply
    try {
      result = await this.act(command)
      if (['sync', 'resume', 'resolve', 'disconnect'].includes(command.action)) this.issue = ''
    } catch (error) {
      const message = explain(error, command.action)
      if (['sync', 'resume', 'resolve'].includes(command.action)) this.issue = message
      result = { error: message }
    } finally {
      this.busy = false
      this.schedule()
    }
    return this.reply(result)
  }

  private schedule(delay?: number) {
    clearTimeout(this.timer)
    if (!this.state || this.state.paused || this.stopped) return
    const wait = this.state.joining ? JOIN_INTERVAL : INTERVAL
    this.timer = setTimeout(() => {
      void this.command({ action: 'sync' })
    }, delay ?? wait)
    this.timer.unref()
  }

  start(): Promise<void> {
    return (this.initialized ??= this.load().then(() => this.schedule(0)))
  }
  stop() {
    this.clearSetup()
    this.stopped = true
    clearTimeout(this.timer)
  }
  async delivery(){
    await this.start()
    const view=this.status()
    const {state,lastSync,message,conflicts}=view
    const status={state,lastSync,message,conflicts:conflicts.length}
    const saved=this.state
    if(!saved||this.locked||saved.joining||this.busy)return {...status,unsent:null}
    try{
      const records=await this.options.lock(()=>readRecords(this.options.data,saved.base))
      if(this.state!==saved)return {...status,unsent:null}
      const keys=new Set([...Object.keys(saved.base),...Object.keys(records)])
      const blocked=new Set(conflicts.map(c=>c.key))
      const unsent=[...keys].filter(k=>!blocked.has(k)&&records[k]!==saved.base[k]).length
      return {...status,unsent}
    }catch{
      return {...status,unsent:null,message:'Could not check unsent records. Review Device Sync.'}
    }
  }
  async command(raw: unknown): Promise<VaultReply> {
    await this.start()
    const parsed = commandSchema.safeParse(raw)
    if (!parsed.success) return this.reply({ error: 'Check the address, consent and codes.' })
    if (parsed.data.action === 'status') return this.reply()
    const next = this.chain.then(() => this.run(parsed.data))
    this.chain = next.then(
      () => undefined,
      () => {
        this.issue = 'Sync interrupted. Check device storage.'
      }
    )
    return next
  }
}
