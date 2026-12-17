<script setup lang="ts">
import { computed } from 'vue'
import { formatCoordinates } from '../../../shared/coordinates'
import { legLengthsKm, totalKm, type RouteDraft } from '../../../shared/routes'
import { distance } from '../../../shared/units'
import type { Route } from '../../../shared/types'
import { units } from '../units'

const props = defineProps<{ routes: readonly Route[]; draft: RouteDraft | null }>()
const emit = defineEmits<{
  new: []
  show: [route: Route]
  delete: [route: Route]
  save: []
  cancel: []
  insert: [afterNumber: number]
  remove: [number: number]
  name: [name: string]
  note: [note: string]
}>()

const length = (value: number): string => distance(value, units.value)
const legs = computed(() => legLengthsKm(props.draft?.waypoints ?? []))
const count = computed(() => props.draft?.waypoints.length ?? 0)
</script>

<template>
  <aside class="side floating" data-routes-panel>
    <h2 class="card-title">Routes</h2>
    <slot />
    <template v-if="draft">
      <p v-if="draft.id === null" class="muted">Click the map to add waypoints in order.</p>
      <input :value="draft.name" class="field" placeholder="Name" aria-label="Route name" data-route-name maxlength="120" @input="emit('name', ($event.target as HTMLInputElement).value)" />
      <textarea :value="draft.note" class="field" rows="2" placeholder="Note" aria-label="Route note" data-route-note maxlength="2000" @input="emit('note', ($event.target as HTMLTextAreaElement).value)"></textarea>
      <p class="total" data-route-total>Straight-line total {{ length(totalKm(draft.waypoints)) }}</p>
      <ol class="waypoints">
        <li v-for="(point, index) in draft.waypoints" :key="index" class="waypoint" :data-waypoint="index + 1">
          <span class="row-title">{{ index + 1 }}. {{ formatCoordinates(point.lat, point.lon) }}</span>
          <span v-if="index > 0" class="muted">· {{ length(legs[index - 1]!) }} from {{ index }}</span>
          <span class="actions">
            <button v-if="index + 1 < count" type="button" class="btn small" :data-insert-waypoint="index + 1" @click="emit('insert', index + 1)">Add after</button>
            <button type="button" class="btn small quiet" :data-remove-waypoint="index + 1" @click="emit('remove', index + 1)">Remove</button>
          </span>
        </li>
      </ol>
      <p v-if="draft.waypoints.length === 0" class="muted">No waypoints yet.</p>
      <div class="actions">
        <button type="button" class="btn primary" data-save-route @click="emit('save')">Save route</button>
        <button type="button" class="btn small quiet" data-cancel-route @click="emit('cancel')">Cancel</button>
      </div>
    </template>
    <button v-else type="button" class="btn primary wide" data-new-route @click="emit('new')">New route</button>

    <h2 class="card-title saved">Saved routes</h2>
    <p v-if="routes.length === 0" class="muted">No routes saved yet.</p>
    <div v-for="route in routes" :key="route.id" class="route-row" :data-route="route.name" @click="emit('show', route)">
      <button type="button" class="show-route" data-show-route :aria-current="draft?.id === route.id ? 'true' : undefined"
        @click.stop="emit('show', route)">
        <span class="row-title">{{ route.name }}</span>
        <span class="muted">{{ route.waypoints.length }} waypoints · {{ length(totalKm(route.waypoints)) }}</span>
      </button>
      <span class="actions">
        <button type="button" class="btn small" data-rename-route @click.stop="emit('show', route)">Rename</button>
        <button type="button" class="btn small danger" data-delete-route @click.stop="emit('delete', route)">Delete</button>
      </span>
    </div>
  </aside>
</template>

<style scoped>
.floating {
  background: color-mix(in srgb, var(--panel) 92%, transparent);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow-2);
}
.side { position: absolute; z-index: 4; top: 56px; right: 12px; bottom: 12px; width: 300px; overflow: auto; padding: 8px 14px 14px; }
.card-title { margin: 6px 0 8px; }
.card-title.saved { margin-top: 16px; }
.muted { font-size: var(--text-xs); color: var(--muted); }
.field { display: block; margin-bottom: 8px; resize: none; }
.route-row { display: flex; flex-direction: column; gap: 3px; padding: 10px 6px; margin: 0 -6px; border-top: 1px solid var(--line); cursor: pointer; border-radius: var(--radius-s); }
.route-row:hover { background: var(--hover); }
.show-route { display:flex; flex-direction:column; gap:3px; background:none; border:0; text-align:left; padding:0; cursor:pointer; }
.show-route[aria-current] { color:var(--accent); }
.row-title { font-weight: 600; overflow-wrap: anywhere; }
.total { font-weight: 650; margin: 4px 0 8px; }
.waypoints { list-style: none; margin: 0; padding: 0; }
.waypoint { display: flex; flex-direction: column; gap: 3px; padding: 8px 0; border-top: 1px solid var(--line); font-size: var(--text-s); }
.actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
.btn.wide { width: 100%; }
@container (max-width:845px){.side{top:106px}}
</style>
