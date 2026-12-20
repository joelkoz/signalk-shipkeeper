// Totals that never go below zero, evidence that changes under an open form, and
// reviews that name the right cause.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { previewExport } from '../../src/export/export.js'
import { Boat, HOUR, ann, vessel } from './acceptance-boat.js'

let boat: Boat
beforeEach(() => void (boat = new Boat('2027-01-15T12:00:00Z')))
afterEach(() => {
  expect(boat.errors).toEqual([])
  boat.dispose()
})
const code = (work: () => unknown) => {
  try {
    work()
    return 'ok'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}
const today = { serviceDate: '2027-01-15', dateQuality: 'actual' } as const

describe('cumulative usage never goes below zero (D18, D20)', () => {
  let meter: string
  beforeEach(() => void (meter = boat.meter()))
  const meters = () => boat.services.meters
  const state = () => {
    const { physicalReading, cumulativeReading, reviewPending } = meters().get(meter)
    return [physicalReading! / HOUR, cumulativeReading! / HOUR, reviewPending]
  }
  const read = (hours: number, observedAt = boat.later()) => meters().observeManually(ann, meter, { physicalReading: hours * HOUR, observedAt })
  const adjust = (hours: number) =>
    meters().adjustOffset(ann, meter, { expectedRevision: meters().get(meter).revision, offset: hours * HOUR, reason: 'Test' })
  const takeBack = () => {
    const { revision, currentObservationId } = meters().get(meter)
    return meters().dismissReadings(meter, revision, 'lastAccepted', currentObservationId!)
  }
  const discard = (reviewedIds?: string[]) => meters().dismissReadings(meter, meters().get(meter).revision, 'held', undefined, reviewedIds)

  it('when the current reading is taken back', () => {
    read(100)
    read(600)
    adjust(-500)
    expect(code(takeBack)).toBe('negativeUsage')
    expect(state()).toEqual([600, 100, false])
    boat.later()
    adjust(-100)
    takeBack()
    expect(state()).toEqual([100, 0, false])
  })

  it('when only the offset makes a waiting reading impossible, which may well be right', () => {
    read(600)
    adjust(-500)
    const { observationId } = read(50)
    expect(code(takeBack)).toBe('negativeUsage')
    expect(state()).toEqual([600, 100, true])
    boat.later()
    adjust(0)
    takeBack()
    expect(meters().observations(meter).find((o) => o.id === observationId)!.status).toBe('accepted')
    expect(state()).toEqual([50, 50, false])
  })

  it('for a late reading, by the offset of its own time', () => {
    read(700)
    const before = boat.later()
    boat.later()
    adjust(-500)
    const after = boat.later()
    boat.later()
    read(800)
    expect(read(400, before)).toMatchObject({ status: 'accepted', current: false })
    expect(code(() => read(400, after))).toBe('invalidInput')
    expect(read(650, after)).toMatchObject({ status: 'accepted', current: false })
  })

  it('and a service with a reading from another counter can still be completed', () => {
    read(600)
    adjust(-500)
    const id = boat.create('shipkeeperTasks', { title: 'Change oil', target: vessel })
    const reading = { meterId: meter, quality: 'actual', physicalReading: 5 * HOUR, observedAt: boat.later() } as const
    const { observation } = boat.services.tasks.complete(ann, id, 1, { ...today, reading, updateCurrentMeter: true })
    expect(observation).toMatchObject({ status: 'held' })
    // Nobody knows yet which counter it came from, so it has no total.
    expect(boat.task(id).completion!.reading).toMatchObject({ physicalReading: 5 * HOUR, offset: null, cumulativeReading: null })

    meters().confirmReset(ann, meter, {
      expectedRevision: meters().get(meter).revision, kind: 'replacement', effectiveAt: new Date(Date.parse(boat.now) - 60_000).toISOString(),
      reason: 'New counter', finalCumulative: 100 * HOUR, initialPhysical: 0
    })
    expect(boat.task(id).completion!.reading).toMatchObject({ physicalReading: 5 * HOUR, offset: 100 * HOUR, cumulativeReading: 105 * HOUR })
  })

  it('and a discarded reading keeps its number on the service without a total', () => {
    read(600)
    const id = boat.create('shipkeeperTasks', { title: 'Change oil', target: vessel })
    const reading = { meterId: meter, quality: 'actual', physicalReading: 5 * HOUR, observedAt: boat.later() } as const
    boat.services.tasks.complete(ann, id, 1, { ...today, reading, updateCurrentMeter: true })
    discard()
    expect(boat.task(id).completion!.reading).toMatchObject({ physicalReading: 5 * HOUR, offset: null, cumulativeReading: null })
    const { observationId } = boat.task(id).completion!.reading!
    expect(() => boat.services.tasks.correct(ann, id, boat.task(id).revision, { observationId: observationId! })).toThrow('That reading was discarded')
    // The owner can still say that it was right.
    boat.services.tasks.correct(ann, id, boat.task(id).revision, { reading: { meterId: meter, quality: 'actual', physicalReading: 5 * HOUR } })
    expect(boat.task(id).completion!.reading).toMatchObject({ offset: 0, cumulativeReading: 5 * HOUR, observationId: null })
  })

  it('and a service that updates the meter has the same total as the meter', () => {
    read(600)
    const typed = boat.later(0.25)
    boat.later(0.25)
    adjust(100)
    const complete = (physicalReading: number, more: object = {}) => {
      const id = boat.create('shipkeeperTasks', { title: 'Change oil', target: vessel })
      boat.later(0.25)
      const reading = { meterId: meter, quality: 'actual', physicalReading: physicalReading * HOUR, observedAt: typed, ...more } as const
      boat.services.tasks.complete(ann, id, 1, { ...today, reading, updateCurrentMeter: true })
      return boat.task(id).completion!.reading!.cumulativeReading! / HOUR
    }
    // The number on screen, which makes no new reading.
    expect(complete(600)).toBe(700)
    expect(state()).toEqual([600, 700, false])
    expect(complete(610, { observedAt: boat.later(0.25) })).toBe(710)
    expect(state()).toEqual([610, 710, false])
    // The dialog still showed the total without the adjustment.
    expect(code(() => complete(620, { offsetId: null, observedAt: boat.later(0.25) }))).toBe('invalidInput')
    expect(code(() => complete(610, { offsetId: null, observedAt: boat.now }))).toBe('invalidInput')
    expect(state()).toEqual([610, 710, false])
    // Someone has entered a newer one since, so this one only adds to the history.
    const before = boat.later(0.25)
    read(650)
    expect(complete(640, { observedAt: before })).toBe(740)
    expect(state()).toEqual([650, 750, false])
  })

  it('and a late reading, its service and the meter agree on the counter it came from', () => {
    read(600)
    const typed = boat.later()
    boat.later()
    read(612)
    boat.later()
    adjust(100)
    boat.later()
    const adjusted = meters().offsets(meter).at(-1)!.id
    const complete = (physicalReading: number, offsetId: string | null) => {
      const id = boat.create('shipkeeperTasks', { title: 'Change oil', target: vessel })
      const reading = { meterId: meter, quality: 'actual', physicalReading: physicalReading * HOUR, observedAt: typed, offsetId } as const
      boat.services.tasks.complete(ann, id, 1, { ...today, reading, updateCurrentMeter: true })
      const done = boat.task(id).completion!.reading!
      const listed = meters().observations(meter).find((o) => o.id === done.observationId)!
      expect(listed.cumulativeReading).toBe(done.cumulativeReading)
      return done.cumulativeReading! / HOUR
    }
    expect(complete(610, adjusted)).toBe(710)
    expect(complete(609, null)).toBe(609)
    // A counter fitted after the number was read can't have shown it.
    meters().confirmReset(ann, meter, {
      expectedRevision: meters().get(meter).revision, kind: 'replacement', effectiveAt: boat.later(), reason: 'New counter',
      finalCumulative: 712 * HOUR, initialPhysical: 0
    })
    boat.later()
    const fitted = meters().offsets(meter).at(-1)!.id
    expect(code(() => complete(611, fitted))).toBe('invalidInput')
    expect(complete(611, adjusted)).toBe(711)
    expect(state()).toEqual([0, 712, false])
    // Nor the number it starts with.
    expect(code(() => complete(0, fitted))).toBe('invalidInput')
  })

  it('and a counter changed at the very moment of the last reading is not counted twice', () => {
    const { observationId } = read(1000)
    const reset = (finalCumulative: number) =>
      meters().confirmReset(ann, meter, {
        expectedRevision: meters().get(meter).revision, kind: 'replacement', effectiveAt: boat.now, reason: 'New counter',
        finalCumulative: finalCumulative * HOUR, initialPhysical: 0
      })
    reset(1000)
    expect(state()).toEqual([0, 1000, false])
    expect(code(takeBack)).toBe('resetConfirmed')
    expect(meters().readingFromObservation(observationId, meter).cumulativeReading).toBe(1000 * HOUR)
    // A reading of the new counter at that moment becomes the current one.
    read(0, boat.now)
    expect(state()).toEqual([0, 1000, false])
    read(5)
    expect(state()).toEqual([5, 1005, false])
    // The same when it was waiting, as the app suggests its time for the change.
    read(2)
    reset(1005)
    expect(state()).toEqual([2, 1007, false])
  })

  it('and a suggested reading is refused if its total is no longer the one shown', () => {
    const { observationId } = read(930)
    boat.later()
    adjust(100)
    const id = boat.create('shipkeeperTasks', { title: 'Change oil', target: vessel })
    const complete = (hours: number) => boat.services.tasks.complete(ann, id, 1, { ...today, observationId, observationTotal: hours * HOUR })
    expect(code(() => complete(930))).toBe('totalChanged')
    complete(1030)
    expect(boat.task(id).completion!.reading!.cumulativeReading).toBe(1030 * HOUR)
  })

  it('and an adjusted reading keeps its total when a feed is thinned', () => {
    const feed = boat.meter({ sourceMode: 'signalk', path: 'propulsion.port.runTime' })
    const sample = (hours: number) => meters().observeSignalK(feed, hours * HOUR, boat.later(0.25))!.observationId
    const old = sample(100)
    const current = sample(101)
    meters().adjustOffset(ann, feed, { expectedRevision: meters().get(feed).revision, offset: 50 * HOUR, reason: 'Test' })
    for (let i = 0; i < 30; i++) sample(102 + i)
    const total = (id: string) => meters().readingFromObservation(id, feed).cumulativeReading! / HOUR
    expect(total(current)).toBe(151)
    const kept = meters().observations(feed).some((o) => o.id === old)
    if (kept) expect(total(old)).toBe(100)
  })

  it('and a suggested reading keeps the total it was shown with when a newer sample arrives', () => {
    const old = read(90).observationId
    const shown = read(100).observationId
    boat.later()
    adjust(100)
    expect(state()).toEqual([100, 200, false])
    read(101)
    const total = (observationId: string) => meters().readingFromObservation(observationId, meter).cumulativeReading! / HOUR
    expect(total(shown)).toBe(200)
    // The adjustment was never about this one.
    expect(total(old)).toBe(90)
    boat.later()
    adjust(150)
    expect(total(shown)).toBe(200)
    meters().confirmReset(ann, meter, {
      expectedRevision: meters().get(meter).revision, kind: 'replacement', effectiveAt: boat.later(), reason: 'New counter',
      finalCumulative: 260 * HOUR, initialPhysical: 0
    })
    read(5)
    expect(total(shown)).toBe(200)
  })

  it('and past work waiting for a decision loses the total of a reading taken back', () => {
    const definitionId = boat.schedule({ title: 'Change oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } }, meter)
    boat.past({ dateQuality: 'unknown', reading: { meterId: meter, quality: 'actual', physicalReading: 700 * HOUR } }, { definitionId })
    boat.enable()
    const { observationId } = read(900)
    const [task] = boat.pending(definitionId)
    const result = boat.services.tasks.backfill(ann, { definitionId, completion: { ...today, observationId } })
    expect(result.outcome).toBe('reviewRequired')
    const review = () => boat.services.schedules.get(definitionId).schedule.conflict!
    expect(review().proposedDue.usage).toBe(1000 * HOUR)
    takeBack()
    expect(review().proposedDue.usage).not.toBe(1000 * HOUR)
    const { serviceTaskId } = boat.services.tasks.resolveConflict(definitionId, boat.services.schedules.get(definitionId).revision, {
      resolution: 'cancelObsolete', reason: 'Done', taskRevision: boat.task(task!.id).revision
    })
    expect(boat.task(serviceTaskId!).completion!.reading).toMatchObject({ physicalReading: 900 * HOUR, offset: null, cumulativeReading: null })
  })

  it('and nothing waiting is settled unseen if someone else entered it', () => {
    read(1000)
    const seen = read(49).observationId
    const unseen = read(51).observationId
    expect(code(() => discard([seen]))).toBe('newerReading')
    expect(code(() =>
      meters().confirmReset(ann, meter, {
        expectedRevision: meters().get(meter).revision, kind: 'reset', effectiveAt: boat.now, reason: 'Reset',
        finalCumulative: 1000 * HOUR, initialPhysical: 0, reviewedIds: [seen]
      })
    )).toBe('newerReading')
    expect(state()).toEqual([1000, 1000, true])
    discard([seen, unseen])
    expect(state()).toEqual([1000, 1000, false])
  })

  it('but new samples from a feed do not stop a review', () => {
    const feed = boat.meter({ sourceMode: 'signalk', path: 'propulsion.port.runTime' })
    const sample = (hours: number) => meters().observeSignalK(feed, hours * HOUR, boat.later())!
    sample(1000)
    const seen = sample(1).observationId
    sample(2)
    meters().dismissReadings(feed, meters().get(feed).revision, 'held', undefined, [seen])
    expect(meters().get(feed).reviewPending).toBe(false)
  })
})

describe('documents linked while someone else decides (D26, D76)', () => {
  const document = (title: string) => boat.create('shipkeeperDocuments', { title, type: 'invoice', sourceKind: 'external', locator: 'Binder' })
  let [first, second, id] = ['', '', '']
  beforeEach(() => {
    first = document('Yard invoice')
    second = document('Parts invoice')
    id = boat.past({ ...today, documentIds: [first] })
  })

  it('make a correction that has not seen them ask again', () => {
    const { revision } = boat.task(id)
    boat.services.catalog.link('task', id, second)
    expect(code(() => boat.services.tasks.correct(ann, id, revision, { documentIds: [first] }))).toBe('staleRevision')
    expect(boat.task(id).documentIds.toSorted()).toEqual([first, second].toSorted())
    // Linking one that is already there changes nothing.
    const now = boat.task(id).revision
    boat.services.catalog.link('task', id, second)
    expect(boat.task(id).revision).toBe(now)
    boat.services.catalog.unlink('task', id, second)
    expect(boat.task(id).revision).toBe(now + 1)
  })

  it('change the version an export was previewed with', () => {
    const version = () => previewExport(boat.services, { format: 'csv', scope: 'all' }).servicesVersion
    const versions = [version()]
    boat.services.catalog.link('task', id, second)
    versions.push(version())
    boat.services.catalog.unlink('task', id, first)
    versions.push(version())
    expect(new Set(versions).size).toBe(3)
  })

  it('raise the revision once for a whole completion or correction', () => {
    const task = boat.create('shipkeeperTasks', { title: 'Fix leak', target: vessel })
    boat.services.tasks.complete(ann, task, 1, { ...today, documentIds: [first, second] })
    expect(boat.task(task).revision).toBe(2)
    boat.services.tasks.correct(ann, task, 2, { documentIds: [] })
    expect(boat.task(task).revision).toBe(3)
  })
})

describe('what a schedule review says happened (D25, D27)', () => {
  let definitionId: string
  beforeEach(() => void (definitionId = boat.schedule({ title: 'Wax the hull', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } })))
  const past = (serviceDate: string) => boat.past({ serviceDate, dateQuality: 'actual' }, { definitionId })
  const review = () => boat.services.schedules.get(definitionId).schedule.conflict

  it('an undo names the later service that already covers the work', () => {
    past('2026-11-01')
    boat.enable()
    const [task] = boat.pending(definitionId)
    boat.enable(false)
    boat.services.tasks.complete(ann, task!.id, task!.revision, { serviceDate: '2026-12-01', dateQuality: 'actual' })
    const later = past('2027-01-10')
    boat.services.tasks.undo(task!.id, boat.task(task!.id).revision)
    expect(review()).toMatchObject({ cause: 'undo', serviceTaskId: later, proposedService: null })
  })

  it('a deleted entry is named as one, and a correction as the other', () => {
    const entry = past('2026-11-01')
    const newer = past('2026-12-05')
    boat.enable()
    expect(boat.pending(definitionId)).toHaveLength(1)
    boat.services.tasks.correct(ann, newer, 1, { serviceDate: '2026-12-01' })
    expect(review()).toMatchObject({ cause: 'correction', serviceTaskId: newer })
    boat.services.tasks.deleteEntry(newer, boat.task(newer).revision)
    expect(review()).toMatchObject({ cause: 'deletion', serviceTaskId: null })
    expect(boat.task(entry).state).toBe('completed')
    // A typo fixed elsewhere is not what this is about.
    boat.services.tasks.correct(ann, entry, boat.task(entry).revision, { notes: 'Two coats' })
    expect(review()).toMatchObject({ cause: 'deletion', serviceTaskId: null })
  })

  it('never names a service that was deleted, even if nothing moves', () => {
    past('2025-06-01')
    const other = past('2026-01-10')
    const entry = past('2026-11-10')
    boat.enable()
    expect(boat.pending(definitionId)).toHaveLength(1)
    boat.services.tasks.correct(ann, entry, 1, { serviceDate: '2025-01-10' })
    expect(review()).toMatchObject({ cause: 'correction', serviceTaskId: entry })
    boat.services.tasks.deleteEntry(entry, boat.task(entry).revision)
    expect(review()).toMatchObject({ cause: 'deletion', serviceTaskId: null })
    expect(boat.task(other).state).toBe('completed')
  })

  it('a correction keeps the scheduled date it was entered for, after the dates have changed', () => {
    const fixed = boat.schedule({ title: 'Inspect raft', calendar: { kind: 'fixedAnnual', firstDate: '2026-11-01' } })
    const id = boat.past({ serviceDate: '2026-11-02', dateQuality: 'actual' }, { definitionId: fixed })
    expect(boat.task(id).completion!.fixedDate).toBe('2026-11-01')
    const { revision } = boat.services.schedules.get(fixed)
    boat.services.schedules.put(fixed, { revision, ownProcedure: { title: 'Inspect raft', calendar: { kind: 'fixedAnnual', firstDate: '2026-11-15' } } })
    const correct = (fixedDate: string) => boat.services.tasks.correct(ann, id, boat.task(id).revision, { serviceDate: '2026-10-30', fixedDate })
    correct('2026-11-01')
    expect(boat.task(id).completion).toMatchObject({ serviceDate: '2026-10-30', fixedDate: '2026-11-01' })
    expect(code(() => correct('2026-12-01'))).toBe('invalidInput')
  })
})

it('D80: a schedule that comes back says whether it stays suspended', () => {
  const model = (modelNumber: string) => boat.create('shipkeeperModels', { manufacturer: 'Test', modelNumber })
  const [a, b] = [model('A'), model('B')]
  boat.create('shipkeeperTemplates', { modelId: a, procedure: { title: 'Service', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  const unit = boat.component('Engine', { modelId: a })
  const [schedule] = boat.services.schedules.list({ componentId: unit })
  const { lifecycle, schedules, tasks } = boat.services
  const change = (modelId: string) => {
    const review = lifecycle.reviewModelChange(unit, modelId)
    lifecycle.changeModel(unit, { expectedRevision: review.revision, modelId })
    return review.incoming.map(({ reactivates, status }) => [reactivates, status])
  }
  tasks.suspend(schedule!.id, schedule!.revision)
  expect(change(b)).toEqual([])
  expect(change(a)).toEqual([[schedule!.id, 'suspended']])
  expect(schedules.get(schedule!.id).status).toBe('suspended')
})
