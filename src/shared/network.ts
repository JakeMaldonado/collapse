const LOCAL_PROTOCOLS = new Set(['file:', 'devtools:', 'data:', 'blob:', 'about:', 'chrome:', 'chrome-extension:'])
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])
const NETWORK_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:'])

/** The app only ever talks to this computer. Anything else is refused. */
export function isLocalRequest(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (LOCAL_PROTOCOLS.has(parsed.protocol)) return true
  return NETWORK_PROTOCOLS.has(parsed.protocol) && LOOPBACK_HOSTS.has(parsed.hostname)
}
