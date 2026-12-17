import type { App, Session, WebContents } from 'electron'

/** The reader's own in-memory session: nothing in it is shared with the app window. */
export const READER_PARTITION = 'reader'

/** True when `url` is a page of one of the app's own local servers (the library, the added documents). */
export const isLibraryUrl = (url: string, baseUrls: string | null | readonly (string | null)[]): boolean => {
  const allowed = (Array.isArray(baseUrls) ? baseUrls : [baseUrls]).filter((base): base is string => Boolean(base))
  try {
    const origin = new URL(url).origin
    return allowed.some((base) => new URL(base).origin === origin)
  } catch {
    return false
  }
}

/**
 * Library pages are untrusted HTML. They are shown in a <webview> that gets no preload, no Node,
 * its own sandbox, and may only ever show pages of the local library server.
 */
/** The browser's built-in PDF viewer loads its own interface from these internal addresses. */
const PDF_VIEWER = /^(chrome-extension:\/\/mhjfbmdgcfjbbpaeojofohoefgiehjai\/|chrome:\/\/(resources|pdf-viewer)\/)/i

/** True for a request a library page may make: to the app's own servers, or to data it already holds. */
export const isReaderRequest = (url: string, baseUrls: readonly (string | null)[]): boolean =>
  /^(data|blob|about):/i.test(url) || PDF_VIEWER.test(url) || isLibraryUrl(url, baseUrls)

/**
 * Scripts in a library page can make requests of their own. In the reader's session every request
 * is refused unless it goes to the library or document server, so a page cannot reach Ollama or
 * any other program on this computer.
 */
export function restrictReaderSession(readerSession: Session, getLibraryUrl: () => readonly (string | null)[], allowed: (url: string) => boolean = () => true): void {
  readerSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !isReaderRequest(details.url, getLibraryUrl()) || !allowed(details.url) }))
  readerSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
}

export function lockDownGuests(app: App, getLibraryUrl: () => readonly (string | null)[]): void {
  app.on('web-contents-created', (_event, contents: WebContents) => {
    contents.on('will-attach-webview', (event, webPreferences, params) => {
      params.partition = READER_PARTITION
      webPreferences.partition = READER_PARTITION
      delete webPreferences.preload
      webPreferences.nodeIntegration = false
      webPreferences.contextIsolation = true
      webPreferences.sandbox = true
      // The built-in PDF viewer, for added documents.
      webPreferences.plugins = true
      if (!isLibraryUrl(params.src ?? '', getLibraryUrl())) event.preventDefault()
    })
    if (contents.getType() !== 'webview') return
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const stayInLibrary = (event: Electron.Event, url: string): void => {
      if (!isLibraryUrl(url, getLibraryUrl())) event.preventDefault()
    }
    contents.on('will-navigate', stayInLibrary)
    contents.on('will-redirect', stayInLibrary)
  })
}
