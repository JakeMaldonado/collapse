<script setup lang="ts">
import { computed } from 'vue'
import { usePower } from '../power'
import AppIcon from '../components/AppIcon.vue'
const {history,latest,busy,error,sample}=usePower()
const thermal=computed(()=>latest.value?.thermal??'unknown')
const metrics=computed(()=>[
  {label:'Battery',value:latest.value?.level==null?'—':latest.value.level+'%',hint:latest.value?[latest.value.source,latest.value.state].join(' · '):'Unknown'},
  {label:'Collapse CPU',value:latest.value?.cpu==null?'—':latest.value.cpu+'%',hint:'Across app processes'},
  {label:'Collapse memory',value:latest.value?.memory==null?'—':latest.value.memory+' MiB',hint:'Combined working sets'},
  {label:'Thermal state',value:thermal.value,hint:'Reported by macOS'},
])
const peak=computed(()=>Math.max(1,...history.value.map(r=>r.cpu??0)))
</script>
<template>
  <section class="page power">
    <header class="page-header"><div><h1>Power</h1><p class="lead">Local readings for this Mac. No internet required.</p></div>
      <button class="btn" :disabled="busy" @click="sample()">Refresh</button></header>
    <p v-if="error" class="notice bad" role="alert">{{ error }}</p>
    <div v-if="latest" class="reserve" :class="{active:latest.reserve}">
      <AppIcon name="power" :size="38"/>
      <div><h3>Reserve mode {{ latest.reserve?'is on':'is off' }}</h3>
      <p>Pause new Ask requests, AI list imports and embeddings until you turn it off or quit. Keep checklists, word search, maps and sync available.</p></div>
      <button class="btn" :disabled="busy" data-reserve :aria-pressed="latest.reserve" @click="sample(!latest.reserve)">{{ latest.reserve?'Turn off':'Turn on' }}</button>
    </div>
    <div class="readings">
      <div v-for="m in metrics" class="card" :key="m.label"><h2>{{ m.label }}</h2><strong>{{ m.value }}</strong><span class="muted">{{ m.hint }}</span></div>
    </div>
    <section class="card chart">
      <h2>Recent activity</h2>
      <p class="muted">Samples every 30 seconds while Today or Power is visible. Up to 20 minutes in memory.</p>
      <div class="bars" aria-hidden="true"><div v-for="row in history" :key="row.at" class="sample">
        <i :style="{height:row.level==null?'0':row.level+'%'}"/><b :style="{height:row.cpu==null?'0':(row.cpu/peak)*100+'%'}"/></div></div>
      <div class="row"><span>▰ &nbsp;Battery · 0–100%</span><span class="cpu">▰ &nbsp;CPU · 0–{{ peak }}%</span>
        <span v-if="latest" class="muted">Last sample {{ new Date(latest.at).toLocaleTimeString() }}</span></div>
      <details><summary>View sample values</summary>
        <table><thead><tr><th>Time</th><th>Battery</th><th>CPU</th><th>MiB</th><th>Thermal</th></tr></thead>
          <tbody><tr v-for="row in history" :key="row.at"><td>{{ new Date(row.at).toLocaleTimeString() }}</td><td>{{row.level??'—'}}</td><td>{{row.cpu??'—'}}</td><td>{{row.memory??'—'}}</td><td>{{row.thermal}}</td></tr></tbody>
        </table>
      </details>
    </section>
    <p class="muted">CPU and memory cover Collapse processes only. Ollama, Claude and other apps run separately. Shared memory can count twice. A dash means no reading yet. Reserve mode leaves macOS settings and ongoing downloads unchanged.</p>
  </section>
</template>
<style scoped>
.reserve{background:#123a35;color:#f6f2de;border-radius:15px;padding:26px;display:flex;align-items:center;gap:22px;margin-bottom:18px}
.reserve.active{background:#224c38}.reserve h3{font:normal 26px var(--display);margin:0 0 6px}.reserve p{margin:0;max-width:540px;color:#d8e8db}
.reserve .btn{margin-left:auto;white-space:nowrap;background:#ffcc8f;color:#162b23;border:0}.reserve svg{flex-shrink:0;color:#ffcc8f}
.readings{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}.readings strong{display:block;font:normal 26px var(--display);margin:10px 0 5px;text-transform:capitalize}
.readings .card{padding:16px}.chart{margin:16px 0}.bars{height:120px;display:flex;gap:4px;border-bottom:1px solid var(--line-strong);margin-bottom:10px;background:repeating-linear-gradient(0deg,transparent 0 29px,var(--line) 29px 30px)}
.sample{flex:1;max-width:34px;display:flex;gap:2px;align-items:end}.sample i,.sample b{display:block;flex:1;background:var(--ok);border-radius:3px 3px 0 0}.sample b{background:var(--accent)}
.row{gap:22px;color:var(--ok)}.cpu{color:var(--accent)}details{margin:14px 0 0}summary{cursor:pointer}td,th{text-align:left;padding:5px 12px}
@media(max-width:1100px){.readings{grid-template-columns:1fr 1fr}}
</style>
