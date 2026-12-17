import type { OnboardingPlan, OnboardingStatus } from '../../../../shared/onboarding'

const BYTES_PER_GB = 1e9
const RESERVE_GB = 10
const number = new Intl.NumberFormat('en-CA', { maximumFractionDigits:2 })

export const gb = (size: number | null): string => {
  if (size === null) return 'Size unknown'
  if (size > 0 && size < .01) return '<0.01 GB'
  return number.format(size) + ' GB'
}

export function summarize(info:OnboardingStatus, plan:OnboardingPlan) {
  const tier = info.tiers.find(item => item.id === plan.tier)
  const maps = info.regions.filter(item => plan.regions.includes(item.id))
  const us = maps.some(item => item.country === 'us')
  const extra = info.overviews.filter(item => maps.length && (item.country === 'ca' || us))
  const files = [...maps, ...extra]
  const total = files.reduce((sum, region) => sum + (region.sizeGb ?? 0), tier?.sizeGb ?? 0)
  const unknown = files.some(item => item.sizeGb === null)
  const available = info.freeBytes === null ? null : info.freeBytes / BYTES_PER_GB
  return {
    tier, maps, extra, unknown,
    storage: gb(total),
    free: available === null ? 'Free space unknown' : gb(available) + ' free',
    warn: (tier || maps.length) && available !== null && available < total + RESERVE_GB,
    requested: Boolean(tier || maps.length || plan.ai),
  }
}
