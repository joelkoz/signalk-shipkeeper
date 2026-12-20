import { Anchor, Title } from '@mantine/core'
import { IconChevronLeft } from '@tabler/icons-react'
import { type ReactNode, useEffect } from 'react'
import { back as goBack } from '../app/router'
import classes from './PageHeader.module.css'

export interface PageHeaderProps {
  title: string
  /** A short line under the title, such as what the record belongs to. */
  subtitle?: ReactNode
  /** Where Back leads when there is no previous page. Otherwise it returns to that page as it was left. */
  back?: { label: string; href: string }
  /** The page's main buttons. */
  actions?: ReactNode
}

/** The heading of every page. It also names the browser tab. */
export function PageHeader({ title, subtitle, back, actions }: PageHeaderProps) {
  useEffect(() => {
    document.title = `${title} · ShipKeeper`
  }, [title])
  return (
    <header className={classes.header}>
      <div className={classes.heading}>
        {back && (
          <Anchor
            href={back.href}
            className={classes.back}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return
              event.preventDefault()
              goBack(back.href)
            }}
          >
            <IconChevronLeft size={20} aria-hidden />
            {back.label}
          </Anchor>
        )}
        <Title order={1}>{title}</Title>
        {subtitle && <div className={classes.subtitle}>{subtitle}</div>}
      </div>
      {actions && <div className={classes.actions}>{actions}</div>}
    </header>
  )
}
