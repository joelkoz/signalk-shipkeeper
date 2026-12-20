// The three layouts (D53). They follow the window's CSS width, including split
// screen and zoom.
import { useSyncExternalStore } from 'react'

export type Layout = 'compact' | 'medium' | 'wide'
const medium = window.matchMedia('(min-width: 768px)')
const wide = window.matchMedia('(min-width: 1200px)')
const subscribe = (listener: () => void) => {
  medium.addEventListener('change', listener)
  wide.addEventListener('change', listener)
  return () => {
    medium.removeEventListener('change', listener)
    wide.removeEventListener('change', listener)
  }
}
export const useLayout = (): Layout =>
  useSyncExternalStore(subscribe, () => (wide.matches ? 'wide' : medium.matches ? 'medium' : 'compact'))
