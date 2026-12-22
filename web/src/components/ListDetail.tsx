import { type MouseEvent, type ReactNode, createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLayout } from '../app/layout'
import { type RouteName, currentHash, hasDraft, isPlain, listOf, listPart, match, navigate } from '../app/router'
import { firstToOpen, lastViewed, remember } from '../lib/last-viewed'
import classes from './ListDetail.module.css'

/** Room for a list and a detail pane of at least 320 px each, and the gap between them. */
const SPLIT_WIDTH = 664
/** Stands for a new record in `selected`, followed by what the form starts with. */
export const NEW = 'new'
export const isNew = (selected: string | null) => selected?.startsWith(NEW) === true

interface Panes {
  /** The list and the record are side by side. */
  split: boolean
  tab: string
  selected: string | null
}
const PanesContext = createContext<Panes & { pane: 'list' | 'detail' | null }>({ split: false, tab: '', selected: null, pane: null })
/** Which side of a list and its record this is on. */
export const usePane = () => useContext(PanesContext)

/**
 * A list beside one of its records, or one at a time where both do not fit (D53, D82).
 * The detail stays mounted while the window changes size, so a form in it keeps
 * its entries. Another record starts afresh.
 */
export function ListDetail({ label, tab, routes, selected, remembered = selected, list, children }: {
  /** Names the list for screen readers when it sits beside a record. */
  label: string
  /** Where the last entry viewed is kept. */
  tab: string
  /** The list's own address and those of its records. Moving between them in the list leaves nothing to go back to. */
  routes: RouteName[]
  /** The open record, NEW for one being added, or null. */
  selected: string | null
  /** What to open next time, if it is not the selected record itself. */
  remembered?: string | null
  list: ReactNode
  children: ReactNode
}) {
  const layout = useLayout()
  const box = useRef<HTMLDivElement>(null)
  const pane = useRef<HTMLElement>(null)
  const [split, setSplit] = useState(layout === 'wide')

  useLayoutEffect(() => {
    // A hidden page, as while signed out, measures nothing. It keeps what it had.
    const measure = () => box.current !== null && box.current.clientWidth > 0 && setSplit(box.current.clientWidth >= SPLIT_WIDTH)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (remembered !== null && !isNew(remembered)) remember(tab, remembered)
  }, [tab, remembered])

  // Scrolls the pane to the open record when it opens, and not again. The page stays where it is.
  const shown = useRef<string | null>(null)
  useEffect(() => {
    if (!split || shown.current === selected) return
    const row = pane.current?.querySelector<HTMLElement>('[aria-current="true"]')
    // A tree opens the way to its row first, and scrolls to it itself.
    if (!row || row.closest('[data-tree]')) return
    shown.current = selected
    const [a, b] = [row.getBoundingClientRect(), pane.current!.getBoundingClientRect()]
    if (a.top < b.top || a.bottom > b.bottom) pane.current!.scrollTop += a.top - b.top - b.height / 3
  })

  /**
   * Side by side, choosing an entry or editing the open one is a change of the same page, not a new one.
   * One at a time it is a new page, and only how it was reached matters.
   */
  function follow(event: MouseEvent, side: 'list' | 'detail') {
    if (event.defaultPrevented || event.button !== 0 || !isPlain(event)) return
    const anchor = (event.target as Element).closest('a')
    const href = anchor?.getAttribute('href')
    if (!href?.startsWith('#') || anchor!.target) return
    const to = match(href)
    if (!to) return
    // An entry, not a filter, another list or an add form.
    const chosen = side === 'list' && routes.includes(to.name) && 'id' in to.params
    // From tasks to canceled ones and back, in either layout, which is like choosing another tab.
    if (side === 'list' && !('id' in to.params) && !to.name.startsWith('new') && listOf(href) !== listOf(currentHash())) {
      event.preventDefault()
      return navigate(href, { by: 'menu' })
    }
    if (!split) return void (chosen && (event.preventDefault(), navigate(href, { by: 'list' })))
    event.preventDefault()
    // One add form for another takes its place too, without counting as chosen from the list.
    if (side === 'list' && isNew(selected) && to.name.startsWith('new')) return navigate(href, { replace: true })
    // From a meter to its unit is a step too, though both have the unit selected.
    const open = match(currentHash())?.params as { id?: string } | undefined
    if (!routes.includes(to.name) || (side === 'detail' && (to.params as { id?: string }).id !== open?.id)) return navigate(href)
    navigate(href, { replace: true, listed: true, by: chosen ? 'list' : 'link' })
  }

  const context = { split, tab, selected }
  return (
    <div ref={box} className={split ? classes.split : undefined}>
      {split ? (
        <section key="pane" ref={pane} className={classes.pane} aria-label={label} data-list-pane onClick={(event) => follow(event, 'list')}>
          <PanesContext value={{ ...context, pane: 'list' }}>{list}</PanesContext>
        </section>
      ) : (
        selected === null && (
          <div key="list" onClick={(event) => follow(event, 'list')}>
            <PanesContext value={{ ...context, pane: null }}>{list}</PanesContext>
          </div>
        )
      )}
      {selected !== null && (
        <div key={selected} className={classes.detail} tabIndex={-1} data-detail-pane onClick={(event) => follow(event, 'detail')}>
          <PanesContext value={{ ...context, pane: split ? 'detail' : null }}>{children}</PanesContext>
        </div>
      )}
    </div>
  )
}

/**
 * The list's filters. While a record is added beside the list, they stay as they
 * were, unless the address names some or they are changed meanwhile.
 */
export function useListSearch<S extends object>(name: RouteName, search: S, adding: boolean): S {
  const list = listPart(name, search)
  const key = JSON.stringify(list)
  const state = useRef({ held: list, adding, start: key })
  const s = state.current
  if (!adding) Object.assign(s, { held: list, adding: false, start: key })
  else if (!s.adding) Object.assign(s, { adding: true, start: key, ...(key === '{}' ? {} : { held: list }) })
  else if (key !== s.start) Object.assign(s, { held: list, start: key })
  return s.held as S
}

/** Opens what was just added: beside the list in its place where there is one, and as a new page where there is not. */
export function openAdded(href: string) {
  const beside = document.querySelector('[data-list-pane]') !== null
  navigate(href, beside ? { replace: true, listed: true } : {})
}

/**
 * Opens the entry viewed last, or the first one, when the list has nothing selected beside it.
 * `elsewhere` also opens one that is not among those listed, such as on another page.
 */
export function useFirstOpen(listed: readonly string[] | undefined, href: (id: string) => string, elsewhere = false) {
  const { pane, tab, selected } = usePane()
  const id = pane === 'list' && selected === null && listed ? firstToOpen(listed, lastViewed(tab), elsewhere) : undefined
  const to = id === undefined ? null : href(id)
  // Never from under entries being made, as in the dialog that adds the first record. That opens its record itself.
  useEffect(() => {
    if (to !== null && !hasDraft()) navigate(to, { replace: true, listed: true })
  })
}
