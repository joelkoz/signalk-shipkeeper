// The rules of the completion dialog (D64 to D66), apart from how it looks.
// The server checks all of this again.
import type { CompletionInput, Meter, Quality } from '../../api/types'
import type { Vessel } from '../../app/vessel-day'
import type { DatedValue } from '../../components/DateField'
import type { MeterInfo } from '../../components/useMeters'
import { parseMoney } from '../../lib/money'
import { dateIn } from '../../lib/dates'
import { fromLocal } from '../../lib/moment'
import { numberProblem, unclear } from '../../lib/numbers'
import { type DisplayUnit, amountText, parseAmount } from '../../lib/units'
import { type CurrentReading, shownBySignalK } from '../../components/useCurrentReadings'
import { type Offset, type Period, possiblePeriods } from '../history/service-values'

/** The reading to start with, as it was when the dialog opened. It stays that way while the dialog is open. */
export interface Prefill {
  text: string
  /** Signal K showed it just now. Otherwise it is the latest one stored (D88). */
  live: boolean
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
  /** The time it was read, for a reading that the task asks for from an earlier day (D86). */
  readAt: string
  /** The number on the second meter, when the task asks for another than the one that sets when it is due (D86). */
  second: string
  amount: string
  currency: string | null
  performerId: string | null
  notes: string
  documentIds: string[]
}

/**
 * What Signal K shows now, however long ago that was, because equipment that has
 * not run reports nothing (D88). Without it, the latest accepted reading, if it is
 * current and has nothing waiting for review.
 */
export function prefillFrom({ meter, unit }: MeterInfo, offsets: Offset[], now: Date, current?: CurrentReading): Prefill | null {
  const shown = shownBySignalK(current)
  if (shown) {
    return {
      text: amountText(shown.physicalReading, unit), live: true, observationId: shown.observationId, physical: shown.physicalReading,
      // With the offset as this page knows it, rounded as the server does, so the totals can be compared.
      cumulative: Number((shown.physicalReading + meter.currentOffset).toPrecision(15)), observedAt: shown.observedAt, offeredAt: now.toISOString()
    }
  }
  const { physicalReading, currentObservationId, freshness, reviewPending } = meter
  // A lower number leaves the box empty, unless the difference is rounded away on screen.
  const isSame = physicalReading !== null && current?.physicalReading != null && amountText(current.physicalReading, unit) === amountText(physicalReading, unit)
  if (current?.needsReview && !isSame) return null
  if (freshness !== 'current' || reviewPending || physicalReading === null || currentObservationId === null) return null
  const fitted = offsets.filter((o) => o.kind !== 'adjustment').at(-1)
  const isReading = !fitted || meter.observedAt === null || fitted.effectiveAt <= meter.observedAt
  return {
    text: amountText(physicalReading, unit), live: false, observationId: isReading ? currentObservationId : null, physical: physicalReading,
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
  readAt: '',
  second: '',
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

/** What a task asks to have read, apart from the reading that goes with the service (D86). */
export interface Asked {
  /** The service reading itself is asked for, so it is needed and always reaches the meter. */
  first: boolean
  /** Another meter to read, with its current value if Signal K reports one. */
  second: { info: MeterInfo; prefill: Prefill | null } | null
}
export const NOT_ASKED: Asked = { first: false, second: null }

/** A meter read by hand starts empty, so that a number always means someone looked. */
export function prefillAsked(info: MeterInfo, offsets: Offset[], now: Date, { today, timeZone }: Pick<Vessel, 'today' | 'timeZone'>, current?: CurrentReading): Prefill | null {
  const { path, observedAt } = info.meter
  // What Signal K shows now is the reading of today, even if the equipment has not run for days (D88).
  if (path !== null && shownBySignalK(current)) return prefillFrom(info, offsets, now, current)
  // Without an answer, Signal K may have gone quiet since. A number from an earlier day is no reading of today.
  if (path === null || observedAt === null || dateIn(observedAt, timeZone) !== today) return null
  return prefillFrom(info, offsets, now, current)
}

/** A reading that is asked for is an actual one, whatever was chosen before it was. */
export const askedValues = (values: CompletionValues, { first }: Asked): CompletionValues => (first && values.readingQuality !== 'actual' ? { ...values, readingQuality: 'actual' } : values)

/** A reading from an earlier day goes to the meter with its time, which only a person can say. */
export const needsTime = (values: CompletionValues, info: MeterInfo | null, today: string, { first, second }: Asked): boolean =>
  values.service.quality === 'actual' && !!values.service.date && !isToday(values.service, today) &&
  ((first && info !== null && allowsManual(info.meter)) || (second !== null && allowsManual(second.info.meter)))

const readOn = ({ service, readAt }: CompletionValues, timeZone: string) => fromLocal(`${service.date}T${readAt}`, timeZone)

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

export function checkCompletion(values: CompletionValues, info: MeterInfo | null, prefill: Prefill | null, today: string, counters: Period[] = [], asked = NOT_ASKED): Record<string, string> {
  const errors: Record<string, string> = {}
  if (values.service.quality !== 'unknown' && !values.service.date) errors.service = 'Enter the service date, or choose Unknown'
  const reading = info && readingOf(values, info, prefill, today)
  if (reading?.kind === 'invalid') errors.reading = reading.problem
  if (asked.first && reading?.kind === 'unknown') errors.reading = 'Enter the reading'
  if (asked.first && values.service.quality !== 'actual') errors.service = 'Enter the exact date the meter was read'
  if (needsTime(values, info, today, asked) && !readOn(values, 'UTC')) errors.readAt = 'Enter the time'
  if (asked.second && allowsManual(asked.second.info.meter)) {
    const amount = parseAmount(values.second, asked.second.info.unit)
    if (amount === null) errors.second = 'Enter the reading'
    else if (!(amount >= 0)) errors.second = numberProblem(values.second) ?? 'Enter zero or more'
    else if (values.service.quality !== 'actual' && !errors.service) errors.service = 'Enter the exact date, which the reading goes with'
  }
  if (reading?.kind === 'entered' && counters.length > 1 && !counterOf(values, counters)) errors.offsetId = 'Choose the counter, or set the reading to Unknown'
  if (values.amount.trim()) {
    if (parseMoney(values.amount) === null) errors.amount = unclear(values.amount) ?? 'Enter an amount such as 250.00'
    if (!values.currency) errors.currency = 'Choose one'
  }
  return errors
}

export function toCompletion(
  values: CompletionValues, info: MeterInfo | null, prefill: Prefill | null, today: string, counters: Period[] = [], asked = NOT_ASKED, timeZone = 'UTC', now = new Date()
): CompletionInput {
  const { service, performerId, documentIds } = values
  const amount = values.amount.trim() ? parseMoney(values.amount) : null
  return {
    serviceDate: service.quality === 'unknown' ? null : service.date,
    dateQuality: service.quality,
    ...(info ? reading(values, info, prefill, today, counters, asked.first ? timeZone : null) : {}),
    ...(asked.second ? secondReading(values, asked.second, today, timeZone, now) : {}),
    performerId,
    notes: values.notes.trim() || null,
    ...(amount === null ? {} : { cost: amount, currency: values.currency }),
    documentIds
  }
}

function secondReading(values: CompletionValues, { info, prefill }: NonNullable<Asked['second']>, today: string, timeZone: string, now: Date): Partial<CompletionInput> {
  const current = isToday(values.service, today)
  const stands = current && prefill?.observationId && (!allowsManual(info.meter) || values.second === prefill.text)
  if (stands) return { secondReading: { observationId: prefill.observationId } }
  // Nobody can enter a number on a meter read only from Signal K.
  if (!allowsManual(info.meter)) return {}
  return { secondReading: { physicalReading: parseAmount(values.second, info.unit)!, observedAt: current ? now.toISOString() : readOn(values, timeZone)! } }
}

/** `askedIn` is the time zone aboard, for a reading that the task asks for. */
function reading(values: CompletionValues, info: MeterInfo, prefill: Prefill | null, today: string, counters: Period[], askedIn: string | null): Partial<CompletionInput> {
  const r = readingOf(values, info, prefill, today)
  // An existing observation is referred to, and no new one is recorded.
  if ((r.kind === 'feed' || r.kind === 'suggested') && r.prefill.observationId !== null) {
    // With the total on screen, so the server stores that total or refuses.
    return { observationId: r.prefill.observationId, ...(r.prefill.cumulative === null ? {} : { observationTotal: r.prefill.cumulative }) }
  }
  if (r.kind === 'unknown' || r.kind === 'invalid') return {}
  const counter = counterOf(values, counters)
  const earlier = askedIn !== null && allowsManual(info.meter) && values.service.quality === 'actual' && !isToday(values.service, today)
  const at = earlier ? readOn(values, askedIn)! : isToday(values.service, today) && (!counter?.ended || askedIn !== null) ? (values.typedAt ?? prefill?.offeredAt) : undefined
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
