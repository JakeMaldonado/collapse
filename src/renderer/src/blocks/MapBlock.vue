<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { MapBlock } from '../../../shared/blocks/types'
import type { MapConfig } from '../../../shared/types'
import { missingDetailAt, type MapFeatures } from '../map/features'
import MapView from '../map/MapView.vue'
import { mapRequest } from '../map/request'
import { goTo } from '../nav'

const props = defineProps<{ block: MapBlock }>()
const config = ref<MapConfig | null>(null)
const problem = ref<string | null>(null)

const features = computed<MapFeatures>(() => ({
  markers: props.block.markers.map((marker) => ({ ...marker, kind: 'result' })),
  lines: props.block.lines,
  areas: props.block.areas,
}))
const hasMap = computed(() => config.value?.regions.some((region) => region.installed) ?? false)

/** Provinces whose detailed map would cover a marker but is not installed. */
const missingDetail = computed(() => {
  if (!config.value) return []
  const names = props.block.markers.flatMap((marker) => missingDetailAt(marker.lat, marker.lon, config.value!.regions).map((region) => region.name))
  return [...new Set(names)]
})

function openInMap(): void {
  mapRequest.value = { features: features.value }
  goTo('map')
}

onMounted(async () => {
  const result = await window.lbc.getMapConfig()
  if (result.ok) config.value = result.value
  else problem.value = result.reason
})
</script>

<template>
  <figure class="map-block card flush" data-block="map">
    <figcaption class="head">
      <span class="title">{{ block.title || 'Map' }}</span>
      <button v-if="hasMap" type="button" class="btn small" data-open-in-map @click="openInMap">Open in Map</button>
    </figcaption>
    <div class="frame">
      <MapView v-if="config && hasMap" :config="config" :features="features" :interactive="false" @failed="problem = `The map could not be drawn: ${$event}`" />
      <p v-else-if="config" class="empty">No map is installed. Run <code>scripts/setup map add on</code></p>
    </div>
    <p v-if="problem" class="notice bad" role="alert">{{ problem }}</p>
    <p v-if="missingDetail.length" class="notice warn" data-detail-missing>
      Shown on the overview map only. Street-level detail needs the {{ missingDetail.join(', ') }} map{{ missingDetail.length === 1 ? '' : 's' }}.
    </p>
    <ul class="legend">
      <li v-for="(marker, index) in block.markers" :key="index" data-map-marker>
        <span class="dot" aria-hidden="true"></span>{{ marker.label }} <span class="coords">{{ marker.lat.toFixed(4) }}, {{ marker.lon.toFixed(4) }}</span>
      </li>
    </ul>
  </figure>
</template>

<style scoped>
.map-block { margin: 0; }
.head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 16px; border-bottom: 1px solid var(--line); background: var(--panel-2); }
.title { font-weight: 650; }
.frame { height: 300px; background: var(--idle-bg); }
.empty { padding: 16px; color: var(--muted); }
.notice { margin: 10px 16px 0; }
.legend { list-style: none; margin: 0; padding: 10px 16px 12px; font-size: var(--text-s); display: flex; flex-direction: column; gap: 4px; }
.dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: var(--accent); margin-right: 8px; }
.coords { color: var(--muted); font-size: var(--text-xs); margin-left: 4px; font-variant-numeric: tabular-nums; }
</style>
