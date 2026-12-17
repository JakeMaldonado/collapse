import { expect,it,vi } from 'vitest'
import { parseBattery, powerGate } from '../src/main/fieldPower'
it('REQ-POWER-1 reads battery or AC state without retaining hardware identifiers',()=>{
  expect(parseBattery("Now drawing from 'AC Power'\n -InternalBattery-0 (id=34) 80%; charging; 0:30 remaining")).toEqual({level:80,source:'AC',state:'charging'})
  expect(parseBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 13%; discharging;")).toMatchObject({level:13,source:'Battery'})
  expect(parseBattery('101%; discharging;').level).toBeNull()
  expect(parseBattery("Now drawing from 'AC Power'").level).toBeNull()
})
it('REQ-POWER-2 aborts embedding work and prevents all subsequent batches until resumed',async()=>{
  const gate=powerGate()
  const stub=vi.fn<typeof fetch>().mockResolvedValue(new Response())
  const guard=gate.protect(stub)
  await guard('http://localhost')
  const signal=stub.mock.calls[0]![1]!.signal!
  gate.set(true)
  expect(signal.aborted).toBe(true)
  await expect(guard('http://localhost')).rejects.toThrow(/Reserve/)
  expect(stub).toHaveBeenCalledOnce()
  gate.set(false)
  await guard('http://localhost')
  expect(stub.mock.calls[1]![1]!.signal?.aborted).toBe(false)
})
