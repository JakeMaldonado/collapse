import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { checkpoint } from './vault/durable'

const note=z.strictObject({title:z.string().max(120),body:z.string().max(200_000)})
const route=z.strictObject({
  id:z.string().max(120).nullable(),name:z.string().max(300),note:z.string().max(5000),
  waypoints:z.array(z.strictObject({lat:z.number().min(-90).max(90),lon:z.number().min(-180).max(180)})).max(1000),
})
const request=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('note'),data:note.nullish()}),
  z.strictObject({kind:z.literal('route'),data:route.nullish()}),
])
export async function localDraft(dir:string,raw:unknown){
  const {kind,data}=request.parse(raw)
  const file=path.join(dir,'draft-'+kind+'-local.json')
  if(data!==undefined){
    await checkpoint(file,JSON.stringify(data))
    return {}
  }
  try {
    const saved=request.parse({kind,data:JSON.parse(await fs.readFile(file,'utf8'))})
    return saved.data?{[kind]:saved.data}:{}
  }catch(error){
    if((error as NodeJS.ErrnoException).code==='ENOENT')return {}
    throw new Error('Draft unavailable. Check this data folder.')
  }
}
