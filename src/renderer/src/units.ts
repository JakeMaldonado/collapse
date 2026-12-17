import { ref } from 'vue'
import type { Units } from '../../shared/units'

/** The units the figures are shown in. Metric until the settings say otherwise. */
export const units = ref<Units>('metric')

export async function loadUnits(): Promise<void> {
  units.value = await window.lbc.getUnits().catch(() => units.value)
}
