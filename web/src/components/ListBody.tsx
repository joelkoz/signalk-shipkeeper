import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { currentHash, forgetPlace, keepPlace, wasRestored } from '../app/router'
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
  /** Says what is listed, such as the filters. The list starts at the top again when it changes. */
  listed: string
  children: ReactNode
}) {
  const { pane: side, alone, selected, shown } = usePane()
  const beside = side === 'list'
  const fixed = beside || alone
  const body = useRef<HTMLDivElement>(null)
  const was = useRef({ listed, fixed, address: currentHash() })
  // Before the list scrolls to its open entry.
  useLayoutEffect(() => {
    const address = currentHash()
    const went = was.current.address !== address
    was.current.address = address
    if (was.current.listed === listed) return
    was.current.listed = listed
    if (!went) forgetPlace()
    // Back to a list is back to its place there.
    if (fixed && !(alone && wasRestored())) scrollerOf(body.current!).scrollTop = 0
  })

  useLayoutEffect(() => {
    const pane = fixed ? body.current!.closest<HTMLElement>('[data-list-fixed]') : null
    if (!pane) return
    pane.setAttribute('data-filled', '')
    // What was last clicked or focused here, until it is scrolled out of sight. Safari does not focus what is clicked.
    let used: Element | null = null
    // Its whole entry, because a check box can go while the entry stays. What is marked as aside, as the
    // bar for picking services, works on the entries, so using it does not leave the one used before.
    const use = ({ target }: Event) => {
      const element = target as Element
      if (element.closest('[data-list-aside]')) return
      used = element.closest('[data-list-body]') === body.current ? (element.closest('[data-entry]') ?? element) : null
    }
    const scrolled = () => {
      if (!used?.isConnected) return
      const [a, b] = [used.getBoundingClientRect(), scrollerOf(used).getBoundingClientRect()]
      if (a.bottom <= b.top || a.top >= b.bottom) used = null
    }
    const measure = () => {
      const entries = body.current!
      const above = pane.scrollHeight - entries.offsetHeight
      // Comes out the same whether the heading gives way or not.
      const whole = parseFloat(getComputedStyle(pane).maxHeight) - above < ROOM
      if (whole !== pane.hasAttribute('data-whole')) give(whole)
      const scroller = scrollerOf(entries)
      // Zoomed in with two fingers, scrolling on from the end is what moves the view to the rest.
      pane.toggleAttribute('data-ends', beside && scroller.scrollHeight > scroller.clientHeight && (visualViewport?.scale ?? 1) < 1.01)
    }
    const give = (whole: boolean) => {
      const entries = body.current!
      // Every entry stays where it is on the screen. The one just used stays in sight too,
      // though a new bar pushed it down or the heading comes back over it.
      const place = scrollerOf(entries).scrollTop
      pane.toggleAttribute('data-whole', whole)
      scrollerOf(entries).scrollTop = place
      if (used?.isConnected) reveal(used)
    }
    measure()
    const observer = new ResizeObserver(measure)
    // The heading too: a list that fills the window keeps its height when that changes.
    for (const e of [pane, ...pane.children, body.current!.parentElement!, body.current!]) observer.observe(e)
    window.addEventListener('resize', measure)
    visualViewport?.addEventListener('resize', measure)
    for (const type of ['click', 'focusin']) pane.addEventListener(type, use)
    pane.addEventListener('scroll', scrolled, { capture: true, passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
      visualViewport?.removeEventListener('resize', measure)
      for (const type of ['click', 'focusin']) pane.removeEventListener(type, use)
      pane.removeEventListener('scroll', scrolled, { capture: true })
      pane.removeAttribute('data-whole')
      pane.removeAttribute('data-ends')
      pane.removeAttribute('data-filled')
    }
  }, [fixed])

  // The page scrolled before, or does now.
  useLayoutEffect(() => {
    if (was.current.fixed !== fixed) keepPlace()
    was.current.fixed = fixed
  }, [fixed])

  // Scrolls to the open record when it opens, or once its row is there, and not again. In a closed job, that is the job's row. The page stays where it is.
  useEffect(() => {
    if (!beside || shown.current === selected) return
    const row = body.current!.querySelector<HTMLElement>('[aria-current="true"], a[data-holding]')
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
export function reveal(entry: Element) {
  const scroller = scrollerOf(entry)
  const [a, b] = [entry.getBoundingClientRect(), scroller.getBoundingClientRect()]
  if (a.top < b.top || a.bottom > b.bottom) scroller.scrollTop += a.top - b.top - b.height / 3
}
