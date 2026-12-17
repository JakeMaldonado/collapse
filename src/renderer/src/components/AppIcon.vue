<script setup lang="ts">
// Outline icons on a 24-unit grid, drawn here so the app needs no icon font or remote asset.
const PATHS: Record<string, string> = {
  today: 'M3 11 12 3l9 8v10H3z M9 21v-7h6v7',
  power: 'M3 6h16v12H3z M22 10v4 M12 8l-3 5h4l-2 3',
  sync: 'M4 10a8 8 0 0 1 14-3l2 3M20 5v5h-5M20 14A8 8 0 0 1 6 17l-2-3M4 19v-5h5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6',
  cloud: "M6 19a5 5 0 0 1-1-10 7 7 0 0 1 13 1 4.5 4.5 0 0 1 0 9Z",
  device: "M3 4h18v13H3zM8 21h8m-4-4v4",
  settings: "M3 7h4m5 0h9M3 17h9m5 0h4M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z",
  clock: "M12 7v5l3 2M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0Z",
  cold: "M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10l4-1-1-4m10 14-1-4 4-1M4 14l4 1-1 4M17 5l-1 4 4 1",
  drop: "M12 2Q5 10 5 14a7 7 0 1 0 14 0Q19 10 12 2Zm-3 12q0 3 3 3",
  knot: "M3 20 15 8c5-5-2-9-5-4C7 9 23 13 19 19c-3 5-11-2-6-7S4 7 3 3",
  ask: 'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z M9 8.5h6 M9 11.5h4',
  plans: 'M9 4h6 M8 3h8v3H8z M6 5H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-1 M8 12l2 2 4-4 M8 17h8',
  supplies: 'M4 8l8-4 8 4v8l-8 4-8-4z M4 8l8 4 8-4 M12 12v8',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M2.5 20a6.5 6.5 0 0 1 13 0 M16 4.5a3.5 3.5 0 0 1 0 6.5 M18 14a6.5 6.5 0 0 1 3.5 6',
  library: 'M4 19.5V5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2v0a2 2 0 0 0 2 2h13 M8 7h7',
  'field-guide': 'M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11z M12 7v3 M12 13h.01',
  map: 'M9 4L3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z M9 4v13.5 M15 6.5V20',
  notes: 'M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h6',
  content: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6 M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  plus: 'M12 5v14 M5 12h14',
  send: 'M5 12h13 M13 6l6 6-6 6',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
}
defineProps<{ name: string; size?: number }>()
</script>

<template>
  <svg :width="size ?? 18" :height="size ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="PATHS[name] ?? ''" />
  </svg>
</template>
