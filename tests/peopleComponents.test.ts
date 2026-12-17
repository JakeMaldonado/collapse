// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PeopleScreen from '../src/renderer/src/screens/PeopleScreen.vue'
import type { Person } from '../src/shared/people'

const person = (name: string, extra: Partial<Person> = {}): Person => ({ id: `id-${name}`, name, age: null, role: '', skills: [], conditions: [], needs: [], capacity: 'full', notes: '', addedAt: 't', ...extra })

function open(initial: Person[], result?: (changes: unknown[]) => unknown) {
  const calls: unknown[][] = []
  ;(globalThis as unknown as { window: { lbc: unknown } }).window.lbc = {
    listPeople: async () => initial,
    applyPeople: async (changes: unknown[]) => (calls.push(changes), result ? result(changes) : { ok: true, value: initial }),
  }
  return { calls, wrapper: mount(PeopleScreen) }
}

describe('People screen', () => {
  it('REQ-PPL-1 adding a person sends name, age, role, skills, conditions, needs, capacity and notes', async () => {
    const saved = person('Sam', { age: 41, skills: ['first aid', 'cooking'] })
    const { wrapper, calls } = open([], () => ({ ok: true, value: [saved] }))
    await flushPromises()
    expect(wrapper.find('[data-people-summary]').exists()).toBe(false)
    await wrapper.get('[data-add-person]').trigger('click')
    await wrapper.get('[data-person-name]').setValue('Sam')
    await wrapper.get('[data-person-age]').setValue('41')
    await wrapper.get('[data-person-role]').setValue('nurse')
    await wrapper.get('[data-person-skills]').setValue('first aid, cooking; first aid')
    await wrapper.get('[data-person-conditions]').setValue('asthma')
    await wrapper.get('[data-person-needs]').setValue('inhaler')
    await wrapper.get('[data-person-capacity]').setValue('light')
    await wrapper.get('[data-person-notes]').setValue('Calm')
    await wrapper.get('[data-person-form]').trigger('submit')
    await flushPromises()
    expect(calls).toEqual([[{ op: 'add', person: { name: 'Sam', age: 41, role: 'nurse', skills: ['first aid', 'cooking'], conditions: ['asthma'], needs: ['inhaler'], capacity: 'light', notes: 'Calm' } }]])
    expect(wrapper.find('[data-person-form]').exists()).toBe(false)
    expect(wrapper.get('[data-person="Sam"]').text()).toContain('Skills: first aid, cooking')
  })

  it('REQ-PPL-1 editing sends an update for that person, and a refused change says why and keeps the form open', async () => {
    const { wrapper, calls } = open([person('Sam', { conditions: ['asthma'] })], () => ({ ok: false, reason: 'That person is no longer in the list.' }))
    await flushPromises()
    await wrapper.get('[data-edit-person]').trigger('click')
    expect((wrapper.get('[data-person-conditions]').element as HTMLInputElement).value).toBe('asthma')
    await wrapper.get('[data-person-capacity]').setValue('care')
    await wrapper.get('[data-person-form]').trigger('submit')
    await flushPromises()
    expect(calls[0]).toMatchObject([{ op: 'update', id: 'id-Sam', person: { name: 'Sam', capacity: 'care', age: null } }])
    expect(wrapper.get('[role="alert"]').text()).toBe('That person is no longer in the list.')
    expect(wrapper.find('[data-person-form]').exists()).toBe(true)
  })

  it('REQ-PPL-6 shows the headcount, who can work, and each skill and need with who has it', async () => {
    const { wrapper } = open([person('Sam', { skills: ['first aid'], needs: ['inhaler'], conditions: ['asthma'] }), person('Alex', { skills: ['First aid', 'hunting'] }), person('Mina', { age: 9, capacity: 'care' })])
    await flushPromises()
    expect(wrapper.get('[data-people-summary]').text().replace(/\s+/g, ' ')).toBe('3people2able for any work0light duties1need care1under 14'.replace(/(\d)([a-z])/g, '$1$2'))
    expect(wrapper.get('[data-skill="first aid"]').text()).toBe('first aid — Sam, Alex')
    expect(wrapper.get('[data-need="inhaler"]').text()).toBe('inhaler — Sam')
    expect(wrapper.get('[data-person="Mina"] [data-capacity]').text()).toBe('Needs care')
    expect(wrapper.get('[data-person="Sam"] [data-conditions]').text()).toBe('Conditions: asthma')
  })
})
