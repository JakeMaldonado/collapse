import { parse, type HTMLElement, type Node, NodeType } from 'node-html-parser'

export interface Section {
  /** Empty for the lead text before the first heading. */
  readonly heading: string
  readonly level: number
  readonly text: string
}

export interface ArticleImage {
  /** As written in the page; resolve against the article's address. */
  readonly src: string
  readonly alt: string
  readonly caption: string
  /** Size from the page's width and height attributes, when it gives them. */
  readonly width: number | null
  readonly height: number | null
}

export interface Article {
  readonly title: string
  readonly sections: readonly Section[]
  readonly images: readonly ArticleImage[]
}

// Page furniture that is not part of what the article says.
const SKIP = 'script, style, noscript, nav, header, footer, form, sup.reference, .reference, .reflist, .references, .navbox, .mw-editsection, .noprint, .hatnote, .metadata, .mw-jump-link, #toc, .toc'
const SKIP_SECTIONS = /^(references|external links|see also|further reading|notes|citations|bibliography|sources)$/i
const BLOCKS = new Set(['p', 'li', 'tr', 'dd', 'dt', 'blockquote', 'pre', 'figcaption', 'div', 'section', 'details', 'summary', 'table', 'ul', 'ol', 'br'])
const HEADING = /^h([1-6])$/

const tidy = (text: string): string => text.replace(/[ \t ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

/** Turns an article page into titled sections of plain text plus its images. */
export function articleFromHtml(html: string): Article {
  const root = parse(html, { blockTextElements: { script: false, style: false, noscript: false, pre: true } })
  for (const element of root.querySelectorAll(SKIP)) element.remove()
  const body = root.querySelector('body') ?? root

  const sections: { heading: string; level: number; parts: string[] }[] = [{ heading: '', level: 0, parts: [] }]
  let title = tidy(root.querySelector('title')?.text ?? '')
  const current = () => sections[sections.length - 1]!

  const walk = (node: Node): void => {
    if (node.nodeType === NodeType.TEXT_NODE) {
      current().parts.push(node.text)
      return
    }
    if (node.nodeType !== NodeType.ELEMENT_NODE) return
    const element = node as HTMLElement
    const tag = element.rawTagName?.toLowerCase() ?? ''
    const heading = HEADING.exec(tag)
    if (heading) {
      const text = tidy(element.text)
      const level = Number(heading[1])
      if (level === 1 && !sections.some((section) => section.parts.join('').trim() !== '') && sections.length === 1) {
        title = text || title
        return
      }
      sections.push({ heading: text, level, parts: [] })
      return
    }
    if (tag === 'td' || tag === 'th') current().parts.push(' ')
    for (const child of element.childNodes) walk(child)
    if (BLOCKS.has(tag)) current().parts.push('\n')
  }
  walk(body)

  const images = body.querySelectorAll('img').flatMap((image): ArticleImage[] => {
    const src = image.getAttribute('src') ?? ''
    if (!src || src.startsWith('data:')) return []
    const figure = image.closest('figure') ?? image.closest('.thumb')
    const size = (name: string): number | null => {
      const value = Number.parseInt(image.getAttribute(name) ?? '', 10)
      return Number.isFinite(value) ? value : null
    }
    return [
      {
        src,
        alt: tidy(image.getAttribute('alt') ?? ''),
        caption: tidy(figure?.querySelector('figcaption, .thumbcaption')?.text ?? ''),
        width: size('width'),
        height: size('height'),
      },
    ]
  })

  return {
    title,
    images,
    sections: sections
      .map((section) => ({ heading: section.heading, level: section.level, text: tidy(section.parts.join('')) }))
      .filter((section) => section.text !== '' && !SKIP_SECTIONS.test(section.heading)),
  }
}

const render = (section: Section): string => (section.heading ? `## ${section.heading}\n${section.text}` : section.text)

export interface FittedText {
  readonly text: string
  readonly truncated: boolean
  /** Headings of the sections that were left out. */
  readonly omitted: readonly string[]
}

/**
 * Fits an article into `maxChars`, cutting between sections. If even the first section is too
 * long it is cut at the end of a paragraph, or failing that a sentence.
 */
export function fitSections(sections: readonly Section[], maxChars: number, fromSection?: string): FittedText {
  const start = fromSection ? sections.findIndex((section) => section.heading.toLowerCase() === fromSection.toLowerCase()) : 0
  const wanted = sections.slice(Math.max(start, 0))
  const kept: string[] = []
  let used = 0
  for (const [index, section] of wanted.entries()) {
    const text = render(section)
    if (used + text.length + 2 <= maxChars) {
      kept.push(text)
      used += text.length + 2
      continue
    }
    if (index === 0) {
      const slice = text.slice(0, Math.max(maxChars, 0))
      const cut = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('. ') + 1)
      kept.push(cut > 0 ? slice.slice(0, cut).trimEnd() : slice)
      return { text: kept.join('\n\n'), truncated: true, omitted: wanted.slice(1).map((later) => later.heading).filter(Boolean) }
    }
    return { text: kept.join('\n\n'), truncated: true, omitted: wanted.slice(index).map((later) => later.heading).filter(Boolean) }
  }
  return { text: kept.join('\n\n'), truncated: false, omitted: [] }
}
