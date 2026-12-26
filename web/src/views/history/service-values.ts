// The details of a past service as a form holds them, and what is sent. The
// server applies every rule again.
import type { Completion, CompletionInput, Quality, TaskTarget } from '../../api/types'
import type { DatedValue } from '../../components/DateField'
import type { MeterInfo } from '../../components/useMeters'
import { dateIn } from '../../lib/dates'
import { parseMoney } from '../../lib/money'
import { numberProblem, unclear } from '../../lib/numbers'
import { targetValue } from '../../lib/targets'
import { parseAmount } from '../../lib/units'

export interface ServiceValues extends Record<string, unknown> {
  service: DatedValue
  /** Null follows the schedule's own meter, if it has one. */
  meterId: string | null
  readingQuality: Quality
  reading: string
  /** Which counter showed the reading: an offset ID, `original`, or not chosen. */
  offsetId: string | null
  /** The scheduled date it was for, blank for none. Corrections only. */
  fixedDate: string
  /** Counts a stored reading that was discarded on the meter. Corrections only. */
  recount: boolean
  performerId: string | null
  amount: string
  currency: string | null
  notes: string
  documentIds: string[]
}

/** What a correction can change. */
export interface CorrectionValues extends ServiceValues {
  /** What the work was for. It stays as it is for work from a schedule (D122). */
  target: TaskTarget | null
}

/** Past work starts with nothing assumed (D43). */
export const unknownService = (currency: string | null): ServiceValues => ({
  service: { date: '', quality: 'unknown' },
  meterId: null,
  readingQuality: 'unknown',
  reading: '',
  offsetId: null,
  fixedDate: '',
  recount: false,
  performerId: null,
  amount: '',
  currency,
  notes: '',
  documentIds: []
})

export function storedService(done: Completion, documentIds: string[], meters: Map<string, MeterInfo>, currency: string | null): ServiceValues {
  const info = meters.get(done.reading?.meterId ?? '')
  const physical = done.reading?.physicalReading ?? null
  return {
    service: { date: done.serviceDate ?? '', quality: done.dateQuality },
    meterId: done.reading?.meterId ?? null,
    readingQuality: done.reading?.quality ?? 'unknown',
    // Every decimal, so what is shown is what is kept.
    reading: info && physical !== null ? String(info.unit.toDisplay(physical)) : '',
    offsetId: null,
    fixedDate: done.fixedDate ?? '',
    recount: false,
    performerId: done.performerId,
    amount: done.cost ?? '',
    currency: done.currency ?? currency,
    notes: done.notes ?? '',
    documentIds
  }
}

/** A stretch of time with one counter and offset. Both dates are inclusive. */
export interface Period {
  id: string
  offset: number
  from: string | null
  through: string | null
  kind: 'original' | 'adjustment' | 'reset' | 'replacement'
  /** What became of this counter since, if it is no longer the one in use. */
  ended?: 'reset' | 'replacement'
  /** When this counter was fitted, if that is known. */
  fittedAt?: string
}
export interface Offset {
  id: string
  effectiveAt: string
  offset: number
  kind: 'adjustment' | 'reset' | 'replacement'
}
/** The counters a reading on this date could have come from. More than one means the owner has to say (D66). */
export function possiblePeriods(offsets: Offset[], { date, quality }: DatedValue, timeZone: string): Period[] {
  const sorted = [...offsets].sort((a, b) => (a.effectiveAt < b.effectiveAt ? -1 : 1))
  const day = (o?: Offset) => (o ? dateIn(o.effectiveAt, timeZone) : null)
  const periods: Period[] = [undefined, ...sorted].map((o, i) => ({
    id: o?.id ?? 'original', offset: o?.offset ?? 0, kind: o?.kind ?? 'original', from: day(o), through: day(sorted[i])
  }))
  if (quality === 'unknown' || !date) return periods
  return periods.filter((p) => (p.from === null || p.from <= date) && (p.through === null || date <= p.through))
}

export function checkService(v: ServiceValues, info: MeterInfo | null, periods: Period[]): Record<string, string> {
  const errors: Record<string, string> = {}
  if (v.service.quality !== 'unknown' && !v.service.date) errors.service = 'Enter the date, or choose Unknown'
  if (info && v.readingQuality !== 'unknown') {
    const value = parseAmount(v.reading, info.unit)
    if (value === null) errors.reading = 'Enter the reading, or choose Unknown'
    else if (Number.isNaN(value)) errors.reading = numberProblem(v.reading) ?? 'Enter a number'
    if (periods.length > 1 && !periods.some((p) => p.id === v.offsetId)) errors.offsetId = 'Choose the counter, or set the reading to Unknown'
  }
  if (v.amount.trim()) {
    if (parseMoney(v.amount) === null) errors.amount = unclear(v.amount) ?? 'Enter an amount such as 250.00'
    if (!v.currency) errors.currency = 'Choose one'
  }
  return errors
}

function readingInput(v: ServiceValues, info: MeterInfo | null, periods: Period[], physical?: number | null): CompletionInput['reading'] {
  if (!info) return null
  if (v.readingQuality === 'unknown') return { meterId: info.meter.id, quality: 'unknown' }
  return {
    meterId: info.meter.id,
    quality: v.readingQuality,
    physicalReading: physical ?? parseAmount(v.reading, info.unit),
    ...(periods.length > 1 && v.offsetId ? { offsetId: v.offsetId === 'original' ? null : v.offsetId } : {})
  }
}
const money = (v: ServiceValues) => {
  const cost = v.amount.trim() ? parseMoney(v.amount) : null
  return { cost, currency: cost === null ? null : v.currency }
}
const dated = ({ service }: ServiceValues) => ({ serviceDate: service.quality === 'unknown' ? null : service.date, dateQuality: service.quality })

export const toCompletion = (v: ServiceValues, info: MeterInfo | null, periods: Period[]): CompletionInput => ({
  ...dated(v),
  reading: readingInput(v, info, periods),
  performerId: v.performerId,
  notes: v.notes.trim() || null,
  ...money(v),
  documentIds: v.documentIds
})

/** Only what changed, so fields corrected elsewhere at the same time keep their values. */
export function toCorrection(v: CorrectionValues, base: CorrectionValues, stored: Completion, info: MeterInfo | null, periods: Period[], fixed = false): Partial<CompletionInput> & { fixedDate?: string | null; target?: TaskTarget } {
  const same = (...names: (keyof ServiceValues)[]) => names.every((n) => JSON.stringify(v[n]) === JSON.stringify(base[n]))
  // Converting a unit there and back can add noise, so an untouched reading is sent as it was stored.
  const exact = same('reading') ? stored.reading?.physicalReading : undefined
  return {
    ...(v.target && base.target && targetValue(v.target) !== targetValue(base.target) ? { target: v.target } : {}),
    ...(same('service') ? {} : dated(v)),
    // Sent with any new date, or the server would work out another one than is shown.
    ...(fixed && !same('service', 'fixedDate') ? { fixedDate: v.fixedDate || null } : {}),
    ...(same('meterId', 'readingQuality', 'reading', 'offsetId', 'recount') ? {} : { reading: readingInput(v, info, periods, exact) }),
    ...(same('performerId') ? {} : { performerId: v.performerId }),
    ...(same('notes') ? {} : { notes: v.notes.trim() || null }),
    ...(same('amount', 'currency') || (!v.amount.trim() && !base.amount.trim()) ? {} : money(v)),
    ...(same('documentIds') ? {} : { documentIds: v.documentIds })
  }
}

/** API field names to the form's. */
export const SERVICE_FIELDS = {
  serviceDate: 'service', dateQuality: 'service', 'reading.physicalReading': 'reading', 'reading.meterId': 'meterId', 'reading.offsetId': 'offsetId',
  'reading.observedAt': 'reading', cost: 'amount', 'target.id': 'target'
}
