import { expect, it, vi } from 'vitest'

const harness = vi.hoisted(() => ({
  setName: vi.fn(),
  requestSingleInstanceLock: vi.fn(() => false),
  resolveDataDir: vi.fn(() => { throw new Error('Profile accessed') }),
}))
vi.mock('electron', () => ({ app: harness }))
vi.mock('../src/shared/paths', async importOriginal => ({
  ...await importOriginal<typeof import('../src/shared/paths')>(),
  resolveDataDir: harness.resolveDataDir,
}))

it('REQ-VAULT-1 stops a second desktop before resolving the data folder or opening stores', async () => {
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('Second instance stopped') })
  try {
    await expect(import('../src/main/index')).rejects.toThrow('Second instance stopped')
    expect(harness.setName).toHaveBeenCalledWith('Collapse')
    expect(harness.requestSingleInstanceLock).toHaveBeenCalledOnce()
    expect(harness.resolveDataDir).not.toHaveBeenCalled()
    expect(exit).toHaveBeenCalledWith(0)
  } finally {
    exit.mockRestore()
  }
})
