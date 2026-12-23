// Acceptance scenarios from REQUIREMENTS.md about meters, due points and the
// work they create, on the services as the plugin wires them.
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MeterInput } from '../../src/service/meters.js'
import { Boat, HOUR, ann, runtime, vessel } from './acceptance-boat.js'

let boat: Boat
beforeEach(() => {
  boat = new Boat('2027-01-15T12:00:00Z')
})
afterEach(() => {
  try {
    expect(boat.errors).toEqual([])
  } finally {
    boat.dispose()
  }
})

const hourly = (hours: number) => ({ title: 'Change oil', usage: { quantity: runtime, interval: hours * HOUR } })
const reading = (meterId: string, hours: number) => ({ meterId, quality: 'actual' as const, physicalReading: hours * HOUR })
const read = (meterId: string, hours: number, observedAt = boat.later()) =>
  boat.services.meters.observeManually(ann, meterId, { physicalReading: hours * HOUR, observedAt })
const hoursOn = (meterId: string) => {
  const m = boat.services.meters.get(meterId)
  return [m.physicalReading, m.currentOffset, m.cumulativeReading].map((v) => (v === null ? null : v / HOUR))
}
/** A 100 h schedule last serviced at `last`, with generation on and the meter at `now`. */
function oil(last: number, now: number, more: Partial<MeterInput> = {}) {
  const meterId = boat.meter(more)
  const id = boat.schedule(hourly(100), meterId)
  const service = boat.past({ serviceDate: '2026-06-01', dateQuality: 'actual', reading: reading(meterId, last) }, { definitionId: id })
  read(meterId, now)
  boat.enable()
  return { id, meterId, service }
}
/** Confirms a counter change the way a client does, under a request ID it can repeat. */
function replaceCounter(meterId: string, final: number, initial: number, effectiveAt: string) {
  const { revision } = boat.services.meters.get(meterId)
  const input = {
    expectedRevision: revision, kind: 'replacement' as const, effectiveAt, reason: 'New counter',
    finalCumulative: final * HOUR, initialPhysical: initial * HOUR
  }
  const requestId = randomUUID()
  return () => {
    const { core, meters } = boat.services
    return core.once(ann, 'confirmMeterReset', requestId, { meterId, ...input }, () => meters.confirmReset(ann, meterId, input))
  }
}

describe('a meter replaced at 2,450 h (D20)', () => {
  it('changes nothing until confirmed, then raises one task due at 2,500 h when the new counter shows 50 h', () => {
    const { id, meterId } = oil(2400, 2450)
    const before = boat.forecast(id)
    expect(before).toMatchObject({ due: { usage: 2500 * HOUR }, remainingUsage: 50 * HOUR, taskId: null })
    const changedAt = boat.later()

    expect(read(meterId, 49)).toMatchObject({ status: 'held', current: false })
    expect(boat.forecast(id)).toMatchObject({ due: before.due, remainingUsage: before.remainingUsage, taskId: null })
    expect(hoursOn(meterId)).toEqual([2450, 0, 2450])

    const confirm = replaceCounter(meterId, 2450, 0, changedAt)
    const first = confirm()
    expect(confirm()).toEqual(first)
    boat.restart()
    expect(confirm()).toEqual(first)
    expect(boat.services.meters.offsets(meterId).map((o) => o.offset)).toEqual([2450 * HOUR])
    expect(hoursOn(meterId)).toEqual([49, 2450, 2499])
    expect(boat.forecast(id)).toMatchObject({ due: before.due, remainingUsage: HOUR })
    expect(boat.pending(id)).toEqual([])

    read(meterId, 50)
    const [task, ...others] = boat.pending(id)
    expect(others).toEqual([])
    expect(task!.due!.usage).toBe(2500 * HOUR)
    boat.restart()
    expect(boat.pending(id)).toEqual([task])
  })

  it('leaves services recorded before the change as they were, with a new counter that starts at 10 h', () => {
    const { id, meterId } = oil(2350, 2450)
    const [open] = boat.pending(id)
    boat.services.tasks.complete(ann, open!.id, open!.revision, {
      serviceDate: boat.now.slice(0, 10), dateQuality: 'actual', observationId: boat.services.meters.get(meterId).currentObservationId
    })
    const before = boat.tasks()
    expect(before.map((t) => t.completion!.reading!.cumulativeReading)).toEqual([2350 * HOUR, 2450 * HOUR])
    boat.later()
    replaceCounter(meterId, 2450, 10, boat.now)()
    read(meterId, 60)
    expect(hoursOn(meterId)).toEqual([60, 2440, 2500])
    expect(boat.tasks()).toEqual(before)
    expect(boat.forecast(id).due.usage).toBe(2550 * HOUR)
  })
})

it('leaves recorded services as they were when an offset is adjusted (D19, D20)', () => {
  const { id, meterId, service } = oil(900, 920)
  const measured = boat.past({ serviceDate: '2026-12-01', dateQuality: 'actual', reading: reading(meterId, 910) })
  const before = boat.tasks()
  boat.later()
  boat.services.meters.adjustOffset(ann, meterId, { expectedRevision: 1, offset: 50 * HOUR, reason: 'Hours before the gauge' })
  expect(hoursOn(meterId)).toEqual([920, 50, 970])
  expect(boat.tasks()).toEqual(before)
  expect(before.map((t) => t.id).sort()).toEqual([service, measured].sort())
  expect(boat.forecast(id)).toMatchObject({ due: { usage: 1000 * HOUR }, remainingUsage: 30 * HOUR })
})

it('raises work from a reading typed in while the sensor is out, and keeps the path (D19)', () => {
  const path = 'electrical.generators.0.runTime'
  const meterId = boat.meter({ sourceMode: 'signalkWithFallback', path })
  const id = boat.schedule(hourly(100), meterId)
  boat.past({ serviceDate: '2026-06-01', dateQuality: 'actual', reading: reading(meterId, 900) }, { definitionId: id })
  boat.enable()
  boat.services.meters.observeSignalK(meterId, 990 * HOUR, boat.now)
  expect(boat.pending(id)).toEqual([])
  const during = boat.later()
  read(meterId, 1000)
  const [task, ...others] = boat.pending(id)
  expect(others).toEqual([])
  expect(task!.due!.usage).toBe(1000 * HOUR)
  // A sample from before the manual reading arrives late.
  expect(boat.services.meters.observeSignalK(meterId, 995 * HOUR, during)).toBeNull()
  expect(boat.services.meters.get(meterId)).toMatchObject({ path, source: 'manual', physicalReading: 1000 * HOUR })
  expect(boat.pending(id)).toEqual([task])
})

describe('a 21-day-old reading with a 7-day limit (D21)', () => {
  const old = (hours: number, calendar?: { service: string }) => {
    const meterId = boat.meter({ maxAgeSeconds: 7 * 86_400 })
    const id = boat.schedule({ ...hourly(100), ...(calendar ? { calendar: { kind: 'elapsed' as const, interval: 1, unit: 'year' as const } } : {}) }, meterId)
    boat.past({ serviceDate: calendar?.service ?? '2026-06-01', dateQuality: 'actual', reading: reading(meterId, 900) }, { definitionId: id })
    boat.enable()
    read(meterId, hours, boat.ago(21))
    expect(boat.services.meters.get(meterId).freshness).toBe('stale')
    return { id, meterId }
  }

  it('raises nothing at 995 h, however often it is evaluated', async () => {
    const { id } = old(995)
    await boat.services.generation.runNow()
    expect(boat.tasks(id).filter((t) => t.state !== 'completed')).toEqual([])
    expect(boat.forecast(id)).toMatchObject({ usageStatus: 'stale', status: 'uncertain', remainingUsage: 5 * HOUR, observedAt: boat.ago(21) })
  })

  it('raises one task at 1,000 h all the same', async () => {
    const { id } = old(1000)
    const [task, ...others] = boat.pending(id)
    expect(others).toEqual([])
    expect(task!.due!.usage).toBe(1000 * HOUR)
    await boat.services.generation.runNow()
    expect(boat.pending(id)).toEqual([task])
  })

  it('reaches the same occurrence by date, and then by reading', async () => {
    const { id, meterId } = old(995, { service: '2026-01-16' })
    expect(boat.pending(id)).toEqual([])
    boat.at('2027-01-16T12:00:00Z')
    await boat.services.generation.runNow()
    const [task, ...others] = boat.pending(id)
    expect(others).toEqual([])
    expect(task!.due).toMatchObject({ date: '2027-01-16', usage: 1000 * HOUR })
    read(meterId, 1000)
    await boat.services.generation.runNow()
    expect(boat.pending(id)).toEqual([task])
  })
})

describe('every kind of meter (D18)', () => {
  it.each([
    { quantity: { kind: 'runtime' as const }, last: 900 * HOUR, interval: 100 * HOUR, step: 1 },
    { quantity: { kind: 'distance' as const }, last: 1_852_000, interval: 926_000, step: 1 },
    { quantity: { kind: 'cycles' as const }, last: 4000, interval: 500, step: 1 },
    { quantity: { kind: 'volume' as const }, last: 12.5, interval: 2.5, step: 0.001 },
    { quantity: { kind: 'custom' as const, name: 'Ice made', unit: 'kg' }, last: 70, interval: 30, step: 0.01 }
  ])('raises work on a $quantity.kind meter at the threshold and not just below', ({ quantity, last, interval, step }) => {
    const meterId = boat.meter({ quantity })
    const id = boat.schedule({ title: 'Service', usage: { quantity, interval } }, meterId)
    boat.past({ serviceDate: '2026-06-01', dateQuality: 'actual', reading: { meterId, quality: 'actual', physicalReading: last } }, { definitionId: id })
    boat.enable()
    const observe = (physicalReading: number) => boat.services.meters.observeManually(ann, meterId, { physicalReading, observedAt: boat.later() })
    const due = last + interval
    observe(due - step)
    expect(boat.pending(id)).toEqual([])
    observe(due)
    expect(boat.pending(id).map((t) => t.due!.usage)).toEqual([due])
  })
})

it('keeps the tasks and services of a run whose summary has expired (D71)', async () => {
  const { services } = boat
  const fixed = (title: string, firstDate: string) => boat.schedule({ title, calendar: { kind: 'fixedAnnual', firstDate } })
  const [first, second] = [fixed('Survey', '2027-01-15'), fixed('Registration', '2027-01-17')]
  const old = (await boat.enable())!
  expect(old).toMatchObject({ createdCount: 1 })
  const [done] = boat.pending(first)
  services.tasks.complete(ann, done!.id, done!.revision, { serviceDate: '2027-01-15', dateQuality: 'actual', notes: 'Passed' })
  boat.at('2027-01-17T12:00:00Z')
  const recent = await services.generation.runNow()
  expect(recent).toMatchObject({ createdCount: 1 })
  const before = boat.tasks()
  expect(before.map((t) => [t.definitionId, t.state]).sort()).toEqual([[first, 'completed'], [second, 'pending']].sort())

  boat.at('2027-01-23T13:00:00Z')
  const { revision } = services.generation.settings()
  services.generation.updateSettings({ expectedRevision: revision, retentionDays: 7, enabled: false })
  boat.restart()
  boat.services.generation.preview()
  expect(boat.services.generation.settings().retentionDays).toBe(7)
  expect(boat.services.generation.runs().items.map((r) => r.id)).toEqual([recent.id])
  expect(boat.tasks()).toEqual(before)
  expect(boat.services.queries.history().items.map((i) => i.task.id)).toEqual([done!.id])
})

describe('lists and totals', () => {
  it('counts one overdue step of a job that is not overdue, in every view and on the dashboard (D63)', () => {
    const job = boat.create('shipkeeperTasks', { title: 'Annual engine service', target: vessel, due: { date: '2027-03-01' } })
    const steps = ['Oil', 'Filter', 'Belts', 'Coolant', 'Zincs'].map((title, i) =>
      boat.create('shipkeeperTasks', { title, target: vessel, parentTaskId: job, due: { date: i === 2 ? '2027-01-10' : '2027-03-01' } })
    )
    const { queries } = boat.services
    const overdue = { status: 'overdue' } as const
    const hierarchy = queries.work(overdue)
    expect(hierarchy.items.map((i) => [i.task.id, i.matches])).toEqual([[job, false], [steps[2], true]])
    const flat = queries.work(overdue, { view: 'flat' })
    expect(flat.items.map((i) => i.task.id)).toEqual([steps[2]])
    const { overdue: shown } = queries.dashboard()
    expect([hierarchy.total, flat.total, shown.total]).toEqual([1, 1, 1])
    expect(shown.items.map((i) => i.task.id)).toEqual([steps[2]])
  })

  it('moves a January repair with its alternator, and never shows it on an engine alone (D58)', () => {
    const [port, starboard] = [boat.component('Port Engine'), boat.component('Starboard Engine')]
    const alternator = boat.component('Alternator', { parentComponentId: port })
    boat.at('2027-03-10T12:00:00Z')
    const repair = boat.past({ serviceDate: '2027-01-12', dateQuality: 'actual', cost: '120', currency: 'USD' }, { target: { kind: 'component', id: alternator } })
    const january = { from: '2027-01-01', through: '2027-01-31' }
    const shown = (componentId?: string, includeSubcomponents = true) => {
      const { items, costs } = boat.services.queries.history({ ...january, ...(componentId ? { componentId, includeSubcomponents } : {}) })
      return [items.map((i) => i.task.id), costs]
    }
    const once = [[repair], { USD: '120.00' }]
    const none = [[], {}]
    expect([shown(port), shown(starboard)]).toEqual([once, none])
    boat.services.put('shipkeeperComponents', alternator, { revision: 1, parentComponentId: starboard })
    expect([shown(port), shown(starboard)]).toEqual([none, once])
    expect([shown(port, false), shown(starboard, false)]).toEqual([none, none])
    expect([shown(alternator), shown(alternator, false), shown()]).toEqual([once, once, once])
  })
})

it('keeps the canceled work of a retired engine on record, with its reason (D07)', () => {
  const { services } = boat
  const engine = boat.component('Port Engine')
  const target = { kind: 'component' as const, id: engine }
  const id = boat.create('shipkeeperDefinitions', { target, ownProcedure: { title: 'Change oil', calendar: { kind: 'fixedAnnual', firstDate: '2027-01-10' } } })
  boat.enable()
  const [oil] = boat.pending(id)
  const repair = boat.create('shipkeeperTasks', { title: 'Fix weep', target })
  const { replacementId } = services.lifecycle.retire(engine, {
    expectedRevision: 1,
    tasks: [{ taskId: oil!.id, revision: oil!.revision, action: 'cancel' }, { taskId: repair, revision: 1, action: 'transfer' }],
    replacement: {}
  })
  // Found by looking for canceled work, as a client would without knowing its ID.
  expect(services.tasks.list({ state: 'canceled' })).toMatchObject([
    { id: oil!.id, title: 'Change oil', target, completion: null, cancellation: { reason: 'Component retired', action: 'retirement' } }
  ])
  expect(services.queries.work().items.map((i) => [i.task.id, i.task.target])).toEqual([[repair, { kind: 'component', id: replacementId }]])
  expect(services.queries.history().total).toBe(0)
})
