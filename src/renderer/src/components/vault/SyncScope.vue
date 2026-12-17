<script setup lang="ts">
import AppIcon from '../AppIcon.vue'

const categories = [
  ['plans', 'Plans'], ['notes', 'Notes'], ['people', 'People'],
  ['supplies', 'Supplies'], ['field-guide', 'Pins'], ['map', 'Routes'],
] as const
</script>

<template>
  <aside aria-label="Sync scope" class="scope">
    <svg class="art" viewBox="0 0 320 114" aria-hidden="true">
      <defs>
        <radialGradient id="sync-light" cx=".5" cy=".2" r=".6">
          <stop stop-color="#458074"/><stop offset="1" stop-color="#163736"/>
        </radialGradient>
        <g id="mac" stroke="#e7f3e9" stroke-width="1.9" fill="#193837" stroke-linejoin="round">
          <rect x="-22" y="-16" width="44" height="30" rx="3"/>
          <path d="M-28 14h56l-2.5 4h-51Z"/>
          <path d="m-17 6 10-10 7 7 7-9 10 12" stroke="#91c4ac" stroke-width="1.4"/>
          <circle cx="1" cy="-8" r="2.1" stroke="none" fill="#ffd38b"/>
        </g>
      </defs>
      <rect width="320" height="114" fill="url(#sync-light)"/>
      <g stroke="#8fc3ae" stroke-opacity=".22" fill="none" stroke-width=".8">
        <path v-for="i in 16" :key="i" :transform="'translate(0 ' + i*5.6 + ')'" d="M-10 -22C48 -8 100 7 127 4C185 -3 169 -34 220 -19S276 1 326 -24"/>
      </g>
      <g stroke="#ffcd85" stroke-width="2" stroke-linecap="round" fill="none">
        <path d="M94 55H138M182 55H226" stroke-dasharray="1 5"/>
        <circle cx="160" cy="55" r="22" fill="#183a35" stroke-width="1.2"/>
        <path d="M154 53v-4a6 6 0 0 1 12 0v4"/>
        <rect x="151" y="53" width="18" height="13" rx="3"/><path d="M160 58v3"/>
      </g>
      <use href="#mac" x="63" y="54"/><use href="#mac" x="257" y="54"/>
    </svg>
    <h2>Synced across Macs</h2>
    <ul>
      <li v-for="[icon, label] of categories" :key="label"><AppIcon :name="icon" :size="16"/> {{ label }}</li>
    </ul>
    <p>Includes locations, health details and edits or deletions made offline.</p>
    <h2>Outside Device Sync</h2>
    <p>Conversations, downloaded content, models, credentials and settings are excluded.</p>
    <details>
      <summary>What can the relay see?</summary>
      <p>Records are encrypted on your Mac. The relay can see public device keys, network addresses, timing and data size. Anyone with the recovery code can take control.</p>
      <p>Each snapshot can hold up to 16 MiB of records and must fit in 3 MiB after compression and encoding.</p>
    </details>
  </aside>
</template>

<style scoped>
.scope { min-width:0; color:var(--muted); font-size:var(--text-s); line-height:1.55; }
.art { display:block; width:100%; border-radius:var(--radius); }
h2 { margin:20px 0 9px; }
ul { display:grid; grid-template-columns:1fr 1fr; gap:7px; padding:0; margin:0 0 10px; }
li { display:flex; align-items:center; gap:9px; color:var(--text); font-size:var(--text-m); }
li svg { color:var(--accent); }
details { margin-top:18px; padding-top:14px; border-top:1px solid var(--line); }
summary { cursor:pointer; color:var(--text); font-weight:550; }
details p { margin-top:8px; }
</style>
