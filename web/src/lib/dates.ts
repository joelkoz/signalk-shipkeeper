// Dates are YYYY-MM-DD in the vessel's calendar and never pass through the
// browser's time zone. Instants are shown in the vessel's time zone (D68).

const utc = (date: string) => Date.parse(`${date}T00:00:00Z`)
const DAY = 86_400_000

export function formatDate(date: string): string {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(utc(date))
}

/** "1 day" or "30 days". */
export const daysText = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

export function formatInstant(instant: string, timeZone: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(instant))
}

/** The clock time alone for today, otherwise the date and time. */
export function formatMoment(instant: string, vessel: { today: string; timeZone: string }): string {
  const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short', timeZone: vessel.timeZone }).format(new Date(instant))
  return dateIn(instant, vessel.timeZone) === vessel.today ? time : formatInstant(instant, vessel.timeZone)
}

/** The calendar date of an instant in a time zone. */
export function dateIn(instant: string | Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date(instant))
  const get = (type: string) => parts.find((p) => p.type === type)!.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** Positive when `to` is later. */
export const daysBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY)

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`
function span(days: number): string {
  if (days < 60) return plural(days, 'day')
  if (days < 730) return `about ${plural(Math.round(days / 30.44), 'month')}`
  return `about ${plural(Math.round(days / 365.25), 'year')}`
}
/** How a deadline compares with today, in words. */
export function deadlineText(date: string, today: string): string {
  const days = daysBetween(today, date)
  if (days === 0) return 'due today'
  if (days === 1) return 'due tomorrow'
  return days > 0 ? `in ${span(days)}` : `${span(-days)} overdue`
}

/** Milliseconds until the calendar date changes in a time zone, to within a second. */
export function untilMidnight(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23'
  }).formatToParts(now)
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value)
  return DAY - (get('hour') * 3600 + get('minute') * 60 + get('second')) * 1000
}
