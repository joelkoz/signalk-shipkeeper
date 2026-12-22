import { Anchor, Title } from '@mantine/core'
import { IconChevronLeft } from '@tabler/icons-react'
import { type ReactNode, use, useEffect, useLayoutEffect, useRef } from 'react'
import { currentPath, goUp, isPlain, namePage, samePage, useTrail } from '../app/router'
import { usePane } from './ListDetail'
import classes from './PageHeader.module.css'
import { StandIn } from './standIn'
import { Trail } from './Trail'

export interface PageHeaderProps {
  title: string
  /** What the breadcrumb calls this page, if not its title. For a title that says what is being done to the record. */
  name?: string
  /** A short line under the title, such as what the record belongs to. */
  subtitle?: ReactNode
  /** Where Back leads when no page led to this one, as from a bookmark. */
  back?: {
    label: string
    href: string
    /** Leads up from something within a record, so it shows beside the list and under the trail too. */
    within?: boolean
  }
  /** Shown in place of the title, which is then only read aloud. */
  switcher?: ReactNode
  /** The page's main buttons. */
  actions?: ReactNode
}

/**
 * Keeps a page's heading, and the controls that go with it, in view while the
 * page scrolls (D91). For a tab without a list and its records.
 */
export function PageTop({ children }: { children: ReactNode }) {
  const top = useRef<HTMLDivElement>(null)
  // What is scrolled to, as by the keyboard, stops below it.
  useLayoutEffect(() => {
    const root = document.documentElement
    const measure = () => {
      const stays = getComputedStyle(top.current!).position === 'sticky'
      root.style.setProperty('--page-top', `${stays ? top.current!.offsetHeight : 0}px`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(top.current!)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
      root.style.removeProperty('--page-top')
    }
  }, [])
  return <div ref={top} className={classes.top}>{children}</div>
}

/** The heading of every page, and of a list beside its record. It also names the browser tab. */
export function PageHeader({ title, name = title, subtitle, back, switcher, actions }: PageHeaderProps) {
  const { pane, selected } = usePane()
  // Beside a record, the record is what the page is about.
  const aside = pane === 'list' && selected !== null
  const trail = useTrail(pane !== null)
  const standIn = use(StandIn)
  const path = currentPath()
  // A record's own page shows its way up too, unless that is where it was opened from.
  const last = aside ? undefined : trail.at(-1)
  const up = back && (last ? back.within && !samePage(last.hash, back.href) : pane !== 'detail' || back.within)
  useEffect(() => {
    if (aside) return
    document.title = `${title} · ShipKeeper`
    namePage(name, standIn)
  }, [title, name, aside, standIn, path])
  return (
    <header className={classes.header} data-pane={pane ?? undefined}>
      {!aside && <Trail trail={trail} title={title} />}
      <div className={classes.heading}>
        {up && (
          <Anchor
            href={back.href}
            data-up
            className={classes.back}
            onClick={(event) => {
              if (pane === 'list' || !isPlain(event)) return
              event.preventDefault()
              goUp(back.href)
            }}
          >
            <IconChevronLeft size={20} aria-hidden />
            {back.label}
          </Anchor>
        )}
        <Title order={aside ? 2 : 1} className={switcher ? classes.hidden : pane === 'list' ? classes.listTitle : undefined}>{title}</Title>
        {switcher}
        {subtitle && <div className={classes.subtitle}>{subtitle}</div>}
      </div>
      {actions && <div className={classes.actions}>{actions}</div>}
    </header>
  )
}
