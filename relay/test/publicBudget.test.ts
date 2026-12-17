import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Request as WorkerRequest } from '@cloudflare/workers-types'
import { BodyBudget } from '../src/publicBody'
import { Busy } from '../src/publicStore'
import { MAX_WIRE } from '../src/vaultProtocol'

function request(size: number) {
  return new Request('https://fixture.invalid/', {
    method: 'POST', headers: { 'Content-Length': String(size) }, body: '{}'.padEnd(size),
  }) as unknown as WorkerRequest
}

test('REQ-VAULT-6 bound parsed packets while waiting for admission and release after failures', async () => {
  const budget = new BodyBudget()
  let release!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  let ready!: () => void
  const full = new Promise<void>(resolve => { ready = resolve })
  let handlers = 0
  const task = async () => {
    if (++handlers === 2) ready()
    await waiting
    throw new Error('Admission unavailable')
  }
  const admitted = [budget.withBody(request(MAX_WIRE), task), budget.withBody(request(MAX_WIRE), task)]
  try {
    await Promise.race([full, ...admitted])
    await assert.rejects(budget.withBody(request(2), () => true), Busy)
  } finally {
    release()
    await Promise.all(admitted.map(job => assert.rejects(job, /Admission unavailable/)))
  }
  assert.equal(await budget.withBody(request(MAX_WIRE), () => true), true)
})
