import { computed, onMounted,onUnmounted, shallowRef, ref } from 'vue'
import type { PowerSample } from '../../shared/field'
const history=shallowRef<PowerSample[]>([])
const latest=computed(()=>history.value.at(-1))
const limit=40
const period=30_000
export function usePower(){
  const busy=ref(false)
  const error=ref('')
  async function sample(next?:boolean){
    if(busy.value||!window.lbc.power)return
    busy.value=true
    try {
      const result=await window.lbc.power(next)
      if(!result.ok)throw new Error(result.reason)
      const recent=history.value.filter(row=>row.at!==result.value.at&&result.value.at-row.at<=limit*period)
      history.value=[...recent,result.value].slice(-limit)
      error.value=''
    }catch{error.value='Readings unavailable. Check again before relying on Reserve mode.'}
    finally{busy.value=false}
  }
  let interval:ReturnType<typeof setInterval>
  onMounted(()=>{
    void sample()
    interval=setInterval(()=>{if(!document.hidden)void sample()},period)
  })
  onUnmounted(()=>clearInterval(interval))
  return {history,latest,busy,error,sample}
}
