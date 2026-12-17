import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { Drafts } from '../../shared/field'

type Kind = keyof Drafts
const INTERVAL_MS = 400
// A failed checkpoint should not strand edits when the tab has already changed.
// Keep this fallback in the renderer only, scoped to that window's preload object.
const failed = new WeakMap<object, Drafts>()
const MEMORY_ONLY = 'Draft held in memory only. Save or copy it before quitting.'
// Serialize across screen remounts. Never read stale data while the departing
// screen is still flushing its final edit.
const queue = new Map<Kind, Promise<void>>()
function enqueue(kind: Kind, operation: () => Promise<void>) {
  const previous = queue.get(kind)
  const next = previous ? previous.then(operation) : operation()
  queue.set(kind,next)
  void next.finally(() => { if (queue.get(kind) === next) queue.delete(kind) })
}

export function useLocalDraft<K extends Kind>(kind:K) {
  type Copy = NonNullable<Drafts[K]>
  const api = window.lbc
  const recovered = shallowRef<Copy>()
  const pending = ref(!!api.draft)
  const notice = ref('')
  const issue = ref('')
  let readingFailed = false
  let mounted = true
  let active = false
  let staged: Copy | null | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0

  function remember(data:Copy|null){
    failed.set(api, { ...failed.get(api), [kind]:data??undefined })
  }

  function flush() {
    const data = staged
    if (!api.draft || data === undefined || readingFailed) return
    staged = undefined
    const version = generation
    enqueue(kind, async () => {
      try {
        const result = await api.draft({kind,data})
        if (version !== generation) return
        if (!result.ok) throw new Error(result.reason)
        remember(null)
        issue.value = ''
        notice.value = data ? 'Draft saved on this Mac only.' : ''
      } catch {
        if (version === generation) {
          remember(data)
          issue.value = data ? MEMORY_ONLY : 'Old draft could not be cleared. It may reappear.'
          notice.value = ''
        }
      }
    })
  }

  function stage(data:Copy|null) {
    if (!mounted || (!active && !data)) return
    active = !!data
    if (readingFailed) return remember(data)
    if (!api.draft) return
    staged = data
    generation++
    notice.value = data ? 'Saving local draft…' : ''
    if (!timer || !data) flush()
    if (!timer) timer = setTimeout(() => { timer=undefined; flush() }, INTERVAL_MS)
  }

  function discard():boolean {
    if (pending.value) return false
    if (active && !window.confirm('Discard this unsaved ' + kind + ' draft?')) return false
    clear()
    return true
  }

  function clear() {
    recovered.value=undefined
    stage(null)
  }

  onMounted(()=>{
    if (!api.draft) return
    window.addEventListener('beforeunload',flush)
    enqueue(kind,async()=>{
      try {
        const result = await api.draft({kind})
        if (!result.ok) throw new Error(result.reason)
        recovered.value = (failed.get(api)?.[kind] ?? result.value[kind]) as Copy|undefined
        if (failed.get(api)?.[kind]) issue.value = MEMORY_ONLY
      } catch {
        readingFailed = true
        recovered.value = failed.get(api)?.[kind] as Copy|undefined
        issue.value = 'Cannot read the draft on disk. Save or copy your work before quitting.'
      } finally {
        active = !!recovered.value
        pending.value=false
      }
    })
  })
  onBeforeUnmount(()=>{
    mounted=false
    window.removeEventListener('beforeunload',flush)
    clearTimeout(timer)
    flush()
  })
  return {pending,recovered,stage,clear,discard,notice,issue}
}
