import { useRecord } from '../../api/queries'
import type { HistoryItem, Meter, UpcomingItem } from '../../api/types'
import { link } from '../../app/router'
import { useVessel } from '../../app/vessel-day'
import { DateText } from '../../components/DateField'
import { DueText } from '../../components/DueText'
import { SeverityLabel, Tag } from '../../components/labels'
import { useTargets, targetValue } from '../../components/names'
import { ReadingText } from '../../components/ReadingField'
import classes from '../../components/Row.module.css'
import { useMeters } from '../../components/useMeters'
import { formatMoment } from '../../lib/dates'
import { REASON } from '../../lib/words'

/** The next occurrence of a schedule. One that already has a task opens that task. */
export function ForecastRow({ item }: { item: UpcomingItem }) {
  const { forecast, procedure, targetName, taskState, severity } = item
  const due = forecast.status === 'due' || forecast.status === 'overdue'
  const href = forecast.taskId && taskState ? link('task', { id: forecast.taskId }) : link('schedule', { id: forecast.definitionId })
  return (
    <a href={href} className={classes.row}>
      <span className={classes.title}>{procedure.title}</span>
      <span className={classes.target}>{targetName}</span>
      {(forecast.due.date || forecast.due.usage !== null || forecast.due.dueNowAt) && (
        <span className={classes.due}>
          <DueText due={forecast.due} evaluation={forecast} />
        </span>
      )}
      <span className={classes.marks}>
        {taskState === 'pending' && <Tag>Task created</Tag>}
        {/* What the counts of critical work and of work that is not assessed refer to (D121). */}
        {((due && severity === null) || (forecast.status !== 'upcoming' && severity === 'critical')) && <SeverityLabel severity={severity} always />}
        {forecast.reasons.map((r) => <span key={r}>{REASON[r]}</span>)}
      </span>
    </a>
  )
}

/** Schedules whose outstanding task conflicts with newer evidence. */
export function ConflictRows({ ids }: { ids: string[] }) {
  return (
    <ul className={classes.list}>
      {ids.map((id) => <li key={id}><ConflictRow id={id} /></li>)}
    </ul>
  )
}
function ConflictRow({ id }: { id: string }) {
  const { data } = useRecord('shipkeeperDefinitions', id)
  const targets = useTargets()
  const target = data && targets?.find((t) => t.value === targetValue(data.target))
  return (
    <a href={link('reviewConflict', { id })} className={classes.row}>
      <span className={classes.title}>{data?.procedure.title ?? 'Schedule'}</span>
      <span className={classes.target}>{target?.name}</span>
      <span className={classes.due}>A past service changes when this is due. Review it.</span>
    </a>
  )
}

/** A recorded service, with when it was done. */
export function RecentRow({ item: { task, targetName } }: { item: HistoryItem }) {
  const done = task.completion!
  return (
    <a href={link('service', { id: task.id })} className={classes.row}>
      <span className={classes.title}>{task.title}</span>
      <span className={classes.target}>{targetName}</span>
      <span className={classes.due}>
        {done.serviceDate ? 'Done ' : ''}
        <DateText date={done.serviceDate} quality={done.dateQuality} />
      </span>
    </a>
  )
}

export function MeterRow({ meter, href, selected }: { meter: Meter; href?: string; selected?: boolean }) {
  const vessel = useVessel()
  const info = useMeters()?.get(meter.id)
  const source = meter.source === 'signalk' ? 'Signal K' : 'Entered by hand'
  return (
    <a href={href ?? link('meter', { id: meter.id })} className={classes.row} data-selected={selected || undefined} aria-current={selected ? 'true' : undefined}>
      <span className={classes.title}>{meter.displayName}</span>
      <span className={classes.due}>{info && <ReadingText info={info} physical={meter.physicalReading} cumulative={meter.cumulativeReading} />}</span>
      {meter.observedAt && vessel && (
        <span className={classes.target}>
          {source}, {formatMoment(meter.observedAt, vessel)}
        </span>
      )}
      <span className={classes.marks}>
        {meter.freshness === 'stale' && <Tag>Old reading</Tag>}
        {meter.reviewPending && <Tag>Lower reading to review</Tag>}
      </span>
    </a>
  )
}
