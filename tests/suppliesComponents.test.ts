// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ProposalBlock from '../src/renderer/src/blocks/ProposalBlock.vue'
import SuppliesBlock from '../src/renderer/src/blocks/SuppliesBlock.vue'
import type { Proposal, SuppliesBlock as SuppliesBlockData, SupplyLine } from '../src/shared/blocks/types'

const line = (name: string, status: SupplyLine['status'], extra: Partial<SupplyLine> = {}): SupplyLine => ({ name, quantity: null, unit: '', priority: 'important', why: '', substitutes: [], status, haveQuantity: null, missingQuantity: null, matched: [], ...extra })
const BLOCK: SuppliesBlockData = {
  type: 'supplies',
  title: 'A week outdoors',
  lines: [
    line('Stove', 'missing', { quantity: 1, missingQuantity: 1, haveQuantity: 0, priority: 'critical', why: 'To melt snow.', substitutes: ['wood fire kit'] }),
    line('Rice', 'partial', { quantity: 5, unit: 'kg', haveQuantity: 3, missingQuantity: 2, matched: ['Rice'] }),
    line('Tent', 'substitute', { matched: ['Tarp'], substitutes: ['tarp'] }),
    line('Sleeping bag', 'have', { matched: ['Sleeping bag (-30)'] }),
  ],
}
const PROPOSAL: Proposal = {
  id: 'p1',
  kind: 'inventory',
  summary: 'Add what you found',
  status: 'pending',
  changes: [{ label: 'Add Bandages', detail: '12 · Medical', payload: {} }, { label: 'Add Iodine', detail: '', payload: {} }, { label: 'Remove Old rope', detail: '', payload: {} }],
}
const cells = (row: { findAll(selector: string): { text(): string }[] }) => row.findAll('td').slice(1).map((cell) => cell.text())

describe('supplies block', () => {
  it('REQ-INV-6 shows what is still to get, with need, have and missing, why it matters and what could substitute', () => {
    const wrapper = mount(SuppliesBlock, { props: { block: BLOCK } })
    expect(wrapper.get('.title').text()).toBe('A week outdoors')
    expect(wrapper.get('[data-supplies-count]').text()).toBe('3 to get · 1 already have')
    const rows = wrapper.findAll('[data-supply]')
    expect(rows.map((row) => [row.attributes('data-supply'), row.attributes('data-status')])).toEqual([['Stove', 'missing'], ['Rice', 'partial'], ['Tent', 'substitute']])
    expect(cells(rows[0]!)).toEqual(['1', '0', '1'])
    expect(cells(rows[1]!)).toEqual(['5 kg', '3 kg', '2 kg'])
    expect(rows[0]!.text()).toContain('Critical')
    expect(rows[0]!.text()).toContain('To melt snow.')
    expect(rows[0]!.text()).toContain('Could substitute: wood fire kit')
    expect(rows[2]!.get('[data-substitute-have]').text()).toBe('You have Tarp, which can stand in.')
  })

  it('REQ-INV-6 leaves what the inventory already covers out of the list, behind a toggle', async () => {
    const wrapper = mount(SuppliesBlock, { props: { block: BLOCK } })
    expect(wrapper.find('[data-covered]').exists()).toBe(false)
    await wrapper.get('[data-toggle-covered]').trigger('click')
    expect(wrapper.get('[data-covered="Sleeping bag"]').text()).toContain('from your supplies: Sleeping bag (-30)')
    const allSet = mount(SuppliesBlock, { props: { block: { ...BLOCK, lines: [BLOCK.lines[3]!] } } })
    expect(allSet.get('[data-supplies-all-set]').text()).toBe('Your supplies already cover everything on this list.')
    expect(allSet.find('table').exists()).toBe(false)
  })
})

describe('proposal block', () => {
  const mountWith = (resolve: (id: string, accept: boolean, chosen?: number[]) => unknown) => {
    const calls: unknown[][] = []
    ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = {
      resolveProposal: async (...args: [string, boolean, number[]?]) => {
        calls.push(args)
        return resolve(...args)
      },
    }
    return { calls, wrapper: mount(ProposalBlock, { props: { block: { type: 'proposal' as const, proposal: PROPOSAL } } }) }
  }

  it('REQ-AI-8 lists each suggested change and applies only the ones left ticked when accepted', async () => {
    const { wrapper, calls } = mountWith((_id, accept) => ({ ok: true, value: { ...PROPOSAL, status: accept ? 'accepted' : 'rejected' } }))
    expect(wrapper.findAll('[data-proposal-change]').map((change) => change.text())).toEqual(['Add Bandages12 · Medical', 'Add Iodine', 'Remove Old rope'])
    expect(wrapper.text()).toContain('Nothing changes until you accept.')
    await wrapper.findAll('input[type="checkbox"]')[2]!.trigger('change')
    expect(wrapper.get('[data-proposal-accept]').text()).toBe('Accept 2')
    await wrapper.get('[data-proposal-accept]').trigger('click')
    await flushPromises()
    expect(calls).toEqual([['p1', true, [0, 1]]])
    expect(wrapper.get('[data-proposal-outcome]').text()).toBe('Accepted: 2 changes made to your supplies.')
    expect(wrapper.find('[data-proposal-accept]').exists()).toBe(false)
    expect(wrapper.emitted('resolved')?.[0]?.[0]).toMatchObject({ status: 'accepted' })
  })

  it('REQ-AI-8 rejecting says nothing was changed, and a failure leaves the choice open', async () => {
    const rejected = mountWith((_id, accept) => ({ ok: true, value: { ...PROPOSAL, status: accept ? 'accepted' : 'rejected' } }))
    await rejected.wrapper.get('[data-proposal-reject]').trigger('click')
    await flushPromises()
    expect(rejected.calls[0]!.slice(0, 2)).toEqual(['p1', false])
    expect(rejected.wrapper.get('[data-proposal-outcome]').text()).toBe('Rejected: nothing was changed.')

    const failed = mountWith(() => ({ ok: false, reason: 'That suggestion is no longer waiting.' }))
    await failed.wrapper.get('[data-proposal-accept]').trigger('click')
    await flushPromises()
    expect(failed.wrapper.get('[data-proposal-problem]').text()).toBe('That suggestion is no longer waiting.')
    expect(failed.wrapper.find('[data-proposal-accept]').exists()).toBe(true)
  })
})
