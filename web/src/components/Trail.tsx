import { Anchor, UnstyledButton } from '@mantine/core'
import { IconChevronLeft, IconChevronRight, IconDots } from '@tabler/icons-react'
import { type MouseEvent, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useLayout } from '../app/layout'
import { type Crumb, type RouteName, goBackTo, isPlain, match } from '../app/router'
import classes from './Trail.module.css'

/** Tells pages with one name apart. A task, its schedule and its past services are all called after the work. */
const KIND: Partial<Record<RouteName, string>> = {
  task: 'Task', editTask: 'Task', schedule: 'Schedule', editSchedule: 'Schedule', service: 'Service', document: 'Document', person: 'Person',
  component: 'Equipment', system: 'System', location: 'Location', meter: 'Meter', model: 'Equipment type', recommendation: 'Recommendation',
  scheduleModel: 'Schedules', scheduleRule: 'Recommendation', editRule: 'Recommendation', scheduleTarget: 'Schedules'
}
const nameOf = (crumb: Crumb, alike: boolean) => {
  const kind = alike && KIND[match(crumb.hash)?.name ?? 'more']
  return kind ? `${kind}: ${crumb.title}` : crumb.title
}

/** The pages that led to this one. Each goes straight back to it, and takes the later ones off the trail. */
export function Trail({ trail, title }: { trail: Crumb[]; /** The open page's own name. */ title: string }) {
  const layout = useLayout()
  const most = layout === 'compact' ? 1 : layout === 'medium' ? 2 : 3
  // Shown in full for one page only.
  const [all, setAll] = useState<Crumb | null>(null)
  const last = trail.at(-1)
  const open = last !== undefined && all?.index === last.index && all.hash === last.hash
  const pages = useRef<HTMLOListElement>(null)
  if (!last) return null
  const shown = open ? trail : trail.slice(-most)
  const hidden = trail.length - shown.length
  const name = (crumb: Crumb) => nameOf(crumb, crumb.title === title || trail.some((c) => c !== crumb && c.title === crumb.title))
  function unfold() {
    flushSync(() => setAll(last!))
    // The button that was pressed is gone, so go on from what it showed.
    pages.current?.querySelector('a')?.focus()
  }
  const go = (crumb: Crumb) => ({
    href: crumb.hash || '#/',
    onClick: (event: MouseEvent) => {
      if (!isPlain(event)) return
      event.preventDefault()
      goBackTo(crumb)
    }
  })
  return (
    <nav aria-label="Breadcrumb" className={classes.trail}>
      {/* One place to press again and again, however the names move. */}
      <Anchor {...go(last)} className={classes.back} aria-label="Back" title={`Back to ${name(last)}`}>
        <IconChevronLeft size={20} aria-hidden />
      </Anchor>
      <ol ref={pages} className={classes.pages} data-all={open || undefined}>
        {hidden > 0 && (
          <li className={classes.fold}>
            <UnstyledButton className={classes.more} aria-label={`Show ${hidden} earlier ${hidden === 1 ? 'page' : 'pages'}`} onClick={unfold}>
              <IconDots size={18} aria-hidden />
            </UnstyledButton>
            <IconChevronRight size={14} className={classes.next} aria-hidden />
          </li>
        )}
        {shown.map((crumb, i) => (
          <li key={crumb.index}>
            <Anchor {...go(crumb)} className={classes.page} title={name(crumb)}><span>{name(crumb)}</span></Anchor>
            {i < shown.length - 1 && <IconChevronRight size={14} className={classes.next} aria-hidden />}
          </li>
        ))}
      </ol>
    </nav>
  )
}
