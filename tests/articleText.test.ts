import fs from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { articleFromHtml, fitSections } from '../src/main/agent/articleText'

const fixture = () => fs.readFile('tests/fixtures/zim-src/Frostbite.html', 'utf8')

describe('article text', () => {
  it('REQ-AI-2 turns an article into its title, sections and image list', async () => {
    const article = articleFromHtml(await fixture())
    expect(article.title).toBe('Frostbite')
    expect(article.sections.map((section) => section.heading)).toEqual(['', 'Signs', 'Treatment', 'Prevention'])
    expect(article.sections[2]!.text).toMatch(/^Move to shelter and remove wet clothing\. Rewarm/)
    expect(article.images).toEqual([{ src: 'frostbite-stages.png', alt: 'Stages of frostbite', caption: '', width: null, height: null }])
  })

  it('REQ-AI-2 leaves out scripts, reference lists and navigation', () => {
    const html = `<html><head><title>T</title><script>evil()</script><style>p{}</style></head><body><h1>T</h1>
      <p>Real text<sup class="reference">[1]</sup> here.</p><div class="navbox">nav junk</div>
      <h2>References</h2><ol class="references"><li>ref junk</li></ol><h2>Uses</h2><p>Use it.</p>
      <figure><img src="a.png" alt="A"><figcaption>The caption</figcaption></figure></body></html>`
    const article = articleFromHtml(html)
    const all = article.sections.map((section) => `${section.heading}:${section.text}`).join('|')
    expect(all).toBe(':Real text here.|Uses:Use it.\n\nThe caption')
    expect(article.images).toEqual([{ src: 'a.png', alt: 'A', caption: 'The caption', width: null, height: null }])
  })

  it('REQ-AI-4 truncates at a section boundary and reports what was left out', async () => {
    const { sections } = articleFromHtml(await fixture())
    const fitted = fitSections(sections, 420)
    expect(fitted.truncated).toBe(true)
    expect(fitted.text.endsWith('waxy and white or grey.')).toBe(true)
    expect(fitted.text).not.toContain('## Treatment')
    expect(fitted.omitted).toEqual(['Treatment', 'Prevention'])
  })

  it('REQ-AI-4 returns the whole article untruncated when it fits', async () => {
    const { sections } = articleFromHtml(await fixture())
    const fitted = fitSections(sections, 10_000)
    expect(fitted).toMatchObject({ truncated: false, omitted: [] })
    expect(fitted.text).toContain('## Prevention')
  })

  it('REQ-AI-4 cuts an oversized first section at the end of a sentence', async () => {
    const { sections } = articleFromHtml(await fixture())
    const fitted = fitSections(sections, 100)
    expect(fitted.truncated).toBe(true)
    expect(fitted.text).toBe('Frostbite is an injury caused by freezing of the skin and the tissue beneath it.')
    expect(fitted.omitted).toEqual(['Signs', 'Treatment', 'Prevention'])
  })

  it('REQ-AI-4 can start from a named section, so the rest of a truncated article can be read', async () => {
    const { sections } = articleFromHtml(await fixture())
    const fitted = fitSections(sections, 10_000, 'treatment')
    expect(fitted.text.startsWith('## Treatment\nMove to shelter')).toBe(true)
    expect(fitted.text).not.toContain('## Signs')
  })
})
