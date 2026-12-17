import { ref } from 'vue'
import type { MapFeatures } from './features'

/** What another screen has asked the Map screen to show (for example "Open in Map" on an answer). */
export interface MapRequest {
  readonly features: MapFeatures
  readonly focus?: { lat: number; lon: number; zoom?: number }
}

export const mapRequest = ref<MapRequest | null>(null)
