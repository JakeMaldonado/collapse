import { reportAll, reportTier } from '../../shared/report'
import { dataPaths } from '../../shared/paths'
import { readState } from '../../shared/state'
import type { PackReport } from '../../shared/types'
import { EXIT_INCOMPLETE, EXIT_OK, type SetupContext } from '../context'
import { BYTES_PER_GB, formatGb } from '../disk'

const LABELS: Record<PackReport['status'], string> = {
  installed: 'installed',
  partial: 'partial',
  missing: 'missing',
  'failed-checksum': 'failed checksum',
}

const line = (report: PackReport): string => {
  const expected = formatGb(report.pack.sizeGb * BYTES_PER_GB)
  const onDisk = report.status === 'installed' || report.bytesOnDisk === 0 ? '' : ` (${formatGb(report.bytesOnDisk)} on disk)`
  return `  ${LABELS[report.status].padEnd(16)}${report.pack.id.padEnd(46)}${expected}${onDisk}`
}

export async function status(ctx: SetupContext): Promise<number> {
  const state = await readState(dataPaths(ctx.dataDir).state)
  ctx.log(`Data directory: ${ctx.dataDir}`)
  if (!state.tier) {
    ctx.log('No tier is installed. Run: scripts/setup install --tier lean')
    return EXIT_INCOMPLETE
  }
  const tierReports = await reportTier(ctx.dataDir, ctx.manifest, state, state.tier)
  ctx.log(`Installed tier: ${state.tier}`)
  tierReports.forEach((report) => ctx.log(line(report)))

  const inTier = new Set(tierReports.map((report) => report.pack.id))
  const extras = (await reportAll(ctx.dataDir, ctx.manifest, state)).filter(
    (report) => !inTier.has(report.pack.id) && report.status !== 'missing',
  )
  if (extras.length > 0) {
    ctx.log('Other packs on disk:')
    extras.forEach((report) => ctx.log(line(report)))
  }
  if (state.userFiles.length > 0) {
    ctx.log('Added by you:')
    state.userFiles.forEach((file) => ctx.log(`  ${file.kind.padEnd(8)}${file.file}  [${file.topic}]${file.indexed ? '' : '  (waiting to be indexed)'}`))
  }
  const used = [...tierReports, ...extras].reduce((sum, report) => sum + report.bytesOnDisk, 0)
  ctx.log(`Library on disk: ${formatGb(used)}. Free: ${formatGb(await ctx.freeBytes(ctx.dataDir))}.`)

  const incomplete = tierReports.filter((report) => report.status !== 'installed')
  if (incomplete.length === 0) return EXIT_OK
  ctx.log(`${incomplete.length} pack(s) of tier "${state.tier}" are not installed. Run: scripts/setup install --tier ${state.tier}`)
  return EXIT_INCOMPLETE
}
