// What was last done about an incident, in words (D126).
import type { Incident } from '../api/types'
import { daysBetween, formatDate, formatInstant } from './dates'

type Vessel = { today: string; timeZone: string }
const time = (at: string, timeZone: string) => new Intl.DateTimeFormat(undefined, { timeStyle: 'short', timeZone }).format(new Date(at))

/** "today, 2:14 PM", "yesterday" or a date. */
export function whenBriefly({ on, at }: { on: string; at: string | null }, { today, timeZone }: Vessel): string {
  const days = daysBetween(on, today)
  const day = days === 0 ? 'today' : days === 1 ? 'yesterday' : null
  if (!day) return formatDate(on)
  return at ? `${day}, ${time(at, timeZone)}` : day
}

const STATUS = { open: 'Opened again', watching: 'Being watched since', closed: 'Closed' } as const
export function activityText({ lastActivity, status }: Pick<Incident, 'lastActivity' | 'status'>, vessel: Vessel): string {
  if (!lastActivity) return 'Date unknown'
  const what = { started: 'Started', note: 'Note', task: 'Work done', status: STATUS[status] }[lastActivity.kind]
  return `${what} ${whenBriefly(lastActivity, vessel)}`
}

const latest = ({ lastActivity: a }: Pick<Incident, 'lastActivity'>) => (a ? `${a.on} ${a.at ?? ''}` : '')
/** The latest activity first, and those without a date last. */
export const byActivity = (a: Pick<Incident, 'lastActivity' | 'title'>, b: Pick<Incident, 'lastActivity' | 'title'>): number =>
  latest(a) === latest(b) ? a.title.localeCompare(b.title) : latest(a) < latest(b) ? 1 : -1

/** What a note is called if nobody says: when it was written. */
export const noteTitle = (now: Date, { timeZone }: Vessel) => `Note, ${formatInstant(now.toISOString(), timeZone)}`
