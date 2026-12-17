import { app, BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import fsPromises from 'node:fs/promises'
import path from 'node:path'

/** A hidden window with the same locked-down settings for every print. */
export const printerWindow = (): BrowserWindow => new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } })

/**
 * Runs `run` with the page saved as a temporary file. Electron refuses data URLs of more than about 2 MiB, and a map
 * picture is often larger, so the page is loaded from a file. The file is removed afterwards.
 */
export async function withPrintPage<T>(html: string, run: (file: string) => Promise<T>): Promise<T> {
  const file = path.join(app.getPath('temp'), `collapse-print-${randomUUID()}.html`)
  await fsPromises.writeFile(file, html, { encoding: 'utf8', mode: 0o600 })
  try {
    return await run(file)
  } finally {
    await fsPromises.rm(file, { force: true })
  }
}

/** Opens the system print dialog for a page, and resolves once that dialog has closed. */
export async function printWithDialog(html: string): Promise<void> {
  await withPrintPage(html, async (file) => {
    const printer = printerWindow()
    try {
      await printer.loadFile(file)
      const outcome = await new Promise<{ success: boolean; failureReason: string }>((resolve) =>
        printer.webContents.print({ silent: false, printBackground: false }, (success, failureReason) => resolve({ success, failureReason })),
      )
      if (!outcome.success && !/cancel/i.test(outcome.failureReason)) throw new Error(outcome.failureReason || 'The page could not be printed.')
    } finally {
      printer.destroy()
    }
  })
}
