import { describe, expect, it } from 'vitest'
import { createResolver, parseMetalink } from '../src/setup/catalog'
import type { Pack } from '../src/shared/types'

const entry = (name: string, flavour: string, issued: string, file: string) => `
  <entry>
    <title>${name}</title>
    <name>${name}</name>
    <flavour>${flavour}</flavour>
    <dc:issued>${issued}</dc:issued>
    <link rel="http://opds-spec.org/image/thumbnail" href="/thumb" type="image/png"/>
    <link rel="http://opds-spec.org/acquisition/open-access" type="application/x-zim" href="https://mirror.test/${file}.zim.meta4" length="10"/>
  </entry>`

const FEED = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/">
${entry('wiki_en_all', 'nopic', '2026-01-01T00:00:00Z', 'wiki_nopic_2026-01')}
${entry('wiki_en_all', 'nopic', '2026-06-01T00:00:00Z', 'wiki_nopic_2026-06')}
${entry('wiki_en_all', 'maxi', '2026-09-01T00:00:00Z', 'wiki_maxi_2026-09')}
${entry('wiki_en_all_extra', 'nopic', '2026-10-01T00:00:00Z', 'other_2026-10')}
</feed>`

const METALINK = `<?xml version="1.0"?><metalink xmlns="urn:ietf:params:xml:ns:metalink">
  <file name="wiki_nopic_2026-06.zim"><size>1234</size>
    <hash type="md5">aa</hash><hash type="sha-256">ABCDEF</hash>
    <url location="ca" priority="1">https://m1.test/wiki_nopic_2026-06.zim</url>
  </file></metalink>`

const pack = (flavour: string): Pack => ({ id: `wiki_en_all/${flavour}`, kiwix: 'wiki_en_all', flavour, sizeGb: 1, topic: 'general', tier: 'core' })

describe('Kiwix catalog resolver', () => {
  it('REQ-SETUP-3 resolves the newest file for a name and flavour from the catalog, not a dated URL', async () => {
    const asked: string[] = []
    const resolve = createResolver(async (url) => {
      asked.push(url)
      return url.endsWith('.meta4') ? METALINK : FEED
    }, 'https://catalog.test/entries')

    const resolved = await resolve(pack('nopic'))

    expect(asked[0]).toBe('https://catalog.test/entries?name=wiki_en_all&count=100')
    expect(asked[1]).toBe('https://mirror.test/wiki_nopic_2026-06.zim.meta4')
    expect(resolved).toMatchObject({
      fileName: 'wiki_nopic_2026-06.zim',
      url: 'https://mirror.test/wiki_nopic_2026-06.zim',
      bytes: 1234,
      sha256: 'abcdef',
    })
  })

  it('REQ-SETUP-3 says so when the catalog has no entry with that flavour', async () => {
    const resolve = createResolver(async () => FEED)
    await expect(resolve(pack('mini'))).rejects.toThrow(/no entry for "wiki_en_all\/mini"/)
  })

  it('REQ-SETUP-2 rejects a metalink whose file name is not a plain .zim name', () => {
    for (const name of ['../../evil.zim', '/etc/evil.zim', 'a/b.zim', '..zim', 'notes.txt', '.hidden.zim']) {
      const metalink = `<metalink><file name="${name}"><size>1</size><hash type="sha-256">ab</hash></file></metalink>`
      expect(() => parseMetalink(metalink), name).toThrow(/unsafe file/)
    }
  })

  it('rejects a metalink file without a sha-256', () => {
    expect(() => parseMetalink('<metalink><file name="a.zim"><size>1</size></file></metalink>')).toThrow(/sha-256/)
  })
})
