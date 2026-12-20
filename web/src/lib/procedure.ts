// What a schedule's terms say, in words.
import type { Meter, Procedure } from '../api/types'

type Quantity = Meter['quantity']
import { formatDate } from './dates'
import { type DisplayUnit, displayUnit, formatAmount } from './units'

const dayAndMonth = (date: string) =>
  new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.parse(`${date}T00:00:00Z`))

export function calendarText(rule: NonNullable<Procedure['calendar']>): string {
  if (rule.kind === 'elapsed') return rule.interval === 1 ? `every ${rule.unit}` : `every ${rule.interval} ${rule.unit}s`
  const first = rule.firstDate!
  return rule.kind === 'fixedMonthly'
    ? `every month on day ${Number(first.slice(8))}, from ${formatDate(first)}`
    : `every year on ${dayAndMonth(first)}, from ${formatDate(first)}`
}
/** The unit of the meter, or the usual one for the quantity before a meter is chosen. */
export const usageUnit = (procedure: Pick<Procedure, 'usage'>, unit?: DisplayUnit | null): DisplayUnit | null =>
  unit ?? (procedure.usage ? displayUnit(procedure.usage.quantity) : null)

/** "Every 100 h or every 12 months, whichever comes first". */
export function termsText(procedure: Procedure, unit?: DisplayUnit | null): string {
  const parts: string[] = []
  if (procedure.usage) parts.push(`every ${formatAmount(procedure.usage.interval, usageUnit(procedure, unit)!)}`)
  if (procedure.calendar) parts.push(calendarText(procedure.calendar))
  const text = parts.join(' or ') + (parts.length > 1 ? ', whichever comes first' : '')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** The unit of a meter, for terms that it measures. Other terms use the usual unit of their quantity. */
export function unitOn(procedure: Pick<Procedure, 'usage'> | null, info: { meter: { quantity: Quantity }; unit: DisplayUnit } | null | undefined): DisplayUnit | null {
  const [a, b] = [procedure?.usage?.quantity, info?.meter.quantity]
  return a && b && a.kind === b.kind && (a.kind !== 'custom' || (a.unit === b.unit && a.name === b.name)) ? info!.unit : null
}
