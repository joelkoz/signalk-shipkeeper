import { useRecord } from '../../api/queries'
import type { TaskItem } from '../../api/types'
import { useVessel } from '../../app/vessel-day'
import { usePartyName } from '../../components/names'
import type { Subject } from '../../components/useDraft'
import { useMeters } from '../../components/useMeters'
import { duePoints } from '../../lib/due'
import { CATEGORY, PRIORITY, SEVERITY, STATE, UNASSESSED, UNASSIGNED, UNCLASSIFIED } from '../../lib/words'

/** What a person weighs before completing or canceling a task. A change to any of it asks again. */
export function useTaskSubject({ task, targetName }: Pick<TaskItem, 'task' | 'targetName'>): Subject {
  const assignee = usePartyName(task.assigneeId)
  const vessel = useVessel()
  const meters = useMeters()
  const parent = useRecord('shipkeeperTasks', task.parentTaskId).data?.title
  return {
    State: STATE[task.state],
    Title: task.title,
    For: targetName,
    Due: vessel ? duePoints(task.due, vessel.today, meters?.get(task.due?.meterId ?? '') ?? null).map((p) => p.text).join(', ') : '',
    Notes: task.notes ?? '',
    Description: task.description ?? '',
    'Assigned to': task.assigneeId ? (assignee ?? '') : UNASSIGNED,
    Priority: PRIORITY[task.priority],
    Severity: task.severity ? SEVERITY[task.severity] : UNASSESSED,
    Category: task.category ? CATEGORY[task.category] : UNCLASSIFIED,
    'Part of': parent ?? '',
    'Meter to read': (task.readingMeterId && meters?.get(task.readingMeterId)?.meter.displayName) || ''
  }
}
