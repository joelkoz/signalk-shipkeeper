// The words shown for every fixed value in the API.
import type { Category, Forecast, Priority, Quality, Severity, Task, WorkStatus } from '../api/types'

export const STATUS: Record<WorkStatus, string> = {
  overdue: 'Overdue', due: 'Due now', uncertain: 'Uncertain', upcoming: 'Upcoming', undated: 'No due date'
}
export const INCIDENT_STATUS = { open: 'Open', watching: 'Watching', closed: 'Closed' } as const
export const CERTAINTY = { unknown: 'Unknown', suspected: 'Suspected', confirmed: 'Confirmed' } as const
export const SEVERITY: Record<Severity, string> = { critical: 'Critical', major: 'Major', minor: 'Minor', cosmetic: 'Cosmetic' }
export const PRIORITY: Record<Priority, string> = { urgent: 'Urgent', high: 'High', normal: 'Normal', low: 'Low' }
export const CATEGORY: Record<Category, string> = {
  maintenance: 'Maintenance', repair: 'Repair', inspection: 'Inspection', upgrade: 'Upgrade', administrative: 'Administrative'
}
export const STATE: Record<Task['state'], string> = {
  pending: 'To do', returned: 'Back in the forecast', completed: 'Completed', canceled: 'Canceled'
}
export const QUALITY: Record<Quality, string> = { actual: 'Actual', estimated: 'Estimated', unknown: 'Unknown' }
/** The two roots of the hierarchy in Tasks (D123). These words are nowhere else in the list. */
export const ORIGIN = { scheduled: 'Scheduled', oneOff: 'One-off' }
export const UNCLASSIFIED = 'Unclassified'
export const UNASSESSED = 'Unassessed'
export const UNASSIGNED = 'Unassigned'

/** Why a forecast is incomplete, and so what would fix it. */
export const REASON: Record<Forecast['reasons'][number] | 'serviceReadingUnderReview' | 'serviceReadingDismissed', string> = {
  missingCalendarBaseline: 'No date for the last service',
  missingUsageBaseline: 'No meter reading for the last service',
  latestServiceHasNoReading: 'The last service has no meter reading',
  serviceReadingUnderReview: 'The reading from the last service needs review',
  serviceReadingDismissed: 'The reading from the last service was discarded. Correct that service.',
  ambiguousServiceOrder: 'The order of past services is unclear',
  missingMeterBinding: 'No meter chosen',
  missingReading: 'The meter has no reading yet',
  staleReading: 'The meter reading is old',
  meterUnderReview: 'A lower meter reading needs review',
  conflictUnresolved: 'A past service needs review',
  suspended: 'Suspended',
  retired: 'Retired',
  generationDisabled: 'Automatic tasks are off'
}

export const options = <K extends string>(words: Record<K, string>, extra: { value: string; label: string }[] = []) => [
  ...(Object.entries(words) as [K, string][]).map(([value, label]) => ({ value: value as string, label })),
  ...extra
]

/** "3 of 5 completed · 1 canceled" for a job with steps, or null. */
export function progressText(task: Pick<Task, 'childCount' | 'completedChildCount' | 'canceledChildCount'>): string | null {
  if (task.childCount === 0) return null
  const canceled = task.canceledChildCount ? ` · ${task.canceledChildCount} canceled` : ''
  return `${task.completedChildCount} of ${task.childCount} completed${canceled}`
}
export const openSteps = (t: Pick<Task, 'childCount' | 'completedChildCount' | 'canceledChildCount'>) =>
  t.childCount - t.completedChildCount - t.canceledChildCount

