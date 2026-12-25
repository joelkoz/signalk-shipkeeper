import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

/**
 * Whether everything in a row fits beside each other at its full length. It is measured, because
 * each device has its own font, and one can be a fifth wider than another. While it measures,
 * the row has `data-measuring`, for which its styles have to show everything in full, and wrap as
 * they do otherwise. The browser then decides, to the last fraction of a pixel.
 * They may not change anything then that can be animated: with reduced motion that is a frame late.
 *
 * `ruler` is an element in the row that is as wide as the row and as high as its letters. It tells
 * of another width or font, and stays as it is when the row changes because of what was measured.
 */
export function useFits(row: RefObject<HTMLElement | null>, ruler: RefObject<HTMLElement | null>, wanted: boolean): boolean {
  const [fits, setFits] = useState(true)
  const shown = useRef(fits)
  shown.current = fits
  const measure = () => {
    const el = row.current!
    // A page that is hidden, as while signed out, measures nothing. It keeps what it had.
    if (el.clientWidth === 0) return shown.current
    // In full it never takes fewer lines than now, so a page that is scrolled to its end stays there.
    el.dataset.measuring = ''
    const [first, ...others] = [...el.children].filter((child) => child !== ruler.current).map((child) => child.getBoundingClientRect())
    const wrapped = others.some((child) => child.top > first!.bottom - 1)
    delete el.dataset.measuring
    return !wrapped
  }
  // What it holds can change with any render, such as the count.
  useLayoutEffect(() => {
    if (wanted) setFits(measure())
  })
  useLayoutEffect(() => {
    if (!wanted) return
    const observer = new ResizeObserver(() => {
      const next = measure()
      // Before it is drawn, so that nothing is seen to move.
      if (next !== shown.current) flushSync(() => setFits(next))
    })
    observer.observe(ruler.current!)
    return () => observer.disconnect()
  }, [wanted])
  return fits
}
