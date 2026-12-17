import { MODEL_BLOCK_KINDS, type ModelBlockKind } from '../../shared/blocks/types'

export type StreamEvent =
  | { readonly type: 'text'; readonly index: number; readonly delta: string }
  | { readonly type: 'open'; readonly index: number; readonly kind: ModelBlockKind }
  | { readonly type: 'close'; readonly index: number; readonly kind: ModelBlockKind; readonly raw: string }

const OPENING = new RegExp(`^\\s*\`\`\`(${MODEL_BLOCK_KINDS.join('|')})\\s*$`)
/** A closing fence, with anything the model wrote after it on the same line. */
const CLOSING = /^\s*```(?!`)\s*(.*)$/

export interface BlockStream {
  feed(text: string): void
  /** Flushes what is left. An unterminated fence is closed as it stands. */
  end(): void
}

/**
 * Splits the model's streamed answer into prose and fenced blocks (```steps … ```), as it arrives.
 * Prose is passed on immediately; a block is announced when it opens and delivered whole when it closes.
 */
export function createBlockStream(emit: (event: StreamEvent) => void): BlockStream {
  let nextIndex = 0
  let textIndex: number | null = null
  let fence: { index: number; kind: ModelBlockKind; lines: string[] } | null = null
  /** The current, still incomplete line, and how much of it has already been passed on as prose. */
  let line = ''
  let passedOn = 0

  /** Prose gathered during one feed() call, sent as a single event rather than one per character. */
  let gathered = ''

  const flush = (): void => {
    if (gathered !== '' && textIndex !== null) emit({ type: 'text', index: textIndex, delta: gathered })
    gathered = ''
  }

  const prose = (delta: string): void => {
    if (delta === '') return
    if (textIndex === null) {
      // Blank lines between blocks do not start a text block of their own.
      if (delta.trim() === '') return
      textIndex = nextIndex++
    }
    gathered += delta
  }

  const completeLine = (): void => {
    const whole = line
    const rest = whole.slice(passedOn)
    line = ''
    passedOn = 0
    if (fence) {
      const closing = CLOSING.exec(whole)
      if (closing) {
        emit({ type: 'close', index: fence.index, kind: fence.kind, raw: fence.lines.join('\n') })
        fence = null
        // Text after the closing fence on the same line is prose, not part of the block.
        if (closing[1]) prose(`${closing[1]}\n`)
      } else {
        fence.lines.push(whole)
      }
      return
    }
    const opening = OPENING.exec(whole)
    if (opening && rest === whole) {
      flush()
      textIndex = null
      fence = { index: nextIndex++, kind: opening[1] as ModelBlockKind, lines: [] }
      emit({ type: 'open', index: fence.index, kind: fence.kind })
      return
    }
    prose(`${rest}\n`)
  }

  return {
    feed(text) {
      for (const char of text) {
        if (char === '\n') {
          completeLine()
          continue
        }
        line += char
        // A line that starts with a backtick may turn out to open a block: hold it until it ends.
        // Leading spaces are held too, since the backtick may come after them.
        if (!fence && line.trim() !== '' && !line.trimStart().startsWith('`')) {
          prose(line.slice(passedOn))
          passedOn = line.length
        }
      }
      flush()
    },
    end() {
      if (fence) {
        if (line !== '' && !/^\s*```\s*$/.test(line)) fence.lines.push(line)
        emit({ type: 'close', index: fence.index, kind: fence.kind, raw: fence.lines.join('\n') })
        fence = null
      } else {
        prose(line.slice(passedOn))
      }
      flush()
      line = ''
      passedOn = 0
    },
  }
}
