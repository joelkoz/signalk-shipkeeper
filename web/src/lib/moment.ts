// Times of day aboard, as a date and time field edits them.
import { dateIn } from './dates'

const PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/

function clock(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)!.value
  return `${get('hour')}:${get('minute')}`
}
/** The value for `<input type="datetime-local">`, in the vessel's time zone. */
export const toLocal = (instant: string | Date, timeZone: string): string => `${dateIn(instant, timeZone)}T${clock(new Date(instant), timeZone)}`

/** The instant meant by a local time aboard. Null if it is incomplete. */
export function fromLocal(text: string, timeZone: string): string | null {
  if (!PATTERN.test(text)) return null
  const wanted = Date.parse(`${text}:00Z`)
  if (Number.isNaN(wanted)) return null
  // The zone's offset depends on the instant, so correct once more near a clock change.
  let at = wanted
  for (let i = 0; i < 2; i++) at += wanted - Date.parse(`${toLocal(new Date(at), timeZone)}:00Z`)
  return new Date(at).toISOString()
}
