// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import VaultSetup from '../src/renderer/src/components/vault/VaultSetup.vue'

it('REQ-PILOT shows the scope and clears consent when changing provider', async () => {
  const hostedOrigin = 'https://relay.example.org'
  const panel = mount(VaultSetup, { props: { hostedOrigin, busy: false } })
  expect(panel.text()).toContain('5 Macs per group')
  expect(panel.text()).toContain('90 days')
  expect(panel.find('#secret').exists()).toBe(false)
  await panel.trigger('submit')
  expect(panel.emitted('act')).toBeUndefined()
  await panel.get('[data-consent]').setValue(true)
  await panel.trigger('submit')
  expect(panel.emitted('act')).toEqual([[{ action:'create', setup:'public', consent:true, endpoint:hostedOrigin }]])
  await panel.get('[data-consent]').setValue(true)
  await panel.get('[data-private]').trigger('click')
  expect(panel.find('#secret').exists()).toBe(true)
  expect(panel.get('[data-connect]').attributes('disabled')).toBeDefined()
  panel.unmount()
})

it('REQ-VAULT-1 supports a manually supplied public relay without a pilot quota or setup token', async () => {
  const panel = mount(VaultSetup, { props: { busy: false } })
  expect(panel.get('[data-public]').text()).toBe('Public relay')
  await panel.get('[data-public]').trigger('click')
  expect(panel.text()).not.toMatch(/100 groups|pilot/i)
  expect(panel.text()).toContain('90 days')
  expect(panel.find('#secret').exists()).toBe(false)
  await panel.get('#endpoint').setValue('https://relay.example.org')
  await panel.get('[data-consent]').setValue(true)
  await panel.trigger('submit')
  expect(panel.emitted('act')).toEqual([[{
    action: 'create', setup: 'public', consent: true, endpoint: 'https://relay.example.org',
  }]])
  panel.unmount()
})
