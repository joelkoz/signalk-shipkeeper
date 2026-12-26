import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { currentHash, forgetPlace, keepPlace, wasRestored } from '../app/router'
import { usePane } from './ListDetail'
import classes from './ListDetail.module.css'

/** Less than this for the entries, as in a low window, and the heading gives way. */
const ROOM = 180
/** What someone does to use the page. A screen reader can click without any of the others. */
export const USES = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'click']
/** The open entry, or the closed job or root it is in. */
const OPEN = '[aria-current="true"], a[data-holding], button[data-holding]'
interface Place {
  /** The open entry, which stays in sight until someone uses the list. */
  held?: Element
  /** What was last clicked or focused here, until it is scrolled out of sight. Safari does not focus what is clicked. */
  used?: Element
  /** Someone used the list since this record opened or this was listed, so it does not go to the open entry any more. */
  touched?: boolean
}
/** By `data-list-body`. */
const places = new WeakMap<Element, Place>()
function placeOf(inside: Element): Place {
  const list = inside.closest('[data-list-body]')!
  return places.get(list) ?? places.set(list, {}).get(list)!
}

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
  const content = useRef<HTMLDivElement>(null)
  const was = useRef({ listed, selected, fixed, address: currentHash() })
  // Before the list scrolls to its open entry.
  useLayoutEffect(() => {
    const address = currentHash()
    const went = was.current.address !== address
    was.current.address = address
    const same = was.current.listed === listed
    if (same && was.current.selected === selected) return
    const place = placeOf(body.current!)
    place.held = undefined
    // When nothing was open, the list opens its first entry by itself, which can be after someone started to use it.
    if (!same || was.current.selected !== null) place.touched = false
    Object.assign(was.current, { listed, selected })
    if (same) return
    if (!went) forgetPlace()
    // Back to a list is back to its place there.
    if (fixed && !(alone && wasRestored())) scrollerOf(body.current!).scrollTop = 0
  })

  useLayoutEffect(() => {
    const pane = fixed ? body.current!.closest<HTMLElement>('[data-list-fixed]') : null
    if (!pane) return
    pane.setAttribute('data-filled', '')
    const place = placeOf(body.current!)
    // Its whole entry, because a check box can go while the entry stays. What is marked as aside, as the
    // bar for picking services, works on the entries, so using it does not leave the one used before.
    const use = ({ target }: Event) => {
      const element = target as Element
      if (element.closest('[data-list-aside]')) return
      place.used = element.closest('[data-list-body]') === body.current ? (element.closest('[data-entry]') ?? element) : undefined
    }
    const scrolled = () => {
      // Scrolled out of sight, and not pushed there by what arrived, which `resized` is about to see.
      if (place.held && content.current!.offsetHeight === height && !inSight(place.held)) touch()
      if (place.used?.isConnected && !inSight(place.used)) place.used = undefined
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
    // What the entries say can arrive after the list was scrolled to one of them, such as when each is
    // due, which makes them taller. So can a notice above the list.
    const hold = () => {
      if (place.held?.isConnected && place.held.matches(OPEN)) reveal(place.held)
    }
    let height = 0
    const resized = () => {
      measure()
      hold()
      height = content.current!.offsetHeight
    }
    // On its way to what it does, so a click that opens a record comes before the list goes there.
    const touch = () => void Object.assign(place, { held: undefined, touched: true })
    const give = (whole: boolean) => {
      const entries = body.current!
      // Every entry stays where it is on the screen. The one just used stays in sight too,
      // though a new bar pushed it down or the heading comes back over it.
      const top = scrollerOf(entries).scrollTop
      pane.toggleAttribute('data-whole', whole)
      scrollerOf(entries).scrollTop = top
      if (place.used?.isConnected) reveal(place.used)
    }
    resized()
    const observer = new ResizeObserver(resized)
    // The heading too: a list that fills the window keeps its height when that changes.
    for (const e of [pane, ...pane.children, body.current!.parentElement!, body.current!, content.current!]) observer.observe(e)
    window.addEventListener('resize', resized)
    for (const type of USES) pane.addEventListener(type, touch, { capture: true, passive: true })
    visualViewport?.addEventListener('resize', measure)
    for (const type of ['click', 'focusin']) pane.addEventListener(type, use)
    pane.addEventListener('scroll', scrolled, { capture: true, passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', resized)
      for (const type of USES) pane.removeEventListener(type, touch, { capture: true })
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

  // Goes to the open record when it opens, or once its row is there. In a closed job, that is the job's row. The page stays where it is.
  useEffect(() => {
    if (!beside || shown.current === selected) return
    const row = body.current!.querySelector<HTMLElement>(OPEN)
    // A tree opens the way to its row first, and scrolls to it itself.
    if (!row || row.closest('[data-tree]')) return
    shown.current = selected
    show(row)
  })

  return <div ref={body} className={fixed ? classes.body : undefined} data-list-body><div ref={content}>{children}</div></div>
}

/** What scrolls an entry of a list that keeps its heading: its entries, or the whole pane in a low window. */
export function scrollerOf(entry: Element): HTMLElement {
  const pane = entry.closest<HTMLElement>('[data-list-fixed]')!
  return pane.hasAttribute('data-whole') ? pane : (entry.closest<HTMLElement>('[data-list-body]') ?? pane)
}

/** Whether any of an entry is in sight. */
function inSight(entry: Element) {
  const [a, b] = [entry.getBoundingClientRect(), scrollerOf(entry).getBoundingClientRect()]
  return a.bottom > b.top && a.top < b.bottom
}

/**
 * Scrolls a list to its open entry, unless someone is using the list. An entry they did not choose in
 * the list stays in sight while the rest arrives.
 */
export function show(entry: Element) {
  const place = placeOf(entry)
  if (place.touched) return
  reveal(entry)
  if (!place.used || !(place.used.contains(entry) || entry.contains(place.used))) place.held = entry
}
/** Other entries are listed now. What is in sight stays, wherever the open entry goes. */
export const letGo = (list: Element) => void (list.closest('[data-list-body]') && (placeOf(list).held = undefined))

/** Scrolls a list to one of its entries, unless it is in sight already. */
function reveal(entry: Element) {
  const scroller = scrollerOf(entry)
  const [a, b] = [entry.getBoundingClientRect(), scroller.getBoundingClientRect()]
  if (a.top < b.top || a.bottom > b.bottom) scroller.scrollTop += a.top - b.top - b.height / 3
}
