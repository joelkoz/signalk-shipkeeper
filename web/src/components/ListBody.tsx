import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { keepPlace, wasRestored } from '../app/router'
import { usePane } from './ListDetail'
import classes from './ListDetail.module.css'

/** Less than this for the entries, as in a low window, and the heading gives way. */
const ROOM = 180

/**
 * The entries of a list. Only they scroll, under the list's heading and
 * controls (D91), except on a phone. It goes in a `Panel` that is `flush` and
 * `fill`, and anything between the two is `fill` as well.
 */
export function ListBody({ listed, children }: {
  /** Says what is listed, such as the filters and the page. The list starts at the top again when it changes. */
  listed: string
  children: ReactNode
}) {
  const { pane: side, alone, selected, shown } = usePane()
  const beside = side === 'list'
  const fixed = beside || alone
  const body = useRef<HTMLDivElement>(null)
  const was = useRef({ listed, fixed })
  // Before the list scrolls to its open entry.
  useLayoutEffect(() => {
    if (was.current.listed === listed) return
    was.current.listed = listed
    // Back to a page of a list is back to its place there.
    if (fixed && !(alone && wasRestored())) scrollerOf(body.current!).scrollTop = 0
  }, [listed])

  useLayoutEffect(() => {
    const pane = fixed ? body.current!.closest<HTMLElement>('[data-list-fixed]') : null
    if (!pane) return
    pane.setAttribute('data-filled', '')
    const measure = () => {
      const entries = body.current!
      const above = pane.scrollHeight - entries.offsetHeight
      // Comes out the same whether the heading gives way or not.
      const whole = parseFloat(getComputedStyle(pane).maxHeight) - above < ROOM
      if (whole === pane.hasAttribute('data-whole')) return
      // The same entries stay in sight.
      const place = scrollerOf(entries).scrollTop
      const heading = () => entries.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop
      if (whole) {
        pane.setAttribute('data-whole', '')
        if (place > 0) pane.scrollTop = place + heading()
      } else {
        const top = Math.max(0, place - heading())
        pane.removeAttribute('data-whole')
        entries.scrollTop = top
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    // The heading too: a list that fills the window keeps its height when that changes.
    for (const e of [pane, ...pane.children, body.current!.parentElement!, body.current!]) observer.observe(e)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
      pane.removeAttribute('data-whole')
      pane.removeAttribute('data-filled')
    }
  }, [fixed])

  // The page scrolled before, or does now.
  useLayoutEffect(() => {
    if (was.current.fixed !== fixed) keepPlace()
    was.current.fixed = fixed
  }, [fixed])

  // Scrolls to the open record when it opens, or once its row is there, and not again. The page stays where it is.
  useEffect(() => {
    if (!beside || shown.current === selected) return
    const row = body.current!.querySelector<HTMLElement>('[aria-current="true"]')
    // A tree opens the way to its row first, and scrolls to it itself.
    if (!row || row.closest('[data-tree]')) return
    shown.current = selected
    reveal(row)
  })

  return <div ref={body} className={fixed ? classes.body : undefined} data-list-body>{children}</div>
}

/** What scrolls an entry of a list that keeps its heading: its entries, or the whole pane in a low window. */
export function scrollerOf(entry: Element): HTMLElement {
  const pane = entry.closest<HTMLElement>('[data-list-fixed]')!
  return pane.hasAttribute('data-whole') ? pane : (entry.closest<HTMLElement>('[data-list-body]') ?? pane)
}

/** Scrolls a list to one of its entries, unless it is in sight already. */
export function reveal(entry: HTMLElement) {
  const scroller = scrollerOf(entry)
  const [a, b] = [entry.getBoundingClientRect(), scroller.getBoundingClientRect()]
  if (a.top < b.top || a.bottom > b.bottom) scroller.scrollTop += a.top - b.top - b.height / 3
}
