import type { Incident } from '../../api/types'
import classes from '../../components/Row.module.css'
import own from './Incidents.module.css'
import { IncidentStatus, Started, causeText, useInvolved } from './words'

/** One incident as a row that opens it, wherever incidents are listed. */
export function IncidentRow({ incident, href, selected, openTasks }: { incident: Incident; href: string; selected?: boolean; openTasks?: number }) {
  const involved = useInvolved(incident.targets)
  return (
    <a href={href} className={classes.row} data-selected={selected || undefined} aria-current={selected ? 'true' : undefined}>
      <span className={classes.title}>{incident.title}</span>
      <span className={classes.marks}>
        <IncidentStatus status={incident.status} />
        <span className={classes.target}>{involved && (involved.map((i) => i.name).join(', ') || 'Vessel')}</span>
      </span>
      <span className={`${classes.due} ${own.brief}`}>
        <Started incident={incident} /> · {causeText(incident)}
        {openTasks ? ` · ${openTasks} ${openTasks === 1 ? 'task' : 'tasks'} left` : ''}
      </span>
    </a>
  )
}
