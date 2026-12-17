import { ref } from 'vue'

/** The plan the Plans screen should show next, set by "Open plan" on a saved suggestion. */
export const planToOpen = ref<string | null>(null)
