import { allTasks, type PlanView } from './plan'
import { checkedSupplies } from './inventoryAllocation'

/** Whitelist fields for both the preview and the print surface. No roster, coordinates, source text or device identifiers. */
export function handout(view:PlanView,includeText:boolean){
  const tasks=allTasks(view.plan).map((task,i)=>({
    done:task.done,
    label:includeText?task.title:'Task '+(i+1)+' _______________________',
  }))
  const supplies=checkedSupplies(view.supplies).filter(line=>line.status!=='have').map((line,i)=>{
    const name=includeText?line.name:'Item '+(i+1)+' __________'
    const amount=includeText&&line.missingQuantity!=null?String(line.missingQuantity)+' '+line.unit:'check amount'
    return [name,line.priority,amount].join(' · ')
  })
  return {tasks,supplies,unavailable:!!view.supplyIssue}
}
