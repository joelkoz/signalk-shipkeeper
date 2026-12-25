import { ActionIcon, Title } from '@mantine/core'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'
import { type ReactNode, useId } from 'react'
import { closedSections, setClosed } from '../lib/closed-sections'
import { useStore } from '../lib/store'
import classes from './Panel.module.css'

export interface PanelProps {
  /** Omit only when the content names itself. */
  title?: ReactNode
  /** Matching records on all pages. Leave undefined while it is unknown: never pass 0 for "not loaded". */
  count?: number
  /** Where the heading leads, such as the filtered list behind a summary. */
  href?: string
  /** A choice of what is listed, after the count. Hidden while the section is closed. */
  option?: ReactNode
  actions?: ReactNode
  /** For lists of rows that run to the edges. */
  flush?: boolean
  /** For a list whose ListBody scrolls by itself. */
  fill?: boolean
  /**
   * Lets people close the section, whose title is then plain text. This browser remembers it by
   * this name (D118). The content goes away with it, so keep a dialog that an action opens
   * outside the panel.
   */
  fold?: string
  /** What could not be loaded, if anything. Shown while the section is closed, as its content says so while it is open. */
  problem?: ReactNode
  /** What became of a change made here, above the content. It stays when the section is closed. */
  notice?: ReactNode
  children?: ReactNode
}

/** A titled block of related content. */
export function Panel({ title, count, href, option, actions, flush, fill, fold, problem, notice, children }: PanelProps) {
  const id = useId()
  const names = useStore(closedSections)
  const closed = fold !== undefined && names.has(fold)
  const heading = (
    <>
      {title}
      {count !== undefined && <span className={classes.count}>{count}</span>}
    </>
  )
  const name = title && (
    <Title order={2} id={id}>
      {href ? (
        <a href={href} className={classes.link}>
          {heading}
        </a>
      ) : (
        heading
      )}
    </Title>
  )
  const look = [classes.panel, fill && classes.fill, option && classes.optional].filter(Boolean).join(' ')
  return (
    <section className={look} aria-labelledby={title ? id : undefined}>
      {(title || actions) && (
        <div className={classes.head}>
          {fold ? (
            <div className={classes.folding}>
              <ActionIcon color="gray" aria-expanded={!closed} aria-label={`${title} section`} onClick={() => setClosed(fold, !closed)}>
                {closed ? <IconChevronRight size={20} /> : <IconChevronDown size={20} />}
              </ActionIcon>
              {name}
            </div>
          ) : (
            name
          )}
          {!closed && option && <div className={classes.option}>{option}</div>}
          {actions}
        </div>
      )}
      {(children || closed) && (
        <div className={closed ? undefined : flush ? (fill ? classes.fill : undefined) : classes.body}>
          {notice}
          {closed ? problem : children}
        </div>
      )}
    </section>
  )
}
