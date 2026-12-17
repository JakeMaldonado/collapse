import { ref } from 'vue'

/** The screen being shown. Kept here so any screen can send the person to another one. */
export const currentScreen = ref('ask')
export const goTo = (screenId: string): void => void (currentScreen.value = screenId)
