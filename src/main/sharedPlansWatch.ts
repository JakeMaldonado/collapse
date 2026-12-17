import { watch, type FSWatcher } from 'node:fs'

export const WATCH_DEBOUNCE_MS = 500
/** fs.watch misses changes on some file systems, so the folder is also scanned on a timer. */
export const POLL_INTERVAL_MS = 15_000

export interface SharedFolderWatch {
  readonly folder: string
  readonly scan: () => Promise<{ changed: string[] }>
  readonly onChanged: (changed: string[]) => void
}

function startWatcher(folder: string, onEvent: () => void): FSWatcher | null {
  try {
    const watcher = watch(folder, onEvent)
    // A folder that disappears ends the watcher; the timer keeps the scans going.
    watcher.on('error', (error: Error) => console.log(`Watching the shared plans folder stopped: ${error.message}`))
    return watcher
  } catch (error) {
    console.log(`The shared plans folder cannot be watched, so it is only checked every ${POLL_INTERVAL_MS / 1000} seconds: ${(error as Error).message}`)
    return null
  }
}

/** Scans on start-up, after changes in the folder (debounced), and on a timer. One scan runs at a time. Returns the stop function. */
export function watchSharedFolder({ folder, scan, onChanged }: SharedFolderWatch): () => void {
  let stopped = false
  let running = false
  let pending = false
  let debounce: NodeJS.Timeout | null = null

  const runScan = async (): Promise<void> => {
    if (stopped) return
    try {
      const { changed } = await scan()
      if (changed.length > 0 && !stopped) onChanged(changed)
    } catch (error) {
      console.log(`The shared plans folder could not be read: ${(error as Error).message}`)
    }
  }
  // Triggers during a scan collapse into one further scan, so a slow scan cannot pile up work.
  const queueScan = (): void => {
    if (stopped) return
    if (running) {
      pending = true
      return
    }
    running = true
    void runScan().finally(() => {
      running = false
      if (pending) {
        pending = false
        queueScan()
      }
    })
  }
  const onFileEvent = (): void => {
    if (debounce) clearTimeout(debounce)
    debounce = setTimeout(queueScan, WATCH_DEBOUNCE_MS)
  }

  const watcher = startWatcher(folder, onFileEvent)
  const timer = setInterval(queueScan, POLL_INTERVAL_MS)
  queueScan()
  return () => {
    stopped = true
    if (debounce) clearTimeout(debounce)
    clearInterval(timer)
    watcher?.close()
  }
}
