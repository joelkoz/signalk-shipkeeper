import { describe, expect, it } from 'vitest'
import {
  applySkip,
  computeSchedule,
  evaluateDue,
  isDue,
  NO_DUE,
  NO_SKIP,
  sameDue,
  shouldCreate,
  UNRESOLVED,
  type CreditedService,
  type MeterView,
  type ScheduleInputs,
  type SkipState
} from '../../src/domain/schedule.js'
import type {
  CalendarRule,
  DuePoints,
  InitialBaseline,
  Procedure,
  Quality,
  QuantityKind,
  ServiceReading
} from '../../src/domain/types.js'

// Meters store running time in seconds. Expected values below are written in hours.
const h = (hours: number) => hours * 3600
const METER = 'port-hours'
const DECIDED = '2026-06-01T15:00:00Z'

const everyYear: CalendarRule = { kind: 'elapsed', interval: 12, unit: 'month' }
const fixedMonthly = (firstDate: string): CalendarRule => ({ kind: 'fixedMonthly', firstDate })
const fixedAnnual = (firstDate: string): CalendarRule => ({ kind: 'fixedAnnual', firstDate })

const procedure = (calendar: CalendarRule | null, usage: number | null): Procedure => ({
  title: 'Service',
  description: null,
  calendar,
  usage: usage === null ? null : { quantity: { kind: 'runtime', unit: 's', name: null }, interval: usage }
})
const hourly = (hours: number) => procedure(null, h(hours))
const combined = procedure(everyYear, h(100))

function reading(cumulative: number | null, over: Partial<ServiceReading> = {}): ServiceReading {
  return {
    meterId: METER,
    quality: cumulative === null ? 'unknown' : 'actual',
    unit: 's',
    physicalReading: cumulative,
    offset: cumulative === null ? null : 0,
    cumulativeReading: cumulative,
    observationId: null,
    ...over
  }
}

/** A credited service. `at` is its reading in storage units, or null for a service without one. */
const service = (
  taskId: string,
  serviceDate: string | null,
  at: number | null,
  over: Partial<CreditedService> = {}
): CreditedService => ({
  taskId,
  serviceDate,
  dateQuality: serviceDate === null ? 'unknown' : 'actual',
  reading: reading(at),
  fixedDate: null,
  ...over
})

const inputs = (over: Partial<ScheduleInputs> & { procedure: Procedure }): ScheduleInputs => ({
  meterId: METER,
  initial: UNRESOLVED,
  services: [],
  skip: NO_SKIP,
  ...over
})
const schedule = (over: Partial<ScheduleInputs> & { procedure: Procedure }) => computeSchedule(inputs(over))

const dueNow: InitialBaseline = { ...UNRESOLVED, choice: 'dueNow', decidedAt: DECIDED }
const baseline = (over: Partial<InitialBaseline>): InitialBaseline => ({
  ...UNRESOLVED,
  choice: 'baseline',
  decidedAt: DECIDED,
  ...over
})
const usageBaseline = (value: number, usageQuality: Quality = 'actual') =>
  baseline({ meterId: METER, cumulativeReading: value, usageQuality })

const meter = (cumulative: number | null, over: Partial<MeterView> = {}): MeterView => ({
  cumulative,
  offset: 0,
  observedAt: cumulative === null ? null : '2026-06-01T12:00:00Z',
  maxAgeSeconds: null,
  ...over
})
const on = (date: string) => ({ instant: `${date}T12:00:00Z`, date })
const TODAY = on('2026-06-01')
const points = (over: Partial<DuePoints>): DuePoints => ({ ...NO_DUE, ...over })
const usageDue = (value: number) => points({ meterId: METER, usage: value, usageQuality: 'actual' })

/** Evaluates a schedule at a reading and date. */
function evaluate(input: ScheduleInputs, at: MeterView | null, now = TODAY) {
  return evaluateDue(computeSchedule(input).due, input.procedure, at, now)
}

/** Skips the current occurrence, returning the new due points and the inputs to schedule from next. */
function skipAt(input: ScheduleInputs, at: MeterView | null, now = TODAY) {
  const current = computeSchedule(input)
  const result = applySkip(
    input.procedure,
    current,
    current.due,
    evaluateDue(current.due, input.procedure, at, now),
    input.skip,
    now.date
  )
  return result && { after: result.after, next: { ...input, skip: result.skip } }
}

const wouldCreate = (
  input: ScheduleInputs,
  at: MeterView | null,
  now = TODAY,
  lead = { calendarLeadDays: 0, usageLead: 0 }
) => shouldCreate(computeSchedule(input).due, evaluate(input, at, now), lead, now.date)

describe('thresholds from the last service (D12)', () => {
  const serviced = inputs({ procedure: combined, services: [service('a', '2026-01-10', h(900))] })

  it('adds each interval to the service date and reading', () => {
    expect(computeSchedule(serviced).due).toEqual({
      date: '2027-01-10',
      dateQuality: 'actual',
      meterId: METER,
      usage: h(1000),
      usageQuality: 'actual',
      dueNowAt: null
    })
  })

  it('names the service behind each threshold and reports nothing missing', () => {
    expect(computeSchedule(serviced)).toMatchObject({ calendarServiceId: 'a', usageServiceId: 'a', reasons: [] })
  })

  it('is upcoming just before both thresholds', () => {
    expect(evaluate(serviced, meter(h(1000) - 1), on('2027-01-09'))).toMatchObject({
      dateStatus: 'upcoming',
      usageStatus: 'upcoming',
      status: 'upcoming',
      remainingUsage: 1
    })
  })

  it('counts usage equal to the threshold as due, with the date still ahead', () => {
    expect(evaluate(serviced, meter(h(1000)), on('2026-08-01'))).toMatchObject({
      dateStatus: 'upcoming',
      usageStatus: 'due',
      status: 'due',
      remainingUsage: 0
    })
  })

  it('counts the calendar day itself as due, with usage still ahead', () => {
    expect(evaluate(serviced, meter(h(950)), on('2027-01-10'))).toMatchObject({
      dateStatus: 'due',
      usageStatus: 'upcoming',
      status: 'due',
      remainingUsage: h(50)
    })
  })

  it('is due on both thresholds at once', () => {
    expect(evaluate(serviced, meter(h(1000)), on('2027-01-10'))).toMatchObject({
      dateStatus: 'due',
      usageStatus: 'due',
      status: 'due'
    })
  })

  it('is overdue the day after the calendar deadline', () => {
    expect(evaluate(serviced, meter(h(950)), on('2027-01-11'))).toMatchObject({
      dateStatus: 'overdue',
      status: 'overdue'
    })
  })

  it('is overdue past the usage threshold, with the excess as negative remaining usage', () => {
    expect(evaluate(serviced, meter(h(1015)), on('2026-08-01'))).toMatchObject({
      usageStatus: 'overdue',
      status: 'overdue',
      remainingUsage: h(-15)
    })
  })

  it('is overdue when one threshold is overdue and the other is only due', () => {
    expect(evaluate(serviced, meter(h(1015)), on('2027-01-10'))).toMatchObject({
      dateStatus: 'due',
      usageStatus: 'overdue',
      status: 'overdue'
    })
  })

  it('resets both thresholds from a completion at 1,015 h on 2027-01-12', () => {
    const services = [...serviced.services, service('b', '2027-01-12', h(1015))]
    expect(schedule({ procedure: combined, services }).due).toMatchObject({ date: '2028-01-12', usage: h(1115) })
  })

  it('resets both thresholds from a completion made before either was due (D23)', () => {
    const services = [...serviced.services, service('b', '2026-07-01', h(960))]
    expect(schedule({ procedure: combined, services }).due).toMatchObject({ date: '2027-07-01', usage: h(1060) })
  })
})

describe('one dimension unknown (D12)', () => {
  const serviced = inputs({ procedure: combined, services: [service('a', '2026-01-10', h(900))] })

  it('is due on the calendar when the meter has no reading', () => {
    expect(evaluate(serviced, meter(null), on('2027-01-10'))).toMatchObject({
      dateStatus: 'due',
      usageStatus: 'unknown',
      status: 'due'
    })
  })

  it('is uncertain when the date is ahead and the meter has no reading', () => {
    expect(evaluate(serviced, meter(null), on('2026-08-01'))).toMatchObject({
      dateStatus: 'upcoming',
      usageStatus: 'unknown',
      status: 'uncertain',
      remainingUsage: null
    })
  })

  it('is due on usage when the calendar baseline is missing', () => {
    const input = inputs({ procedure: combined, services: [service('a', null, h(900))] })
    expect(evaluate(input, meter(h(1000)))).toMatchObject({ dateStatus: 'unknown', usageStatus: 'due', status: 'due' })
  })

  it('is uncertain when usage is ahead and the calendar baseline is missing', () => {
    const input = inputs({ procedure: combined, services: [service('a', null, h(900))] })
    expect(evaluate(input, meter(h(950)))).toMatchObject({
      dateStatus: 'unknown',
      usageStatus: 'upcoming',
      status: 'uncertain'
    })
  })

  it('keeps the calendar rule working without a meter binding, and reports the binding', () => {
    const { due, reasons } = schedule({
      procedure: combined,
      meterId: null,
      services: [service('a', '2026-01-10', null, { reading: null })]
    })
    expect(due).toMatchObject({ date: '2027-01-10', meterId: null, usage: null })
    expect(reasons).toEqual(['missingMeterBinding'])
  })

  it('treats an unconfigured dimension as not applicable, not as uncertain', () => {
    const calendarOnly = inputs({
      procedure: procedure(everyYear, null),
      meterId: null,
      services: [service('a', '2026-01-10', null, { reading: null })]
    })
    expect(evaluate(calendarOnly, null)).toMatchObject({
      dateStatus: 'upcoming',
      usageStatus: 'notApplicable',
      status: 'upcoming',
      stale: false
    })
    expect(
      evaluate(inputs({ procedure: hourly(100), services: [service('a', null, h(900))] }), meter(h(950)))
    ).toMatchObject({ dateStatus: 'notApplicable', usageStatus: 'upcoming', status: 'upcoming' })
  })

  it('is undated for work with no due points and no rule', () => {
    expect(evaluateDue(null, null, null, TODAY)).toMatchObject({
      dateStatus: 'notApplicable',
      usageStatus: 'notApplicable',
      status: 'undated'
    })
  })
})

describe('independent engines (D12, D17, D33)', () => {
  it.each([
    [100, 1020, 1060],
    [250, 1170, 1210],
    [200, 1120, 1160]
  ])('serviced at 920 and 960 h on a %i h interval are due at %i and %i h', (interval, port, starboard) => {
    const due = (at: number) =>
      schedule({ procedure: hourly(interval), services: [service('a', '2026-01-10', h(at))] }).due.usage
    expect([due(920), due(960)]).toEqual([h(port), h(starboard)])
  })

  it('advances to 1,120 h after completion at 1,020 h', () => {
    const services = [service('a', '2026-01-10', h(920)), service('b', '2026-05-10', h(1020))]
    expect(schedule({ procedure: hourly(100), services }).due.usage).toBe(h(1120))
  })
})

describe('history entered out of order (D22, D42)', () => {
  const generator = [
    service('g3', '2023-04-01', h(320)),
    service('g7', '2026-02-01', h(720)),
    service('g1', '2021-03-01', h(100)),
    service('g5', '2024-11-01', h(510)),
    service('g2', '2022-03-01', h(215)),
    service('g6', '2025-06-01', h(618)),
    service('g4', '2024-02-01', h(415))
  ]
  const input = inputs({ procedure: hourly(100), services: generator })

  it('uses the latest of seven oil changes, leaving 15 h at 805 h', () => {
    expect(computeSchedule(input)).toMatchObject({ usageServiceId: 'g7', due: { usage: h(820) } })
    expect(evaluate(input, meter(h(805)))).toMatchObject({ status: 'upcoming', remainingUsage: h(15) })
  })

  it('keeps the 820 h threshold at 820 h and at 835 h', () => {
    expect(evaluate(input, meter(h(820)))).toMatchObject({ status: 'due', remainingUsage: 0 })
    expect(evaluate(input, meter(h(835)))).toMatchObject({ status: 'overdue', remainingUsage: h(-15) })
  })

  it('advances to 935 h after completion at 835 h, wherever it sits in the list', () => {
    const services = [service('g8', '2026-05-01', h(835)), ...generator]
    expect(schedule({ procedure: hourly(100), services }).due.usage).toBe(h(935))
  })

  it('uses the latest service date for the calendar, regardless of entry order', () => {
    expect(schedule({ procedure: combined, services: generator })).toMatchObject({
      calendarServiceId: 'g7',
      due: { date: '2027-02-01' }
    })
  })

  it('takes usage from the latest dated service even if an older one has a higher reading', () => {
    const services = [service('new', '2026-03-01', h(500)), service('old', '2025-03-01', h(700))]
    expect(schedule({ procedure: hourly(100), services })).toMatchObject({
      usageServiceId: 'new',
      due: { usage: h(600) }
    })
  })

  it('forecasts 1,075 h from a late invoice for service at 975 h (D25)', () => {
    const services = [service('a', '2026-01-10', h(900)), service('late', '2026-05-10', h(975))]
    expect(schedule({ procedure: hourly(100), services }).due.usage).toBe(h(1075))
  })

  it('restores the 1,000 h threshold when a mistaken completion is undone (D27)', () => {
    const previous = service('a', '2026-01-10', h(900))
    const mistaken = service('b', '2026-05-10', h(1000))
    expect(schedule({ procedure: hourly(100), services: [previous, mistaken] }).due.usage).toBe(h(1100))
    expect(schedule({ procedure: hourly(100), services: [previous] }).due.usage).toBe(h(1000))
  })
})

describe('service date quality (D42)', () => {
  const inspection = procedure(everyYear, null)
  const calendarOnly = (...services: CreditedService[]) =>
    schedule({ procedure: inspection, meterId: null, services })

  it('infers no deadline from an undated service', () => {
    const result = calendarOnly(service('a', null, null))
    expect(result.due.date).toBeNull()
    expect(result.reasons).toEqual(['missingCalendarBaseline'])
  })

  it('forecasts an estimated deadline from an estimated date', () => {
    expect(calendarOnly(service('a', '2026-05-10', null, { dateQuality: 'estimated' })).due).toMatchObject({
      date: '2027-05-10',
      dateQuality: 'estimated'
    })
  })

  it('moves the deadline and drops the estimate label when the date is corrected', () => {
    expect(calendarOnly(service('a', '2026-05-12', null))).toMatchObject({
      calendarServiceId: 'a',
      due: { date: '2027-05-12', dateQuality: 'actual' }
    })
  })

  it('selects a later estimated date over an earlier actual one', () => {
    const result = calendarOnly(
      service('new', '2026-03-01', null, { dateQuality: 'estimated' }),
      service('old', '2025-03-01', null)
    )
    expect(result).toMatchObject({
      calendarServiceId: 'new',
      due: { date: '2027-03-01', dateQuality: 'estimated' }
    })
  })

  it('does not let an undated service displace a dated baseline', () => {
    const services = [service('dated', '2026-01-10', h(900)), service('undated', null, null)]
    expect(schedule({ procedure: combined, services }).due).toMatchObject({ date: '2027-01-10', usage: h(1000) })
  })

  it('forecasts usage, but no date, from an undated service at 920 h (D12, D15, D36)', () => {
    const result = schedule({ procedure: combined, services: [service('a', null, h(920))] })
    expect(result).toMatchObject({ usageServiceId: 'a', due: { date: null, usage: h(1020) } })
    expect(result.reasons).toEqual(['missingCalendarBaseline'])
  })

  it('keeps an owner-supplied starting date when the only service is undated', () => {
    const result = schedule({
      procedure: inspection,
      meterId: null,
      initial: baseline({ date: '2026-02-01', dateQuality: 'actual' }),
      services: [service('a', null, null)]
    })
    expect(result.due.date).toBe('2027-02-01')
  })
})

describe('placing undated services by reading (D36, D42)', () => {
  const usage = (...services: CreditedService[]) => schedule({ procedure: hourly(100), services })

  it('uses an undated service whose reading is above the latest dated one', () => {
    expect(usage(service('dated', '2026-01-10', h(900)), service('undated', null, h(950)))).toMatchObject({
      usageServiceId: 'undated',
      due: { usage: h(1050) }
    })
  })

  it('ignores an undated service whose reading is below the latest dated one', () => {
    expect(usage(service('dated', '2026-01-10', h(900)), service('undated', null, h(850)))).toMatchObject({
      usageServiceId: 'dated',
      due: { usage: h(1000) }
    })
  })

  it('uses the highest of several undated readings', () => {
    expect(usage(service('b', null, h(950)), service('a', null, h(720))).due.usage).toBe(h(1050))
  })

  it('leaves usage unresolved when the latest dated service has no reading to compare', () => {
    const result = usage(service('dated', '2026-01-10', null), service('undated', null, h(950)))
    expect(result.due.usage).toBeNull()
    expect(result.reasons).toEqual(['ambiguousServiceOrder'])
  })
})

describe('missing readings and estimates (D15)', () => {
  const backfilled = (at: ServiceReading) =>
    schedule({ procedure: combined, services: [service('a', '2026-10-15', null, { reading: at })] })

  it('keeps the calendar forecast and leaves usage unknown without a reading', () => {
    const result = backfilled(reading(null))
    expect(result.due).toMatchObject({
      date: '2027-10-15',
      dateQuality: 'actual',
      usage: null,
      usageQuality: 'unknown'
    })
    expect(result.reasons).toEqual(['latestServiceHasNoReading'])
  })

  it('forecasts an estimated 1,020 h from an estimate of 920 h', () => {
    expect(backfilled(reading(h(920), { quality: 'estimated' })).due).toMatchObject({
      usage: h(1020),
      usageQuality: 'estimated'
    })
  })

  it('does not label the calendar deadline as estimated because the reading is', () => {
    expect(backfilled(reading(h(920), { quality: 'estimated' })).due.dateQuality).toBe('actual')
  })

  it('does not label the usage threshold as estimated because the date is', () => {
    const services = [service('a', '2026-10-15', h(920), { dateQuality: 'estimated' })]
    expect(schedule({ procedure: combined, services }).due).toMatchObject({
      dateQuality: 'estimated',
      usageQuality: 'actual'
    })
  })

  it('forecasts 1,025 h without the estimate label after correction to an actual 925 h (D26)', () => {
    expect(backfilled(reading(h(925)))).toMatchObject({
      usageServiceId: 'a',
      due: { usage: h(1025), usageQuality: 'actual' }
    })
  })

  it('does not fall back to an older reading when the latest service has none', () => {
    const services = [service('old', '2026-01-10', h(900)), service('new', '2026-05-10', null)]
    const result = schedule({ procedure: combined, services })
    expect(result.due).toMatchObject({ date: '2027-05-10', usage: null })
    expect(result.reasons).toEqual(['latestServiceHasNoReading'])
  })

  it('does not use a reading taken on a different meter (D17)', () => {
    const services = [service('a', '2026-05-10', null, { reading: reading(h(920), { meterId: 'generator-hours' }) })]
    const result = schedule({ procedure: combined, services })
    expect(result.due).toMatchObject({ date: '2027-05-10', meterId: METER, usage: null })
    expect(result.usageServiceId).toBeNull()
  })

  it('does not fall back to an older reading when the latest one is on a different meter (D17)', () => {
    const services = [
      service('old', '2026-01-10', h(900)),
      service('new', '2026-05-10', null, { reading: reading(h(40), { meterId: 'generator-hours' }) })
    ]
    expect(schedule({ procedure: hourly(100), services }).due.usage).toBeNull()
  })

  it('reports usage as unknown at any current reading when the service reading is unknown', () => {
    const input = inputs({ procedure: hourly(100), services: [service('a', '2026-05-10', null)] })
    expect(evaluate(input, meter(h(5000)))).toMatchObject({
      usageStatus: 'unknown',
      status: 'uncertain',
      remainingUsage: null,
      physicalDue: null
    })
  })
})

describe('generation from an estimated reading (D16)', () => {
  const estimated = inputs({
    procedure: hourly(100),
    services: [service('a', '2026-01-10', null, { reading: reading(h(920), { quality: 'estimated' }) })]
  })

  it('creates nothing at 1,019 h', () => {
    expect(wouldCreate(estimated, meter(h(1019)))).toBe(false)
  })
  it('creates work at 1,020 h exactly as an actual threshold would', () => {
    expect(wouldCreate(estimated, meter(h(1020)))).toBe(true)
  })
  it('is 5 h past the same threshold at 1,025 h', () => {
    expect(evaluate(estimated, meter(h(1025)))).toMatchObject({ status: 'overdue', remainingUsage: h(-5) })
  })
})

describe('initial baseline (D14)', () => {
  const generator = hourly(100)

  it('reports missing history and creates nothing while unresolved', () => {
    const input = inputs({ procedure: generator })
    expect(computeSchedule(input)).toMatchObject({ due: { usage: null }, reasons: ['missingUsageBaseline'] })
    expect(wouldCreate(input, meter(h(1500)))).toBe(false)
  })

  it('reports both intervals of an unresolved combined rule', () => {
    expect(schedule({ procedure: combined }).reasons.toSorted()).toEqual([
      'missingCalendarBaseline',
      'missingUsageBaseline'
    ])
  })

  it('makes a due-now definition due from the decision, without missing-history reasons', () => {
    const input = inputs({ procedure: combined, initial: dueNow })
    expect(computeSchedule(input)).toMatchObject({
      due: { date: null, usage: null, dueNowAt: DECIDED },
      calendarServiceId: null,
      usageServiceId: null,
      reasons: []
    })
    expect(evaluate(input, meter(h(1500))).status).toBe('due')
    expect(wouldCreate(input, meter(h(1500)))).toBe(true)
  })

  it('does not need a working meter to make a due-now definition due', () => {
    const input = inputs({ procedure: generator, initial: dueNow })
    expect(wouldCreate(input, null)).toBe(true)
    expect(wouldCreate(input, meter(null))).toBe(true)
    expect(wouldCreate({ ...input, meterId: null }, null)).toBe(true)
  })

  it('replaces the due-now decision with the thresholds of the first service', () => {
    const services = [service('a', '2026-06-03', h(1502))]
    expect(schedule({ procedure: combined, initial: dueNow, services }).due).toMatchObject({
      dueNowAt: null,
      date: '2027-06-03',
      usage: h(1602)
    })
  })

  it('forecasts 1,600 h from an explicit 1,500 h baseline without crediting a service', () => {
    expect(schedule({ procedure: generator, initial: usageBaseline(h(1500)) })).toMatchObject({
      due: { usage: h(1600), usageQuality: 'actual' },
      usageServiceId: null,
      reasons: []
    })
  })

  it('accepts a starting reading of zero', () => {
    expect(schedule({ procedure: generator, initial: usageBaseline(0) }).due.usage).toBe(h(100))
  })

  it('forecasts both intervals from an explicit date and reading', () => {
    const initial = { ...usageBaseline(h(1500)), date: '2026-02-01', dateQuality: 'actual' as const }
    expect(schedule({ procedure: combined, initial }).due).toMatchObject({ date: '2027-02-01', usage: h(1600) })
  })

  it('reports only the interval an explicit baseline leaves out', () => {
    const result = schedule({ procedure: combined, initial: baseline({ date: '2026-02-01', dateQuality: 'actual' }) })
    expect(result.due).toMatchObject({ date: '2027-02-01', usage: null })
    expect(result.reasons).toEqual(['missingUsageBaseline'])
  })

  it('carries the quality of each starting value independently', () => {
    const initial = { ...usageBaseline(h(1500), 'estimated'), date: '2026-02-01', dateQuality: 'actual' as const }
    expect(schedule({ procedure: combined, initial }).due).toMatchObject({
      dateQuality: 'actual',
      usageQuality: 'estimated'
    })
  })

  it('does not use a starting reading from a different meter', () => {
    const initial = { ...usageBaseline(h(1500)), meterId: 'starboard-hours' }
    expect(schedule({ procedure: generator, initial })).toMatchObject({
      due: { usage: null },
      reasons: ['missingUsageBaseline']
    })
  })

  it('follows actual service once there is one', () => {
    const services = [service('a', '2026-09-01', h(1580))]
    expect(schedule({ procedure: generator, initial: usageBaseline(h(1500)), services }).due.usage).toBe(h(1680))
  })

  it('forecasts 1,070 h from a 920 h baseline carried to a 150 h recommendation (D80)', () => {
    expect(schedule({ procedure: hourly(150), initial: usageBaseline(h(920)) }).due.usage).toBe(h(1070))
  })
})

describe('skipping one occurrence (D11)', () => {
  const oil = inputs({ procedure: hourly(100), services: [service('a', '2026-01-10', h(900))] })

  it('moves from the 1,000 h due point, not from the 1,010 h reading', () => {
    expect(skipAt(oil, meter(h(1010)))!.after.usage).toBe(h(1100))
  })

  it('keeps the skipped threshold on reevaluation, without changing the last service', () => {
    expect(computeSchedule(skipAt(oil, meter(h(1010)))!.next)).toMatchObject({
      usageServiceId: 'a',
      due: { usage: h(1100) }
    })
  })

  it('leaves the inputs of the skip unchanged', () => {
    const before = structuredClone(oil)
    skipAt(oil, meter(h(1010)))
    expect(oil).toEqual(before)
  })

  it('cannot consume a threshold that has not been reached', () => {
    expect(skipAt(oil, meter(h(999)))).toBeNull()
  })

  it('cannot consume a threshold whose status is unknown', () => {
    expect(skipAt(oil, meter(null))).toBeNull()
  })

  it('moves a single calendar interval from the due date, not from the day of the skip', () => {
    const inspection = inputs({
      procedure: procedure(everyYear, null),
      meterId: null,
      services: [service('a', '2025-01-10', null)]
    })
    const { after, next } = skipAt(inspection, null, on('2026-03-20'))!
    expect(after.date).toBe('2027-01-10')
    expect(computeSchedule(next).due.date).toBe('2027-01-10')
  })

  it('advances one interval per skip while still overdue', () => {
    const at = meter(h(1210))
    const first = skipAt(oil, at)!
    const second = skipAt(first.next, at)!
    const third = skipAt(second.next, at)!
    expect([first.after.usage, second.after.usage, third.after.usage]).toEqual([h(1100), h(1200), h(1300)])
    expect(evaluate(first.next, at).status).toBe('overdue')
    expect(evaluate(second.next, at).status).toBe('overdue')
    expect(evaluate(third.next, at)).toMatchObject({ status: 'upcoming', remainingUsage: h(90) })
    expect(skipAt(third.next, at)).toBeNull()
  })

  it('advances from an explicit starting baseline too (D14)', () => {
    const input = inputs({ procedure: hourly(100), initial: usageBaseline(h(1500)) })
    expect(computeSchedule(skipAt(input, meter(h(1600)))!.next).due.usage).toBe(h(1700))
  })

  it('keeps the estimate label on a threshold advanced by a skip (D15)', () => {
    const input = inputs({
      procedure: hourly(100),
      services: [service('a', '2026-01-10', null, { reading: reading(h(900), { quality: 'estimated' }) })]
    })
    expect(computeSchedule(skipAt(input, meter(h(1000)))!.next).due).toMatchObject({
      usage: h(1100),
      usageQuality: 'estimated'
    })
  })
})

describe('skipping a combined occurrence (D13)', () => {
  const input = inputs({ procedure: combined, services: [service('a', '2025-12-01', h(900))] })

  it('starts due at 1,000 h or 2026-12-01', () => {
    expect(computeSchedule(input).due).toMatchObject({ date: '2026-12-01', usage: h(1000) })
  })

  it('advances only usage at 1,000 h in October', () => {
    const { after, next } = skipAt(input, meter(h(1000)), on('2026-10-15'))!
    expect(after).toMatchObject({ date: '2026-12-01', usage: h(1100) })
    expect(computeSchedule(next).due).toEqual(after)
  })

  it('advances only the date at 950 h on December 1', () => {
    const { after, next } = skipAt(input, meter(h(950)), on('2026-12-01'))!
    expect(after).toMatchObject({ date: '2027-12-01', usage: h(1000) })
    expect(computeSchedule(next).due).toEqual(after)
  })

  it('advances each once at 1,210 h on December 1 and is still due', () => {
    const { after, next } = skipAt(input, meter(h(1210)), on('2026-12-01'))!
    expect(after).toMatchObject({ date: '2027-12-01', usage: h(1100) })
    expect(isDue(evaluate(next, meter(h(1210)), on('2026-12-01')))).toBe(true)
  })

  it('preserves the usage threshold when its status is unknown', () => {
    expect(skipAt(input, meter(null), on('2026-12-01'))!.after).toMatchObject({ date: '2027-12-01', usage: h(1000) })
  })

  it('preserves a usage threshold above a stale reading', () => {
    const stale = meter(h(950), { observedAt: '2026-11-01T00:00:00Z', maxAgeSeconds: 7 * 86_400 })
    expect(skipAt(input, stale, on('2026-12-01'))!.after).toMatchObject({ date: '2027-12-01', usage: h(1000) })
  })

  it('keeps an earlier usage skip when the date is skipped later', () => {
    const first = skipAt(input, meter(h(1000)), on('2026-10-15'))!
    const second = skipAt(first.next, meter(h(1050)), on('2026-12-01'))!
    expect(computeSchedule(second.next).due).toMatchObject({ date: '2027-12-01', usage: h(1100) })
  })

  it('cannot skip when neither threshold is reached', () => {
    expect(skipAt(input, meter(h(950)), on('2026-10-15'))).toBeNull()
  })

  it('advances usage without moving a fixed date that is still ahead', () => {
    const mixed = inputs({
      procedure: procedure(fixedAnnual('2026-12-01'), h(100)),
      services: [service('a', '2026-01-10', h(900))]
    })
    const { next } = skipAt(mixed, meter(h(1000)), on('2026-10-15'))!
    expect(computeSchedule(next).due).toMatchObject({ date: '2026-12-01', usage: h(1100) })
  })
})

describe('evidence after a skip (D11, D12, D13, D15)', () => {
  const input = inputs({ procedure: combined, services: [service('a', '2025-12-01', h(900))] })
  const skipped = skipAt(input, meter(h(1000)), on('2026-12-01'))!.next
  const withServices = (...services: CreditedService[]) => computeSchedule({ ...skipped, services }).due

  it('holds both skipped points before any new evidence', () => {
    expect(computeSchedule(skipped).due).toMatchObject({ date: '2027-12-01', usage: h(1100) })
  })

  it('replaces both skipped points with a later service', () => {
    expect(withServices(...skipped.services, service('b', '2027-02-01', h(1030)))).toMatchObject({
      date: '2028-02-01',
      usage: h(1130)
    })
  })

  it('replaces a skipped point even when the new one is earlier', () => {
    expect(withServices(...skipped.services, service('b', '2026-03-01', h(950)))).toMatchObject({
      date: '2027-03-01',
      usage: h(1050)
    })
  })

  it('does not keep a skipped usage threshold past a later service without a reading', () => {
    expect(withServices(...skipped.services, service('b', '2027-02-01', null))).toMatchObject({
      date: '2028-02-01',
      usage: null
    })
  })

  it('keeps the skipped points when older history is added', () => {
    expect(withServices(service('older', '2024-11-01', h(780)), ...skipped.services)).toMatchObject({
      date: '2027-12-01',
      usage: h(1100)
    })
  })

  it('recalculates from a corrected reading on the same service (D26)', () => {
    expect(withServices(service('a', '2025-12-01', h(925)))).toMatchObject({ date: '2027-12-01', usage: h(1025) })
  })

  it('drops the estimate label from a skipped usage threshold once its reading is confirmed as actual', () => {
    const estimated = inputs({
      procedure: hourly(100),
      services: [service('a', '2026-01-10', null, { reading: reading(h(900), { quality: 'estimated' }) })]
    })
    const { next } = skipAt(estimated, meter(h(1000)))!
    const corrected = { ...next, services: [service('a', '2026-01-10', h(900))] }
    expect(computeSchedule(corrected).due.usageQuality).toBe('actual')
  })

  it('drops the estimate label from a skipped date once its service date is confirmed as actual (D42)', () => {
    const estimated = inputs({
      procedure: procedure(everyYear, null),
      meterId: null,
      services: [service('a', '2025-06-01', null, { dateQuality: 'estimated' })]
    })
    const { next } = skipAt(estimated, null, on('2026-06-01'))!
    const corrected = { ...next, services: [service('a', '2025-06-01', null)] }
    expect(computeSchedule(corrected).due.dateQuality).toBe('actual')
  })
})

describe('skipping a due-now decision (D11, D14)', () => {
  it('consumes the decision and forecasts one calendar interval from it', () => {
    const input = inputs({ procedure: procedure(everyYear, null), meterId: null, initial: dueNow })
    const { after, next } = skipAt(input, null)!
    expect(after).toMatchObject({ dueNowAt: null, date: '2027-06-01' })
    expect(computeSchedule(next).due).toMatchObject({ dueNowAt: null, date: '2027-06-01' })
    expect(wouldCreate(next, null)).toBe(false)
  })

  it('does not regenerate a skipped usage-only occurrence', () => {
    const input = inputs({ procedure: hourly(100), initial: dueNow })
    const { next } = skipAt(input, meter(h(1500)))!
    expect(computeSchedule(next).due.dueNowAt).toBeNull()
    expect(wouldCreate(next, meter(h(1500)))).toBe(false)
  })

  it('honors a new due-now decision made after the skipped one', () => {
    const input = inputs({ procedure: hourly(100), initial: dueNow })
    const { next } = skipAt(input, meter(h(1500)))!
    const later = '2026-09-01T10:00:00Z'
    expect(computeSchedule({ ...next, initial: { ...dueNow, decidedAt: later } }).due.dueNowAt).toBe(later)
  })
})

describe('fixed dates (D37)', () => {
  const annualRule = procedure(fixedAnnual('2026-05-01'), null)
  const elapsedRule = procedure({ kind: 'elapsed', interval: 1, unit: 'year' }, null)
  const run = (proc: Procedure, services: CreditedService[] = [], skip: SkipState = NO_SKIP) =>
    schedule({ procedure: proc, meterId: null, services, skip })

  it('is due on the first date without any history (D14, D36)', () => {
    const input = inputs({ procedure: annualRule, meterId: null })
    expect(computeSchedule(input)).toMatchObject({
      due: { date: '2026-05-01', dateQuality: 'actual' },
      calendarServiceId: null,
      reasons: []
    })
    expect(wouldCreate(input, null, on('2026-04-30'))).toBe(false)
    expect(wouldCreate(input, null, on('2026-05-01'))).toBe(true)
  })

  it.each([
    ['early', '2026-04-20'],
    ['on the day', '2026-05-01'],
    ['late', '2026-05-12']
  ])('keeps May 1 next year after completing %s', (_name, serviceDate) => {
    expect(run(annualRule, [service('a', serviceDate, null, { fixedDate: '2026-05-01' })]).due.date).toBe('2027-05-01')
  })

  it.each([
    ['2026-04-20', '2027-04-20'],
    ['2026-05-12', '2027-05-12']
  ])('moves an elapsed one-year rule serviced %s to %s', (serviceDate, expected) => {
    expect(run(elapsedRule, [service('a', serviceDate, null)]).due.date).toBe(expected)
  })

  it('satisfies the selected monthly date when completed in the month before', () => {
    const services = [service('a', '2026-12-10', null, { fixedDate: '2027-01-01' })]
    expect(run(procedure(fixedMonthly('2027-01-01'), null), services).due.date).toBe('2027-02-01')
  })

  it('returns a January 31 rule to March 31 after a February completion', () => {
    const services = [
      service('a', '2027-01-31', null, { fixedDate: '2027-01-31' }),
      service('b', '2027-02-28', null, { fixedDate: '2027-02-28' })
    ]
    const rule = procedure(fixedMonthly('2027-01-31'), null)
    expect(run(rule, services.slice(0, 1)).due.date).toBe('2027-02-28')
    expect(run(rule, services).due.date).toBe('2027-03-31')
  })

  it('keeps the label actual when the service date is estimated', () => {
    const services = [service('a', '2026-05-12', null, { dateQuality: 'estimated', fixedDate: '2026-05-01' })]
    expect(run(annualRule, services).due).toMatchObject({ date: '2027-05-01', dateQuality: 'actual' })
  })

  it('does not infer an occurrence from an undated service (D42)', () => {
    expect(run(annualRule, [service('a', null, null)]).due.date).toBe('2026-05-01')
  })

  it('advances past the latest satisfied date regardless of entry order', () => {
    const services = [
      service('b', '2027-05-01', null, { fixedDate: '2027-05-01' }),
      service('a', '2026-05-01', null, { fixedDate: '2026-05-01' })
    ]
    expect(run(annualRule, services).due.date).toBe('2028-05-01')
  })

  it('resets only usage from the actual service in a combined rule (D12)', () => {
    const services = [service('a', '2026-04-20', h(960), { fixedDate: '2026-05-01' })]
    expect(schedule({ procedure: procedure(fixedAnnual('2026-05-01'), h(100)), services }).due).toMatchObject({
      date: '2027-05-01',
      usage: h(1060)
    })
  })
})

describe('missed fixed dates (D38)', () => {
  const firstOfMonth = procedure(fixedMonthly('2026-01-01'), null)
  const input = inputs({ procedure: firstOfMonth, meterId: null })
  const completed = { ...input, services: [service('a', '2026-04-10', null, { fixedDate: '2026-01-01' })] }

  it('keeps January 1 as the due date with three more missed by April 10', () => {
    expect(computeSchedule(input).due.date).toBe('2026-01-01')
    expect(evaluate(input, null, on('2026-04-10'))).toMatchObject({ status: 'overdue', missedCount: 3 })
  })

  it('has missed none on the due date', () => {
    expect(evaluate(input, null, on('2026-01-01'))).toMatchObject({ status: 'due', missedCount: 0 })
  })

  it('counts a date scheduled on the evaluation day', () => {
    expect(evaluate(input, null, on('2026-02-01')).missedCount).toBe(1)
  })

  it('forecasts May 1 after completion on April 10', () => {
    expect(computeSchedule(completed).due.date).toBe('2026-05-01')
    expect(evaluate(completed, null, on('2026-04-10'))).toMatchObject({ status: 'upcoming', missedCount: 0 })
  })

  it('has May 1 already due when that completion is entered May 12', () => {
    expect(wouldCreate(completed, null, on('2026-05-12'))).toBe(true)
    expect(evaluate(completed, null, on('2026-05-12'))).toMatchObject({ dateStatus: 'overdue', missedCount: 0 })
  })

  it('advances strictly past a completion made on a later scheduled date', () => {
    const services = [service('a', '2026-02-01', null, { fixedDate: '2026-01-01' })]
    expect(computeSchedule({ ...input, services }).due.date).toBe('2026-03-01')
  })

  it('skips one date at a time, not every missed date', () => {
    const now = on('2026-04-10')
    const first = skipAt(input, null, now)!
    const second = skipAt(first.next, null, now)!
    expect([first.after.date, second.after.date]).toEqual(['2026-02-01', '2026-03-01'])
    expect(computeSchedule(first.next).due.date).toBe('2026-02-01')
    expect(evaluate(first.next, null, now)).toMatchObject({ status: 'overdue', missedCount: 2 })
  })

  it('keeps the 31st after skipping a shortened month (D37)', () => {
    const monthEnd = inputs({ procedure: procedure(fixedMonthly('2027-01-31'), null), meterId: null })
    const january = skipAt(monthEnd, null, on('2027-01-31'))!
    const february = skipAt(january.next, null, on('2027-02-28'))!
    expect([january.after.date, february.after.date]).toEqual(['2027-02-28', '2027-03-31'])
  })

  it('advances past a completion that follows a skip', () => {
    const { next } = skipAt(input, null, on('2026-01-05'))!
    const services = [service('a', '2026-02-03', null, { fixedDate: '2026-02-01' })]
    expect(computeSchedule({ ...next, services }).due.date).toBe('2026-03-01')
  })

  it('counts no missed dates for elapsed rules', () => {
    const elapsed = inputs({
      procedure: procedure({ kind: 'elapsed', interval: 1, unit: 'month' }, null),
      meterId: null,
      services: [service('a', '2025-12-01', null)]
    })
    expect(evaluate(elapsed, null, on('2026-04-10'))).toMatchObject({ status: 'overdue', missedCount: 0 })
  })
})

describe('reading freshness (D21)', () => {
  const week = 7 * 86_400
  const NOW = on('2026-06-22')
  const old = (cumulative: number) =>
    meter(cumulative, { observedAt: '2026-06-01T12:00:00Z', maxAgeSeconds: week })
  const oil = inputs({ procedure: hourly(100), services: [service('a', '2026-01-10', h(900))] })

  it('shows 5 h remaining as of a 21-day-old reading at 995 h, as stale and uncertain', () => {
    expect(evaluate(oil, old(h(995)), NOW)).toMatchObject({
      usageStatus: 'stale',
      status: 'uncertain',
      stale: true,
      remainingUsage: h(5),
      observedAt: '2026-06-01T12:00:00Z'
    })
  })

  it('creates nothing from a stale reading below the threshold', () => {
    expect(wouldCreate(oil, old(h(995)), NOW)).toBe(false)
  })

  it('creates nothing from a stale reading inside the lead window (D23)', () => {
    const lead = { calendarLeadDays: 0, usageLead: h(20) }
    expect(wouldCreate(oil, old(h(995)), NOW, lead)).toBe(false)
    expect(wouldCreate(oil, meter(h(995)), NOW, lead)).toBe(true)
  })

  it('creates work from a stale reading at the threshold', () => {
    expect(evaluate(oil, old(h(1000)), NOW)).toMatchObject({ usageStatus: 'due', status: 'due', stale: true })
    expect(wouldCreate(oil, old(h(1000)), NOW)).toBe(true)
  })

  it('is overdue from a stale reading above the threshold', () => {
    expect(evaluate(oil, old(h(1010)), NOW)).toMatchObject({ usageStatus: 'overdue', stale: true })
  })

  it('lets a reached calendar deadline create work despite a stale reading', () => {
    const input = inputs({ procedure: combined, services: [service('a', '2025-06-22', h(900))] })
    expect(evaluate(input, old(h(995)), NOW)).toMatchObject({ dateStatus: 'due', usageStatus: 'stale', status: 'due' })
    expect(wouldCreate(input, old(h(995)), NOW)).toBe(true)
  })

  it('lets a calendar lead create work despite a stale reading (D23)', () => {
    const input = inputs({ procedure: combined, services: [service('a', '2025-07-01', h(900))] })
    expect(wouldCreate(input, old(h(995)), NOW, { calendarLeadDays: 9, usageLead: 0 })).toBe(true)
    expect(wouldCreate(input, old(h(995)), NOW, { calendarLeadDays: 8, usageLead: 0 })).toBe(false)
  })

  it('is fresh at exactly the age limit and stale one second later', () => {
    const at = (instant: string) =>
      evaluate(oil, old(h(995)), { instant, date: '2026-06-08' }).stale
    expect(at('2026-06-08T12:00:00Z')).toBe(false)
    expect(at('2026-06-08T12:00:01Z')).toBe(true)
  })

  it('never goes stale without an age limit', () => {
    const at = meter(h(995), { observedAt: '2020-01-01T00:00:00Z' })
    expect(evaluate(oil, at, NOW)).toMatchObject({ stale: false, status: 'upcoming' })
  })

  it('treats a missing reading as unknown, not stale', () => {
    expect(evaluate(oil, meter(null, { maxAgeSeconds: week }), NOW)).toMatchObject({
      usageStatus: 'unknown',
      status: 'uncertain',
      stale: false
    })
  })
})

describe('lead times (D23, D24)', () => {
  const lead = { calendarLeadDays: 0, usageLead: h(20) }
  const oil = inputs({ procedure: hourly(100), services: [service('a', '2026-01-10', h(900))] })

  it.each([
    [979, false],
    [980, true],
    [1000, true]
  ])('with a 20 h lead on 1,000 h, creation at %i h is %s', (at, expected) => {
    expect(wouldCreate(oil, meter(h(at)), TODAY, lead)).toBe(expected)
  })

  it('does not make work due early', () => {
    expect(evaluate(oil, meter(h(985)))).toMatchObject({ status: 'upcoming', remainingUsage: h(15) })
  })

  it('waits for the threshold itself without a lead', () => {
    expect(wouldCreate(oil, meter(h(1000) - 1))).toBe(false)
    expect(wouldCreate(oil, meter(h(1000)))).toBe(true)
  })

  it('is not yet due at 985 h or 990 h, and is due at 1,000 h', () => {
    expect([985, 990, 1000].map((at) => isDue(evaluate(oil, meter(h(at)))))).toEqual([false, false, true])
  })

  it('opens a calendar lead on the due date minus whole days', () => {
    const input = inputs({
      procedure: procedure(everyYear, null),
      meterId: null,
      services: [service('a', '2026-03-10', null)]
    })
    const twoWeeks = { calendarLeadDays: 14, usageLead: 0 }
    expect(wouldCreate(input, null, on('2027-02-23'), twoWeeks)).toBe(false)
    expect(wouldCreate(input, null, on('2027-02-24'), twoWeeks)).toBe(true)
  })

  it('evaluates each lead independently in a combined rule', () => {
    const input = inputs({ procedure: combined, services: [service('a', '2026-01-10', h(900))] })
    expect(wouldCreate(input, meter(h(985)), TODAY, { calendarLeadDays: 14, usageLead: h(20) })).toBe(true)
    expect(wouldCreate(input, meter(h(910)), on('2026-12-27'), { calendarLeadDays: 14, usageLead: h(20) })).toBe(true)
    expect(wouldCreate(input, meter(h(910)), TODAY, { calendarLeadDays: 14, usageLead: h(20) })).toBe(false)
  })

  it('opens a usage lead while the calendar baseline is missing', () => {
    const input = inputs({ procedure: combined, services: [service('a', null, h(900))] })
    expect(wouldCreate(input, meter(h(980)), TODAY, lead)).toBe(true)
  })
})

describe('service thresholds and offsets (D20, D67)', () => {
  const proc = hourly(100)
  // The meter view holds cumulative usage, which is the physical reading plus the offset.
  const at = (physical: number, offset: number) => meter(h(physical + offset), { offset: h(offset) })
  const threshold = (due: number, view: MeterView | null) => evaluateDue(usageDue(h(due)), proc, view, TODAY)

  it.each([
    { physical: 150, offset: 2450, due: 2700, physicalDue: 250, remaining: 100, status: 'upcoming' },
    { physical: 150, offset: 0, due: 250, physicalDue: 250, remaining: 100, status: 'upcoming' },
    { physical: 250, offset: 2450, due: 2700, physicalDue: 250, remaining: 0, status: 'due' },
    { physical: 255, offset: 2450, due: 2700, physicalDue: 250, remaining: -5, status: 'overdue' },
    { physical: 150, offset: 2440, due: 2700, physicalDue: 260, remaining: 110, status: 'upcoming' }
  ])(
    'at $physical h with a $offset h offset and $due h due, shows $physicalDue h and $remaining h remaining',
    ({ physical, offset, due, physicalDue, remaining, status }) => {
      expect(threshold(due, at(physical, offset))).toMatchObject({
        physicalDue: h(physicalDue),
        remainingUsage: h(remaining),
        status
      })
    }
  )

  it('handles a negative offset, where the counter reads above cumulative usage', () => {
    // A used counter starting at 500 h replaced one at 100 h, so the offset is -400 h.
    expect(threshold(200, at(550, -400))).toMatchObject({ physicalDue: h(600), remainingUsage: h(50) })
  })

  it('shows no physical reading for a threshold before the current counter began', () => {
    expect(threshold(2400, at(5, 2450))).toMatchObject({
      physicalDue: null,
      remainingUsage: h(-55),
      status: 'overdue'
    })
  })

  it('shows a known threshold with remaining usage unknown when the reading is missing', () => {
    expect(threshold(2700, meter(null, { offset: h(2450) }))).toMatchObject({
      physicalDue: h(250),
      remainingUsage: null,
      usageStatus: 'unknown'
    })
  })

  it('generates at 50 h on a replacement counter after service at 2,400 h', () => {
    const input = inputs({ procedure: proc, services: [service('a', '2026-01-10', h(2400))] })
    expect(computeSchedule(input).due.usage).toBe(h(2500))
    expect(wouldCreate(input, at(49, 2450))).toBe(false)
    expect(wouldCreate(input, at(50, 2450))).toBe(true)
  })

  it('reaches 2,500 h at 60 h on a counter that started at 10 h', () => {
    expect(threshold(2500, at(60, 2440))).toMatchObject({ physicalDue: h(60), status: 'due', remainingUsage: 0 })
  })
})

describe('meter kinds (D18)', () => {
  it.each<{ kind: QuantityKind; unit: string; name: string | null; last: number; interval: number; step: number }>([
    { kind: 'runtime', unit: 's', name: null, last: h(900), interval: h(100), step: 1 },
    { kind: 'distance', unit: 'm', name: null, last: 1_852_000, interval: 926_000, step: 1 },
    { kind: 'cycles', unit: 'count', name: null, last: 4_000, interval: 500, step: 1 },
    { kind: 'volume', unit: 'm3', name: null, last: 12.5, interval: 2.5, step: 0.001 },
    { kind: 'custom', unit: 'kg', name: 'Ice made', last: 70, interval: 30, step: 0.01 }
  ])('generates $kind work at equality and not just below', ({ kind, unit, name, last, interval, step }) => {
    const input = inputs({
      procedure: {
        title: 'Service',
        description: null,
        calendar: null,
        usage: { quantity: { kind, unit, name }, interval }
      },
      services: [service('a', '2026-01-10', last, { reading: reading(last, { unit }) })]
    })
    const due = last + interval
    expect(computeSchedule(input).due.usage).toBe(due)
    expect(wouldCreate(input, meter(due - step))).toBe(false)
    expect(wouldCreate(input, meter(due))).toBe(true)
  })
})

describe('decimal readings (D12, D18)', () => {
  // In binary arithmetic 0.1 + 0.2 is slightly more than 0.3.
  const input = inputs({ procedure: procedure(null, 0.2), services: [service('a', '2026-01-10', 0.1)] })

  it('is due at 0.3 after service at 0.1 on a 0.2 interval', () => {
    expect(evaluate(input, meter(0.3))).toMatchObject({ status: 'due', remainingUsage: 0 })
  })

  it('is due, not overdue, when the reading itself is a decimal sum', () => {
    expect(evaluate(input, meter(0.1 + 0.2))).toMatchObject({ status: 'due', remainingUsage: 0 })
  })

  it('is still upcoming at 0.29', () => {
    expect(evaluate(input, meter(0.29)).status).toBe('upcoming')
    expect(evaluate(input, meter(0.29)).remainingUsage).toBeCloseTo(0.01, 9)
  })

  it('is overdue at 0.31', () => {
    expect(evaluate(input, meter(0.31)).status).toBe('overdue')
  })

  it('opens a 0.1 lead at 0.2', () => {
    const lead = { calendarLeadDays: 0, usageLead: 0.1 }
    expect(wouldCreate(input, meter(0.2), TODAY, lead)).toBe(true)
    expect(wouldCreate(input, meter(0.19), TODAY, lead)).toBe(false)
  })

  it('stays exact at the threshold through repeated skips', () => {
    let current = input
    for (let i = 0; i < 5; i++) current = skipAt(current, meter(5))!.next
    // 0.3 plus five intervals of 0.2.
    expect(computeSchedule(current).due.usage).toBeCloseTo(1.3, 12)
    expect(evaluate(current, meter(1.3))).toMatchObject({ status: 'due', remainingUsage: 0 })
  })

  it('reaches a threshold through a decimal offset', () => {
    expect(evaluate(input, meter(0.2 + 0.1, { offset: 0.1 }))).toMatchObject({ status: 'due', remainingUsage: 0 })
    expect(evaluate(input, meter(0.2 + 0.1, { offset: 0.1 })).physicalDue).toBeCloseTo(0.2, 12)
  })
})

describe('sameDue', () => {
  const due = points({ date: '2027-01-10', dateQuality: 'actual', meterId: METER, usage: h(1000), usageQuality: 'actual' })

  it('matches equal points and two missing ones', () => {
    expect([sameDue(due, { ...due }), sameDue(null, null)]).toEqual([true, true])
  })

  it.each<Partial<DuePoints>>([
    { date: '2027-01-11' },
    { dateQuality: 'estimated' },
    { meterId: 'other' },
    { usage: h(1001) },
    { usageQuality: 'estimated' },
    { dueNowAt: DECIDED }
  ])('sees a difference in %o', (change) => {
    expect(sameDue(due, { ...due, ...change })).toBe(false)
  })

  it('tells points from none', () => {
    expect([sameDue(due, null), sameDue(null, due)]).toEqual([false, false])
  })
})
