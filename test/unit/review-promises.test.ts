// What a review says must be what confirming it does.
import { beforeEach, describe, expect, it } from 'vitest'
import { previewMeterReview } from '../../src/service/meter-preview.js'
import { type Services, createServices, hours, unitFor } from './harness.js'

let s: Services
beforeEach(() => {
  s = createServices()
})
const caller = { principal: 'writer' } as never
const NOW = '2027-01-15T17:00:00Z'

describe('D80: what a match carries over', () => {
  type Terms = { calendar?: object; usage?: object }
  const TERMS: Record<string, Terms> = {
    '100 h': { usage: { quantity: { kind: 'runtime' }, interval: hours(100) } },
    '150 h': { usage: { quantity: { kind: 'runtime' }, interval: hours(150) } },
    '12 months': { calendar: { kind: 'elapsed', interval: 12, unit: 'month' } },
    '100 h or 12 months': { calendar: { kind: 'elapsed', interval: 12, unit: 'month' }, usage: { quantity: { kind: 'runtime' }, interval: hours(100) } },
    'each 1 May': { calendar: { kind: 'fixedAnnual', firstDate: '2027-05-01' } },
    '500 miles': { usage: { quantity: { kind: 'distance' }, interval: 926000 } }
  }
  const setUp = (old: string, next: string, service: { date?: string; at?: number } | null) => {
    const { catalog, lifecycle, meters, schedules, tasks, id } = s
    const [system, location, a, b, unit, meter] = [id(), id(), id(), id(), id(), id()]
    catalog.systems.put(system, { name: 'Propulsion' })
    catalog.locations.put(location, { name: 'Engine room' })
    catalog.models.put(a, { manufacturer: 'Test', modelNumber: 'A' })
    catalog.models.put(b, { manufacturer: 'Test', modelNumber: 'B' })
    const [from, to] = [id(), id()]
    lifecycle.putTemplate(from, { modelId: a, procedure: { title: 'Service', ...TERMS[old] } as never })
    lifecycle.putTemplate(to, { modelId: b, procedure: { title: 'Service', ...TERMS[next] } as never })
    catalog.components.put(unit, { displayName: 'Engine', modelId: a, locationId: location, systemIds: [system] })
    meters.put(meter, { componentId: unitFor(s.db), displayName: 'Hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    const schedule = schedules.list({ componentId: unit })[0]!
    if (schedule.procedure.usage?.quantity.kind === 'runtime') schedules.put(schedule.id, { revision: schedule.revision, meterId: meter })
    if (service) {
      tasks.backfill(caller, {
        definitionId: schedule.id,
        completion: {
          ...(service.date ? { serviceDate: service.date, dateQuality: 'actual' } : { dateQuality: 'unknown' }),
          ...(service.at !== undefined ? { reading: { meterId: meter, quality: 'estimated', physicalReading: hours(service.at) } } : {})
        }
      } as never)
    }
    return { unit, a, b, from, to, schedule: schedule.id }
  }
  const change = (unit: string, modelId: string, match: { definitionId: string; templateId: string } | null) => {
    const review = s.lifecycle.reviewModelChange(unit, modelId)
    s.lifecycle.changeModel(unit, { expectedRevision: review.revision, modelId, matches: match ? [match] : [] })
    return review
  }
  const dueOf = (unit: string, templateId: string) => s.schedules.forecast(s.schedules.list({ componentId: unit }).find((d) => d.templateId === templateId)!.id).due

  const SERVICES = { dated: { date: '2026-11-02', at: 920 }, undated: { at: 920 }, 'without a reading': { date: '2026-11-02' }, none: null }
  const cases = Object.keys(TERMS).flatMap((old) => Object.keys(TERMS).flatMap((next) => (['matched', 'unmatched'] as const).map((how) => [old, next, how] as const)))
  it.each(cases)('from %s to %s, %s: the promised due point is the one that results', (old, next, how) => {
    for (const service of Object.values(SERVICES)) {
      if (service && 'at' in service && !old.includes(' h')) continue
      s = createServices()
      const c = setUp(old, next, service as never)
      const review = change(c.unit, c.b, how === 'matched' ? { definitionId: c.schedule, templateId: c.to } : null)
      const promised = how === 'matched' ? review.retiring[0]!.matches[0]! : review.incoming[0]!
      expect(dueOf(c.unit, c.to)).toEqual(promised.due)
      if (how === 'matched') {
        const { initial } = s.schedules.list({ componentId: c.unit }).find((d) => d.templateId === c.to)!.schedule
        const { date, cumulativeReading } = review.retiring[0]!.matches[0]!
        expect({ date, cumulativeReading }).toEqual({ date: initial.date, cumulativeReading: initial.cumulativeReading })
      }
    }
  })

  it('carries no undated reading to a calendar rule, and nothing to a fixed date', () => {
    const undated = setUp('100 h', '12 months', SERVICES.undated)
    expect(s.lifecycle.reviewModelChange(undated.unit, undated.b).retiring[0]!.matches).toMatchObject([{ date: null, cumulativeReading: null, due: { date: null, usage: null } }])
    s = createServices()
    const fixed = setUp('100 h', 'each 1 May', SERVICES.dated)
    expect(s.lifecycle.reviewModelChange(fixed.unit, fixed.b).retiring[0]!.matches).toMatchObject([{ date: null, cumulativeReading: null, due: { date: '2027-05-01' } }])
  })

  it.each([true, false])('says when a schedule that comes back is due (matched: %s)', (matched) => {
    const c = setUp('100 h', '150 h', SERVICES.dated)
    change(c.unit, c.b, { definitionId: c.schedule, templateId: c.to })
    const now = s.schedules.list({ componentId: c.unit }).find((d) => d.templateId === c.to)!
    const review = change(c.unit, c.a, matched ? { definitionId: now.id, templateId: c.from } : null)
    expect(review.incoming[0]).toMatchObject({ reactivates: c.schedule, due: { usage: hours(1020) } })
    expect(dueOf(c.unit, c.from)).toEqual(matched ? review.retiring[0]!.matches[0]!.due : review.incoming[0]!.due)
  })
})

describe('D20: what settling a meter does to the waiting readings', () => {
  const meter = (...readings: [hours: number, minute: number][]) => {
    const id = s.id()
    s.meters.put(id, { componentId: unitFor(s.db), displayName: 'Hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    for (const [h, m] of readings) {
      s.meters.observeManually(caller, id, { physicalReading: hours(h), observedAt: `2027-01-15T16:${String(m).padStart(2, '0')}:00Z` })
    }
    return id
  }
  const look = (id: string, input: object) =>
    previewMeterReview(s.core, s.meters, caller, id, { expectedRevision: s.meters.get(id).revision, ...input })
  const reset = (initial: number, minute: number) => ({
    reset: { kind: 'replacement' as const, effectiveAt: `2027-01-15T16:${String(minute).padStart(2, '0')}:00Z`, finalCumulative: hours(2450), initialPhysical: hours(initial) }
  })
  const outcomes = (p: ReturnType<typeof look>) => p.readings.map((r) => [r.physicalReading / 3600, r.outcome, r.cumulativeReading === null ? null : r.cumulativeReading / 3600])

  it.each([
    ['fits the new counter', 0, 20, [10, 'accepted', 2460]],
    ['is below its first number', 50, 20, [10, 'held', null]],
    ['was taken before the change', 0, 40, [10, 'dismissed', null]]
  ] as const)('a waiting reading that %s', (_, initial, minute, expected) => {
    const id = meter([2450, 10], [10, 30])
    const before = s.meters.observations(id)
    const promised = look(id, reset(initial, minute))
    expect(outcomes(promised)).toEqual([expected])
    // Nothing was saved, and the real operation does the same.
    expect(s.meters.observations(id)).toEqual(before)
    expect(s.meters.offsets(id)).toEqual([])
    s.meters.confirmReset(caller, id, { ...reset(initial, minute).reset, expectedRevision: s.meters.get(id).revision, reason: 'New' })
    expect(s.meters.get(id)).toMatchObject({ physicalReading: promised.physicalReading, cumulativeReading: promised.cumulativeReading, currentOffset: promised.currentOffset })
    expect(s.meters.observations(id).find((o) => o.physicalReading === hours(10))!.status).toBe(expected[1])
  })

  it('discarding the held readings accepts those that still fit', () => {
    const id = meter([2450, 10], [49, 20], [2460, 30])
    const promised = look(id, { discard: 'held' })
    expect(outcomes(promised)).toEqual([[49, 'dismissed', null], [2460, 'accepted', 2460]])
    expect(s.meters.get(id).reviewPending).toBe(true)
    s.meters.dismissReadings(id, s.meters.get(id).revision, 'held')
    expect(s.meters.get(id)).toMatchObject({ cumulativeReading: promised.cumulativeReading, reviewPending: false })
  })

  it('refuses what the real operation refuses, announces nothing and keeps later writes working', () => {
    const id = meter([2450, 10], [49, 20])
    s.changes.length = 0
    expect(() => look(id, {})).toThrow(/either a reset or a discard/)
    expect(() => look(id, { ...reset(0, 5) })).toThrow(/after the last accepted reading/)
    expect(() => look(id, { expectedRevision: 99, discard: 'held' })).toThrow()
    look(id, { discard: 'held' })
    expect(s.changes).toEqual([])
    s.at(NOW)
    s.meters.dismissReadings(id, s.meters.get(id).revision, 'held')
    expect(s.changes.some((c) => c.id === id)).toBe(true)
  })
})
