import { spawn, type ChildProcess } from 'node:child_process'
import type { HelperReport } from '../shared/types'

export interface HelperSpec {
  readonly name: string
  readonly command: string
  readonly args: readonly string[]
  /** The whole environment for the helper; the app's own when left out. */
  readonly env?: NodeJS.ProcessEnv
  /** Answers 2xx once the helper is ready. */
  readonly healthUrl: string
  readonly healthyDetail: string
}

export interface SupervisorOptions {
  readonly startTimeoutMs?: number
  readonly pollIntervalMs?: number
  readonly stopTimeoutMs?: number
  readonly onChange?: (report: HelperReport) => void
}

export interface Supervisor {
  start(spec: HelperSpec): Promise<HelperReport>
  reports(): HelperReport[]
  stopAll(): Promise<void>
}

const DEFAULTS = { startTimeoutMs: 15_000, pollIntervalMs: 150, stopTimeoutMs: 3_000 }
const STDERR_TAIL_CHARS = 400
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const isUp = async (url: string): Promise<boolean> => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1_000), redirect: 'error' })).ok
  } catch {
    return false
  }
}

/** Starts helper programs, watches their health, and stops them all on request. */
export function createSupervisor(options: SupervisorOptions = {}): Supervisor {
  const config = { ...DEFAULTS, ...options }
  const children = new Map<string, ChildProcess>()
  const state = new Map<string, HelperReport>()
  let stopping = false

  const record = (report: HelperReport): HelperReport => {
    state.set(report.name, report)
    options.onChange?.(report)
    return report
  }

  const start = async (spec: HelperSpec): Promise<HelperReport> => {
    if (stopping) return record({ name: spec.name, state: 'failed', detail: 'Not started: the app is shutting down.' })
    record({ name: spec.name, state: 'starting', detail: 'Starting' })
    let stderr = ''
    let exited: string | null = null
    const child = spawn(spec.command, [...spec.args], { stdio: ['ignore', 'ignore', 'pipe'], env: spec.env ?? process.env })
    children.set(spec.name, child)
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL_CHARS)
    })
    child.on('error', (error) => {
      exited = error.message
    })
    child.on('exit', (code, signal) => {
      exited = `exited with ${signal ?? `code ${code}`}`
      children.delete(spec.name)
      if (!stopping && state.get(spec.name)?.state === 'healthy') {
        record({ name: spec.name, state: 'failed', detail: `Stopped unexpectedly (${exited}). ${stderr.trim()}`.trim() })
      }
    })

    const deadline = Date.now() + config.startTimeoutMs
    while (Date.now() < deadline && exited === null) {
      if (await isUp(spec.healthUrl)) return record({ name: spec.name, state: 'healthy', detail: spec.healthyDetail })
      await sleep(config.pollIntervalMs)
    }
    if (exited === null) child.kill('SIGKILL')
    const reason = exited ?? `did not answer within ${config.startTimeoutMs / 1000} s`
    return record({ name: spec.name, state: 'failed', detail: `Could not start: ${reason}. ${stderr.trim()}`.trim() })
  }

  const stopOne = (child: ChildProcess): Promise<void> =>
    new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve()
      const force = setTimeout(() => child.kill('SIGKILL'), config.stopTimeoutMs)
      child.once('exit', () => {
        clearTimeout(force)
        resolve()
      })
      child.kill('SIGTERM')
    })

  const stopAll = async (): Promise<void> => {
    stopping = true
    await Promise.all([...children.values()].map(stopOne))
    children.clear()
  }

  return { start, reports: () => [...state.values()], stopAll }
}
