import { ref } from 'vue'
import type { Citation } from '../../shared/types'

/** The citation the reader should show next. Any screen can set it to open a source. */
export const readerRequest = ref<Citation | null>(null)

export function openCitation(citation: Citation): void {
  // A fresh object each time, so opening the same source twice still triggers the reader.
  readerRequest.value = { ...citation }
}
