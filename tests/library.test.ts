import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { isLibraryUrl, isReaderRequest } from '../src/main/guestWindows'
import { createLibrary, topicLookup } from '../src/main/library'
import { LIBRARY_OFFLINE, libraryCall, parseCitation, parseQuery } from '../src/main/libraryIpc'
import { parseBooks, parseSearch, parseSnippet, parseSuggestions, splitContentLink } from '../src/main/libraryParse'
import { parseManifest } from '../src/shared/manifest'
import { emptyState } from '../src/shared/state'
import { TEST_MANIFEST } from './helpers'

const entry = (id: string, title: string, tags: string) => `
  <entry><title>${title}</title><summary>About ${title} &amp; more</summary><language>eng</language>
    <name>whatever</name><tags>${tags}</tags><articleCount>12</articleCount>
    <link rel="http://opds-spec.org/image/thumbnail" href="/catalog/v2/illustration/x/?size=48" type="image/png"/>
    <link type="text/html" href="/content/${id}" /></entry>`
const CATALOG = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
${entry('med_2026-01', 'Medical', '_ftindex:yes;_pictures:no')}${entry('alpha_2026-01', 'Alpha Water', '_ftindex:yes')}${entry('knots_2024-08', 'Knots', 'preppers;_ftindex:no')}</feed>`

const rss = (book: string, items: [string, string, string][], total = '1,541') => `<?xml version="1.0"?><rss version="2.0" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><channel>
<opensearch:totalResults>${total}</opensearch:totalResults>
${items.map(([title, path, description]) => `<item><title>${title}</title><link>/content/${book}/${path}</link><description>${description}</description><book><title>B</title></book><wordCount>1,000</wordCount></item>`).join('')}
</channel></rss>`

interface FakeKiwix {
  readonly baseUrl: string
  readonly requests: string[]
  readonly close: () => Promise<void>
}

/** A stand-in for kiwix-serve that replays its response formats; `slow` books never answer. */
async function startFakeKiwix(slow: readonly string[] = []): Promise<FakeKiwix> {
  const requests: string[] = []
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    requests.push(req.url ?? '')
    if (url.pathname === '/catalog/v2/entries') return void res.end(CATALOG)
    const book = url.searchParams.get('books.name') ?? url.searchParams.get('content') ?? ''
    if (slow.includes(book)) return
    if (url.pathname === '/search') {
      const hits: [string, string, string][] = book === 'med_2026-01'
        ? [['Frostbite', 'Frostbite', '...rewarm in <b>warm</b> water &amp; rest...'], ['Trench foot', 'Trench_foot', 'cold &lt;wet&gt; feet']]
        : []
      return void res.end(rss(book, hits, hits.length ? '1,541' : '0'))
    }
    if (url.pathname === '/suggest') {
      return void res.end(JSON.stringify([{ value: 'Bow (knot)', label: 'x', kind: 'path', path: 'Bow_(knot)' }, { value: 'bow ', kind: 'pattern' }]))
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => new Promise((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}

describe('library server responses', () => {
  it('REQ-LIB-1 reads each book id, title, summary and whether it has a full-text index', () => {
    expect(parseBooks(CATALOG)).toEqual([
      { id: 'med_2026-01', title: 'Medical', summary: 'About Medical & more', language: 'eng', articleCount: 12, hasFullText: true },
      { id: 'alpha_2026-01', title: 'Alpha Water', summary: 'About Alpha Water & more', language: 'eng', articleCount: 12, hasFullText: true },
      { id: 'knots_2024-08', title: 'Knots', summary: 'About Knots & more', language: 'eng', articleCount: 12, hasFullText: false },
    ])
  })

  it('REQ-LIB-2 reads search hits with their book, path, total and highlighted snippet', () => {
    const parsed = parseSearch(rss('med', [['Bow (knot)', 'Bow_(knot)', '...a <b>fixed loop</b> &amp; more...']]))
    expect(parsed.total).toBe(1541)
    expect(parsed.hits).toEqual([
      { bookId: 'med', path: 'Bow_(knot)', title: 'Bow (knot)', kind: 'text', snippet: [{ text: '...a ', match: false }, { text: 'fixed loop', match: true }, { text: ' & more...', match: false }] },
    ])
  })

  it('REQ-LIB-2 never passes markup from a snippet through', () => {
    expect(parseSnippet('a <script>x</script><b>hit <i>y</i></b> &lt;z&gt;')).toEqual([
      { text: 'a x', match: false },
      { text: 'hit y', match: true },
      { text: ' <z>', match: false },
    ])
  })

  it('REQ-LIB-2 reads title suggestions and ignores the "containing…" entry', () => {
    const json = JSON.stringify([{ value: 'Quinzhee', kind: 'path', path: 'Quinzhee.html' }, { value: 'quin', kind: 'pattern' }])
    expect(parseSuggestions(json, 'manual')).toEqual([{ bookId: 'manual', title: 'Quinzhee', path: 'Quinzhee.html', snippet: [], kind: 'title' }])
  })

  it('REQ-LIB-4 splits a content link into book and decoded path', () => {
    expect(splitContentLink('/content/knots/A/Bow_(knot)%3F')).toEqual({ bookId: 'knots', path: 'A/Bow_(knot)?' })
    expect(splitContentLink('/skin/x.css')).toBeNull()
    expect(splitContentLink('/content/knots')).toBeNull()
  })
})

describe('library service', () => {
  let kiwix: FakeKiwix
  afterEach(() => kiwix?.close())
  const topicOf = (id: string) => (id.startsWith('med') ? 'medical' : id.startsWith('alpha') ? 'water' : 'general')

  it('REQ-LIB-1 lists installed books by title, each with its topic', async () => {
    kiwix = await startFakeKiwix()
    const books = await createLibrary({ baseUrl: kiwix.baseUrl, topicOf }).listBooks()
    expect(books.map((book) => [book.title, book.topic, book.kind])).toEqual([['Alpha Water', 'water', 'zim'], ['Knots', 'general', 'zim'], ['Medical', 'medical', 'zim']])
  })

  it('REQ-LIB-1 takes a pack topic from the manifest and an added file topic from the state', () => {
    const manifest = parseManifest(TEST_MANIFEST)
    const state = {
      ...emptyState(),
      packs: { 'beta/nopic': { file: 'beta_nopic_2026-01.zim', bytes: 1, sha256: 'x', url: 'u', status: 'verified' as const, installedAt: 't' } },
      userFiles: [{ id: 'zim:mine.zim', file: 'zim/mine.zim', kind: 'zim' as const, topic: 'repair', source: 's', addedAt: 't', indexed: false }],
    }
    const lookup = topicLookup(manifest, state)
    expect([lookup('beta_nopic_2026-01'), lookup('mine'), lookup('unknown')]).toEqual(['medical', 'repair', 'general'])
  })

  it('REQ-LIB-2 searches every book and groups the results by source', async () => {
    kiwix = await startFakeKiwix()
    const response = await createLibrary({ baseUrl: kiwix.baseUrl, topicOf }).search('  frostbite & cold ')

    expect(response.query).toBe('frostbite & cold')
    expect(response.groups.map((group) => [group.book.title, group.total, group.hits.map((hit) => hit.title)])).toEqual([
      ['Knots', 1, ['Bow (knot)']],
      ['Medical', 1541, ['Frostbite', 'Trench foot']],
    ])
    expect(kiwix.requests).toContain('/search?pattern=frostbite%20%26%20cold&books.name=med_2026-01&format=xml&pageLength=5')
    // A book with no full-text index is searched by title instead.
    expect(kiwix.requests).toContain('/suggest?content=knots_2024-08&term=frostbite%20%26%20cold&count=5')
  })

  it('REQ-LIB-2 answers within the time budget even when one book never responds, and names it', async () => {
    kiwix = await startFakeKiwix(['alpha_2026-01'])
    const started = Date.now()
    const response = await createLibrary({ baseUrl: kiwix.baseUrl, topicOf, budgetMs: 300 }).search('frostbite')

    expect(Date.now() - started).toBeLessThan(2000)
    expect(response.groups.map((group) => group.book.title)).toEqual(['Knots', 'Medical'])
    expect(response.slowBooks).toEqual(['Alpha Water'])
  })

  it('REQ-LIB-2 an empty query searches nothing', async () => {
    kiwix = await startFakeKiwix()
    expect((await createLibrary({ baseUrl: kiwix.baseUrl, topicOf }).search('   ')).groups).toEqual([])
    expect(kiwix.requests).toEqual([])
  })

  it('REQ-LIB-4 builds the address of a cited article, with its section anchor', () => {
    const library = createLibrary({ baseUrl: 'http://127.0.0.1:5000', topicOf })
    expect(library.articleUrl({ book: 'knots 1', path: 'A/Bow_(knot)?', anchor: 'Tying it' })).toBe(
      'http://127.0.0.1:5000/content/knots%201/A/Bow_(knot)%3F#Tying%20it',
    )
    expect(library.articleUrl({ book: 'knots', path: '' })).toBe('http://127.0.0.1:5000/content/knots/')
  })
})

describe('library requests from the window', () => {
  it('REQ-LIB-2 says the library is not running instead of failing', async () => {
    expect(await libraryCall(null, (library) => library.listBooks())).toEqual({ ok: false, reason: LIBRARY_OFFLINE })
  })

  it('REQ-LIB-2 rejects input that is not a sane query or citation', async () => {
    const library = createLibrary({ baseUrl: 'http://127.0.0.1:1', topicOf: () => 'general' })
    expect(await libraryCall(library, (lib) => lib.search(parseQuery({ not: 'text' })))).toEqual({ ok: false, reason: 'That request was not valid.' })
    expect(await libraryCall(library, (lib) => lib.articleUrl(parseCitation({ book: '', path: 'x' })))).toMatchObject({ ok: false })
    expect(await libraryCall(library, (lib) => lib.articleUrl(parseCitation({ book: 'b', path: 'x' })))).toEqual({ ok: true, value: 'http://127.0.0.1:1/content/b/x' })
  })

  it('REQ-LIB-4 a library page can only reach the app\'s own servers, not Ollama or anything else', () => {
    const servers = ['http://127.0.0.1:5000', 'http://127.0.0.1:5001', null]
    for (const url of ['http://127.0.0.1:5000/content/a/x.css', 'http://127.0.0.1:5001/file/doc', 'data:image/png;base64,AA', 'blob:http://127.0.0.1:5000/abc']) expect(isReaderRequest(url, servers), url).toBe(true)
    expect(isReaderRequest('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html', servers)).toBe(true)
    expect(isReaderRequest('chrome-extension://someotherextensionidsomeotherext/x.js', servers)).toBe(false)
    for (const url of ['http://127.0.0.1:11434/api/delete', 'http://localhost:5000/x', 'ws://127.0.0.1:5000/x', 'https://example.com/', 'file:///etc/passwd']) expect(isReaderRequest(url, servers), url).toBe(false)
  })

  it('REQ-LIB-4 a citation whose path would leave its book is rejected', () => {
    expect(() => parseCitation({ book: 'b', path: '../other/A' })).toThrow()
    expect(() => parseCitation({ book: 'b', path: 'A/../../catalog' })).toThrow()
    expect(parseCitation({ book: 'b', path: 'A/B..C/d.html' }).path).toBe('A/B..C/d.html')
  })

  it('REQ-LIB-4 the reader may only show pages of the local library server', () => {
    const base = 'http://127.0.0.1:5000'
    expect(isLibraryUrl('http://127.0.0.1:5000/content/a/b', base)).toBe(true)
    for (const url of ['http://127.0.0.1:5001/x', 'https://example.com/', 'file:///etc/passwd', 'http://127.0.0.1:5000.evil.test/', 'nonsense']) {
      expect(isLibraryUrl(url, base), url).toBe(false)
    }
    expect(isLibraryUrl('http://127.0.0.1:5000/x', null)).toBe(false)
  })
})
