import { type RefObject, useEffect, useRef } from 'react'
import { show } from './ListBody'

/**
 * Scrolls a tree to its selected row, once for each selection, and `show` keeps it in sight. The way to
 * that row opens after the tree is first drawn, so this looks again until it is
 * there. The tree's list has `data-tree`, which keeps ListBody from doing it too.
 */
export function useShowCurrent(root: RefObject<HTMLElement | null>, current: string | null | undefined) {
  const shown = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    const row = root.current?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!row?.closest('[data-list-pane]') || shown.current === current) return
    shown.current = current
    show(row)
  })
}
