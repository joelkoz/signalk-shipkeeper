// The rules of the completion dialog (D64 to D66), apart from how it looks.
// The server checks all of this again.
import type { CompletionInput, Meter, Quality } from '../../api/types'
import type { Vessel } from '../../app/vessel-day'
import type { DatedValue } from '../../components/DateField'
import type { MeterInfo } from '../../components/useMeters'
import { parseMoney } from '../../lib/money'
import { numberProblem, unclear } from '../../lib/numbers'
import { type DisplayUnit, amountText, parseAmount } from '../../lib/units'
import { type Offset, type Period, possiblePeriods } from '../history/service-values'

/** The meter's reading when the dialog opened. It stays as it was while the dialog is open. */
export interface Prefill {
  text: string
  /** Null right after a counter change, when the meter shows the confirmed first number and not a reading. */
  observationId: string | null
  physical: number
  cumulative: number | null
  observedAt: string | null
  /** When it was offered, by the server's clock. */
  offeredAt: string
}
export interface CompletionValues extends Record<string, unknown> {
  service: DatedValue
  reading: string
  readingQuality: Quality
  /** The person entered this reading, so a date change must not clear it. */
  typed: boolean
  /** When they entered it, by the server's clock. */
  typedAt: string | null
  /** The newest counter period then: an offset ID or `original`. */
  typedOn: string | null
  /** They turned off the meter update themselves. */
  keepMeter: boolean
  /** Which counter showed the reading: an offset ID, `original`, or not chosen. */
  offsetId: string | null
  amount: string
  currency: string | null
  performerId: string | null
  notes: string
  documentIds: string[]
}

/** The latest accepted reading, if it is current and has nothing waiting for review. */
export function prefillFrom({ meter, unit }: MeterInfo, offsets: Offset[], now: Date): Prefill | null {
  const { physicalReading, currentObservationId, freshness, reviewPending } = meter
  if (freshness !== 'current' || reviewPending || physicalReading === null || currentObservationId === null) return null
  const fitted = offsets.filter((o) => o.kind !== 'adjustment').at(-1)
  const isReading = !fitted || meter.observedAt === null || fitted.effectiveAt <= meter.observedAt
  return {
    text: amountText(physicalReading, unit), observationId: isReading ? currentObservationId : null, physical: physicalReading,
    cumulative: meter.cumulativeReading, observedAt: meter.observedAt, offeredAt: now.toISOString()
  }
}

export const startingValues = (today: string, prefill: Prefill | null, currency: string | null): CompletionValues => ({
  service: { date: today, quality: 'actual' },
  reading: prefill?.text ?? '',
  readingQuality: 'actual',
  typed: false,
  typedAt: null,
  typedOn: null,
  keepMeter: false,
  offsetId: null,
  amount: '',
  currency,
  performerId: null,
  notes: '',
  documentIds: []
})

export const isToday = (service: DatedValue, today: string) => service.quality === 'actual' && service.date === today

/** Today's meter says nothing about an earlier service, so a suggestion goes when the date does. */
export function changeService(values: CompletionValues, service: DatedValue, today: string, prefill: Prefill | null): CompletionValues {
  if (values.typed) return { ...values, service }
  return { ...values, service, reading: isToday(service, today) ? (prefill?.text ?? '') : '' }
}
export function changeReading(values: CompletionValues, text: string, today: string, prefill: Prefill | null, unit: DisplayUnit, now: Date, offsets: Offset[]): CompletionValues {
  const amount = parseAmount(text, unit)
  // Typing the suggested amount back in, however it is written, is the same as leaving it alone.
  const suggested = prefill !== null && amount !== null && !Number.isNaN(amount) && amountText(amount, unit) === prefill.text
  const untouched = isToday(values.service, today) && (suggested || (!prefill && text === ''))
  return { ...values, reading: text, typed: text.trim() !== '' && !untouched, typedAt: untouched ? null : now.toISOString(), typedOn: untouched ? null : (offsets.at(-1)?.id ?? 'original') }
}

export const allowsManual = (meter: Pick<Meter, 'sourceMode'>) => meter.sourceMode !== 'signalk'

export type ServiceReading =
  /** The read-only feed's own value. Nothing can be entered. */
  | { kind: 'feed'; prefill: Prefill }
  /** The suggestion, accepted as it stands. */
  | { kind: 'suggested'; prefill: Prefill }
  | { kind: 'entered'; physical: number }
  | { kind: 'unknown' }
  | { kind: 'invalid'; problem: string }

/**
 * The reading that goes with the service. The dialog shows what this says and
 * sends what this says, so the two cannot differ.
 */
export function readingOf(values: CompletionValues, info: MeterInfo, prefill: Prefill | null, today: string): ServiceReading {
  const current = isToday(values.service, today)
  if (!allowsManual(info.meter) && current && prefill) return { kind: 'feed', prefill }
  if (values.readingQuality === 'unknown') return { kind: 'unknown' }
  const physical = parseAmount(values.reading, info.unit)
  if (Number.isNaN(physical)) return { kind: 'invalid', problem: numberProblem(values.reading) ?? 'Enter a number' }
  if (physical === null) {
    return values.readingQuality === 'estimated' ? { kind: 'invalid', problem: 'Enter your estimate, or choose Unknown' } : { kind: 'unknown' }
  }
  if (!values.typed && prefill && current && values.readingQuality === 'actual') return { kind: 'suggested', prefill }
  return { kind: 'entered', physical }
}

/**
 * The counters an entered reading could have come from. One for today's service
 * came from the counter in use when it was typed. Later adjustments recalibrate
 * that counter, and a newer counter never showed the number. Any other reading
 * has only the service date to go by (D66).
 */
export const countersFor = (values: CompletionValues, offsets: Offset[], vessel: Pick<Vessel, 'today' | 'timeZone'>): Period[] => {
  if (!isToday(values.service, vessel.today)) return possiblePeriods(offsets, values.service, vessel.timeZone)
  const { typedOn } = values
  let at = typedOn === null ? offsets.length - 1 : offsets.findIndex((o) => o.id === typedOn)
  if (at < 0 && typedOn !== null && typedOn !== 'original') at = offsets.length - 1
  while (offsets[at + 1]?.kind === 'adjustment') at++
  const [period, next] = [offsets[at], offsets[at + 1]]
  const fitted = offsets.slice(0, at + 1).filter((o) => o.kind !== 'adjustment').at(-1)
  return [{
    id: period?.id ?? 'original', offset: period?.offset ?? 0, kind: period?.kind ?? 'original', from: null, through: null,
    ...(next && next.kind !== 'adjustment' ? { ended: next.kind } : {}),
    ...(fitted ? { fittedAt: fitted.effectiveAt } : {})
  }]
}
/** The one a reading is taken to be from, or undefined while the person still has to say. */
export const counterOf = (values: CompletionValues, counters: Period[]): Period | undefined =>
  counters.length === 1 ? counters[0] : counters.find((c) => c.id === values.offsetId)

/** Total usage with the reading, as the dialog shows it, or null if it is not known. */
export function totalOf(values: CompletionValues, info: MeterInfo, prefill: Prefill | null, today: string, counters: Period[]): number | null {
  const r = readingOf(values, info, prefill, today)
  if (r.kind === 'feed' || r.kind === 'suggested') return r.prefill.cumulative
  const counter = r.kind === 'entered' ? counterOf(values, counters) : undefined
  return r.kind === 'entered' && counter ? r.physical + counter.offset : null
}

/** Only a new, actual reading from the counter in use, taken for today's service, may update the meter (D65). */
export const mayUpdateMeter = (values: CompletionValues, info: MeterInfo, prefill: Prefill | null, today: string, counters: Period[] = []): boolean =>
  !counterOf(values, counters)?.ended && allowsManual(info.meter) && values.readingQuality === 'actual' && isToday(values.service, today) && readingOf(values, info, prefill, today).kind === 'entered'

export function checkCompletion(values: CompletionValues, info: MeterInfo | null, prefill: Prefill | null, today: string, counters: Period[] = []): Record<string, string> {
  const errors: Record<string, string> = {}
  if (values.service.quality !== 'unknown' && !values.service.date) errors.service = 'Enter the service date, or choose Unknown'
  const reading = info && readingOf(values, info, prefill, today)
  if (reading?.kind === 'invalid') errors.reading = reading.problem
  if (reading?.kind === 'entered' && counters.length > 1 && !counterOf(values, counters)) errors.offsetId = 'Choose the counter, or set the reading to Unknown'
  if (values.amount.trim()) {
    if (parseMoney(values.amount) === null) errors.amount = unclear(values.amount) ?? 'Enter an amount such as 250.00'
    if (!values.currency) errors.currency = 'Choose one'
  }
  return errors
}

export function toCompletion(values: CompletionValues, info: MeterInfo | null, prefill: Prefill | null, today: string, counters: Period[] = []): CompletionInput {
  const { service, performerId, documentIds } = values
  const amount = values.amount.trim() ? parseMoney(values.amount) : null
  return {
    serviceDate: service.quality === 'unknown' ? null : service.date,
    dateQuality: service.quality,
    ...(info ? reading(values, info, prefill, today, counters) : {}),
    performerId,
    notes: values.notes.trim() || null,
    ...(amount === null ? {} : { cost: amount, currency: values.currency }),
    documentIds
  }
}

function reading(values: CompletionValues, info: MeterInfo, prefill: Prefill | null, today: string, counters: Period[]): Partial<CompletionInput> {
  const r = readingOf(values, info, prefill, today)
  // An existing observation is referred to, and no new one is recorded.
  if ((r.kind === 'feed' || r.kind === 'suggested') && r.prefill.observationId !== null) {
    // With the total on screen, so the server stores that total or refuses.
    return { observationId: r.prefill.observationId, ...(r.prefill.cumulative === null ? {} : { observationTotal: r.prefill.cumulative }) }
  }
  if (r.kind === 'unknown' || r.kind === 'invalid') return {}
  const counter = counterOf(values, counters)
  const at = isToday(values.service, today) && !counter?.ended ? (values.typedAt ?? prefill?.offeredAt) : undefined
  // This device's clock can be a little behind, but the number came from a counter already fitted.
  const takenAt = at && counter?.fittedAt && at < counter.fittedAt ? counter.fittedAt : at
  return {
    reading: {
      meterId: info.meter.id,
      quality: r.kind === 'feed' ? 'actual' : values.readingQuality,
      physicalReading: r.kind === 'entered' ? r.physical : r.prefill.physical,
      ...(takenAt ? { observedAt: takenAt } : {}),
      // The one whose total is on screen, so the server stores that total or refuses.
      ...(counter ? { offsetId: counter.id === 'original' ? null : counter.id } : {})
    },
    ...(mayUpdateMeter(values, info, prefill, today, counters) && !values.keepMeter ? { updateCurrentMeter: true } : {})
  }
}
