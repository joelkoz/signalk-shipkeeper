// What the forms of an incident hold, and what they send.
import type { Incident, RecordInput } from '../../api/types'
import { fromLocal, toLocal } from '../../lib/moment'
import { targetValue } from '../../lib/targets'

export interface IncidentValues extends Record<string, unknown> {
  title: string
  status: Incident['status']
  /** The day and the time aboard. The time is empty if only the day is known. */
  day: string
  time: string
  summary: string
  causeCertainty: Incident['causeCertainty']
  cause: string
  targets: Incident['targets']
  documentIds: string[]
}
const parts = (instant: string | null, timeZone: string) => (instant ? toLocal(instant, timeZone).split('T') : ['', '']) as [string, string]

export function valuesOf(incident: Incident, timeZone: string): IncidentValues {
  const [day, time] = parts(incident.startedAt, timeZone)
  const { title, status, startedOn, summary, causeCertainty, cause, targets, documentIds } = incident
  return { title, status, day: day || (startedOn ?? ''), time, summary: summary ?? '', causeCertainty, cause: cause ?? '', targets, documentIds }
}
/** A new one starts now. */
export function newValues(now: Date, timeZone: string, targets: Incident['targets'] = []): IncidentValues {
  const [day, time] = parts(now.toISOString(), timeZone)
  return { title: '', status: 'open', day, time, summary: '', causeCertainty: 'unknown', cause: '', targets, documentIds: [] }
}

export const checkIncident = (v: IncidentValues) => ({
  ...(v.title.trim() ? {} : { title: 'Say what happened, in a few words' }),
  ...(v.time && !v.day ? { day: 'A time needs its date' } : {}),
  ...(v.causeCertainty !== 'unknown' && !v.cause.trim() ? { cause: 'Say what the cause is, or choose Unknown' } : {})
})

/** In the order the server keeps them, so that what was saved can be told from what was sent. */
const sorted = (targets: Incident['targets']) => [...targets].sort((a, b) => a.kind.localeCompare(b.kind) || (a.id < b.id ? -1 : 1))

/** Only what changed about the time, which has seconds that a form does not show. */
export function recordOf(v: IncidentValues, before: IncidentValues | null, timeZone: string): Omit<RecordInput<'shipkeeperIncidents'>, 'revision'> {
  const moved = !before || before.day !== v.day || before.time !== v.time
  return {
    title: v.title.trim(),
    status: v.status,
    ...(moved ? { startedOn: v.day || null, startedAt: v.day && v.time ? fromLocal(`${v.day}T${v.time}`, timeZone) : null } : {}),
    summary: v.summary.trim() || null,
    causeCertainty: v.causeCertainty,
    cause: v.causeCertainty === 'unknown' ? null : v.cause.trim(),
    targets: sorted(v.targets)
  }
}
export const sameTarget = (a: Incident['targets'][number], b: Incident['targets'][number]) => targetValue(a) === targetValue(b)
