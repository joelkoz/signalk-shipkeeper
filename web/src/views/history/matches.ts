// Finds records that may already cover a past service (D43). It only points
// them out. The server decides what counts as the same occurrence.
import type { Task, TaskTarget } from '../../api/types'
import { daysBetween } from '../../lib/dates'
import type { DatedValue } from '../../components/DateField'

export interface Wanted {
  definitionId: string | null
  title: string
  target: TaskTarget | null
}
const words = (text: string) => new Set(text.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])

/** Open work first, then past services, newest first. Empty until there is something to compare. */
export function findMatches(tasks: Task[], { definitionId, title, target }: Wanted): Task[] {
  const wanted = words(title)
  const matches = tasks.filter((t) => {
    if (t.state === 'canceled') return false
    if (definitionId) return t.definitionId === definitionId
    const sameTarget = target !== null && t.target.kind === target.kind && (t.target.id ?? null) === (target.id ?? null)
    const shared = [...words(t.title)].some((w) => wanted.has(w))
    return target && wanted.size ? sameTarget && shared : target ? sameTarget : shared
  })
  const date = (t: Task) => t.completion?.serviceDate ?? ''
  return matches.sort((a, b) => Number(a.state === 'completed') - Number(b.state === 'completed') || (date(a) < date(b) ? 1 : date(a) > date(b) ? -1 : 0))
}

const NEAR_DAYS = 7
/**
 * A recorded service that may well be this one: the same date, dates a few days
 * apart when one is an estimate, or one whose date is not known. Asking about
 * one too many costs a tap. A duplicate costs a wrong forecast.
 */
export function twinOf(matches: Task[], service: DatedValue): Task | undefined {
  const done = matches.filter((t) => t.completion)
  if (service.quality === 'unknown') return done.find((t) => t.completion!.serviceDate === null) ?? done[0]
  const near = (t: Task) => {
    const { serviceDate, dateQuality } = t.completion!
    return serviceDate !== null && (service.quality === 'estimated' || dateQuality === 'estimated') && Math.abs(daysBetween(serviceDate, service.date)) <= NEAR_DAYS
  }
  return done.find((t) => t.completion!.serviceDate === service.date) ?? done.find(near) ?? done.find((t) => t.completion!.serviceDate === null)
}
