// @vitest-environment happy-dom
import { expect, it, afterEach, vi } from 'vitest'
import { SCREENS } from '../src/renderer/src/screens'

import { flushPromises, mount } from '@vue/test-utils'
import DeviceSync from '../src/renderer/src/screens/DeviceSyncScreen.vue'
import type { VaultCommand, VaultReply, VaultStatus } from '../src/shared/vault'

it('REQ-VAULT-1 makes login-free Device Sync discoverable in the sidebar', () => {
  expect(SCREENS).toContainEqual(expect.objectContaining({ id: 'sync', label: 'Device Sync', milestone: null }))
})

const off: VaultStatus = { state:'off', message:'Local only', members:[], conflicts:[] }
const owner: VaultStatus = { ...off, state:'ready', id:'one', owner:'one', members:['one','two'] }
const setup = 'w'.repeat(43)
const recovery = 'r'.repeat(43)
const endpoint = 'https://example.org'

async function screen(status: VaultStatus, respond: (cmd: VaultCommand) => VaultReply = () => ({status})) {
  const vault = vi.fn(async (cmd:VaultCommand) => cmd.action === 'status' ? { status } : respond(cmd))
  Object.defineProperty(window, 'lbc', { configurable:true, writable:true, value:{ vault } })
  const wrapper = mount(DeviceSync)
  await flushPromises()
  const get = (sel:string) => wrapper.get(sel)
  const click = async (sel:string) => { await get(sel).trigger('click'); await flushPromises() }
  const disabled = (sel:string) => get(sel).attributes('disabled') !== undefined
  const connect = async () => { await get('[data-vault-setup]').trigger('submit'); await flushPromises() }
  const fill = async (value:string) => {
    await get('#endpoint').setValue(endpoint)
    await get('#secret').setValue(value)
    await get('[data-consent]').setValue(true)
  }
  return { vault, wrapper, click, get, disabled, connect, fill }
}

afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(window,'lbc')
})

it('REQ-VAULT-1 requires explicit consent and displays the recovery code once, even if the relay acknowledgement was lost', async () => {
  const { wrapper, vault, get, click, connect, disabled } = await screen(off, () => ({ status:off, recovery, error:'No receipt' }))
  expect(wrapper.text()).toContain('Conversations, downloaded content')
  expect(wrapper.text()).toContain('health details')
  await get('#endpoint').setValue(endpoint)
  await get('#secret').setValue(setup)
  await connect()
  expect(vault).toHaveBeenCalledTimes(1)
  await get('[data-consent]').setValue(true)
  await connect()
  expect(vault).toHaveBeenLastCalledWith({action:'create', consent:true, endpoint, setup})
  expect(get('dialog').text()).toContain(recovery)
  expect(get('dialog').text()).toContain('wasn’t confirmed')
  expect(disabled('[data-dismiss]')).toBe(true)
  await get('[data-saved]').setValue(true)
  await click('[data-dismiss]')
  expect(wrapper.text()).not.toContain(recovery)
  expect((get('#secret').element as HTMLInputElement).value).toBe('')
  expect(disabled('[data-connect]')).toBe(true)
  wrapper.unmount()
})

it('REQ-VAULT-2 joins only after verifying owner and relay, then shows the guest proof and fingerprint', async () => {
  const { wrapper, get, vault, click, fill, connect } = await screen(off, () => ({
    status:{...off,state:'joining'}, proof:'test-proof', fingerprint:'test-fingerprint',
  }))
  await click('[data-mode=join]')
  await fill('test-invite')
  await connect()
  expect(vault).toHaveBeenCalledTimes(1)
  await get('[data-trust]').setValue(true)
  await get('#endpoint').setValue('https://example.net')
  expect((get('[data-trust]').element as HTMLInputElement).checked).toBe(false)
  await fill('test-invite')
  await get('[data-trust]').setValue(true)
  await connect()
  expect(vault).toHaveBeenLastCalledWith({action:'join', consent:true, endpoint, invite:'test-invite'})
  expect(get('[data-fingerprint]').text()).toBe('test-fingerprint')
  expect((get('textarea').element as HTMLTextAreaElement).value).toBe('test-proof')
  expect(wrapper.find('[data-invite]').exists()).toBe(false)
  wrapper.unmount()
})

it('REQ-VAULT-2 requires a case-sensitive match before confirming a guest', async () => {
  const { wrapper, click, get, vault, disabled } = await screen(owner, cmd => ({
    status:owner, invite:cmd.action === 'invite' ? 'invite' : undefined, fingerprint:cmd.action === 'check' ? 'fPrint' : undefined,
  }))
  await click('[data-invite]')
  await get('#proof').setValue('mock-proof')
  await click('[data-check]')
  expect(vault).toHaveBeenLastCalledWith({action:'check', proof:'mock-proof'})
  expect(wrapper.text()).not.toContain('fPrint')
  await get('#fingerprint').setValue('fprint')
  expect(disabled('[data-admit]')).toBe(true)
  await get('#fingerprint').setValue('fPrint')
  await click('[data-admit]')
  expect(vault).toHaveBeenLastCalledWith({action:'admit', fingerprint:'fPrint'})
  expect(wrapper.find('#fingerprint').exists()).toBe(false)
  expect(get('[data-approved]').text()).toBe('fPrint')
  wrapper.unmount()
})

it('REQ-VAULT-3 requires separate confirmation to replace other devices during recovery', async () => {
  const { wrapper, click, fill, get, vault, connect } = await screen(off, () => ({status:owner}))
  await click('[data-mode=recover]')
  await fill(recovery)
  await connect()
  expect(vault).toHaveBeenCalledTimes(1)
  await get('[data-replace]').setValue(true)
  await connect()
  expect(vault).toHaveBeenLastCalledWith({action:'recover', endpoint, recovery, consent:true})
  expect(wrapper.text()).not.toContain(recovery)
  wrapper.unmount()
})

it('REQ-VAULT-3 gates revocation and disconnect, and hides invitations while paused', async () => {
  const { wrapper, click, vault } = await screen(owner, cmd => ({status:cmd.action==='pause' ? {...owner,state:'paused'} : owner}))
  await click('[data-sync-now]')
  expect(vault).toHaveBeenLastCalledWith({action:'sync'})
  await click('[data-pause]')
  expect(wrapper.find('[data-invite]').exists()).toBe(false)
  await click('[data-resume]')
  await click('[data-revoke]')
  expect(vault).toHaveBeenLastCalledWith({action:'resume'})
  await click('[data-confirm]')
  expect(vault).toHaveBeenLastCalledWith({action:'revoke', id:'two'})
  await click('[data-disconnect]')
  expect(vault).toHaveBeenLastCalledWith({action:'revoke', id:'two'})
  await click('[data-confirm]')
  expect(vault).toHaveBeenLastCalledWith({action:'disconnect'})
  wrapper.unmount()
})

it('REQ-VAULT-4 shows a conflicting deletion and requires confirmation with a current token', async () => {
  const status = {...owner, conflicts:[{ key:'note/example', token:'a'.repeat(43), local:'{"body":"local"}', remote:null }]}
  const { wrapper, click, vault } = await screen(status)
  expect(wrapper.text()).toContain('Deleted')
  await click('[data-choice=remote]')
  expect(vault).toHaveBeenCalledTimes(1)
  await click('[data-resolve]')
  expect(vault).toHaveBeenLastCalledWith({action:'resolve', key:'note/example', token:'a'.repeat(43), choice:'remote'})
  wrapper.unmount()
})

it('REQ-VAULT-4 stops status polling when leaving Device Sync', async () => {
  vi.useFakeTimers({toFake:['setInterval','clearInterval']})
  const { vault, wrapper } = await screen(owner)
  await vi.advanceTimersByTimeAsync(5000)
  expect(vault).toHaveBeenCalledTimes(2)
  wrapper.unmount()
  await vi.advanceTimersByTimeAsync(5000)
  expect(vault).toHaveBeenCalledTimes(2)
})

it('REQ-VAULT-2 waits for owner approval, then the guest must check the fingerprint before enabling sync', async () => {
  const status:VaultStatus = { ...off, state:'joining' }
  const { wrapper, click, vault } = await screen(status, cmd => cmd.action==='sync'
    ? {status:{...status, approved:true}, proof:'proof', fingerprint:'abc'}
    : {status:{...owner, id:'two'}})
  expect(wrapper.find('[data-confirm-guest]').exists()).toBe(false)
  await click('[data-sync-now]')
  expect(wrapper.get('[data-fingerprint]').text()).toBe('abc')
  expect(vault).toHaveBeenCalledTimes(2)
  await click('[data-confirm-guest]')
  expect(vault).toHaveBeenLastCalledWith({action:'confirm', fingerprint:'abc'})
  expect(wrapper.find('[data-confirm-guest]').exists()).toBe(false)
  expect(wrapper.find('[data-invite]').exists()).toBe(false)
  wrapper.unmount()
})

const staged = { status: off, prepared: true, recovery }

it('REQ-VAULT-5 confirms creation only after a separate recovery acknowledgement', async () => {
  const { wrapper, fill, connect, get, disabled, click, vault } = await screen(off, cmd =>
    cmd.action === 'create' ? staged : { status: owner })
  await fill(setup)
  await connect()
  expect(vault).toHaveBeenCalledTimes(2)
  expect(get('dialog').text()).toContain('before contacting the relay')
  expect(disabled('[data-create-confirmed]')).toBe(true)
  await get('[data-saved]').setValue(true)
  expect(vault).toHaveBeenCalledTimes(2)
  await click('[data-create-confirmed]')
  expect(vault).toHaveBeenLastCalledWith({ action:'createConfirmed' })
  expect(wrapper.text()).not.toContain(recovery)
  expect(wrapper.text()).toContain('Connected')
  wrapper.unmount()
})

it.each(['button', 'escape', 'leave'])('REQ-VAULT-5 cancels staged creation on %s even after ticking Saved', async way => {
  const { wrapper, fill, connect, get, click, vault } = await screen(off, cmd =>
    cmd.action === 'create' ? staged : { status: off })
  await fill(setup)
  await connect()
  await get('[data-saved]').setValue(true)
  if (way === 'escape') await get('dialog').trigger('cancel')
  else if (way === 'button') await click('[data-cancel-create]')
  else wrapper.unmount()
  await flushPromises()
  expect(vault).toHaveBeenCalledTimes(3)
  expect(vault).toHaveBeenLastCalledWith({action:'cancelCreate'})
  if (way === 'leave') return
  expect(wrapper.text()).not.toContain(recovery)
  wrapper.unmount()
})

it('REQ-VAULT-5 suggests recovery after a lost setup receipt and never retries automatically', async () => {
  const { wrapper, fill, connect, get, click, vault } = await screen(off, cmd =>
    cmd.action === 'create' ? staged : { status: off, error: 'No receipt.' })
  await fill(setup)
  await connect()
  await get('[data-saved]').setValue(true)
  await click('[data-create-confirmed]')
  expect(wrapper.text()).toContain('Recover')
  expect(wrapper.text()).toContain('saved code')
  expect(wrapper.text()).not.toContain(recovery)
  expect(vault.mock.calls.filter(([cmd]) => cmd.action === 'createConfirmed')).toHaveLength(1)
  wrapper.unmount()
})

it('REQ-VAULT-6 compares checkpoints and explains how to recognize a persistent fork', async () => {
  const { wrapper, get } = await screen({...owner, state:'pending', checkpoint:'test-checkpoint'})
  expect(get('[data-checkpoint]').text()).toBe('test-checkpoint')
  expect(wrapper.text()).toContain('fork')
  expect(wrapper.text()).toContain('Sync now')
  wrapper.unmount()
})

it('REQ-VAULT-7 shows restore history and waits for confirmation before calling restore', async () => {
  const row = {id:'f80886db-6c84-42d5-9c58-71d6799b4384',key:'note/sample',at:'2026-12-01T10:00:00Z'}
  const { wrapper, vault, click } = await screen({...owner,history:[row]})
  expect(wrapper.text()).toContain('Restore recent changes')
  await click('.entry button')
  expect(vault).toHaveBeenCalledTimes(1)
  await click('.entry .primary')
  expect(vault).toHaveBeenLastCalledWith({ action:'restore', id:row.id })
  wrapper.unmount()
})

it('REQ-VAULT-2 asks the owner to resolve conflicts before inviting a Mac', async () => {
  const conflict = {key:'note/example',token:'t'.repeat(43),local:'{}',remote:null}
  const { wrapper } = await screen({...owner,conflicts:[conflict]})
  expect(wrapper.text()).toContain('Resolve conflicts')
  expect(wrapper.find('[data-invite]').exists()).toBe(false)
  wrapper.unmount()
})

it('REQ-VAULT-2 sends cloneable confirmations over Electron IPC',async()=>{
  const {wrapper,vault,click} = await screen(owner)
  await click('[data-disconnect]')
  await click('[data-confirm]')
  expect(structuredClone(vault.mock.calls.at(-1)![0])).toEqual({action:'disconnect'})
  wrapper.unmount()
})
