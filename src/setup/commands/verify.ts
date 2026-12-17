import fs from 'node:fs/promises'
import path from 'node:path'
import { dataPaths } from '../../shared/paths'
import { readState, withoutPack, withPack, writeState } from '../../shared/state'
import { EXIT_INCOMPLETE, EXIT_OK, type SetupContext } from '../context'
import { sha256Of } from '../download'

/** Re-hashes every installed pack and records the ones that no longer match. */
export async function verify(ctx: SetupContext): Promise<number> {
  const paths = dataPaths(ctx.dataDir)
  let state = await readState(paths.state)
  let bad = 0
  for (const [id, pack] of Object.entries(state.packs)) {
    const file = path.join(paths.zim, pack.file)
    const present = await fs.stat(file).then(() => true, () => false)
    const ok = present && (await sha256Of(file)) === pack.sha256
    ctx.log(`  ${ok ? 'ok              ' : present ? 'failed checksum ' : 'missing         '}${id}`)
    if (!ok) bad += 1
    state = present ? withPack(state, id, { ...pack, status: ok ? 'verified' : 'failed-checksum' }) : withoutPack(state, id)
  }
  await writeState(paths.state, state)
  if (bad === 0) {
    ctx.log('Every installed pack matches its checksum.')
    return EXIT_OK
  }
  ctx.log(`${bad} pack(s) failed. Run "scripts/setup install --tier ${state.tier ?? 'lean'}" to download them again.`)
  return EXIT_INCOMPLETE
}
