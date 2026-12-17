import fs from 'node:fs/promises'
import path from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { parse } from 'node-html-parser'
import { articleFromHtml } from '../agent/articleText'

export type DocumentKind = 'pdf' | 'epub' | 'md'

export interface ExtractedPage {
  /** 1-based: a PDF page, an EPUB chapter, or a Markdown section. */
  readonly page: number
  /** Chapter or section heading, when there is one. */
  readonly label: string
  readonly text: string
}

export interface ExtractedDocument {
  readonly title: string
  readonly pages: readonly ExtractedPage[]
}

/** Limits that keep a hostile or enormous file from exhausting memory. */
export const MAX_DOCUMENT_BYTES = 400 * 1024 * 1024
const MAX_EPUB_ENTRY_BYTES = 8 * 1024 * 1024
const MAX_EPUB_TEXT_BYTES = 150 * 1024 * 1024

async function readBounded(file: string): Promise<Uint8Array> {
  const { size } = await fs.stat(file)
  if (size > MAX_DOCUMENT_BYTES) throw new Error(`the file is ${Math.round(size / 1024 / 1024)} MB, which is too large to index`)
  return new Uint8Array(await fs.readFile(file))
}

const tidy = (text: string): string => text.replace(/[ \t ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
const fallbackTitle = (file: string): string => path.basename(file, path.extname(file)).replace(/[_-]+/g, ' ')

async function extractPdf(file: string): Promise<ExtractedDocument> {
  // Loaded on demand: pdf.js is large and only needed while indexing.
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const data = await readBounded(file)
  const loading = getDocument({ data, useSystemFonts: true, disableFontFace: true, verbosity: 0 })
  const pdf = await loading.promise
  try {
    const info = (await pdf.getMetadata().catch(() => null))?.info as { Title?: string } | undefined
    const pages: ExtractedPage[] = []
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number)
      const content = await page.getTextContent()
      const text = content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('')
      pages.push({ page: number, label: '', text: tidy(text) })
      page.cleanup()
    }
    return { title: info?.Title?.trim() || fallbackTitle(file), pages }
  } finally {
    await loading.destroy()
  }
}

async function extractEpub(file: string): Promise<ExtractedDocument> {
  const archive = await readBounded(file)
  // Only the text is unpacked, entry by entry and within a size budget: pictures, fonts and
  // anything oversized stay compressed, so a zip bomb cannot inflate into memory.
  let budget = MAX_EPUB_TEXT_BYTES
  const isText = (name: string): boolean => /\.(xml|opf|x?html?|htm|ncx)$/i.test(name)
  const entries = unzipSync(archive, {
    filter: (entry) => {
      if (!isText(entry.name) || entry.originalSize > MAX_EPUB_ENTRY_BYTES || entry.originalSize > budget) return false
      budget -= entry.originalSize
      return true
    },
  })
  const read = (name: string): string => {
    const entry = entries[name]
    if (!entry) throw new Error(`The EPUB is missing ${name}`)
    return strFromU8(entry)
  }
  const opfPath = parse(read('META-INF/container.xml')).querySelector('rootfile')?.getAttribute('full-path')
  if (!opfPath) throw new Error('The EPUB has no package file')
  const opf = parse(read(opfPath))
  const base = path.posix.dirname(opfPath)
  const hrefById = new Map(opf.querySelectorAll('manifest item').map((item) => [item.getAttribute('id') ?? '', item.getAttribute('href') ?? '']))
  const chapters = opf.querySelectorAll('spine itemref').flatMap((ref) => {
    const href = hrefById.get(ref.getAttribute('idref') ?? '')
    return href ? [path.posix.normalize(path.posix.join(base, decodeURIComponent(href)))] : []
  })
  const pages = chapters.flatMap((name, index): ExtractedPage[] => {
    if (!entries[name]) return []
    const article = articleFromHtml(read(name))
    const text = article.sections.map((section) => (section.heading ? `${section.heading}\n${section.text}` : section.text)).join('\n\n')
    return [{ page: index + 1, label: article.sections.find((section) => section.heading)?.heading ?? article.title, text: tidy(text) }]
  })
  return { title: opf.querySelector('metadata title, dc\\:title')?.text.trim() || fallbackTitle(file), pages }
}

const extractMarkdown = async (file: string): Promise<ExtractedDocument> => pagesOfMarkdown(await fs.readFile(file, 'utf8'), fallbackTitle(file))

/** Splits markdown into one page per heading. */
export function pagesOfMarkdown(text: string, fallback: string): ExtractedDocument {
  const sections: { label: string; lines: string[] }[] = [{ label: '', lines: [] }]
  let title = ''
  for (const line of text.split('\n')) {
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading && heading[1] === '#' && title === '') title = heading[2]!.trim()
    if (heading) sections.push({ label: heading[2]!.trim(), lines: [] })
    else sections[sections.length - 1]!.lines.push(line)
  }
  const pages = sections
    .map((section) => ({ label: section.label, text: tidy(section.lines.join('\n')) }))
    .filter((section) => section.text !== '')
    .map((section, index) => ({ page: index + 1, ...section }))
  return { title: title || fallback, pages }
}

/** Pulls the text out of a document, page by page. */
export function extractDocument(file: string, kind: DocumentKind): Promise<ExtractedDocument> {
  if (kind === 'pdf') return extractPdf(file)
  if (kind === 'epub') return extractEpub(file)
  return extractMarkdown(file)
}
