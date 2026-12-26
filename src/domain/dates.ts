// Calendar arithmetic on YYYY-MM-DD dates. No clock and no local time zone:
// callers supply both.
import type { CalendarRule, CalendarUnit, Instant, LocalDate } from './types.js'

const DAY_MS = 86_400_000
const pad = (n: number, width = 2) => String(n).padStart(width, '0')
const format = (y: number, m: number, d: number): LocalDate => `${pad(y, 4)}-${pad(m)}-${pad(d)}`
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

function parts(date: LocalDate): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return [y, m, d]
}

export function isLocalDate(value: unknown): value is LocalDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = parts(value)
  // Earlier years are typing mistakes, such as 0026 for 2026.
  return y >= 1900 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)
}

/** Making one takes far longer than using it, and a list of incidents asks for the day of every note. */
const formats = new Map<string, Intl.DateTimeFormat>()
function formatIn(timeZone: string): Intl.DateTimeFormat {
  let found = formats.get(timeZone)
  if (!found) {
    found = new Intl.DateTimeFormat('en-US', { timeZone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit' })
    formats.set(timeZone, found)
  }
  return found
}

/** The calendar date at an instant in an IANA time zone. */
export function dateAt(instant: Instant | Date, timeZone: string): LocalDate {
  const fields = formatIn(timeZone).formatToParts(new Date(instant))
  const get = (type: string) => Number(fields.find((f) => f.type === type)!.value)
  return format(get('year'), get('month'), get('day'))
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const [y, m, d] = parts(date)
  const moved = new Date(Date.UTC(y, m - 1, d) + days * DAY_MS)
  return format(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate())
}

/** Days from one date to another. Negative if the second is earlier. */
export const daysBetween = (from: LocalDate, to: LocalDate): number => (Date.parse(to) - Date.parse(from)) / DAY_MS

/** Moves by whole months, using the month's last day when `day` is too large. */
function addMonths(date: LocalDate, months: number, day = parts(date)[2]): LocalDate {
  const [y, m] = parts(date)
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  return format(year, month, Math.min(day, daysInMonth(year, month)))
}

export function addInterval(date: LocalDate, interval: number, unit: CalendarUnit): LocalDate {
  switch (unit) {
    case 'day':
      return addDays(date, interval)
    case 'week':
      return addDays(date, interval * 7)
    case 'month':
      return addMonths(date, interval)
    case 'year':
      return addMonths(date, interval * 12)
  }
}

export type FixedRule = Extract<CalendarRule, { firstDate: LocalDate }>
export const isFixed = (rule: CalendarRule | null): rule is FixedRule =>
  rule !== null && rule.kind !== 'elapsed'

/** The nth occurrence, always measured from firstDate so a short month never moves the rule. */
function occurrence(rule: FixedRule, n: number): LocalDate {
  return addMonths(rule.firstDate, n * (rule.kind === 'fixedMonthly' ? 1 : 12))
}

/** How many occurrences fall on or before a date. */
function countThrough(rule: FixedRule, date: LocalDate): number {
  if (date < rule.firstDate) return 0
  const [fy, fm] = parts(rule.firstDate)
  const [y, m] = parts(date)
  const step = rule.kind === 'fixedMonthly' ? 1 : 12
  const n = Math.floor(((y - fy) * 12 + (m - fm)) / step)
  return occurrence(rule, n) <= date ? n + 1 : n
}

/** The first scheduled date strictly after a date. */
export const nextFixedAfter = (rule: FixedRule, date: LocalDate): LocalDate =>
  occurrence(rule, countThrough(rule, date))

/** Scheduled dates after `due`, through `through` inclusive (D38). */
export const additionalMissed = (rule: FixedRule, due: LocalDate, through: LocalDate): number =>
  Math.max(0, countThrough(rule, through) - countThrough(rule, due))
