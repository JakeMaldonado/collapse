<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { HelperReport } from '../../shared/types'
import { offlineStatus } from './offlineStatus'
import AppIcon from './components/AppIcon.vue'
import SetupGuide from './components/onboarding/SetupGuide.vue'
import OptionsPanel from './components/OptionsPanel.vue'
import { currentScreen as currentId } from './nav'
import { loadUnits, units } from './units'
import { readerRequest } from './reader'
import PowerScreen from './screens/PowerScreen.vue'
import TodayScreen from './screens/TodayScreen.vue'
import AskScreen from './screens/AskScreen.vue'
import FieldGuideScreen from './screens/FieldGuideScreen.vue'
import NotesScreen from './screens/NotesScreen.vue'
import DeviceSyncScreen from './screens/DeviceSyncScreen.vue'
import ContentScreen from './screens/ContentScreen.vue'
import LibraryScreen from './screens/LibraryScreen.vue'
import MapScreen from './screens/MapScreen.vue'
import PeopleScreen from './screens/PeopleScreen.vue'
import PlansScreen from './screens/PlansScreen.vue'
import SuppliesScreen from './screens/SuppliesScreen.vue'
import { SCREENS } from './screens'

// Opening a source from anywhere brings the Library, and its reader, to the front.
watch(readerRequest, (citation) => {
  if (citation) currentId.value = 'library'
})
const current = computed(() => SCREENS.find((screen) => screen.id === currentId.value) ?? SCREENS[SCREENS.length - 1]!)

/** Screens in sidebar order, with each group's heading on its first screen; ungrouped screens follow a divider. */
const navItems = computed(() =>
  SCREENS.map((screen, index) => ({
    screen,
    heading: screen.group && SCREENS[index - 1]?.group !== screen.group ? screen.group : null,
    divider: !screen.group && Boolean(SCREENS[index - 1]?.group),
  })),
)

/** Under the app name: the place the app covers, which grows once a US map is installed. */
const coverage = ref('Canada')
// One line at the foot of the sidebar: are the library and the model ready?
const health = ref<HelperReport[]>([])
const overall = computed(() => offlineStatus(health.value))
let unsubscribe: (() => void) | null = null
let stopMapEvents: (() => void) | null = null
let stopUnitsEvents: (() => void) | null = null
const guide = ref<InstanceType<typeof SetupGuide> | null>(null)
const optionsOpen = ref(false)
const changedElsewhere = ref(false)
const incomplete=ref('')
const stopIncomplete=window.lbc.onIncomplete?.(text=>{incomplete.value=text})
const screenKey = ref(0)
function reloadScreen(): void {
  // Signal before mounting the replacement screen and loading its records.
  window.lbc.beginView()
  incomplete.value=''
  changedElsewhere.value = false
  screenKey.value++
}
watch(currentId, reloadScreen, { immediate: true })
const stopRecordEvents = window.lbc.onRecordsChanged(screens => {
  if (currentId.value==='today'||screens.includes(currentId.value)||(['plans','map'].includes(currentId.value)&&screens.includes('supplies'))) changedElsewhere.value = true
})
/** The sidebar names the coverage again once a map has been downloaded, since a US state brings the US into it. */
const refreshCoverage = async (): Promise<void> => {
  coverage.value = await window.lbc.getCoverage().catch(() => coverage.value)
}
onMounted(async () => {
  unsubscribe = window.lbc.onHealthChanged((reports) => (health.value = reports))
  stopMapEvents = window.lbc.onMapEvent((event) => {
    if (event.type === 'done') void refreshCoverage()
  })
  stopUnitsEvents = window.lbc.onUnitsChanged((next) => (units.value = next))
  void loadUnits()
  health.value = await window.lbc.getHealth().catch(() => [])
  await refreshCoverage()
})
onBeforeUnmount(() => {
  stopIncomplete?.()
  stopRecordEvents()
  unsubscribe?.()
  stopMapEvents?.()
  stopUnitsEvents?.()
})
</script>

<template>
  <div class="shell">
    <nav class="sidebar">
      <div class="brand">
        <svg class="mark" viewBox="0 0 40 40" aria-hidden="true">
          <circle cx="20" cy="20" r="18.5" stroke="currentColor" stroke-width="1.4" fill="none"/>
          <path fill="currentColor" d="M20 3l4 13 10 4-10 3-4 14-4-14-10-3 10-4z"/>
          <path fill="#102a28" d="M20 9v11l-3-3zm0 11 3 3-3 8z"/>
        </svg>
        <div>
          <div class="name">Collapse</div>
          <div class="sub">{{ coverage === 'Canada' ? coverage : 'Canada + US' }}</div>
        </div>
      </div>
      <template v-for="item in navItems" :key="item.screen.id">
        <div v-if="item.heading" class="group">{{ item.heading }}</div>
        <div v-if="item.divider" class="divider"></div>
        <button
          class="nav"
          :class="{ active: item.screen.id === currentId }"
          :data-screen="item.screen.id"
          :aria-current="item.screen.id === currentId ? 'page' : undefined"
          @click="currentId = item.screen.id"
        >
          <AppIcon :name="item.screen.id" />
          <span>{{ item.screen.label }}</span>
        </button>
      </template>
      <button class="nav" data-options :aria-expanded="optionsOpen" @click="optionsOpen = !optionsOpen">
        <AppIcon name="settings"/><span>Options</span>
      </button>
      <OptionsPanel v-if="optionsOpen" @setup="guide?.open()" />
      <button class="status" data-status :title="'Open Content to see each helper'" @click="currentId = 'content'">
        <span class="dot" :class="overall.state"></span>
        <span>{{ overall.text }}</span>
      </button>
    </nav>
    <div class="workspace">
    <aside v-if="incomplete" class="sync-alert" role="alert">{{ incomplete }}</aside>
    <aside v-if="changedElsewhere" class="sync-alert" role="status" data-sync-alert>
      <span>Another Mac changed records here. Copy any unsaved draft before reloading this screen.</span>
      <button class="btn" @click="reloadScreen">Reload screen</button>
    </aside>
    <main :key="screenKey" class="main" :class="{ fill: ['library', 'ask', 'map', 'plans', 'notes'].includes(current.id) }">
      <TodayScreen v-if="current.id === 'today'" />
      <PowerScreen v-else-if="current.id === 'power'" />
      <ContentScreen v-else-if="current.id === 'content'" />
      <DeviceSyncScreen v-else-if="current.id === 'sync'" />
      <LibraryScreen v-else-if="current.id === 'library'" />
      <AskScreen v-else-if="current.id === 'ask'" />
      <MapScreen v-else-if="current.id === 'map'" />
      <SuppliesScreen v-else-if="current.id === 'supplies'" />
      <PlansScreen v-else-if="current.id === 'plans'" />
      <PeopleScreen v-else-if="current.id === 'people'" />
      <FieldGuideScreen v-else-if="current.id === 'field-guide'" />
      <NotesScreen v-else-if="current.id === 'notes'" />
      <section v-else class="placeholder">
        <h1>{{ current.label }}</h1>
        <p class="lead">{{ current.summary }}</p>
        <p class="soon">Not built yet. It arrives in milestone {{ current.milestone }} of the build plan.</p>
      </section>
    </main>
    </div>
  </div>
  <SetupGuide ref="guide" @sync="currentId = 'sync'" @installed="refreshCoverage" />
</template>

<style scoped>
 .shell { display:grid;grid-template-columns:218px minmax(0,1fr);height:100%; }
.sidebar { background:var(--sidebar); color:var(--sidebar-text);padding:29px 14px 16px;display:flex;flex-direction:column;overflow:auto;gap:3px; }
.brand {display:flex;align-items:center;gap:11px;padding:0 8px 24px; border-bottom:1px solid #ffffff1a; margin:0 0 6px;}
.mark {color:#f2b463;width:38px;height:38px;}
.name {font:normal 26px/1 var(--display);letter-spacing:-.035em;color:#fff5de;}
.sub,.group {font:550 11px/1.3 var(--mono);letter-spacing:.1em;text-transform:uppercase;color:var(--sidebar-muted);}
.sub {margin-top:6px;}
.group {padding:18px 12px 5px;}
.divider {border-top:1px solid #ffffff1a;margin:15px 8px 12px;}
.nav,.status {display:flex;align-items:center;gap:12px;text-align:left;background:none;border:0;border-radius:9px;cursor:pointer;padding:10px 12px;min-height:38px;font-weight:500;}
.nav svg {color:var(--sidebar-muted);flex-shrink:0;}
.nav:hover,.status:hover {background:var(--sidebar-hover);}
.nav.active {color:#ffda9c;background:var(--sidebar-active);}
.nav.active svg {color:#ffcc80;}
.nav[data-options] {margin-top:auto;}
.status {border:1px solid #ffffff24;gap:10px;padding:12px;font-size:12px;color:var(--sidebar-text);}
.status .dot.healthy {background:#8fdcb1}
.status .dot.starting {background:#fac57a}
.status .dot.failed {background:#ff9c7e}
.sidebar :focus-visible {outline-color:#ffca7d;}
.workspace {display:flex; flex-direction:column; min-width:0; min-height:0;}
.sync-alert {display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 20px; background:var(--sidebar);color:var(--sidebar-text);font-size:var(--text-s);}
.sync-alert .btn {flex-shrink:0;color:var(--sidebar);background:#ffda9c;}
.main { flex:1; min-height:0; overflow:auto; padding:clamp(22px,4vw,52px); }
.main.fill {overflow:hidden;padding:26px clamp(18px,3vw,42px);}
@media(max-width:1050px){.shell{grid-template-columns:185px minmax(0,1fr)}.sidebar{padding-inline:10px}.main.fill,.main{padding-inline:18px}}
@media(max-height:840px){.sidebar{gap:2px;padding-block:20px}.nav{padding-block:8px;min-height:35px}.brand{padding-bottom:16px}.group{padding-top:13px}}
@media(max-height:740px){.sidebar{padding-block:16px;gap:1px}.brand{padding-bottom:14px}.group{padding-top:11px}.nav{padding:7px 10px;min-height:32px}.divider{margin:9px}.main.fill{padding-block:16px}}
@media(max-height:640px){.sidebar{padding-block:10px}.nav{padding-block:4px;min-height:28px}.group{padding-block:8px 3px}.brand{padding-bottom:9px}.status{padding:8px}}
</style>
