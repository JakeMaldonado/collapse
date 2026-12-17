import { afterEach, it, expect } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import { runClaude, askClaude } from '../src/main/claude'
import { tempDir } from './helpers'

let dir: string
async function mock(script: string) {
  dir = await tempDir()
  const file = path.join(dir, 'stub')
  await fs.writeFile(file, '#!/bin/sh\n' + script, { mode: 0o700 })
  return file
}
afterEach(async () => {
  if (dir) await fs.rm(dir, { recursive:true, force:true })
})
it('REQ-CLOUD-1 runs a tool-free isolated CLI with stdin only and validates the answer', async () => {
  const file = await mock(`printf '%s\\n' "$@" > flags
cat > question
printf '%s' '{"type":"result","subtype":"success","is_error":false,"result":"clear"}'`)
  const question = 'sample private text'
  expect(await runClaude(file, dir, question, new AbortController().signal)).toBe('clear')
  const flags = await fs.readFile(path.join(dir, 'flags'), 'utf8')
  expect(flags).not.toContain(question)
  expect(flags).toContain('--tools\n\n')
  for (const flag of ['--safe-mode','--strict-mcp-config','--no-session-persistence','--disable-slash-commands']) expect(flags).toContain(flag)
  expect(await fs.readFile(path.join(dir, 'question'), 'utf8')).toBe(question)
})
it('REQ-CLOUD-2 offline hint skips CLI and malformed data is rejected', async () => {
  const signal = new AbortController().signal
  await expect(askClaude(() => false)('no upload',signal)).rejects.toThrow('Offline')
  const file = await mock('cat >/dev/null; echo "{}"')
  await expect(runClaude(file,dir,'test',signal)).rejects.toThrow(/invalid/)
})
it('REQ-CLOUD-2 stops a stuck fake CLI on timeout and on abort', async () => {
  const file = await mock('exec sleep 10')
  const controller = new AbortController()
  await expect(runClaude(file,dir,'slow',controller.signal,100)).rejects.toThrow()
  const pending = runClaude(file,dir,'slow',controller.signal)
  controller.abort()
  await expect(pending).rejects.toThrow()
})
