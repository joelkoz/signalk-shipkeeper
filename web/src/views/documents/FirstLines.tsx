import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import classes from './FirstLines.module.css'

/** Up to seven lines of a text, with a mark if there is more. `cut` says that the content is not all of it, and `plain` that it is one block of code. */
export function FirstLines({ cut, plain, children }: { cut: boolean; plain?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const all = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState(false)
  useLayoutEffect(() => {
    const measure = () => setOver(all.current!.offsetHeight > box.current!.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(all.current!)
    return () => observer.disconnect()
  }, [])
  return <div ref={box} className={classes.start} data-more={over || cut || undefined} data-plain={plain || undefined}><div ref={all} className={classes.all}>{children}</div></div>
}
