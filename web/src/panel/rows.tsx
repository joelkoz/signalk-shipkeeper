import { IconCircle, IconCircleCheck, IconListCheck, IconNote } from '@tabler/icons-react'
import { type ReactNode, memo } from 'react'
import type { Incident, TaskItem } from '../api/types'
import { useVessel } from '../app/vessel-day'
import { FoundIn } from '../components/FoundIn'
import { entry } from '../components/GrowingList'
import { PriorityLabel, SeverityLabel, StatusLabel } from '../components/labels'
import { useMeters } from '../components/useMeters'
import { activityText } from '../lib/activity'
import { dueBriefly } from '../lib/due'
import { openSteps, progressText } from '../lib/words'
import { useOffline } from '../session/live'
import { useSession } from '../session/session'
import { IncidentStatus, useInvolved } from '../views/incidents/words'
import classes from './panel.module.css'

/** The button that finishes something, or room for it to someone who may only look. */
function Check({ label, onClick, children }: { label: string; onClick(): void; children: ReactNode }) {
  const { canWrite } = useSession()
  const offline = useOffline()
  if (!canWrite) return <span className={classes.gap} />
  return <button type="button" className={classes.check} disabled={offline} aria-label={label} onClick={onClick}>{children}</button>
}

/** What is most pressing in the steps of a job, which the list leaves out. */
function pressing(steps: TaskItem[]): ReactNode {
  const open = steps.filter((s) => s.matches)
  for (const [status, words] of [['overdue', 'Step overdue'], ['due', 'Step due']] as const) {
    if (open.some((s) => s.evaluation.status === status)) return <StatusLabel status={status}>{words}</StatusLabel>
  }
  return null
}

export const TaskRow = memo(function TaskRow({ item, steps = [], onOpen, onComplete }: {
  item: TaskItem
  /** Those of a job, at any depth. */
  steps?: TaskItem[]
  onOpen(id: string): void
  onComplete(id: string): void
}) {
  const { task, targetName, evaluation } = item
  const vessel = useVessel()
  const meters = useMeters()
  const brief = vessel && (!task.due?.meterId || meters) ? dueBriefly(task.due, evaluation, vessel.today, meters?.get(task.due?.meterId ?? '') ?? null) : null
  const waits = openSteps(task) > 0
  const progress = progressText(task)
  return (
    <li className={classes.row} {...entry(task.id)}>
      {/* A job is only done once its steps are, so this leads to them. */}
      <Check label={waits ? `Steps of ${task.title}` : `Complete ${task.title}`} onClick={() => (waits ? onOpen : onComplete)(task.id)}>
        {waits ? <IconListCheck size={26} stroke={1.5} aria-hidden /> : <IconCircle size={28} stroke={1.5} aria-hidden />}
      </Check>
      <button type="button" className={classes.body} onClick={() => onOpen(task.id)}>
        <span className={classes.title}>{task.title}</span>
        <span className={classes.quiet}>{[targetName, progress].filter(Boolean).join(' · ')}</span>
        <span className={classes.marks}>
          {brief && <StatusLabel status={evaluation.status}>{brief}</StatusLabel>}
          {evaluation.status !== 'overdue' && pressing(steps)}
          <SeverityLabel severity={task.severity} />
          <PriorityLabel priority={task.priority} />
        </span>
        <FoundIn excerpts={item.foundIn} />
      </button>
    </li>
  )
})

export function IncidentRow({ incident, onOpen, onClose, onNote }: { incident: Incident; onOpen(id: string): void; onClose(id: string): void; onNote(id: string): void }) {
  const { canWrite } = useSession()
  const offline = useOffline()
  const vessel = useVessel()
  const involved = useInvolved(incident.targets)
  return (
    <li className={classes.row}>
      {incident.status === 'closed' ? (
        <span className={classes.check}><IconCircleCheck size={28} stroke={1.5} aria-hidden /></span>
      ) : (
        <Check label={`Close ${incident.title}`} onClick={() => onClose(incident.id)}><IconCircle size={28} stroke={1.5} aria-hidden /></Check>
      )}
      <button type="button" className={classes.body} onClick={() => onOpen(incident.id)}>
        <span className={classes.title}>{incident.title}</span>
        <span className={classes.marks}>
          <IncidentStatus status={incident.status} />
          <span className={classes.quiet}>{involved && (involved.map((i) => i.name).join(', ') || 'Vessel')}</span>
        </span>
        <span className={classes.quiet}>{vessel && activityText(incident, vessel)}</span>
      </button>
      {canWrite && (
        <button type="button" className={classes.note} disabled={offline} aria-label={`Add note to ${incident.title}`} onClick={() => onNote(incident.id)}>
          <IconNote size={20} stroke={1.9} aria-hidden />
          Note
        </button>
      )}
    </li>
  )
}
