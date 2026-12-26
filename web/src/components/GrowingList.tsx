import { Button, Text, VisuallyHidden } from '@mantine/core'
import { Component, type ReactNode, createRef, useEffect, useRef, useState } from 'react'
import { explain } from '../api/errors'
import type { Growing } from '../api/growing'
import { forgetPlace, keepListPlace, listPlace } from '../app/router'
import { BLOCK, counted } from '../lib/blocks'
import { useOffline } from '../session/live'
import classes from './GrowingList.module.css'
import { USES, letGo, scrollerOf } from './ListBody'
import { isNew, toRecord, usePane } from './ListDetail'

/** The next block is read once the end is this close to being seen, in pixels. */
const NEAR = 800
/** Marks each entry, with its ID. */
export const entry = (id: string) => ({ 'data-entry': id })

const entriesIn = (box: Element) => [...box.querySelectorAll<HTMLElement>('[data-entry]')]
const firstControl = (row: Element | undefined) => row?.querySelector<HTMLElement>('a, button, input')
/** What scrolls the list, and the part of the window it shows it in. */
export function viewOf(box: Element) {
  if (!box.closest('[data-list-fixed]')) return { scroller: document.scrollingElement!, top: 0, bottom: window.innerHeight }
  const scroller = scrollerOf(box)
  const { top, bottom } = scroller.getBoundingClientRect()
  return { scroller, top, bottom }
}

/**
 * The entries of a list that `useGrowing` reads, inside a `ListBody` or at the end of
 * a page. The next ones load as the end comes near, or only when asked if something
 * comes after the list (`byHand`). Each entry carries `entry(id)`.
 */
export function GrowingList<P extends { items: unknown[]; total: number }>({ list, listed, what, next, byHand = false, boxes = false, children }: {
  list: Growing<P>
  /** The filters and the order. The list starts at the top again when they change. */
  listed: string
  /** What the entries are: "services". */
  what: string
  /** How far to read next, if not just one more block. Null when all that is left would be hidden. */
  next?: number | null
  /** Nothing loads by itself, or what comes after the list could never be reached. */
  byHand?: boolean
  /** The entries have check boxes now. What is being read stays where it is when they come and go. */
  boxes?: boolean
  children: ReactNode
}) {
  const { pane, selected, shown } = usePane()
  const box = useRef<HTMLDivElement>(null)
  const { items, total } = list.query.data!
  const count = counted(items)
  const { old } = list
  const [said, setSaid] = useState('')

  /** More entries came at the end, because more were read. */
  function grew(now: number) {
    setSaid(`${now} of ${total} ${what} loaded`)
    // The open record can be among them. Whoever is reading here is not taken to it.
    shown.current = selected
  }

  const near = useRef(() => {})
  near.current = () => {
    // Nothing is measured while the page is hidden, as when signed out.
    if (byHand || old || next === null || count >= total || list.failed || !box.current?.getClientRects().length) return
    if (box.current.getBoundingClientRect().bottom < viewOf(box.current).bottom + NEAR) list.more(next)
  }
  /** Where it was left, until as much of the list is there again. */
  const returning = useRef<ReturnType<typeof listPlace>>(undefined)
  const keep = useRef(() => {})
  keep.current = () => {
    if (old || returning.current || !box.current?.getClientRects().length) return
    const { scroller, top } = viewOf(box.current)
    const first = entriesIn(box.current).find((row) => row.getBoundingClientRect().bottom > top)
    const at = first?.getBoundingClientRect().top ?? top
    keepListPlace({
      listed, count, boxes, ...(pane === 'list' ? { top: scroller.scrollTop } : {}),
      ...(first && at < top ? { first: { id: first.dataset.entry!, at } } : {})
    })
  }

  // Beside a record the list has a place of its own, which goes before showing the open record.
  useEffect(() => {
    setSaid('')
    returning.current = old ? undefined : listPlace(listed)
    if (pane === 'list' && returning.current?.top !== undefined) shown.current = selected
  }, [listed, old])
  // Another record opened meanwhile, not just the first one that opens by itself.
  const opened = useRef(selected)
  useEffect(() => {
    if (opened.current !== null && opened.current !== selected) returning.current = undefined
    opened.current = selected
  }, [selected])
  const goBack = useRef(() => {})
  goBack.current = () => {
    const place = returning.current
    if (place && (count >= Math.min(place.count, total) || list.failed) && box.current?.getClientRects().length) {
      const { scroller } = viewOf(box.current)
      if (pane === 'list' && place.top !== undefined) scroller.scrollTop = place.top
      // Its entries can still get taller, as when dates arrive, and only then is it long enough.
      if (pane === 'list' && place.top !== undefined && place.boxes === boxes && scroller.scrollTop < place.top - 1) return
      returning.current = undefined
      // With or without boxes, the entries above it have another height.
      const first = place.first && place.boxes !== boxes ? entriesIn(box.current).find((r) => r.dataset.entry === place.first!.id) : undefined
      if (first) {
        forgetPlace()
        scroller.scrollTop += first.getBoundingClientRect().top - place.first!.at
      }
    }
  }
  useEffect(() => {
    goBack.current()
    keep.current()
    near.current()
  })
  useEffect(() => {
    const moved = () => {
      keep.current()
      near.current()
    }
    const observer = new ResizeObserver(() => {
      goBack.current()
      near.current()
    })
    observer.observe(box.current!)
    window.addEventListener('scroll', moved, { capture: true, passive: true })
    window.addEventListener('resize', moved)
    // Whoever starts to use the page meanwhile is not taken away from there.
    const used = () => void (returning.current = undefined)
    for (const type of USES) window.addEventListener(type, used, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', moved, { capture: true })
      window.removeEventListener('resize', moved)
      for (const type of USES) window.removeEventListener(type, used)
    }
  }, [])

  return (
    <div ref={box} className={classes.entries}>
      {pane === 'list' && selected !== null && (
        <button type="button" className={classes.skip} onClick={toRecord}>{isNew(selected) ? 'Skip to the form' : 'Skip to the open record'}</button>
      )}
      <InPlace key={old ? 'old' : listed} items={items} total={total} boxes={boxes} onGrew={grew}>
        {children}
        <End list={list} what={what} next={next} />
      </InPlace>
      <VisuallyHidden role="status">{said}</VisuallyHidden>
    </div>
  )
}

/** The last thing in the list: a way to more of it, what went wrong, or that this is all. */
function End<P extends { items: unknown[]; total: number }>({ list, what, next }: { list: Growing<P>; what: string; next: number | null | undefined }) {
  const offline = useOffline()
  const { items, total } = list.query.data!
  if (counted(items) >= total) return total > BLOCK ? <div className={classes.end}>All {total} {what} are loaded</div> : null
  if (next === null) return null
  return (
    <div className={classes.end}>
      {list.failed && (
        <div role="alert" className={classes.failed}>
          <Text fw={600}>Could not load more {what}</Text>
          <Text c="dimmed">{offline ? 'Not connected to the boat. The rest loads when the connection returns.' : explain(list.query.error)}</Text>
        </div>
      )}
      {/* It stays the same button while it works, so that it keeps the focus. */}
      <Button variant="default" data-more aria-disabled={list.loading || undefined} onClick={() => !list.loading && list.more(next ?? undefined)}>
        {list.loading ? 'Loading more…' : list.failed ? 'Try again' : 'Show more'}
      </Button>
    </div>
  )
}

interface InPlaceProps {
  items: unknown[]
  total: number
  boxes: boolean
  onGrew(count: number): void
  children: ReactNode
}
interface Before {
  /** Where the entries in view were. */
  tops: Map<string, number>
  /** Every entry there was. */
  ids: Set<string | undefined>
  focused: HTMLElement | null
  /** The part of the list whose heading has the focus, if it has parts. Its heading is no entry. */
  part: HTMLElement | null
  /** The entry with the focus, and its place in the list. */
  row: number
}
/**
 * Keeps what is being read where it is on the screen, and the focus in the list,
 * when the entries change, or get or lose their boxes. A class, because only that can look just before they do.
 */
class InPlace extends Component<InPlaceProps, object, Before | null> {
  #box = createRef<HTMLDivElement>()

  override getSnapshotBeforeUpdate(previous: InPlaceProps): Before | null {
    const box = this.#box.current!
    const { items, boxes } = this.props
    if ((previous.items === items && previous.boxes === boxes) || !box.getClientRects().length) return null
    const rows = entriesIn(box)
    const { top, bottom } = viewOf(box)
    const tops = new Map<string, number>()
    for (const row of rows) {
      const at = row.getBoundingClientRect()
      if (at.top >= bottom) break
      if (at.bottom > top) tops.set(row.dataset.entry!, at.top)
    }
    // At the start of the list, a new first entry is to be seen, and so is what comes with the boxes.
    if (rows[0] && !(previous.boxes && !boxes) && rows[0].getBoundingClientRect().top >= top) tops.clear()
    const focused = box.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
    const part = focused?.closest('[data-entry]') ? null : (focused?.closest<HTMLElement>('[data-root]') ?? null)
    return { tops, ids: new Set(rows.map((r) => r.dataset.entry)), focused, part, row: focused ? rows.findIndex((r) => r.contains(focused)) : -1 }
  }

  override componentDidUpdate(previous: InPlaceProps, _: object, before: Before | null) {
    if (!before) return
    const box = this.#box.current!
    const rows = entriesIn(box)
    // More at the end is the same list. So is what an entry says about itself.
    if ([...before.ids].some((id, i) => rows[i]?.dataset.entry !== id)) letGo(box)
    const moves = rows
      .filter((r) => before.tops.has(r.dataset.entry!))
      .map((r) => r.getBoundingClientRect().top - before.tops.get(r.dataset.entry!)!)
      .sort((a, b) => a - b)
    // The middle one, because one of them may have been given another place in the list.
    const move = moves[Math.floor(moves.length / 2)] ?? 0
    if (move) viewOf(box).scroller.scrollTop += move

    const had = counted(previous.items)
    const has = counted(this.props.items)
    const more = had < previous.total && has > had
    if (before.focused) {
      const button = before.focused.matches('[data-more]')
      // From the button at the end, the next stop is the first of the new entries. They can all be steps of a closed job.
      const first = more && button ? rows[rows.map((r) => before.ids.has(r.dataset.entry)).lastIndexOf(true) + 1] : undefined
      // A part that has just become empty keeps its heading. One that went was after all that is left.
      const heading = !before.focused.isConnected && before.part?.isConnected ? (before.part.firstElementChild as HTMLElement) : null
      const last = button || before.part !== null
      const next = first ?? (before.focused.isConnected ? null : rows[last ? rows.length - 1 : Math.min(Math.max(before.row, 0), rows.length - 1)])
      const to = heading ?? (next ? firstControl(next) : before.focused)
      if (to?.isConnected && to !== document.activeElement) to.focus({ preventScroll: true })
    }
    if (more) this.props.onGrew(has)
  }

  override render() {
    return <div ref={this.#box}>{this.props.children}</div>
  }
}
