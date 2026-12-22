import { type RefObject, useEffect, useRef } from 'react'

/**
 * Scrolls a tree's pane to its selected row, once for each selection. The way to
 * that row opens after the tree is first drawn, so this looks again until it is
 * there. The tree's list has `data-tree`, which keeps ListDetail from doing it too.
 */
export function useShowCurrent(root: RefObject<HTMLElement | null>, current: string | null | undefined) {
  const shown = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    const row = root.current?.querySelector<HTMLElement>('[aria-current="true"]')
    const pane = row?.closest<HTMLElement>('[data-list-pane]')
    if (!row || !pane || shown.current === current) return
    shown.current = current
    const [a, b] = [row.getBoundingClientRect(), pane.getBoundingClientRect()]
    if (a.top < b.top || a.bottom > b.bottom) pane.scrollTop += a.top - b.top - b.height / 3
  })
}
