import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLayout } from '../app/layout'
import classes from './ListDetail.module.css'

/** Room for a list and a detail pane of at least 320 px each. */
const SPLIT_WIDTH = 700

/**
 * A list, one of its records, or both side by side when there is room (D53).
 * The detail stays mounted while the window changes size, so a form in it keeps
 * its entries. Another record starts afresh.
 */
export function ListDetail({ label, selected, list, children }: {
  /** Names the list for screen readers when it sits beside a record. */
  label: string
  selected: string | null
  /** `beside` is true next to an open record, where the list has less room. */
  list(beside: boolean): ReactNode
  children: ReactNode
}) {
  const layout = useLayout()
  const box = useRef<HTMLDivElement>(null)
  const pane = useRef<HTMLElement>(null)
  const [roomy, setRoomy] = useState(layout === 'wide')
  const split = roomy && selected !== null

  useLayoutEffect(() => {
    const measure = () => setRoomy(box.current !== null && box.current.clientWidth >= SPLIT_WIDTH)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])

  // Scrolls the pane to the open record when it opens, and not again. The page stays where it is.
  const shown = useRef<string | null>(null)
  useEffect(() => {
    if (!split || shown.current === selected) return
    const row = pane.current?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!row) return
    shown.current = selected
    const [a, b] = [row.getBoundingClientRect(), pane.current!.getBoundingClientRect()]
    if (a.top < b.top || a.bottom > b.bottom) pane.current!.scrollTop += a.top - b.top - b.height / 3
  })

  return (
    <div ref={box} className={split ? classes.split : undefined}>
      {split ? (
        <section key="pane" ref={pane} className={classes.pane} aria-label={label}>
          {list(true)}
        </section>
      ) : (
        selected === null && <div key="list">{list(false)}</div>
      )}
      {selected !== null && (
        <div key={selected} className={classes.detail}>
          {children}
        </div>
      )}
    </div>
  )
}
