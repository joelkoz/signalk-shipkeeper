import { ActionIcon, Title } from '@mantine/core'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'
import { type ReactNode, createContext, useContext, useId, useLayoutEffect, useRef } from 'react'
import { setClosed, useClosed } from '../lib/closed-sections'
import classes from './Panel.module.css'
import { useFits } from './useFits'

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
  /** Uses the short text of a `Shortened` action, and puts the option beneath the title, where the heading has no room for all of it. */
  shorten?: boolean
  /** For lists of rows that run to the edges. */
  flush?: boolean
  /** For a list whose ListBody scrolls by itself. */
  fill?: boolean
  /**
   * Lets people close the section, whose title is then plain text. This browser remembers it by
   * this name, which starts with the kind of page (D118). The content is only hidden, so what
   * someone typed or opened in it is still there afterwards, and an upload goes on.
   */
  fold?: string
  /** For the last part of another Panel, below a line. Its heading is one level lower, and a list in it still runs to the edges. */
  part?: boolean
  /** What could not be loaded, if anything. Shown while the section is closed, as its content says so while it is open. */
  problem?: ReactNode
  /** What became of a change made here, and what is left to do about it, below the content. It stays when the section is closed. */
  notice?: ReactNode
  children?: ReactNode
}

/** The name of the section around this, if that can be closed. */
const Section = createContext<string | undefined>(undefined)
/** Opens the section around this when something in it is needed, such as a document that Back opens again. */
export function useOpenSection(needed: boolean) {
  const fold = useContext(Section)
  useLayoutEffect(() => {
    if (needed && fold !== undefined) setClosed(fold, false)
  }, [needed, fold])
}

/** The text of an action in a heading that shortens. The action needs an `aria-label`, as only one of the two is seen. */
export const Shortened = ({ short, children }: { short: string; children: string }) => (
  <>
    <span className={classes.whole}>{children}</span>
    <span className={classes.short}>{short}</span>
  </>
)

/** A titled block of related content. */
export function Panel({ title, count, href, option, actions, shorten = false, flush, fill, fold, part, problem, notice, children }: PanelProps) {
  const id = useId()
  const closed = useClosed(fold)
  const head = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLSpanElement>(null)
  const fits = useFits(head, ruler, shorten)
  const heading = (
    <>
      {title}
      {count !== undefined && <span className={classes.count}>{count}</span>}
    </>
  )
  const name = title && (
    <Title order={part ? 3 : 2} id={id}>
      {href ? (
        <a href={href} className={classes.link}>
          {heading}
        </a>
      ) : (
        heading
      )}
    </Title>
  )
  return (
    <section className={fill ? `${classes.panel} ${classes.fill}` : part ? `${classes.panel} ${classes.part}` : classes.panel} aria-labelledby={title ? id : undefined}>
      {(title || actions) && (
        <div ref={head} className={classes.head} data-short={!fits || undefined}>
          {shorten && <span ref={ruler} className={classes.ruler} aria-hidden />}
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
          {/* It still takes part in measuring while the section is closed, so that nothing beside it changes then. */}
          {option && <div className={classes.option} hidden={closed}>{option}</div>}
          {actions}
        </div>
      )}
      {children && (
        <div className={flush ? (fill ? classes.fill : undefined) : classes.body} hidden={closed}>
          <Section value={fold}>{children}</Section>
        </div>
      )}
      {notice && <div className={classes.notice}>{notice}</div>}
      {closed && <div className={classes.problem}>{problem}</div>}
    </section>
  )
}
