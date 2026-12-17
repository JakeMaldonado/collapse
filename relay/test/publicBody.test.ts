import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parsePublicBody } from '../src/publicBody'
import { create } from '../src/vault'
import { snapshot } from '../src/vaultProtocol'

const bytes = (raw: string) => new TextEncoder().encode(raw)

test('REQ-PILOT bounds complexity before JSON parsing, accepts full roster shape', async () => {
  assert.throws(() => parsePublicBody(bytes('[' + '0,'.repeat(1500) + '0]')), /complexity/)
  assert.throws(() => parsePublicBody(bytes('['.repeat(600))), /complexity/)
  await create(async (_, body) => {
    const { roster, payload } = snapshot.parse(body)
    const grant = { ...roster.grant, members: Array(5).fill(roster.grant.members[0]) }
    const expanded = { ...snapshot.parse(body), roster: { ...roster, grant },
      payload: { ...payload, boxes: Array(6).fill(payload.boxes[0]) } }
    assert.deepEqual(parsePublicBody(bytes(JSON.stringify(expanded))), expanded)
    throw new Error('checked shape')
  }, undefined, 'test').then(() => assert.fail(), error => assert.equal(error.message, 'checked shape'))
})
