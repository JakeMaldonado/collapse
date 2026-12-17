import fs from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { findKiwixServe } from '../shared/kiwixBinary'
import { dataPaths } from '../shared/paths'
import { readState } from '../shared/state'
import type { HelperReport } from '../shared/types'
import type { HelperSpec, Supervisor } from './supervisor'

export const LOOPBACK = '127.0.0.1'
export const KIWIX_HELPER_NAME = 'Library server'
const INSTALL_FIX = 'scripts/setup install --tier lean'

/** Asks the OS for a port nobody is using on the loopback address. */
export const freeLoopbackPort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, LOOPBACK, () => {
      const address = server.address()
      server.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(new Error('no port'))))
    })
  })

export async function listZims(dataDir: string): Promise<string[]> {
  const dir = dataPaths(dataDir).zim
  try {
    const names = await fs.readdir(dir)
    const state = await readState(dataPaths(dataDir).state)
    const broken = new Set(Object.values(state.packs).filter((pack) => pack.status === 'failed-checksum').map((pack) => pack.file))
    return names.filter((name) => name.endsWith('.zim') && !broken.has(name)).sort().map((name) => path.join(dir, name))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

export interface KiwixHandle {
  readonly report: HelperReport
  /** Base URL of the running server, or null when it is not running. */
  readonly baseUrl: string | null
}

export const kiwixSpec = (binary: string, port: number, zims: readonly string[], parentPid: number): HelperSpec => ({
  name: KIWIX_HELPER_NAME,
  command: binary,
  // --attachToProcess makes kiwix-serve exit by itself if the app dies without cleaning up.
  // --skipInvalid keeps one unreadable pack from taking the whole library down.
  // --nosearchbar and --blockexternal: the app supplies its own chrome, and pages must not lead off this computer.
  args: [
    '--address', LOOPBACK, '--port', String(port), '--attachToProcess', String(parentPid),
    '--skipInvalid', '--nosearchbar', '--blockexternal', ...zims,
  ],
  healthUrl: `http://${LOOPBACK}:${port}/catalog/v2/entries`,
  healthyDetail: `Serving ${zims.length} pack${zims.length === 1 ? '' : 's'} on ${LOOPBACK}:${port}`,
})

export async function startKiwix(supervisor: Supervisor, dataDir: string, parentPid = process.pid): Promise<KiwixHandle> {
  try {
    return await launchKiwix(supervisor, dataDir, parentPid)
  } catch (error) {
    console.error('Could not open the local library', error)
    const detail = 'Cannot start the library. Check the library folder and restore state.json from a backup if damaged. Then choose Check again.'
    return { baseUrl: null, report: { name: KIWIX_HELPER_NAME, state: 'failed', detail } }
  }
}

async function launchKiwix(supervisor: Supervisor, dataDir: string, parentPid: number): Promise<KiwixHandle> {
  const binary = await findKiwixServe(dataDir)
  if (!binary) {
    return {
      baseUrl: null,
      report: { name: KIWIX_HELPER_NAME, state: 'failed', detail: 'kiwix-serve is not installed.', fix: INSTALL_FIX },
    }
  }
  const zims = await listZims(dataDir)
  if (zims.length === 0) {
    return {
      baseUrl: null,
      report: { name: KIWIX_HELPER_NAME, state: 'idle', detail: 'No library packs are installed yet.', fix: INSTALL_FIX },
    }
  }
  const port = await freeLoopbackPort()
  const report = await supervisor.start(kiwixSpec(binary, port, zims, parentPid))
  return { report, baseUrl: report.state === 'healthy' ? `http://${LOOPBACK}:${port}` : null }
}
