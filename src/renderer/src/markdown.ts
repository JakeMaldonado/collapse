import MarkdownIt from 'markdown-it'

// html: false makes markdown-it escape any HTML in the model's text, so its output is safe to insert.
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true })
// The app has nowhere to follow a link to, so links are shown as their text only.
markdown.renderer.rules.link_open = () => ''
markdown.renderer.rules.link_close = () => ''
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index]?.content ?? '')

const CITATION = /\[(\d+(?:\s*,\s*\d+)*)\]/g

/**
 * Renders the assistant's markdown, turning each citation number that has a known source into a
 * button. Unknown numbers stay as plain text.
 */
export function renderAnswer(text: string, knownRefs: ReadonlySet<number>): string {
  const linkCitations = (chunk: string): string =>
    chunk.replace(CITATION, (whole: string, list: string) => {
      const refs = list.split(',').map((part) => Number(part.trim()))
      if (!refs.every((ref) => knownRefs.has(ref))) return whole
      return refs.map((ref) => `<button type="button" class="cite" data-ref="${ref}" title="Open source ${ref}">${ref}</button>`).join('')
    })
  // Code is left exactly as written; elsewhere only the text between tags is touched, never a tag.
  return markdown
    .render(text)
    .split(/(<code[\s\S]*?<\/code>)/)
    .map((part) => (part.startsWith('<code') ? part : part.replace(/(^|>)([^<]+)/g, (_whole, open: string, chunk: string) => open + linkCitations(chunk))))
    .join('')
}

/** Renders a card's or a note's markdown. HTML in the text is escaped, and links are shown as text. */
export const renderMarkdown = (text: string): string => markdown.render(text)
