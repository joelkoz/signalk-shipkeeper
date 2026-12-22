// Tasks that ask for a meter reading (D86), and reminders to read a meter (D87).
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type Services, createServices, hours } from './harness.js'

const caller = { principal: 'owner', source: 'webapp' } as never
let s: Services
let pump: string
let engine: string
let own: string
let other: string

beforeEach(() => {
  s = createServices()
  const systemId = s.id()
  const locationId = s.id()
  s.catalog.systems.put(systemId, { name: 'Mechanical' })
  s.catalog.locations.put(locationId, { name: 'Engine room' })
  const unit = (displayName: string) => {
    const id = s.id()
    s.catalog.components.put(id, { displayName, locationId, systemIds: [systemId] })
    return id
  }
  const meter = (componentId: string, displayName: string, more = {}) => {
    const id = s.id()
    s.meters.put(id, { displayName, componentId, quantity: { kind: 'runtime' }, sourceMode: 'manual', ...more })
    return id
  }
  pump = unit('Pump')
  engine = unit('Engine')
  own = meter(pump, 'Pump hours')
  other = meter(engine, 'Engine hours')
})
afterEach(() => s.close())

const read = (meterId: string, h: number, observedAt: string) => s.meters.observeManually(caller, meterId, { physicalReading: hours(h), observedAt })
const schedule = (more: object) => {
  const id = s.id()
  s.schedules.put(id, { target: { kind: 'component', id: pump }, ...more } as never)
  return id
}
const monthly = { kind: 'elapsed', interval: 1, unit: 'month' } as const
const reminder = (meterId = own, more = {}) =>
  schedule({ ownProcedure: { title: 'Read the pump', calendar: monthly }, readingMeterId: meterId, completedByReading: true, ...more })
const oneOff = (readingMeterId: string | null) => {
  const id = s.id()
  s.tasks.put(id, { title: 'Look it over', target: { kind: 'component', id: pump }, readingMeterId })
  return id
}
const complete = (id: string, input: object) => s.tasks.complete(caller, id, s.tasks.get(id).revision, { serviceDate: '2027-01-15', dateQuality: 'actual', ...input } as never)
const now = '2027-01-15T16:30:00Z'
const code = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    return { code: (error as { code: string }).code, fields: Object.keys((error as { fields?: object }).fields ?? {}) }
  }
  return null
}

describe('a task with a meter to read (D86)', () => {
  it('is done only with an actual reading of that meter, which the meter gets too', () => {
    const id = oneOff(own)
    const missing = { code: 'readingRequired', fields: ['reading.physicalReading'] }
    expect(code(() => complete(id, {}))).toEqual(missing)
    expect(code(() => complete(id, { reading: { meterId: own, quality: 'unknown' } }))).toEqual(missing)
    expect(code(() => complete(id, { reading: { meterId: own, quality: 'estimated', physicalReading: hours(5) } }))).toEqual(missing)
    expect(code(() => complete(id, { reading: { meterId: other, quality: 'actual', physicalReading: hours(5), observedAt: now } }))?.fields).toEqual(['reading.meterId'])
    expect(code(() => complete(id, { reading: { meterId: own, quality: 'actual', physicalReading: hours(5) } }))?.fields).toEqual(['reading.observedAt'])
    expect(s.tasks.get(id).state).toBe('pending')
    expect(s.meters.observations(own)).toEqual([])

    const done = complete(id, { reading: { meterId: own, quality: 'actual', physicalReading: hours(5), observedAt: now } })
    expect(done.observation).toMatchObject({ status: 'accepted', current: true })
    expect(s.tasks.get(id).completion?.reading).toMatchObject({ meterId: own, physicalReading: hours(5), observationId: done.observation?.observationId })
    expect(s.meters.get(own).physicalReading).toBe(hours(5))
  })

  it('takes the same number as last time as a new reading', () => {
    read(own, 5, '2027-01-02T12:00:00Z')
    complete(oneOff(own), { reading: { meterId: own, quality: 'actual', physicalReading: hours(5), observedAt: now } })
    expect(s.meters.observations(own)).toHaveLength(2)
    expect(s.meters.get(own).observedAt).toBe(new Date(now).toISOString())
  })

  it('records a reading from the day of the work, and never puts it before a newer one', () => {
    read(own, 9, '2027-01-12T12:00:00Z')
    const id = oneOff(own)
    const reading = { meterId: own, quality: 'actual', physicalReading: hours(7), observedAt: '2027-01-10T12:00:00Z' }
    expect(code(() => complete(id, { reading }))?.fields).toEqual(['reading.observedAt'])
    const done = complete(id, { serviceDate: '2027-01-10', reading })
    expect(done.observation).toMatchObject({ status: 'accepted', current: false })
    expect(s.meters.get(own).physicalReading).toBe(hours(9))
    expect(s.meters.observations(own)).toHaveLength(2)
  })

  it('keeps a lower reading for review, and is done all the same', () => {
    read(own, 9, '2027-01-12T12:00:00Z')
    const id = oneOff(own)
    expect(complete(id, { reading: { meterId: own, quality: 'actual', physicalReading: hours(2), observedAt: now } }).observation?.status).toBe('held')
    expect(s.tasks.get(id)).toMatchObject({ state: 'completed', completion: { reading: { physicalReading: hours(2), cumulativeReading: null } } })
    expect(s.meters.get(own).physicalReading).toBe(hours(9))
  })

  it('takes a number from a meter that only Signal K may update, without changing the meter', () => {
    s.meters.put(other, { revision: s.meters.get(other).revision, displayName: 'Engine hours', componentId: engine, sourceMode: 'signalk', path: 'propulsion.port.runTime' })
    const id = oneOff(other)
    complete(id, { reading: { meterId: other, quality: 'actual', physicalReading: hours(3) } })
    expect(s.tasks.get(id).completion?.reading).toMatchObject({ physicalReading: hours(3), observationId: null })
    expect(s.meters.observations(other)).toEqual([])
  })

  it('gets its meter from the schedule, follows it to another, and may have its own', () => {
    const id = schedule({ ownProcedure: { title: 'Clean strainer', calendar: monthly }, readingMeterId: other })
    s.schedules.setBaseline(id, s.schedules.get(id).revision, { choice: 'dueNow' })
    const taskId = s.tasks.createNext(id).task.id!
    expect(s.tasks.get(taskId).readingMeterId).toBe(other)
    const edit = (readingMeterId: string | null) => s.schedules.put(id, { revision: s.schedules.get(id).revision, readingMeterId })
    edit(own)
    expect(s.tasks.get(taskId).readingMeterId).toBe(own)
    s.tasks.put(taskId, { revision: s.tasks.get(taskId).revision, readingMeterId: null })
    edit(other)
    expect(s.tasks.get(taskId).readingMeterId).toBeNull()
    complete(taskId, {})
    expect(code(() => s.tasks.put(taskId, { revision: s.tasks.get(taskId).revision, readingMeterId: own }))?.fields).toEqual(['readingMeterId'])
    expect(code(() => s.tasks.put(s.id(), { title: 'x', target: { kind: 'vessel' }, readingMeterId: s.id() }))?.fields).toEqual(['readingMeterId'])
  })
})

describe('a reading that a task asks for (D86)', () => {
  const reading = (h: number, observedAt = now) => ({ meterId: own, quality: 'actual', physicalReading: hours(h), observedAt })
  /** The meter shows 100 h more than its counter from January 14, though nothing was read since January 1. */
  const adjusted = () => {
    read(own, 50, '2027-01-01T12:00:00Z')
    s.meters.adjustOffset(caller, own, { expectedRevision: s.meters.get(own).revision, offset: hours(100), reason: 'Older counter', effectiveAt: '2027-01-14T12:00:00Z' })
  }

  it('is accepted from before an adjustment, with the total that the meter shows', () => {
    adjusted()
    const id = oneOff(own)
    complete(id, { serviceDate: '2027-01-13', reading: reading(60, '2027-01-13T12:00:00Z') })
    expect(s.tasks.get(id).completion?.reading).toMatchObject({ physicalReading: hours(60), cumulativeReading: hours(160) })
    expect(s.meters.get(own)).toMatchObject({ physicalReading: hours(60), cumulativeReading: hours(160) })
  })

  it('needs an exact date, or it would never reach the meter', () => {
    const id = oneOff(own)
    for (const date of [{ dateQuality: 'estimated' }, { serviceDate: null, dateQuality: 'unknown' }]) {
      expect(code(() => complete(id, { ...date, reading: reading(5) }))?.fields).toEqual(['dateQuality'])
    }
    expect(s.meters.observations(own)).toHaveLength(0)
  })

  it('is never one from another day, on either meter', () => {
    const { observationId } = read(own, 5, '2027-01-10T12:00:00Z')
    expect(code(() => complete(oneOff(own), { observationId }))?.fields).toEqual(['observationId'])
    const old = read(other, 5, '2027-01-10T12:00:00Z').observationId
    const id = schedule({ ownProcedure: { title: 'Change oil', usage: { quantity: { kind: 'runtime' }, interval: hours(100) } }, readingMeterId: other })
    s.schedules.setBaseline(id, s.schedules.get(id).revision, { choice: 'dueNow' })
    const taskId = s.tasks.createNext(id).task.id!
    expect(code(() => complete(taskId, { reading: reading(6), secondReading: { observationId: old } }))?.fields).toEqual(['secondReading.observationId'])
  })
})

describe('a second meter to read (D86)', () => {
  const counted = (readingMeterId: string) => {
    const id = schedule({ ownProcedure: { title: 'Change oil', usage: { quantity: { kind: 'runtime' }, interval: hours(100) } }, readingMeterId })
    s.schedules.setBaseline(id, s.schedules.get(id).revision, { choice: 'dueNow' })
    return s.tasks.createNext(id).task.id!
  }
  const service = { reading: { meterId: '', quality: 'actual', physicalReading: hours(50), observedAt: now } }
  beforeEach(() => void (service.reading.meterId = own))

  it('is read as well as the one that sets when the work is due', () => {
    const id = counted(other)
    expect(code(() => complete(id, service))).toEqual({ code: 'readingRequired', fields: ['secondReading.physicalReading'] })
    const done = complete(id, { ...service, secondReading: { physicalReading: hours(900), observedAt: now } })
    expect(done).toMatchObject({ observation: null, secondObservation: { status: 'accepted', current: true } })
    expect(s.tasks.get(id).completion).toMatchObject({ reading: { meterId: own, physicalReading: hours(50) }, secondReading: { meterId: other, physicalReading: hours(900), status: 'accepted' } })
    expect(s.meters.get(other).physicalReading).toBe(hours(900))
    // The schedule still counts from its own meter.
    expect(s.schedules.get(s.tasks.get(id).definitionId!).schedule.usageServiceId).toBe(id)
  })

  it('is not there when the task asks for the meter of its schedule', () => {
    const id = counted(own)
    expect(code(() => complete(id, { ...service, secondReading: { physicalReading: 1, observedAt: now } }))?.fields).toEqual(['secondReading'])
    expect(complete(id, service)).toMatchObject({ observation: { status: 'accepted' }, secondObservation: null })
    expect(s.meters.get(own).physicalReading).toBe(hours(50))
  })

  it('may be a reading that is there already, and can be left out for a Signal K meter', () => {
    const { observationId } = read(other, 900, '2027-01-15T12:00:00Z')
    const first = counted(other)
    complete(first, { ...service, secondReading: { observationId } })
    expect(s.tasks.get(first).completion?.secondReading?.id).toBe(observationId)
    expect(s.meters.observations(other)).toHaveLength(1)

    s.meters.put(other, { revision: s.meters.get(other).revision, displayName: 'Engine hours', componentId: engine, sourceMode: 'signalk', path: 'propulsion.port.runTime' })
    const next = counted(other)
    complete(next, service)
    expect(s.tasks.get(next).completion?.secondReading).toBeNull()
  })

  it('stays on its meter when the service is undone or corrected', () => {
    const id = counted(other)
    complete(id, { ...service, secondReading: { physicalReading: hours(900), observedAt: now } })
    s.tasks.correct(caller, id, s.tasks.get(id).revision, { notes: 'Two filters' })
    expect(s.tasks.get(id).completion).toMatchObject({ notes: 'Two filters', secondReading: { physicalReading: hours(900) } })
    s.tasks.undo(id, s.tasks.get(id).revision)
    expect(s.tasks.get(id)).toMatchObject({ state: 'pending', readingMeterId: other })
    expect(s.meters.get(other).physicalReading).toBe(hours(900))
    // The same reading can be given again.
    const observationId = s.meters.observations(other)[0]!.id!
    complete(id, { ...service, secondReading: { observationId } })
    expect(s.meters.observations(other)).toHaveLength(1)
  })

  it('shows what a review of it decides, and keeps its meter from being deleted', () => {
    read(other, 1000, '2027-01-14T12:00:00Z')
    const id = counted(other)
    const { secondObservation } = complete(id, { ...service, secondReading: { physicalReading: hours(900), observedAt: now } })
    expect(secondObservation?.status).toBe('held')
    const { revision } = s.tasks.get(id)
    s.meters.dismissReadings(other, s.meters.get(other).revision, 'held', undefined, [secondObservation!.observationId])
    expect(s.tasks.get(id).completion?.secondReading?.status).toBe('dismissed')
    expect(s.tasks.get(id).revision).toBeGreaterThan(revision)
    expect(code(() => s.meters.remove(other, s.meters.get(other).revision))?.code).toBe('inUse')
  })
})

describe('a reminder to read a meter (D87)', () => {
  const due = (id: string) => s.schedules.forecast(id).due
  const open = (id: string) => s.schedules.outstanding(id)?.id ?? null
  const services = (id: string) => s.schedules.services(id).map((x) => x.serviceDate)

  it('counts from the last reading, or is due now for a meter never read', () => {
    expect(due(reminder()).dueNowAt).not.toBeNull()
    read(other, 10, '2027-01-03T12:00:00Z')
    expect(due(reminder(other)).date).toBe('2027-02-03')
  })

  it('repeats only a set time after each reading', () => {
    const refused = (ownProcedure: object) => code(() => reminder(own, { ownProcedure }))?.fields
    expect(refused({ title: 'x', calendar: { kind: 'fixedMonthly', firstDate: '2027-02-01' } })).toEqual(['ownProcedure'])
    expect(refused({ title: 'x', calendar: monthly, usage: { quantity: { kind: 'runtime' }, interval: 1 } })).toEqual(['ownProcedure'])
    expect(code(() => reminder(null as never))?.fields).toEqual(['readingMeterId'])
    const id = reminder()
    const change = { procedure: { title: 'x', usage: { quantity: { kind: 'runtime' }, interval: hours(1) } }, expectedRevision: s.schedules.get(id).revision }
    expect(code(() => s.lifecycle.changeProcedure({ definitionId: id }, change as never))?.fields).toEqual(['ownProcedure'])
  })

  it('is completed by a reading entered on the meter, by whoever entered it', () => {
    const id = reminder()
    const taskId = s.tasks.createNext(id).task.id!
    const { observationId } = read(own, 12, now)
    expect(s.tasks.get(taskId)).toMatchObject({
      state: 'completed', backfilled: false,
      completion: { serviceDate: '2027-01-15', performerId: null, recorderId: 'owner', reading: { meterId: own, physicalReading: hours(12), observationId } }
    })
    expect(due(id).date).toBe('2027-02-15')
  })

  it('is completed by its own task without a second service', () => {
    const id = reminder()
    const taskId = s.tasks.createNext(id).task.id!
    complete(taskId, { reading: { meterId: own, quality: 'actual', physicalReading: hours(12), observedAt: now } })
    expect(services(id)).toEqual(['2027-01-15'])
    expect(s.meters.observations(own)).toHaveLength(1)
  })

  it('is completed by a reading that another task asks for', () => {
    const id = reminder()
    const taskId = s.tasks.createNext(id).task.id!
    complete(oneOff(own), { reading: { meterId: own, quality: 'actual', physicalReading: hours(12), observedAt: now } })
    expect(s.tasks.get(taskId).state).toBe('completed')
  })

  it('goes by when the reading was taken, so one from before it is due covers it', () => {
    read(own, 10, '2026-12-05T12:00:00Z')
    const id = reminder()
    expect(due(id).date).toBe('2027-01-05')
    const taskId = s.tasks.createNext(id).task.id!
    read(own, 11, '2027-01-03T12:00:00Z')
    expect(s.tasks.get(taskId)).toMatchObject({ state: 'completed', completion: { serviceDate: '2027-01-03' } })
    expect(due(id).date).toBe('2027-02-03')
  })

  it('counts a reading taken while no task is open', () => {
    read(own, 10, '2027-01-01T12:00:00Z')
    const id = reminder()
    read(own, 11, '2027-01-10T12:00:00Z')
    expect(open(id)).toBeNull()
    expect(services(id)).toEqual(['2027-01-10'])
    expect(due(id).date).toBe('2027-02-10')
    // A second one that day changes nothing.
    read(own, 12, '2027-01-10T20:00:00Z')
    expect(services(id)).toEqual(['2027-01-10'])
  })

  it('counts from a starting point that the owner gave, so a reading from before it is no new service', () => {
    const id = reminder()
    s.schedules.setBaseline(id, s.schedules.get(id).revision, { choice: 'baseline', date: '2027-01-10', dateQuality: 'actual' })
    read(own, 5, '2027-01-09T10:00:00Z')
    expect(s.schedules.services(id)).toHaveLength(0)
    read(own, 6, now)
    expect(s.schedules.services(id)).toHaveLength(1)
  })
  it('is never completed by readings older than the last one', () => {
    read(own, 20, '2027-01-10T12:00:00Z')
    const id = reminder()
    const taskId = s.tasks.createNext(id).task.id!
    read(own, 15, '2027-01-08T12:00:00Z')
    read(own, 5, '2026-06-08T12:00:00Z')
    expect(s.tasks.get(taskId).state).toBe('pending')
    expect(services(id)).toEqual([])
  })

  it('is not completed by the reading of a past service', () => {
    const id = reminder()
    const taskId = s.tasks.createNext(id).task.id!
    s.tasks.backfill(caller, {
      title: 'Old work', target: { kind: 'component', id: pump },
      completion: { serviceDate: '2026-05-01', dateQuality: 'actual', reading: { meterId: own, quality: 'actual', physicalReading: hours(1) } }
    })
    expect(s.tasks.get(taskId).state).toBe('pending')
  })

  it('is not completed by the daily reading from Signal K', () => {
    s.meters.put(own, { revision: s.meters.get(own).revision, displayName: 'Pump hours', componentId: pump, sourceMode: 'signalkWithFallback', path: 'pump.runTime' })
    const id = reminder()
    const taskId = s.tasks.createNext(id).task.id!
    s.meters.observeSignalK(own, hours(4), now)
    expect(s.tasks.get(taskId).state).toBe('pending')
  })

  it('counts a lower reading, which waits for review on the meter', () => {
    read(own, 20, '2027-01-01T12:00:00Z')
    const id = reminder()
    const taskId = s.tasks.createNext(id).task.id!
    expect(read(own, 2, now).status).toBe('held')
    expect(s.tasks.get(taskId)).toMatchObject({ state: 'completed', completion: { reading: { cumulativeReading: null } } })
  })

  it('never stops a reading from being recorded', () => {
    const id = reminder()
    const taskId = s.tasks.createNext(id).task.id!
    s.tasks.put(s.id(), { title: 'Open the hatch', target: { kind: 'component', id: pump }, parentTaskId: taskId })
    expect(read(own, 3, now).status).toBe('accepted')
    expect(s.tasks.get(taskId).state).toBe('pending')
  })

  it('is completed by a reading from before an adjustment', () => {
    read(own, 50, '2027-01-01T12:00:00Z')
    const id = reminder()
    s.meters.adjustOffset(caller, own, { expectedRevision: s.meters.get(own).revision, offset: hours(100), reason: 'Older counter', effectiveAt: '2027-01-14T12:00:00Z' })
    expect(read(own, 60, '2027-01-12T12:00:00Z').status).toBe('accepted')
    expect(services(id)).toEqual(['2027-01-12'])
    expect(s.schedules.services(id)[0]!.reading).toMatchObject({ cumulativeReading: hours(160) })
  })

  it('can be deleted with its tasks until it was done, so that a meter on the wrong unit can be too', () => {
    const remove = (id: string) => s.tasks.removeDefinition(id, s.schedules.get(id).revision)
    const id = reminder()
    const taskId = s.tasks.createNext(id).task.id!
    s.tasks.cancel(taskId, s.tasks.get(taskId).revision, { action: 'suspend', reason: 'Wrong pump' })
    remove(id)
    expect(code(() => s.tasks.get(taskId))?.code).toBe('notFound')
    s.meters.remove(own, s.meters.get(own).revision)

    const kept = reminder(other)
    const open = s.tasks.createNext(kept).task.id!
    s.tasks.put(open, { revision: s.tasks.get(open).revision, notes: 'Bring a torch' })
    expect(code(() => remove(kept))?.code).toBe('inUse')
    s.tasks.put(open, { revision: s.tasks.get(open).revision, notes: null })
    read(other, 3, now)
    expect(code(() => remove(kept))?.code).toBe('inUse')
  })

  it('does not hold on to its meter once it is retired with its unit', () => {
    const id = reminder()
    s.lifecycle.retire(pump, { expectedRevision: s.catalog.components.get(pump).revision, removedOn: '2027-01-15' } as never)
    s.meters.remove(own, s.meters.get(own).revision)
    expect(s.schedules.get(id)).toMatchObject({ status: 'retired', readingMeterId: null, completedByReading: false })
  })

  it('leaves its review behind when a replacement cancels the work that it is about', () => {
    const id = reminder()
    s.schedules.setBaseline(id, s.schedules.get(id).revision, { choice: 'baseline', date: '2026-11-01', dateQuality: 'actual' })
    const past = s.id()
    s.tasks.backfill(caller, { id: past, definitionId: id, completion: { serviceDate: '2026-12-10', dateQuality: 'actual' } })
    const taskId = s.tasks.createNext(id).task.id!
    s.tasks.deleteEntry(past, s.tasks.get(past).revision)
    expect(s.schedules.get(id).schedule.conflict).toMatchObject({ taskId })
    s.lifecycle.retire(pump, {
      expectedRevision: s.catalog.components.get(pump).revision, removedOn: '2027-01-15', replacement: { displayName: 'New pump' },
      tasks: [{ taskId, revision: s.tasks.get(taskId).revision, action: 'cancel' }]
    } as never)
    expect(s.schedules.get(id)).toMatchObject({ status: 'active', schedule: { conflict: null } })
    read(own, 3, now)
    expect(services(id)).toEqual(['2027-01-15'])
  })

  it('needs the day of the reading, and keeps its meter', () => {
    const id = reminder()
    const taskId = s.tasks.createNext(id).task.id!
    const reading = { meterId: own, quality: 'actual', physicalReading: hours(3) }
    expect(code(() => complete(taskId, { serviceDate: null, dateQuality: 'unknown', reading }))?.fields).toEqual(['dateQuality'])
    expect(code(() => s.tasks.put(taskId, { revision: s.tasks.get(taskId).revision, readingMeterId: null }))?.fields).toEqual(['readingMeterId'])
    expect(code(() => s.meters.remove(own, s.meters.get(own).revision))?.code).toBe('inUse')
  })

  it('counts while it is suspended, so it does not come back due', () => {
    const id = reminder()
    s.tasks.suspend(id, s.schedules.get(id).revision)
    read(own, 3, now)
    s.tasks.resume(id, s.schedules.get(id).revision)
    expect(due(id).date).toBe('2027-02-15')
  })

  it.each(['transfer', 'cancel'] as const)('follows its meter to a replacement unit when its task is to %s', (action) => {
    const id = reminder()
    const taskId = s.tasks.createNext(id).task.id!
    const task = s.tasks.get(taskId)
    const { replacementId } = s.lifecycle.retire(pump, {
      expectedRevision: s.catalog.components.get(pump).revision, removedOn: '2027-01-15', replacement: { displayName: 'New pump' },
      tasks: [{ taskId, revision: task.revision, action }]
    } as never)
    expect(s.schedules.get(id)).toMatchObject({ status: 'active', target: { id: replacementId }, readingMeterId: own })
    expect(s.meters.get(own).componentId).toBe(replacementId)
    expect(s.tasks.get(taskId)).toMatchObject(action === 'transfer' ? { state: 'pending', definitionId: id, target: { id: replacementId } } : { state: 'canceled' })
    read(own, 3, now)
    expect(services(id)).toEqual(['2027-01-15'])
  })
})
