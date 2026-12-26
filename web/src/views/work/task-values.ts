// Converts between a task record and its form.
import type { RecordInput, Task, TaskTarget } from '../../api/types'
import type { MeterInfo } from '../../components/useMeters'
import { reflects } from '../../api/saving'
import { numberProblem } from '../../lib/numbers'
import { amountText, parseAmount } from '../../lib/units'

export interface TaskValues extends Record<string, unknown> {
  title: string
  description: string
  target: TaskTarget | null
  category: string | null
  severity: string | null
  priority: string
  assigneeId: string | null
  parentTaskId: string | null
  readingMeterId: string | null
  /** Of a new task only. The page of a task links and unlinks them itself (D89). */
  documentIds: string[]
  notes: string
  dueDate: string
  dueMeterId: string | null
  /** The physical reading, in display units. */
  dueReading: string
}
export const TASK_FIELDS = { due: 'dueDate', 'due.date': 'dueDate', 'due.usage': 'dueReading', 'due.physicalUsage': 'dueReading', 'due.meterId': 'dueMeterId', definitionId: 'title' }

type Meters = Map<string, MeterInfo>
const readingText = (due: Task['due'], meters: Meters) => {
  const info = due?.meterId ? meters.get(due.meterId) : undefined
  return info && due?.usage != null ? amountText(due.usage - info.meter.currentOffset, info.unit) : ''
}

export function toValues(task: Partial<Task>, meters: Meters): TaskValues {
  return {
    title: task.title ?? '',
    description: task.description ?? '',
    target: task.target ?? null,
    category: task.category ?? null,
    severity: task.severity ?? null,
    priority: task.priority ?? 'normal',
    assigneeId: task.assigneeId ?? null,
    parentTaskId: task.parentTaskId ?? null,
    readingMeterId: task.readingMeterId ?? null,
    documentIds: [],
    notes: task.notes ?? '',
    dueDate: task.due?.date ?? '',
    dueMeterId: task.due?.usage != null ? (task.due.meterId ?? null) : null,
    dueReading: readingText(task.due ?? null, meters)
  }
}

export function checkTask(v: TaskValues, meters: Meters, closed = false): Record<string, string> {
  const errors: Record<string, string> = {}
  if (!v.title.trim()) errors.title = 'Enter a title'
  // The other fields are not shown, so nobody could put them right.
  if (closed) return errors
  if (!v.target) errors.target = 'Choose what this is for'
  const info = v.dueMeterId ? meters.get(v.dueMeterId) : undefined
  if (info) {
    const reading = parseAmount(v.dueReading, info.unit)
    if (reading === null) errors.dueReading = 'Enter a reading, or clear the meter'
    else if (Number.isNaN(reading)) errors.dueReading = numberProblem(v.dueReading) ?? 'Enter a number'
  }
  return errors
}

/**
 * The editable fields. A scheduled task gets its title, target and deadline from
 * its schedule. Once a task is closed, those and what it was part of stay (D122).
 */
export function toRecord(v: TaskValues, meters: Meters, stored: Task | null, closed = false): Omit<RecordInput<'shipkeeperTasks'>, 'revision'> {
  const ordinary = {
    description: v.description.trim() || null,
    category: v.category as Task['category'],
    severity: v.severity as Task['severity'],
    priority: v.priority as Task['priority'],
    assigneeId: v.assigneeId,
    ...(closed ? {} : { parentTaskId: v.parentTaskId, readingMeterId: v.readingMeterId }),
    notes: v.notes.trim() || null
  }
  if (stored?.definitionId) return ordinary
  if (closed) return { ...ordinary, title: v.title.trim() }
  // Documents go with a new task, even when there are none, so that a retry shows if an earlier try stored some.
  return { ...ordinary, title: v.title.trim(), target: v.target!, due: deadline(v, meters, stored), ...(stored ? {} : { documentIds: v.documentIds }) }
}

function deadline(v: TaskValues, meters: Meters, stored: Task | null): Task['due'] {
  const same = stored && v.dueDate === (stored.due?.date ?? '') && v.dueMeterId === (stored.due?.meterId ?? null) && v.dueReading === readingText(stored.due, meters)
  if (same) return stored.due
  const info = v.dueMeterId ? meters.get(v.dueMeterId) : undefined
  if (!v.dueDate && !info) return null
  // Untouched, the stored threshold is kept exactly instead of being rounded through the display.
  const untouched = info && stored?.due?.meterId === v.dueMeterId && v.dueReading === readingText(stored.due, meters)
  return {
    ...(v.dueDate ? { date: v.dueDate } : {}),
    ...(info && { meterId: v.dueMeterId, ...(untouched ? { usage: stored.due!.usage! } : { physicalUsage: parseAmount(v.dueReading, info.unit)! }) })
  }
}

/**
 * Whether a stored task shows what was sent. The server turns a counter reading
 * into cumulative usage, so the sent value itself never comes back.
 */
export function showsTask(sent: Partial<Task>, meters: Meters): (stored: Task) => boolean {
  const { due, ...rest } = sent
  return (stored) => {
    if (!reflects(stored, rest)) return false
    if (due === undefined) return true
    const { physicalUsage, ...plain } = due ?? {}
    if (physicalUsage == null) return due === null ? stored.due === null : reflects(stored.due, plain)
    const info = meters.get(plain.meterId ?? '')
    if (!info || stored.due?.usage == null || !reflects(stored.due, plain)) return false
    return Math.abs(stored.due.usage - info.meter.currentOffset - physicalUsage) < 1e-6 * Math.max(1, physicalUsage)
  }
}
