import fs from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseManifest, selectTier } from '../src/shared/manifest'
import { isTopic } from '../src/shared/topics'
import { TEST_MANIFEST } from './helpers'

describe('content manifest', () => {
  it('REQ-SETUP-2 a tier contains every tier below it', () => {
    const manifest = parseManifest(TEST_MANIFEST)
    expect(selectTier(manifest, 'lean').wanted.map((pack) => pack.id)).toEqual(['alpha', 'beta/nopic'])
    expect(selectTier(manifest, 'core').wanted.map((pack) => pack.id)).toEqual(['alpha', 'beta/nopic', 'gamma'])
  })

  it('REQ-SETUP-10 a pack that replaces another takes its place in the higher tier', () => {
    const selection = selectTier(parseManifest(TEST_MANIFEST), 'extended')
    expect(selection.wanted.map((pack) => pack.id)).toEqual(['alpha', 'gamma', 'beta/maxi'])
    expect(selection.superseded.map((pack) => pack.id)).toEqual(['beta/nopic'])
  })

  it('rejects a manifest with a duplicate pack or an unknown replacement', () => {
    const duplicate = TEST_MANIFEST.replace('kiwix: gamma', 'kiwix: alpha')
    expect(() => parseManifest(duplicate)).toThrow(/duplicate pack "alpha"/)
    expect(() => parseManifest(TEST_MANIFEST.replace('replaces: beta/nopic', 'replaces: nope'))).toThrow(/unknown pack "nope"/)
    expect(() => parseManifest('model: {}')).toThrow(/Invalid content manifest/)
  })

  it('the real manifest parses, and every pack uses a known topic', async () => {
    const manifest = parseManifest(await fs.readFile(path.resolve('content/manifest.yaml'), 'utf8'))
    expect(manifest.model.chat).toBe('robit/qwen4-35b-a3b-obliterated')
    expect(selectTier(manifest, 'lean').wanted).toHaveLength(12)
    expect(manifest.packs.filter((pack) => !isTopic(pack.topic))).toEqual([])
  })
})
