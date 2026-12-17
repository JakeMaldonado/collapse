import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import type { Answer, AskEvent } from '../shared/types'
import { isMedicalQuestion } from './agent/medical'

export type CloudQuestion = (question: string, signal: AbortSignal) => Promise<string>
const TIMEOUT_MS = 30_000
const MAX_RESPONSE_BYTES = 1_048_576
const response = z.object({
  type: z.literal('result'), subtype: z.literal('success'), is_error: z.literal(false),
  result: z.string().trim().min(1).max(120_000),
})
const bins = [path.join(homedir(), '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude']
const args = [
  '--print', '--safe-mode', '--tools', '', '--strict-mcp-config', '--disable-slash-commands',
  '--no-session-persistence', '--no-chrome', '--output-format', 'json', '--system-prompt',
  'Answer the single question in plain Markdown. You have no library, history, tools or device data. Never claim to have consulted them.',
]

export async function findClaude(): Promise<string> {
  for (const file of bins) {
    try {
      await access(file, constants.X_OK)
      return file
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  throw new Error('Claude Code not found')
}

/** The CLI uses its own sign-in. No inherited API keys, shell, project files, model tools or chat log. */
export function runClaude(file: string, cwd: string, question: string, signal: AbortSignal, timeout = TIMEOUT_MS): Promise<string> {
  const env = {
    HOME: homedir(), PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
  }
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { cwd, env, signal, timeout, killSignal: 'SIGKILL', maxBuffer: MAX_RESPONSE_BYTES }, (error, data) => {
      if (error) return reject(new Error('Claude Code was unavailable'))
      try {
        resolve(response.parse(JSON.parse(data)).result)
      } catch {
        reject(new Error('Claude Code returned an invalid answer'))
      }
    })
    child.stdin?.on('error', () => {
      child.kill('SIGKILL')
      reject(new Error('Claude Code could not receive the question'))
    })
    child.stdin?.end(question)
  })
}

export const askClaude = (online: () => boolean): CloudQuestion => async (question, signal) => {
  if (!online()) throw new Error('Offline')
  signal.throwIfAborted()
  const file = await findClaude()
  const cwd = await mkdtemp(path.join(tmpdir(), 'collapse-question-'))
  try {
    return await runClaude(file, cwd, question, signal)
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => console.warn('Could not clear temporary Claude directory'))
  }
}

export async function answerOnline(cloud: CloudQuestion, question: string, signal: AbortSignal, emit: (event: AskEvent) => void): Promise<Answer | null> {
  emit({ type: 'activity', text: 'Asking Claude…' })
  try {
    const text = await cloud(question, signal)
    signal.throwIfAborted()
    return {
      provider: 'claude', text, blocks: [{ type: 'text', markdown: text }],
      grounded: false, medicalUnsourced: isMedicalQuestion(question), sources: [],
    }
  } catch {
    signal.throwIfAborted()
    emit({ type: 'activity', text: 'Claude unavailable. Using local Qwen.' })
    return null
  }
}
