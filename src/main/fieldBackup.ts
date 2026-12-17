import { privateFolder } from '../shared/privateFolder'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { readRecords, applyRecords, validateRecords, type Records } from './vaultRecords'
import { checkpoint } from './vault/durable'

const maximum = 64 * 1024 * 1024
const manifest = z.strictObject({
  format: z.literal('collapse-records-1'), created: z.iso.datetime(),
  records: z.record(z.string(),z.string()), checksum: z.string().regex(/^[a-f0-9]{64}$/),
})
const digest = (created: string, data: Records) =>
  createHash('sha256').update(JSON.stringify([created,data])).digest('hex')
const summary = (file:string,records: Records) => ({path:file,count:Object.keys(records).length})

async function verified(file: string) {
  const h = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await h.stat()
    if (!stat.isFile() || stat.size > maximum) throw new Error('Select a records backup up to 64 MiB.')
    const data = manifest.parse(JSON.parse(await h.readFile('utf8')))
    validateRecords(data.records)
    if (digest(data.created,data.records) !== data.checksum) throw new Error('This copy failed its integrity check.')
    return data.records
  } finally {
    await h.close()
  }
}

/** A local, readable export. Never include sync history, keys, settings or device identity. */
export async function backupRecords(dir:string, destination:string) {
  const records = await readRecords(dir)
  validateRecords(records)
  const created = new Date().toISOString()
  const data = JSON.stringify({format:'collapse-records-1',created,records,checksum:digest(created,records)})
  if (Buffer.byteLength(data) > maximum) throw new Error('These records exceed 64 MiB. Make a full folder backup instead.')
  const folder = await fs.mkdtemp(path.join(privateFolder(destination),'Collapse backup-'))
  const file = path.join(folder,created.slice(0,10)+'.collapse-records')
  await checkpoint(file,data)
  if (!isDeepStrictEqual(await verified(file),records)) throw new Error('Backup verification failed.')
  return summary(file,records)
}

export async function restoreRecords(file:string,destination:string) {
  const records = await verified(file)
  const pending = await fs.mkdtemp(path.join(privateFolder(destination),'.incomplete-'))
  await applyRecords(pending,{},records)
  if (!isDeepStrictEqual(await readRecords(pending),records)) throw new Error('Restore verification failed.')
  const folder = path.join(privateFolder(destination),'Collapse restored-'+randomUUID())
  await fs.rename(pending,folder)
  return summary(folder,records)
}

export async function copyDestination(parent:string,dir:string,shared:string|null){
  const chosen=await fs.realpath(privateFolder(parent))
  for(const protectedDir of [dir,shared]){
    if(!protectedDir)continue
    const actual=await fs.realpath(protectedDir).catch((error:NodeJS.ErrnoException)=>{
      if(error.code==='ENOENT')return path.resolve(protectedDir)
      throw error
    })
    for(const root of [actual,path.resolve(protectedDir)]){
      const relative=path.relative(root,chosen)
      if(relative!=='..'&&!relative.startsWith('..'+path.sep))throw new Error('Choose a private destination outside the data and shared plan folders.')
    }
  }
  return chosen
}
