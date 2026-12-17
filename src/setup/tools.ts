import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { dataPaths } from '../shared/paths'
import { findKiwixServe, KIWIX_SERVE } from '../shared/kiwixBinary'
import type { Manifest } from '../shared/manifest'

export const KIWIX_TOOLS_INDEX_URL = 'https://download.kiwix.org/release/kiwix-tools/'

const PLATFORM_SLUGS: Record<string, string> = {
  'darwin-arm64': 'macos-arm64',
  'darwin-x64': 'macos-x86_64',
  'linux-x64': 'linux-x86_64',
  'linux-arm64': 'linux-aarch64',
}

export const platformSlug = (platform: string = process.platform, arch: string = process.arch): string | null =>
  PLATFORM_SLUGS[`${platform}-${arch}`] ?? null

/** The archive name of a kiwix-tools release for a platform. */
export const kiwixTarball = (slug: string, version: string): string => `kiwix-tools_${slug}-${version}.tar.gz`

const run = (command: string, args: string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'ignore' })
    child.on('error', reject)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${command} exited with ${code}`))))
  })

/**
 * Installs kiwix-serve into the data directory unless one is already there. Only the release
 * pinned in the manifest is installed, and only if its archive has the pinned SHA-256.
 */
export async function ensureKiwixTools(dataDir: string, pinned: Manifest['kiwixTools'], fetchImpl: typeof fetch = fetch): Promise<string[]> {
  // Only the data directory counts: an app opened from Finder does not see the shell's PATH.
  const existing = await findKiwixServe(dataDir, { PATH: '' })
  if (existing) return [`kiwix-serve found at ${existing}`]
  const slug = platformSlug()
  if (!slug) throw new Error(`No kiwix-tools build for ${process.platform}-${process.arch}`)
  if (!pinned) throw new Error('The content manifest does not pin a kiwix-tools release (tools.kiwix).')
  const expected = pinned.sha256[slug]
  if (!expected) throw new Error(`The content manifest has no SHA-256 for kiwix-tools ${pinned.version} on ${slug}. Add it under tools.kiwix.sha256.`)
  const tarball = kiwixTarball(slug, pinned.version)

  const url = `${KIWIX_TOOLS_INDEX_URL}${tarball}`
  const response = await fetchImpl(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== expected) throw new Error(`kiwix-tools checksum mismatch for ${tarball}: expected ${expected}, got ${actual}. Nothing was installed.`)

  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'lbc-kiwix-'))
  try {
    const archive = path.join(work, tarball)
    await fs.writeFile(archive, bytes)
    await run('tar', ['-xzf', archive, '-C', work])
    const bin = dataPaths(dataDir).bin
    await fs.mkdir(bin, { recursive: true })
    const target = path.join(bin, KIWIX_SERVE)
    await fs.copyFile(path.join(work, tarball.replace(/\.tar\.gz$/, ''), KIWIX_SERVE), target)
    await fs.chmod(target, 0o755)
    return [`installed kiwix-serve from ${tarball} into ${bin}`]
  } finally {
    await fs.rm(work, { recursive: true, force: true })
  }
}
