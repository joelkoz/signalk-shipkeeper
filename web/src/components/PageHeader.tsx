import { Anchor, Title } from '@mantine/core'
import { IconChevronLeft } from '@tabler/icons-react'
import { type ReactNode, useEffect } from 'react'
import { back as goBack, goUp } from '../app/router'
import { usePane } from './ListDetail'
import classes from './PageHeader.module.css'

export interface PageHeaderProps {
  title: string
  /** A short line under the title, such as what the record belongs to. */
  subtitle?: ReactNode
  /** Where Back leads when there is no previous page. Otherwise it returns to that page as it was left. */
  back?: {
    label: string
    href: string
    /** Leads up from something within a record, so it shows beside the list too. */
    within?: boolean
  }
  /** Shown in place of the title, which is then only read aloud. */
  switcher?: ReactNode
  /** The page's main buttons. */
  actions?: ReactNode
}

/** The heading of every page, and of a list beside its record. It also names the browser tab. */
export function PageHeader({ title, subtitle, back, switcher, actions }: PageHeaderProps) {
  const { pane, selected } = usePane()
  // Beside a record, the record is what the page is about.
  const aside = pane === 'list' && selected !== null
  useEffect(() => {
    if (!aside) document.title = `${title} · ShipKeeper`
  }, [title, aside])
  return (
    <header className={classes.header} data-pane={pane ?? undefined}>
      <div className={classes.heading}>
        {back && (pane !== 'detail' || back.within) && (
          <Anchor
            href={back.href}
            className={classes.back}
            onClick={(event) => {
              if (pane === 'list' || event.metaKey || event.ctrlKey || event.shiftKey) return
              event.preventDefault()
              if (pane === 'detail') goUp(back.href)
              else goBack(back.href)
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
