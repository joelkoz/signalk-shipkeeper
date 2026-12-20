// How an owner's decisions, skips and later evidence interact (D11, D14, D42).
import { describe, expect, it } from 'vitest'
import { type CreditedService, NO_DUE, NO_SKIP, type SkipState, UNRESOLVED, computeSchedule } from '../../src/domain/schedule.js'
import type { InitialBaseline, Procedure } from '../../src/domain/types.js'

const procedure: Procedure = {
  title: 'Oil',
  description: null,
  calendar: { kind: 'elapsed', interval: 1, unit: 'year' },
  usage: { quantity: { kind: 'runtime', unit: 's', name: null }, interval: 100 }
}
let next = 0
const service = (serviceDate: string | null, reading: number | null, more: Partial<CreditedService> = {}): CreditedService => ({
  taskId: `t${next++}`,
  serviceDate,
  dateQuality: serviceDate ? 'actual' : 'unknown',
  reading: {
    meterId: 'm', unit: 's', observationId: null, quality: reading === null ? 'unknown' : 'actual',
    physicalReading: reading, offset: reading === null ? null : 0, cumulativeReading: reading
  },
  fixedDate: null,
  ...more
})
const baseline: InitialBaseline = {
  choice: 'baseline', decidedAt: '2026-06-10T12:00:00Z', date: '2026-06-01', dateQuality: 'actual',
  meterId: 'm', cumulativeReading: 1500, usageQuality: 'actual'
}
const usageOnly: InitialBaseline = { ...baseline, date: null, dateQuality: 'unknown' }
const dueNow: InitialBaseline = { ...UNRESOLVED, choice: 'dueNow', decidedAt: '2026-06-10T12:00:00Z' }
const compute = (initial: InitialBaseline, services: CreditedService[], skip: SkipState = NO_SKIP) =>
  computeSchedule({ procedure, meterId: 'm', initial, services, skip })
const points = (s: ReturnType<typeof compute>) => [s.due.date, s.due.usage, s.due.dueNowAt]

describe('an explicit baseline', () => {
  it('survives older history entered afterwards', () => {
    for (const s of [service('2020-01-01', 300), service(null, 300), service('2020-01-01', null), service(null, null)]) {
      expect(points(compute(baseline, [s]))).toEqual(['2027-06-01', 1600, null])
    }
  })
  it('gives way to later service', () => {
    expect(points(compute(baseline, [service('2026-09-01', 1580)]))).toEqual(['2027-09-01', 1680, null])
    expect(points(compute(baseline, [service('2026-09-01', null)]))).toEqual(['2027-09-01', null, null])
  })
  it('without a date, is replaced by unmeasured service only after the decision', () => {
    expect(compute(usageOnly, [service('2026-06-09', null)]).due.usage).toBe(1600)
    expect(compute(usageOnly, [service('2026-06-11', null)]).due.usage).toBeNull()
    const sameDay = (recordedAt: string) => compute(usageOnly, [service('2026-06-10', null, { recordedAt })]).due.usage
    expect(sameDay('2026-06-10T09:00:00Z')).toBe(1600)
    expect(sameDay('2026-06-10T15:00:00Z')).toBeNull()
  })
})

describe('a due-now decision', () => {
  it('survives a service that establishes nothing', () => {
    expect(points(compute(dueNow, [service(null, null)]))).toEqual([null, null, dueNow.decidedAt])
  })
  it('ends once a service supplies a starting point', () => {
    expect(points(compute(dueNow, [service('2026-03-01', 1200)]))).toEqual(['2027-03-01', 1300, null])
  })
  it('ends when its own work is done, even undated, and leaves the next point unknown', () => {
    const done = service(null, null, { satisfied: { ...NO_DUE, dueNowAt: dueNow.decidedAt } })
    const result = compute(dueNow, [done])
    expect(points(result)).toEqual([null, null, null])
    expect(result.reasons).toContain('missingCalendarBaseline')
  })
})

describe('a skip', () => {
  const skip = (s: ReturnType<typeof compute>): SkipState => ({
    ...NO_SKIP,
    calendar: { date: '2028-01-01', basis: s.calendarBasis! },
    usage: { value: 1100, basis: s.usageBasis!, meterId: 'm' }
  })
  it('survives deleting a duplicate entry, in any order (D81)', () => {
    const [a, b] = [service('2026-01-01', 900), service('2026-01-01', 900)]
    for (const pair of [[a, b], [b, a]]) {
      const skipped = skip(compute(UNRESOLVED, pair))
      for (const left of [a, b]) expect(points(compute(UNRESOLVED, [left], skipped))).toEqual(['2028-01-01', 1100, null])
    }
  })
})

describe('work closed without a date or reading', () => {
  it('is not still due at the point it closed', () => {
    const older = service('2025-01-01', 900)
    const closed = service(null, null, { satisfied: { ...NO_DUE, date: '2026-01-01', usage: 1000 } })
    const result = compute(UNRESOLVED, [older, closed])
    expect(points(result)).toEqual([null, null, null])
    expect(result.reasons).toEqual(['ambiguousServiceOrder'])
  })
})
