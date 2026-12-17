// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import VaultSetup from '../src/renderer/src/components/vault/VaultSetup.vue'

it('REQ-PILOT shows the scope and clears consent when changing provider', async () => {
  const hostedOrigin = 'https://relay.example.org'
  const panel = mount(VaultSetup, { props: { hostedOrigin, busy: false } })
  expect(panel.text()).toContain('100 groups')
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
