import type { Task } from '../../api/types'
import { link } from '../../app/router'
import { DateText } from '../../components/DateField'
import { usePartyName } from '../../components/names'
import classes from '../../components/Row.module.css'
import { formatMoney } from '../../lib/money'

/** A completed service with the unit it was done on. */
export function ServiceRow({ task, targetName }: { task: Task; targetName?: string }) {
  const done = task.completion
  const performer = usePartyName(done?.performerId)
  if (!done) return null
  return (
    <a href={link('service', { id: task.id })} className={classes.row}>
      <span className={classes.title}>{task.title}</span>
      {targetName && <span className={classes.target}>{targetName}</span>}
      <span className={classes.due}>
        <DateText date={done.serviceDate} quality={done.dateQuality} />
        {performer && ` · ${performer}`}
        {done.cost !== null && done.currency !== null && ` · ${formatMoney(done.cost, done.currency)}`}
      </span>
    </a>
  )
}
