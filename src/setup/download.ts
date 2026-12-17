import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export type Progress = (receivedBytes: number, totalBytes: number) => void
export const DEFAULT_STALL_TIMEOUT_MS = 60_000

export interface DownloadRequest {
  readonly url: string
  /** Partial file; kept between runs so a download can resume. */
  readonly partFile: string
  readonly totalBytes: number
  readonly onProgress?: Progress
  readonly fetchImpl?: typeof fetch
  /** Give up when no data arrives for this long; the next run resumes. */
  readonly stallTimeoutMs?: number
}

export async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

export async function existingBytes(file: string): Promise<number> {
  try {
    return (await fs.stat(file)).size
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0
    throw error
  }
}

/** Downloads into `partFile`, continuing from whatever is already there. */
export async function downloadResumable(request: DownloadRequest): Promise<void> {
  const { url, partFile, totalBytes, onProgress, fetchImpl = fetch, stallTimeoutMs = DEFAULT_STALL_TIMEOUT_MS } = request
  await fs.mkdir(path.dirname(partFile), { recursive: true })
  let have = await existingBytes(partFile)
  if (have > totalBytes) {
    await fs.rm(partFile)
    have = 0
  }
  if (have === totalBytes) return

  const abort = new AbortController()
  let stallTimer: NodeJS.Timeout | undefined
  const armStallTimer = (): void => {
    clearTimeout(stallTimer)
    stallTimer = setTimeout(() => abort.abort(new Error(`no data for ${stallTimeoutMs / 1000} s`)), stallTimeoutMs)
  }
  try {
    armStallTimer()
    const response = await fetchImpl(url, {
      redirect: 'follow',
      signal: abort.signal,
      headers: have > 0 ? { Range: `bytes=${have}-` } : {},
    })
    if (!response.ok || !response.body) throw new Error(`GET ${url} answered ${response.status}`)
    // A server that ignores Range answers 200 with the whole file: start over rather than append.
    const resumed = response.status === 206
    let received = resumed ? have : 0
    const counter = async function* (source: AsyncIterable<Uint8Array>) {
      for await (const chunk of source) {
        armStallTimer()
        received += chunk.byteLength
        onProgress?.(received, totalBytes)
        yield chunk
      }
    }
    await pipeline(Readable.fromWeb(response.body as never), counter, createWriteStream(partFile, { flags: resumed ? 'a' : 'w' }))
  } catch (error) {
    const reason = abort.signal.aborted ? (abort.signal.reason as Error).message : (error as Error).message
    throw new Error(`Download of ${url} stopped (${reason}); run setup again to resume`)
  } finally {
    clearTimeout(stallTimer)
  }
  const finalBytes = await existingBytes(partFile)
  if (finalBytes !== totalBytes) {
    throw new Error(`Download of ${url} stopped at ${finalBytes} of ${totalBytes} bytes; run setup again to resume`)
  }
}
