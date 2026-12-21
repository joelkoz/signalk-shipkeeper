// A schedule's terms as form values, and back.
import { unitOn } from '../../lib/procedure'
import type { MeterInfo } from '../../components/useMeters'
import type { FormErrors } from '@mantine/form'
import type { Procedure } from '../../api/types'
import { numberProblem } from '../../lib/numbers'
import { type DisplayUnit, amountText, displayUnit, parseAmount, parseDecimal } from '../../lib/units'

type Kind = NonNullable<Procedure['usage']>['quantity']['kind']
type CalendarKind = NonNullable<Procedure['calendar']>['kind']
type CalendarUnit = NonNullable<NonNullable<Procedure['calendar']>['unit']>

export interface TermValues extends Record<string, unknown> {
  title: string
  description: string
  calendarKind: CalendarKind | 'none'
  calendarInterval: string
  calendarUnit: CalendarUnit
  firstDate: string
  usageKind: Kind | 'none'
  usageInterval: string
  /** For an owner-defined quantity only. */
  usageUnit: string
  usageName: string
}

export function toValues(p: Procedure | null, meter?: BoundMeter | null): TermValues {
  const { calendar, usage } = p ?? {}
  return {
    title: p?.title ?? '',
    description: p?.description ?? '',
    calendarKind: calendar?.kind ?? 'none',
    calendarInterval: calendar?.interval ? String(calendar.interval) : '',
    calendarUnit: calendar?.unit ?? 'month',
    firstDate: calendar?.firstDate ?? '',
    usageKind: usage?.quantity.kind ?? 'none',
    usageInterval: usage ? amountText(usage.interval, unitOn(p, meter) ?? displayUnit(usage.quantity)) : '',
    usageUnit: usage?.quantity.kind === 'custom' ? (usage.quantity.unit ?? '') : '',
    usageName: usage?.quantity.name ?? ''
  }
}

type BoundMeter = Pick<MeterInfo, 'unit'> & { meter: Pick<MeterInfo['meter'], 'quantity'> }
export const quantityOf = (v: TermValues) =>
  v.usageKind === 'custom' ? { kind: v.usageKind, unit: v.usageUnit.trim(), name: v.usageName.trim() } : { kind: v.usageKind as Exclude<Kind, 'custom'> }
/** How the usage interval is shown: the meter's own unit if it measures this, or the usual one for the quantity. */
export const unitFor = (v: TermValues, meter?: BoundMeter | null): DisplayUnit | null =>
  v.usageKind === 'none' ? null : (unitOn({ usage: { quantity: quantityOf(v), interval: 1 } }, meter) ?? displayUnit({ kind: v.usageKind, unit: v.usageUnit }))

/** The interval to store, keeping an exact one that the display rounds as long as its text is untouched. */
export function intervalOf(v: TermValues, meter?: BoundMeter | null, original?: Procedure | null): number | null {
  const shown = unitFor(v, meter)
  if (!shown) return null
  const same = original?.usage && v.usageKind === original.usage.quantity.kind && v.usageInterval === amountText(original.usage.interval, shown)
  return same ? original.usage!.interval : parseAmount(v.usageInterval, shown)
}
export function toProcedure(v: TermValues, interval: number | null): Procedure {
  return {
    title: v.title.trim(),
    description: v.description.trim() || null,
    calendar:
      v.calendarKind === 'none'
        ? null
        : v.calendarKind === 'elapsed'
          ? { kind: 'elapsed', interval: parseDecimal(v.calendarInterval), unit: v.calendarUnit }
          : { kind: v.calendarKind, firstDate: v.firstDate },
    usage: v.usageKind === 'none' ? null : { quantity: quantityOf(v), interval: interval! }
  }
}

export function checkTerms(v: TermValues): FormErrors {
  const errors: FormErrors = {}
  if (!v.title.trim()) errors.title = 'Enter what is to be done'
  if (v.calendarKind === 'none' && v.usageKind === 'none') errors.calendarKind = 'Choose a date interval, a usage interval or both'
  const interval = parseDecimal(v.calendarInterval) ?? 0
  if (v.calendarKind === 'elapsed' && !(Number.isInteger(interval) && interval > 0 && interval < 100_000)) errors.calendarInterval = numberProblem(v.calendarInterval) ?? 'Enter a whole number'
  if ((v.calendarKind === 'fixedMonthly' || v.calendarKind === 'fixedAnnual') && !v.firstDate) errors.firstDate = 'Choose the first date'
  if (v.usageKind !== 'none' && !((parseDecimal(v.usageInterval) ?? 0) > 0)) errors.usageInterval = numberProblem(v.usageInterval) ?? 'Enter a number above zero'
  if (v.usageKind === 'custom' && !v.usageUnit.trim()) errors.usageUnit = 'Enter the unit'
  if (v.usageKind === 'custom' && !v.usageName.trim()) errors.usageName = 'Enter what is measured'
  return errors
}

/** API field names to the form's. */
export const TERM_FIELDS: Record<string, string> = {
  procedure: 'calendarKind',
  'procedure.title': 'title',
  'procedure.calendar.interval': 'calendarInterval',
  'procedure.calendar.unit': 'calendarInterval',
  'procedure.calendar.firstDate': 'firstDate',
  'procedure.usage.interval': 'usageInterval',
  'procedure.usage.quantity': 'usageKind',
  'procedure.usage.quantity.unit': 'usageUnit',
  'procedure.usage.quantity.name': 'usageName'
}

/** When the work recurs, without its wording. Standard quantities have one unit, so it is left out. */
function timing(p: Procedure) {
  const c = p.calendar
  const q = p.usage?.quantity
  return {
    calendar: c ? { kind: c.kind, interval: c.interval ?? null, unit: c.unit ?? null, firstDate: c.firstDate ?? null } : null,
    usage: p.usage ? { interval: p.usage.interval, kind: q!.kind, name: q!.name ?? null, unit: q!.kind === 'custom' ? (q!.unit ?? null) : null } : null
  }
}
/** Whether new terms recur exactly like the old ones, so that only their wording changed and nothing needs a review (D34). */
export const recursAlike = (a: Procedure, b: Procedure) => JSON.stringify(timing(a)) === JSON.stringify(timing(b))
