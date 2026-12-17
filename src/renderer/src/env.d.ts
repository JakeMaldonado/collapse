import type { LbcApi } from '../../preload/api'

declare global {
  interface Window {
    lbc: LbcApi
  }
}
