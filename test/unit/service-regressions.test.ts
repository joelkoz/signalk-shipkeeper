// Defects found in review that the acceptance scenarios did not reach.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Queries } from '../../src/service/queries.js'
import type { ProcedureInput } from '../../src/service/schedules.js'
import { type Services, createServices, hours, unitFor } from './harness.js'

const me = { principal: 'ann' }
const refusal = (code: string) => expect.objectContaining({ code })
const per = (h: number): ProcedureInput['usage'] => ({ quantity: { kind: 'runtime' }, interval: hours(h) })
const yearly: ProcedureInput['calendar'] = { kind: 'elapsed', interval: 12, unit: 'month' }
let s: Services
let q: Queries
let place: { locationId: string; systemIds: string[] }
beforeEach(() => {
  s = createServices()
  q = new Queries(s.core, s.catalog, s.meters, s.schedules, s.tasks)
  place = { locationId: s.id(), systemIds: [s.id()] }
  s.catalog.systems.put(place.systemIds[0]!, { name: 'Propulsion' })
  s.catalog.locations.put(place.locationId, { name: 'Engine Room' })
})
afterEach(() => {
  expect(s.errors).toEqual([])
  s.close()
})

const unit = (modelId: string | null = null) => {
  const id = s.id()
  s.catalog.components.put(id, { displayName: 'Engine', modelId, ...place })
  return id
}
const meter = () => {
  const id = s.id()
  s.meters.put(id, { componentId: unitFor(s.db), displayName: 'Hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  return id
}
const schedule = (terms: Omit<ProcedureInput, 'title'>, meterId: string | null = null, target = unit()) => {
  const id = s.id()
  s.schedules.put(id, { target: { kind: 'component', id: target }, meterId, ownProcedure: { title: 'Service', ...terms } })
  return id
}
const read = (id: string, h: number, observedAt: string) =>
  s.meters.observeManually(me, id, { physicalReading: hours(h), observedAt })
const past = (definitionId: string, serviceDate: string | null, reading?: { meterId: string; h: number | null }) => {
  const result = s.tasks.backfill(me, {
    definitionId,
    completion: {
      serviceDate, dateQuality: serviceDate ? 'actual' : 'unknown',
      ...(reading ? { reading: { meterId: reading.meterId, quality: reading.h === null ? 'unknown' : 'actual', physicalReading: reading.h === null ? null : hours(reading.h) } } : {})
    }
  })
  if (result.outcome !== 'recorded') throw new Error('Expected no conflict')
  return result.task.id!
}
const dueHours = (id: string) => {
  const { usage } = s.schedules.forecast(id).due
  return usage === null ? null : usage / 3600
}
const revisionOf = (id: string) => s.schedules.get(id).revision
const replaceCounter = (id: string, effectiveAt: string) =>
  s.meters.confirmReset(me, id, {
    expectedRevision: s.meters.get(id).revision, kind: 'replacement', effectiveAt, reason: 'New gauge',
    finalCumulative: hours(2450), initialPhysical: 0
  })

describe('meters', () => {
  it('cannot be removed while a deadline uses them, so the work list keeps working', () => {
    const m = meter()
    const task = s.id()
    s.tasks.put(task, { title: 'One-off', target: { kind: 'vessel' }, due: { meterId: m, usage: hours(10) } })
    expect(() => s.meters.remove(m, 1)).toThrow(refusal('inUse'))
    expect(q.work().total).toBe(1)
    expect(q.dashboard().outstanding).toBe(1)
  })

  it('withhold service credit from a held reading until the counter change is settled (D20, D65)', () => {
    const m = meter()
    const d = schedule({ usage: per(100) }, m)
    read(m, 2450, '2027-01-14T12:00:00Z')
    s.schedules.setBaseline(d, revisionOf(d), { choice: 'baseline', cumulativeReading: hours(2350) })
    const { task } = s.tasks.createNext(d)
    const done = s.tasks.complete(me, task.id!, task.revision, {
      serviceDate: '2027-01-15', dateQuality: 'actual', updateCurrentMeter: true,
      reading: { meterId: m, quality: 'actual', physicalReading: hours(5), observedAt: '2027-01-15T16:00:00Z' }
    })
    expect(done.observation).toMatchObject({ status: 'held' })
    expect(dueHours(d)).toBeNull()
    replaceCounter(m, '2027-01-15T10:00:00Z')
    expect(s.tasks.get(task.id!).completion!.reading!.cumulativeReading).toBe(hours(2455))
    expect(dueHours(d)).toBe(2555)
  })

  it('still accept the reading on screen after newer live samples arrive (D64)', () => {
    const m = s.id()
    s.meters.put(m, { componentId: unitFor(s.db), displayName: 'Live', quantity: { kind: 'runtime' }, sourceMode: 'signalk', path: 'propulsion.port.runTime' })
    const { observationId } = s.meters.observeSignalK(m, hours(920), '2027-01-15T16:00:00Z')!
    for (let i = 1; i <= 30; i++) s.meters.observeSignalK(m, hours(920) + i * 60, new Date(Date.parse('2027-01-15T16:00:00Z') + i * 60_000).toISOString())
    expect(s.meters.readingFromObservation(observationId, m).physicalReading).toBe(hours(920))
  })

  it('accept back a record whose live reading has moved on (D44)', () => {
    const m = meter()
    const record = s.meters.get(m)
    read(m, 5, '2027-01-15T12:00:00Z')
    expect(s.meters.put(m, { ...record, displayName: 'Port' } as never).revision).toBe(2)
  })

  it('refuse a reading observed on another day than the service', () => {
    const m = meter()
    expect(() =>
      s.meters.serviceReading({ meterId: m, quality: 'actual', physicalReading: 1, observedAt: '2027-01-15T16:00:00Z' }, '2026-01-01')
    ).toThrow(refusal('invalidInput'))
  })
})

describe('corrections and undo', () => {
  it('look up the counter again when a date moves across a replacement (D26, D66)', () => {
    const m = meter()
    const d = schedule({ usage: per(100) }, m)
    read(m, 2450, '2027-01-04T12:00:00Z')
    replaceCounter(m, '2027-01-05T12:00:00Z')
    const id = past(d, '2027-01-10', { meterId: m, h: 900 })
    expect(dueHours(d)).toBe(3450)
    s.tasks.correct(me, id, 1, { serviceDate: '2026-01-10' })
    expect(dueHours(d)).toBe(1000)
  })

  it('ask for a review when later service already covers an undone task (D25, D27)', () => {
    const m = meter()
    const d = schedule({ usage: per(100) }, m)
    past(d, '2026-01-01', { meterId: m, h: 900 })
    const { task } = s.tasks.createNext(d)
    s.tasks.complete(me, task.id!, task.revision, {
      serviceDate: '2026-06-01', dateQuality: 'actual', reading: { meterId: m, quality: 'actual', physicalReading: hours(1000) }
    })
    past(d, '2026-12-01', { meterId: m, h: 1080 })
    s.tasks.undo(task.id!, s.tasks.get(task.id!).revision)
    expect(s.schedules.get(d).schedule.conflict).toMatchObject({
      taskId: task.id, currentDue: { usage: hours(1000) }, proposedDue: { usage: hours(1180) }
    })
  })

  it('cancel a successor only as it was reviewed (D27)', () => {
    const d = schedule({ calendar: yearly })
    past(d, '2026-01-01')
    const { task } = s.tasks.createNext(d)
    s.tasks.complete(me, task.id!, task.revision, { serviceDate: '2027-01-01', dateQuality: 'actual' })
    const next = s.tasks.createNext(d).task
    s.tasks.put(next.id!, { revision: next.revision, notes: 'Parts ordered' })
    const undo = (successor: { taskId: string; revision: number }) => s.tasks.undo(task.id!, s.tasks.get(task.id!).revision, { successor })
    expect(() => undo({ taskId: next.id!, revision: next.revision })).toThrow(refusal('outstandingDuplicate'))
    undo({ taskId: next.id!, revision: next.revision + 1 })
    expect(s.tasks.get(task.id!).state).toBe('pending')
  })
})

describe('evidence under review (D25)', () => {
  it('settles exactly as it was shown, whatever changes in the meantime', () => {
    const m = meter()
    const d = schedule({ usage: per(100) }, m)
    past(d, '2026-01-01', { meterId: m, h: 900 })
    s.tasks.createNext(d)
    const result = s.tasks.backfill(me, {
      definitionId: d,
      completion: { serviceDate: '2026-12-01', dateQuality: 'actual', reading: { meterId: m, quality: 'actual', physicalReading: hours(975) } }
    })
    expect(result.outcome).toBe('reviewRequired')
    const shown = s.schedules.get(d).schedule.conflict!.proposedDue.usage
    s.meters.adjustOffset(me, m, { expectedRevision: 1, offset: hours(10), reason: 'Calibrated', effectiveAt: '2026-11-01T00:00:00Z' })
    const { task } = s.tasks.resolveConflict(d, revisionOf(d), {
      resolution: 'reschedule', taskRevision: s.schedules.outstanding(d)!.revision
    })
    expect(s.tasks.get(task.id!).due!.usage).toBe(shown)
  })
})

describe('model changes (D80)', () => {
  const model = (procedure: ProcedureInput) => {
    const id = s.id()
    const template = s.id()
    s.catalog.models.put(id, { manufacturer: 'Acme', modelNumber: id })
    s.lifecycle.putTemplate(template, { modelId: id, procedure })
    return { id, template }
  }
  const change = (component: string, to: { id: string; template: string }, match = true) => {
    const review = s.lifecycle.reviewModelChange(component, to.id)
    s.lifecycle.changeModel(component, {
      expectedRevision: review.revision, modelId: to.id,
      matches: match ? [{ definitionId: review.retiring[0]!.definitionId, templateId: to.template }] : []
    })
    return s.schedules.list({ componentId: component }).find((d) => d.templateId === to.template)!.id
  }
  const bind = (component: string, m: string) => {
    const [d] = s.schedules.list({ componentId: component })
    s.schedules.put(d!.id, { revision: d!.revision, meterId: m })
    return d!.id
  }

  it('carries the service date to terms that add a calendar interval', () => {
    const [a, b] = [model({ title: 'Oil', usage: per(100) }), model({ title: 'Oil', usage: per(150), calendar: yearly })]
    const [engine, m] = [unit(a.id), meter()]
    past(bind(engine, m), '2026-10-15', { meterId: m, h: 920 })
    expect(s.schedules.forecast(change(engine, b)).due).toMatchObject({ date: '2027-10-15', usage: hours(1070) })
  })

  it('does not fall back to an older reading when the latest service has none (D15)', () => {
    const [a, b] = [model({ title: 'Oil', usage: per(100) }), model({ title: 'Oil', usage: per(150) })]
    const [engine, m] = [unit(a.id), meter()]
    const d = bind(engine, m)
    s.schedules.setBaseline(d, revisionOf(d), { choice: 'baseline', cumulativeReading: hours(900) })
    s.at('2027-03-01T17:00:00Z')
    past(d, '2027-02-01', { meterId: m, h: null })
    expect(dueHours(d)).toBeNull()
    expect(dueHours(change(engine, b))).toBeNull()
  })

  it('keeps a schedule suspended when its model comes back', () => {
    const [a, b] = [model({ title: 'Oil', calendar: yearly }), model({ title: 'Oil', calendar: yearly })]
    const engine = unit(a.id)
    const [d] = s.schedules.list({ componentId: engine })
    s.tasks.suspend(d!.id, d!.revision)
    change(engine, b, false)
    expect(change(engine, a, false)).toBe(d!.id)
    expect(s.schedules.get(d!.id).status).toBe('suspended')
  })
})

describe('evaluation and summaries', () => {
  it('creates work as soon as a schedule becomes due by a decision or by its terms (D22, D36)', () => {
    s.enable()
    const d = schedule({ calendar: yearly })
    expect(s.schedules.outstanding(d)).toBeNull()
    s.schedules.setBaseline(d, 1, { choice: 'dueNow' })
    expect(s.schedules.outstanding(d)).not.toBeNull()
    expect(s.schedules.outstanding(schedule({ calendar: { kind: 'fixedAnnual', firstDate: '2027-01-01' } }))).not.toBeNull()
  })

  it('shows returned work that has come due while generation is off (D52)', () => {
    const d = schedule({ calendar: { kind: 'fixedAnnual', firstDate: '2027-02-01' } })
    const { task } = s.tasks.createNext(d)
    s.tasks.returnToForecast(task.id!, task.revision)
    s.at('2027-03-01T17:00:00Z')
    expect(q.dashboard().dueWithoutTask.total).toBe(1)
  })

  it('counts nothing for a suspended schedule, and drops its old due point after service', () => {
    const d = schedule({ calendar: yearly })
    past(d, '2025-01-01')
    const { task } = s.tasks.createNext(d)
    s.tasks.cancel(task.id!, task.revision, { action: 'suspend', reason: 'Laid up' })
    expect([q.dashboard().dueWithoutTask.total, q.dashboard().uncertain.total]).toEqual([0, 0])
    expect(s.schedules.forecast(d).due.date).toBe('2026-01-01')
    past(d, '2027-01-10')
    expect(s.schedules.forecast(d).due.date).toBe('2028-01-10')
  })

  it("uses the vessel's date for the day of a decision (D68)", () => {
    const auckland = createServices({ timeZone: 'Pacific/Auckland' })
    auckland.at('2027-01-15T12:00:00Z')
    const [system, location, engine, m, d] = [auckland.id(), auckland.id(), auckland.id(), auckland.id(), auckland.id()]
    auckland.catalog.systems.put(system, { name: 'A' })
    auckland.catalog.locations.put(location, { name: 'B' })
    auckland.catalog.components.put(engine, { displayName: 'C', locationId: location, systemIds: [system] })
    auckland.meters.put(m, { componentId: unitFor(auckland.db), displayName: 'M', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    auckland.schedules.put(d, { target: { kind: 'component', id: engine }, meterId: m, ownProcedure: { title: 'T', usage: per(100) } })
    // It is already January 16 aboard, so service on the 15th came before the decision.
    auckland.tasks.backfill(me, { definitionId: d, completion: { serviceDate: '2027-01-15', dateQuality: 'actual' } })
    auckland.schedules.setBaseline(d, auckland.schedules.get(d).revision, { choice: 'baseline', cumulativeReading: hours(900) })
    expect(auckland.schedules.forecast(d).due.usage).toBe(hours(1000))
    auckland.close()
  })

  it('marks inherited schedules as changed when their terms drop a meter', () => {
    const [model, template, m] = [s.id(), s.id(), meter()]
    s.catalog.models.put(model, { manufacturer: 'Acme', modelNumber: 'X' })
    s.lifecycle.putTemplate(template, { modelId: model, procedure: { title: 'Oil', usage: per(100), calendar: yearly } })
    const [d] = s.schedules.list({ componentId: unit(model) })
    s.schedules.put(d!.id, { revision: d!.revision, meterId: m })
    const before = s.schedules.get(d!.id)
    s.lifecycle.putTemplate(template, { revision: 1, procedure: { title: 'Oil', calendar: yearly } })
    expect(s.schedules.get(d!.id)).toMatchObject({ meterId: null, revision: before.revision + 1 })
  })
})

describe('settling readings held for review (D20, D26)', () => {
  const complete = (d: string, m: string, h: number, observedAt: string) => {
    const { task } = s.tasks.createNext(d)
    s.tasks.complete(me, task.id!, task.revision, {
      serviceDate: observedAt.slice(0, 10), dateQuality: 'actual', updateCurrentMeter: true,
      reading: { meterId: m, quality: 'actual', physicalReading: hours(h), observedAt }
    })
    return task.id!
  }
  const prepared = (terms: Omit<ProcedureInput, 'title'>) => {
    const m = meter()
    const d = schedule(terms, m)
    read(m, 2450, '2027-01-14T12:00:00Z')
    past(d, '2026-01-14', { meterId: m, h: 2350 })
    return { m, d }
  }

  it('asks about work that became outstanding while a reading waited', () => {
    const { m, d } = prepared({ usage: per(100), calendar: yearly })
    const done = complete(d, m, 5, '2027-01-15T16:00:00Z')
    const next = s.tasks.createNext(d).task
    s.changes.length = 0
    replaceCounter(m, '2027-01-15T10:00:00Z')
    expect(s.schedules.get(d).schedule.conflict).toMatchObject({ taskId: next.id, serviceTaskId: done, proposedDue: { usage: hours(2555) } })
    expect(s.changes.find((c) => c.id === done)?.value).toMatchObject({ completion: { reading: { cumulativeReading: hours(2455) } } })
    s.tasks.resolveConflict(d, revisionOf(d), { resolution: 'reschedule', taskRevision: s.tasks.get(next.id!).revision })
    expect(s.tasks.get(next.id!).due!.usage).toBe(hours(2555))
  })

  it('keeps a correct reading that was queued behind a typo', () => {
    const { m, d } = prepared({ usage: per(100) })
    read(m, 245, '2027-01-15T12:00:00Z')
    const id = complete(d, m, 2460, '2027-01-15T16:00:00Z')
    expect(s.schedules.forecast(d).reasons).toContain('serviceReadingUnderReview')
    s.meters.dismissReadings(m, s.meters.get(m).revision)
    expect(dueHours(d)).toBe(2560)
    expect(s.meters.get(m)).toMatchObject({ physicalReading: hours(2460), reviewPending: false })
    expect(s.tasks.get(id).completion!.reading!.cumulativeReading).toBe(hours(2460))
  })

  it('says when a service lost its reading, so it can be corrected', () => {
    const { m, d } = prepared({ usage: per(100) })
    const id = complete(d, m, 246, '2027-01-15T16:00:00Z')
    s.meters.dismissReadings(m, s.meters.get(m).revision)
    expect(s.schedules.forecast(d)).toMatchObject({ due: { usage: null }, reasons: expect.arrayContaining(['serviceReadingDismissed']) })
    s.tasks.correct(me, id, s.tasks.get(id).revision, { reading: { meterId: m, quality: 'actual', physicalReading: hours(2460) } })
    expect(dueHours(d)).toBe(2560)
  })

  it('can take back an accepted reading that was far too high', () => {
    const { m } = prepared({ usage: per(100) })
    read(m, 24510, '2027-01-15T10:00:00Z')
    read(m, 2452, '2027-01-15T12:00:00Z')
    expect(s.meters.get(m)).toMatchObject({ physicalReading: hours(24510), reviewPending: true })
    const { currentObservationId: wrong } = s.meters.get(m)
    expect(() => s.meters.dismissReadings(m, 1, 'lastAccepted')).toThrow(refusal('invalidInput'))
    expect(() => s.meters.dismissReadings(m, 1, 'lastAccepted', s.id())).toThrow(refusal('newerReading'))
    s.meters.dismissReadings(m, 1, 'lastAccepted', wrong!)
    expect(s.meters.get(m)).toMatchObject({ physicalReading: hours(2452), reviewPending: false })
  })

  it('adds offsets without floating point noise', () => {
    const m = s.id()
    s.meters.put(m, { componentId: unitFor(s.db), displayName: 'Fuel', quantity: { kind: 'custom', name: 'Fuel', unit: 'gal' }, sourceMode: 'manual' })
    const observe = (physicalReading: number, observedAt: string) => s.meters.observeManually(me, m, { physicalReading, observedAt })
    observe(0.3, '2027-01-14T12:00:00Z')
    const { observationId } = observe(0.1, '2027-01-15T12:00:00Z')
    const id = s.id()
    s.tasks.backfill(me, { id, title: 'T', target: { kind: 'vessel' }, completion: { dateQuality: 'unknown' } })
    s.core.write(() =>
      s.db.run(
        `UPDATE completions SET meter_id = ?, reading_quality = 'actual', reading_unit = 'gal', physical_reading = 0.1,
         offset_value = 0, cumulative_reading = 0.1, observation_id = ? WHERE task_id = ?`, m, observationId, id)
    )
    s.meters.confirmReset(me, m, {
      expectedRevision: 1, kind: 'reset', effectiveAt: '2027-01-15T10:00:00Z', reason: 'x', finalCumulative: 0.3, initialPhysical: 0.1
    })
    expect(s.tasks.get(id).completion!.reading!.cumulativeReading).toBe(0.3)
  })
})

describe('corrections that change nothing about timing', () => {
  const annual = { calendar: { kind: 'fixedAnnual' as const, firstDate: '2025-05-01' } }
  it('keep the fixed date the owner chose, dated or not', () => {
    for (const serviceDate of ['2026-04-20', null]) {
      const d = schedule(annual)
      const result = s.tasks.backfill(me, {
        definitionId: d, fixedDate: '2026-05-01', completion: { serviceDate, dateQuality: serviceDate ? 'actual' : 'unknown' }
      })
      expect(s.schedules.forecast(d).due.date).toBe('2027-05-01')
      const id = (result as { task: { id: string } }).task.id
      s.tasks.correct(me, id, 1, { notes: 'Filter was clogged' })
      expect(s.schedules.forecast(d).due.date).toBe('2027-05-01')
    }
  })

  it('leave inherited schedules alone when a recommendation is saved unchanged', () => {
    const [model, template] = [s.id(), s.id()]
    const procedure = { title: 'Oil', calendar: yearly }
    s.catalog.models.put(model, { manufacturer: 'Acme', modelNumber: 'X' })
    s.lifecycle.putTemplate(template, { modelId: model, procedure })
    const [d] = s.schedules.list({ componentId: unit(model) })
    s.lifecycle.putTemplate(template, { revision: 1, procedure })
    expect(s.schedules.get(d!.id).revision).toBe(d!.revision)
  })
})

describe('evidence that cites a reading', () => {
  it('protects the observation and the meter until it is settled (D25)', () => {
    const m = s.id()
    s.meters.put(m, { componentId: unitFor(s.db), displayName: 'Live', quantity: { kind: 'runtime' }, sourceMode: 'signalk', path: 'propulsion.port.runTime' })
    const d = schedule({ usage: per(100) }, m)
    past(d, '2026-01-01', { meterId: m, h: 900 })
    s.tasks.createNext(d)
    const start = Date.parse('2027-01-15T10:00:00Z')
    const live = (minutes: number) => s.meters.observeSignalK(m, hours(975) + minutes * 60, new Date(start + minutes * 60_000).toISOString())!
    const { observationId } = live(0)
    const result = s.tasks.backfill(me, { definitionId: d, completion: { serviceDate: '2027-01-15', dateQuality: 'actual', observationId } })
    expect(result.outcome).toBe('reviewRequired')
    for (const minutes of [30, 90, 180]) live(minutes)
    const { task } = s.tasks.resolveConflict(d, revisionOf(d), { resolution: 'reschedule', taskRevision: s.schedules.outstanding(d)!.revision })
    expect(s.tasks.get(task.id!).due!.usage).toBe(hours(1075))
  })

  it('keeps a meter that only waiting evidence refers to', () => {
    const m = meter()
    const d = schedule({ calendar: yearly })
    past(d, '2025-06-01')
    s.tasks.createNext(d)
    s.tasks.backfill(me, {
      definitionId: d,
      completion: { serviceDate: '2026-12-01', dateQuality: 'actual', reading: { meterId: m, quality: 'actual', physicalReading: hours(5) } }
    })
    expect(() => s.meters.remove(m, 1)).toThrow(refusal('inUse'))
  })
})

describe('the owner starting point', () => {
  it('may lie below a threshold that earlier service closed (D14)', () => {
    const m = meter()
    const d = schedule({ usage: per(100), calendar: yearly }, m)
    past(d, '2026-01-01', { meterId: m, h: 900 })
    const { task } = s.tasks.createNext(d)
    s.tasks.complete(me, task.id!, task.revision, { serviceDate: '2027-01-02', dateQuality: 'actual' })
    s.at('2027-01-16T17:00:00Z')
    s.schedules.setBaseline(d, revisionOf(d), { choice: 'baseline', cumulativeReading: hours(950) })
    expect(dueHours(d)).toBe(1050)
  })
})

describe('undo without later service (D27)', () => {
  const finish = (id: string, revision: number, serviceDate: string) =>
    s.tasks.complete(me, id, revision, { serviceDate, dateQuality: 'actual' })
  const undo = (id: string, successor?: string) =>
    s.tasks.undo(id, s.tasks.get(id).revision, successor ? { successor: { taskId: successor, revision: s.tasks.get(successor).revision } } : {})

  it('restores the task at its own due point after a later occurrence was skipped', () => {
    s.at('2027-06-02T17:00:00Z')
    const d = schedule({ calendar: { kind: 'fixedMonthly', firstDate: '2027-05-01' } })
    const { task } = s.tasks.createNext(d)
    finish(task.id!, task.revision, '2027-05-01')
    const next = s.tasks.createNext(d).task
    s.tasks.cancel(next.id!, next.revision, { action: 'skip', reason: 'Away' })
    undo(task.id!)
    expect(s.schedules.get(d).schedule.conflict).toBeNull()
    expect(s.tasks.get(task.id!)).toMatchObject({ state: 'pending', due: { date: '2027-05-01' } })
  })

  it('does not ask about a meter bound in the meantime', () => {
    const d = schedule({ usage: per(100), calendar: yearly })
    past(d, '2026-01-01')
    const { task } = s.tasks.createNext(d)
    finish(task.id!, task.revision, '2027-01-01')
    s.schedules.put(d, { revision: revisionOf(d), meterId: meter() })
    undo(task.id!)
    expect(s.schedules.get(d).schedule.conflict).toBeNull()
  })

  it('applies the due point it showed when the task kept its original terms (D34)', () => {
    const m = meter()
    const d = schedule({ usage: per(100) }, m)
    past(d, '2026-01-01', { meterId: m, h: 900 })
    const { task } = s.tasks.createNext(d)
    s.lifecycle.changeProcedure({ definitionId: d }, {
      expectedRevision: revisionOf(d), procedure: { title: 'Service', usage: per(150) },
      tasks: [{ taskId: task.id!, revision: task.revision, action: 'keep' }]
    })
    s.tasks.complete(me, task.id!, s.tasks.get(task.id!).revision, {
      serviceDate: '2026-06-01', dateQuality: 'actual', reading: { meterId: m, quality: 'actual', physicalReading: hours(1000) }
    })
    past(d, '2026-12-01', { meterId: m, h: 1080 })
    undo(task.id!)
    const shown = s.schedules.get(d).schedule.conflict!.proposedDue.usage
    expect(shown).toBe(hours(1180))
    s.tasks.resolveConflict(d, revisionOf(d), { resolution: 'reschedule', taskRevision: s.tasks.get(task.id!).revision })
    expect(s.tasks.get(task.id!).due!.usage).toBe(shown)
  })
})

it('does not recreate work completed with a date before the last service', () => {
  s.enable()
  const d = schedule({ calendar: { kind: 'elapsed', interval: 1, unit: 'month' } })
  past(d, '2026-11-10')
  const task = s.schedules.outstanding(d)!
  s.at('2027-01-15T18:00:00Z')
  s.tasks.complete(me, task.id, task.revision, { serviceDate: '2026-10-10', dateQuality: 'actual' })
  expect(s.schedules.outstanding(d)).toBeNull()
  expect(s.schedules.forecast(d).reasons).toContain('ambiguousServiceOrder')
})

it('announces an edit even when the evaluation it sets off fails', () => {
  const d = schedule({ calendar: yearly })
  const { evaluate } = s.schedules
  s.enable()
  s.changes.length = 0
  s.schedules.evaluate = () => s.core.write(() => {
    throw new Error('broken')
  })
  s.schedules.put(d, { revision: revisionOf(d), category: 'repair' })
  s.schedules.evaluate = evaluate
  expect(s.changes.map((c) => c.id)).toContain(d)
  expect(s.errors.splice(0)).toHaveLength(1)
})

it('does not call a vessel empty when its only schedule is suspended (D52)', () => {
  expect(q.dashboard().empty).toBe(true)
  const id = s.id()
  s.schedules.put(id, { target: { kind: 'vessel' }, ownProcedure: { title: 'T', calendar: yearly } })
  s.tasks.suspend(id, 1)
  expect(q.dashboard().empty).toBe(false)
})

it('turns the number on the counter into cumulative usage for a one-off deadline (D66, D67)', () => {
  const m = meter()
  read(m, 2450, '2027-01-14T12:00:00Z')
  replaceCounter(m, '2027-01-14T13:00:00Z')
  const id = s.id()
  const put = (due: object) => s.tasks.put(id, { title: 'One-off', target: { kind: 'vessel' }, due })
  expect(() => put({ meterId: m, usage: 1, physicalUsage: 1 })).toThrow(refusal('invalidInput'))
  put({ meterId: m, physicalUsage: hours(150) })
  expect(q.workItem(id)).toMatchObject({ task: { due: { usage: hours(2600) } }, evaluation: { physicalDue: hours(150) } })
})

describe('history from before the current setup (D17, D26, D43)', () => {
  it('keeps past service on an earlier meter without letting it set due points', () => {
    const [old, now] = [meter(), meter()]
    const d = schedule({ usage: per(100) }, now)
    past(d, '2020-05-01', { meterId: old, h: 4000 })
    expect(s.schedules.forecast(d)).toMatchObject({ due: { usage: null }, reasons: ['latestServiceHasNoReading', 'missingReading'] })
    past(d, '2026-05-01', { meterId: now, h: 900 })
    expect(dueHours(d)).toBe(1000)
    past(d, '2021-05-01', { meterId: old, h: 4100 })
    expect(dueHours(d)).toBe(1000)
  })

  it('still requires the current meter for work completed now, and the same kind of meter for the past', () => {
    const [old, now, trips] = [meter(), meter(), s.id()]
    s.meters.put(trips, { componentId: unitFor(s.db), displayName: 'Trips', quantity: { kind: 'cycles' }, sourceMode: 'manual' })
    const d = schedule({ usage: per(100) }, now)
    expect(() => past(d, '2020-05-01', { meterId: trips, h: 1 })).toThrow(refusal('invalidInput'))
    past(d, '2026-05-01', { meterId: now, h: 900 })
    const { task } = s.tasks.createNext(d)
    expect(() =>
      s.tasks.complete(me, task.id!, task.revision, {
        serviceDate: '2027-01-15', dateQuality: 'actual', reading: { meterId: old, quality: 'actual', physicalReading: 1 }
      })
    ).toThrow(refusal('invalidInput'))
  })

  it('lets a wrong removal date be corrected, but only on a retired unit (D07)', () => {
    const id = unit()
    const put = (removedOn: string | null) => s.catalog.components.put(id, { revision: s.catalog.components.get(id).revision, removedOn })
    expect(() => put('2026-01-01')).toThrow(refusal('managedField'))
    s.lifecycle.retire(id, { expectedRevision: 1, removedOn: '2026-01-01' })
    expect(put('2025-12-01').removedOn).toBe('2025-12-01')
    expect(() => put('2030-01-01')).toThrow(refusal('invalidInput'))
    expect(put(null)).toMatchObject({ removedOn: null, status: 'retired' })
  })

  it('reads back the fixed date that past work satisfied (D37)', () => {
    const d = schedule({ calendar: { kind: 'fixedAnnual', firstDate: '2025-05-01' } })
    const result = s.tasks.backfill(me, { definitionId: d, fixedDate: '2026-05-01', completion: { dateQuality: 'unknown' } })
    const { id } = (result as { task: { id: string } }).task
    expect(s.tasks.get(id).completion).toMatchObject({ serviceDate: null, fixedDate: '2026-05-01' })
  })

  it('accepts a negative offset before the first reading, and refuses readings it would make negative (D20)', () => {
    const m = meter()
    s.meters.adjustOffset(me, m, { expectedRevision: 1, offset: hours(-100), reason: 'Counter came with hours on it' })
    expect(() => read(m, 50, '2027-01-15T12:00:00Z')).toThrow(refusal('invalidInput'))
    read(m, 150, '2027-01-15T12:00:00Z')
    expect(s.meters.get(m).cumulativeReading).toBe(hours(50))
  })
})
