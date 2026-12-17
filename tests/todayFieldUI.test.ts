// @vitest-environment happy-dom
import { flushPromises,mount } from '@vue/test-utils'
import { expect,it,vi } from 'vitest'
import Today from '../src/renderer/src/screens/TodayScreen.vue'
import Power from '../src/renderer/src/screens/PowerScreen.vue'
import { handout } from '../src/shared/handout'
import type { PlanView } from '../src/shared/plan'

const view={plan:{id:'plan-a',title:'Private title',situation:{constraints:['Participating: River'],people:1,place:'Private home'},phases:[{tasks:[{id:'a',title:'Call River',who:['River'],done:false,hazards:[]}]}]},supplies:[]} as unknown as PlanView
function fixture(){
 const household=vi.fn(async()=>({ok:true,value:{view,plans:[{id:'plan-a',title:'Private title'}],people:[{name:'River',id:'r',needs:['Charger'],age:7}],selected:'plan-a',review:'changed',stamp:'hash'}}))
 const power=vi.fn(async(reserve=false)=>({ok:true,value:{at:1,level:45,source:'Battery',state:'discharging',cpu:5,memory:470,thermal:'nominal',reserve}}))
 Object.defineProperty(window,'lbc',{configurable:true,value:{household,power,onPlansChanged:()=>()=>{},vault:async()=>({status:{state:'off',conflicts:[]}})}})
 return {power,household}
}
it('REQ-FIELD-2 shows changes without exposing personal dependencies on the default screen',async()=>{
 fixture()
 const page=mount(Today)
 await flushPromises()
 expect(page.text()).toMatch(/changed/i)
 expect(page.text()).not.toContain('Charger')
 await page.get('[data-needs]').trigger('click')
 expect(page.text()).toContain('Charger')
 page.unmount()
})
it('REQ-FIELD-2 printable fields exclude sensitive context and opt-in labels',()=>{
 const preview=JSON.stringify(handout(view,false))
 expect(preview).not.toMatch(/River|Private/)
 expect(JSON.stringify(handout(view,true))).not.toContain('Private home')
})
it('REQ-POWER-1 offers reversible reserve and labels a measured battery',async()=>{
 const {power}=fixture()
 const page=mount(Power)
 await flushPromises()
 expect(page.text()).toContain('45%')
 await page.get('[data-reserve]').trigger('click')
 await flushPromises()
 expect(power).toHaveBeenLastCalledWith(true)
 await page.get('[data-reserve]').trigger('click')
 await flushPromises()
 expect(power).toHaveBeenLastCalledWith(false)
 page.unmount()
})
