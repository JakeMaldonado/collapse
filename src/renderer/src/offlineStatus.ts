import type { HelperReport } from '../../shared/types'

const required = ['Library server', 'Library packs', 'Offline maps', 'Data folder', 'Place search', 'Climate', 'Ollama', 'Chat model', 'Document search']

/** Never infer readiness from a subset of responding services. */
export function offlineStatus(reports: readonly HelperReport[]) {
  if (reports.length === 0) return { state: 'idle', text: 'Checking helpers…' }
  const limited = { state: 'failed', text: 'Offline tools limited' }
  if (reports.some((row) => row.state === 'failed')) return limited
  if (reports.some((row) => row.state === 'starting')) return { state: 'starting', text: 'Checking local data…' }
  if (!required.every((name) => reports.some((row) => row.name === name && row.state === 'healthy'))) return limited
  return { state: 'healthy', text: 'Local checks passed' }
}
