// What was done about an incident: the latest in words (D126), and all of it in order (D115).
import type { Incident, IncidentNote, Task } from '../api/types'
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

export type Entry = { day: string | null; key: string } & ({ note: IncidentNote } | { service: Task })
/**
 * The notes of an incident and the work done about it, the latest day first and undated ones last.
 * On one day the work is above the notes it followed from, and what was entered last comes first.
 * The notes are taken in the order the server gives them, the oldest first.
 */
export function newestFirst(notes: IncidentNote[], tasks: Task[]): Entry[] {
  const done = tasks.flatMap((service) => (service.completion ? [{ service, entered: service.completion.recordedAt, day: service.completion.serviceDate, key: service.id }] : []))
  done.sort((a, b) => (a.entered === b.entered ? (a.key < b.key ? 1 : -1) : a.entered < b.entered ? 1 : -1))
  const entries: Entry[] = [
    ...done.map(({ service, day, key }) => ({ day, key, service })),
    ...[...notes].reverse().map((note) => ({ day: note.notedOn, key: note.id, note }))
  ]
  // Whether something without a date is recent is unknown.
  return entries.sort((a, b) => (a.day === b.day ? 0 : a.day === null ? 1 : b.day === null ? -1 : a.day < b.day ? 1 : -1))
}

/** What a note is called if nobody says: when it was written. */
export const noteTitle = (now: Date, { timeZone }: Vessel) => `Note, ${formatInstant(now.toISOString(), timeZone)}`
