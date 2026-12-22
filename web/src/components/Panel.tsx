import { Title } from '@mantine/core'
import { type ReactNode, useId } from 'react'
import classes from './Panel.module.css'

export interface PanelProps {
  /** Omit only when the content names itself. */
  title?: ReactNode
  /** Matching records on all pages. Leave undefined while it is unknown: never pass 0 for "not loaded". */
  count?: number
  /** Where the heading leads, such as the filtered list behind a summary. */
  href?: string
  actions?: ReactNode
  /** For lists of rows that run to the edges. */
  flush?: boolean
  /** For a list whose ListBody scrolls by itself. */
  fill?: boolean
  children?: ReactNode
}

/** A titled block of related content. */
export function Panel({ title, count, href, actions, flush, fill, children }: PanelProps) {
  const id = useId()
  const heading = (
    <>
      {title}
      {count !== undefined && <span className={classes.count}>{count}</span>}
    </>
  )
  return (
    <section className={fill ? `${classes.panel} ${classes.fill}` : classes.panel} aria-labelledby={title ? id : undefined}>
      {(title || actions) && (
        <div className={classes.head}>
          {title && (
            <Title order={2} id={id}>
              {href ? (
                <a href={href} className={classes.link}>
                  {heading}
                </a>
              ) : (
                heading
              )}
            </Title>
          )}
          {actions}
        </div>
      )}
      {children && <div className={flush ? (fill ? classes.fill : undefined) : classes.body}>{children}</div>}
    </section>
  )
}
