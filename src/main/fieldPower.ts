import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { PowerSample } from '../shared/field'

export function parseBattery(text:string){
  const raw=/InternalBattery[^\n]*?\s(\d{1,3})%;\s*([^;\n]+)/i.exec(text)
  const pct=Number(raw?.[1])
  const state=raw?.[2]?.trim().toLowerCase()??''
  return {
    level:pct>=0&&pct<=100?pct:null,
    source:text.includes("'AC Power'")?'AC':text.includes("'Battery Power'")?'Battery':'Unknown',
    state:['charging','discharging','charged','not charging','finishing charge'].includes(state)?state:'unknown',
  }
}

export function powerGate(){
  let controller=new AbortController()
  const set=(value:boolean)=>{
    if(value) controller.abort()
    else if(controller.signal.aborted)controller=new AbortController()
  }
  const protect=(send:typeof fetch):typeof fetch=>async(input,init)=>{
    const active=controller.signal
    if(active.aborted)throw new Error('Reserve mode is on. Turn it off to use AI.')
    const signal=init?.signal?AbortSignal.any([active,init.signal]):active
    return send(input,{...init,signal})
  }
  return {set,protect,enabled:()=>controller.signal.aborted}
}
export const reserve=powerGate()

type Metric={cpu:{percentCPUUsage:number},memory:{workingSetSize:number}}
const interval=15_000
export function monitor(metrics:()=>Metric[],thermal:()=>string) {
  let previous:PowerSample|undefined
  let pending:Promise<PowerSample>|undefined
  async function sample():Promise<PowerSample>{
    let hasBaseline=previous?.cpu!=null
    if(!hasBaseline) {
      hasBaseline=await Promise.resolve().then(metrics).then(rows=>rows.length>0,()=>false)
      await new Promise(resolve=>setTimeout(resolve,450))
    }
    const battery=await promisify(execFile)('/usr/bin/pmset',['-g','batt'],{timeout:2000,maxBuffer:4096})
      .then(({stdout})=>parseBattery(stdout),()=>parseBattery(''))
    const processes=await Promise.resolve().then(metrics).catch(()=>[] as Metric[])
    const heat=await Promise.resolve().then(thermal).catch(()=>'unknown')
    const memory=processes.reduce((sum,p)=>sum+p.memory.workingSetSize,0)
    const cpu=processes.reduce((sum,p)=>sum+p.cpu.percentCPUUsage,0)
    return {at:Date.now(),...battery,thermal:heat,memory:memory>0?Math.round(memory/1024):null,
      cpu:hasBaseline&&processes.length>0&&Number.isFinite(cpu)&&cpu>=0?Math.round(cpu*10)/10:null,reserve:reserve.enabled()}
  }
  return async()=>{
    if(!previous||Date.now()-previous.at>=interval){
      pending??=sample().finally(()=>{pending=undefined})
      previous=await pending
    }
    return {...previous,reserve:reserve.enabled()}
  }
}
