// Raising the priority of serious scheduled work that stays overdue (D125).
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DefinitionInput } from '../../src/service/schedules.js'
import { Services } from '../../src/service/services.js'
import { Database } from '../../src/storage/database.js'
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

const generation = () => boat.services.generation
const run = () => generation().runNow()
const setDays = (raisePriorityAfterDays: number | null) =>
  generation().updateSettings({ expectedRevision: generation().settings().revision, raisePriorityAfterDays })
/** Work that is due on a date, and serious unless the test says otherwise. */
const dueOn = (firstDate: string, more: DefinitionInput = {}) =>
  boat.create('shipkeeperDefinitions', { target: vessel, severity: 'major', ownProcedure: { title: 'Inspect the hoses', calendar: { kind: 'fixedAnnual', firstDate } }, ...more })
const every100h = { title: 'Change oil', usage: { quantity: runtime, interval: 100 * HOUR } }
const read = (meterId: string, hours: number, observedAt = boat.later()) =>
  boat.services.meters.observeManually(ann, meterId, { physicalReading: hours * HOUR, observedAt })
const only = (definitionId: string) => {
  const open = boat.pending(definitionId)
  expect(open).toHaveLength(1)
  return open[0]!
}
const priority = (definitionId: string) => only(definitionId).priority
const outcomeOf = (result: { details: Array<{ definitionId: string; outcome: string }> }, id: string) => result.details.find((d) => d.definitionId === id)!.outcome

describe('days (D125)', () => {
  it('raises a task on day 31 and not on day 30, once, and leaves its schedule alone', async () => {
    const id = dueOn('2027-01-15')
    await run()
    const { id: taskId, revision } = only(id)
    boat.at('2027-02-14T23:00:00Z')
    expect(await run()).toMatchObject({ raisedCount: 0, reusedCount: 1 })
    expect(only(id)).toMatchObject({ revision, priority: 'normal', priorityRaised: null })

    boat.at('2027-02-15T00:05:00Z')
    const changed: string[] = []
    boat.services.core.onChanges((changes) => changed.push(...changes.map((c) => `${c.type}/${c.id} ${(c.value as { priority?: string }).priority}`)))
    const result = await run()
    expect(result).toMatchObject({ outcome: 'succeeded', createdCount: 0, raisedCount: 1, reusedCount: 0, details: [{ definitionId: id, outcome: 'raised', taskId }] })
    expect(only(id)).toMatchObject({ id: taskId, revision: revision + 1, priority: 'high', severity: 'major', priorityRaised: { at: '2027-02-15T00:05:00.000Z', afterDays: 30 } })
    expect(changed).toContain(`shipkeeperTasks/${taskId} high`)
    expect(boat.services.schedules.get(id).priority).toBe('normal')

    // Again on the same day, and later. Past runs keep what they did.
    expect(await run()).toMatchObject({ raisedCount: 0, reusedCount: 1 })
    expect(generation().runs().items.slice(0, 3).map((r) => r.raisedCount)).toEqual([0, 1, 0])
    expect(generation().run(result.id).details[0]).toMatchObject({ outcome: 'raised', taskId })
    boat.at('2027-05-01T12:00:00Z')
    expect(await run()).toMatchObject({ raisedCount: 0, reusedCount: 1 })
    expect(only(id).revision).toBe(revision + 1)
  })

  it('counts from the day the task was created when it was overdue long before that', async () => {
    const id = dueOn('2019-05-01')
    expect(await run()).toMatchObject({ createdCount: 1, raisedCount: 0 })
    boat.at('2027-02-14T12:00:00Z')
    await run()
    expect(priority(id)).toBe('normal')
    boat.at('2027-02-15T12:00:00Z')
    await run()
    expect(priority(id)).toBe('high')
  })

  it('counts from the due date when the task was created before it', async () => {
    const id = dueOn('2027-01-25', { calendarLeadDays: 20 })
    await run()
    only(id)
    boat.at('2027-02-24T12:00:00Z')
    await run()
    expect(priority(id)).toBe('normal')
    boat.at('2027-02-25T12:00:00Z')
    await run()
    expect(priority(id)).toBe('high')
  })

  it('counts days by the calendar aboard', async () => {
    boat.dispose()
    boat = new Boat('2027-01-15T12:00:00Z', 'Pacific/Auckland')
    // It is January 16 there, and the task is created on that day.
    const id = dueOn('2026-06-01')
    await run()
    // February 15 there, which is day 30.
    boat.at('2027-02-15T10:59:00Z')
    await run()
    expect(priority(id)).toBe('normal')
    boat.at('2027-02-15T11:01:00Z')
    await run()
    expect(priority(id)).toBe('high')
  })
})

describe('which tasks (D125)', () => {
  it('raises only normal priority of critical or major severity', async () => {
    const make = (more: DefinitionInput) => dueOn('2027-01-15', more)
    const raised = [make({ severity: 'critical' }), make({ severity: 'major' })]
    const left = (
      [
        { severity: 'minor' }, { severity: 'cosmetic' }, { severity: null },
        { severity: 'critical', priority: 'low' }, { severity: 'critical', priority: 'high' }, { severity: 'major', priority: 'urgent' }
      ] as const
    ).map((more) => [make(more), more] as const)
    await run()
    const oneOff = boat.create('shipkeeperTasks', { title: 'Fix the leak', target: vessel, severity: 'critical', due: { date: '2026-01-01' } })
    boat.at('2027-06-01T12:00:00Z')
    expect(await run()).toMatchObject({ raisedCount: 2, reusedCount: 6 })
    expect(raised.map(priority)).toEqual(['high', 'high'])
    for (const [id, { priority = 'normal' }] of left.map(([id, more]) => [id, { priority: 'normal', ...more }] as const)) {
      expect(only(id)).toMatchObject({ priority, priorityRaised: null, revision: 1 })
    }
    expect(boat.task(oneOff)).toMatchObject({ priority: 'normal', priorityRaised: null })
  })

  it("goes by the task's own severity, not that of its schedule", async () => {
    const [up, down] = [dueOn('2027-01-15', { severity: 'minor' }), dueOn('2027-01-15')]
    await run()
    for (const [id, severity] of [[up, 'critical'], [down, 'minor']] as const) {
      const { id: taskId, revision } = only(id)
      boat.create('shipkeeperTasks', { revision, severity }, taskId)
    }
    boat.at('2027-03-01T12:00:00Z')
    await run()
    expect([up, down].map(priority)).toEqual(['high', 'normal'])
  })

  it('leaves alone what is only due, such as work that the owner called due now', async () => {
    const id = boat.create('shipkeeperDefinitions', { target: vessel, severity: 'critical', ownProcedure: { title: 'Check the seacocks', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    boat.services.schedules.setBaseline(id, 1, { choice: 'dueNow' })
    await run()
    boat.at('2027-06-01T12:00:00Z')
    await run()
    expect([boat.forecast(id).status, priority(id)]).toEqual(['due', 'normal'])
  })

  it('waits while past service that was entered late is under review, as everything automatic does (D25)', async () => {
    const id = boat.create('shipkeeperDefinitions', { target: vessel, severity: 'major', ownProcedure: { title: 'Service the raft', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    boat.past({ serviceDate: '2026-01-10', dateQuality: 'actual' }, { definitionId: id })
    await run()
    const { id: taskId } = only(id)
    expect(boat.services.tasks.backfill(ann, { definitionId: id, completion: { serviceDate: '2026-01-12', dateQuality: 'actual' } })).toMatchObject({ outcome: 'reviewRequired' })
    boat.at('2027-03-01T12:00:00Z')
    expect(outcomeOf(await run(), id)).toBe('skipped')
    expect(boat.task(taskId).priority).toBe('normal')
    const { revision, schedule } = boat.services.schedules.get(id)
    boat.services.tasks.resolveConflict(id, revision, { resolution: 'reschedule', taskRevision: schedule.conflict!.taskRevision })
    expect(outcomeOf(await run(), id)).toBe('raised')
    expect(boat.task(taskId).priority).toBe('high')
  })
})

describe('meters (D125)', () => {
  /** Due at 1,000 h, with the last service at 900 h. */
  function oil(more: DefinitionInput = {}, maxAgeSeconds: number | null = null) {
    const meterId = boat.meter({ maxAgeSeconds })
    const id = boat.create('shipkeeperDefinitions', { target: vessel, severity: 'major', meterId, ownProcedure: every100h, ...more })
    boat.services.schedules.setBaseline(id, 1, { choice: 'baseline', cumulativeReading: 900 * HOUR })
    return { id, meterId }
  }

  it('counts from the first reading over the due point, not from the one at it or the latest', async () => {
    const { id, meterId } = oil()
    boat.at('2027-01-20T12:00:00Z')
    read(meterId, 1000)
    await run()
    expect(boat.forecast(id).status).toBe('due')
    boat.at('2027-02-10T12:00:00Z')
    read(meterId, 1001)
    boat.at('2027-03-01T12:00:00Z')
    read(meterId, 1040)
    boat.at('2027-03-12T12:00:00Z')
    await run()
    expect(priority(id)).toBe('normal')
    boat.at('2027-03-13T12:00:00Z')
    await run()
    expect(priority(id)).toBe('high')
  })

  it('counts from the task when the meter had passed the due point some time before it was created', async () => {
    const { id, meterId } = oil()
    read(meterId, 1200)
    boat.at('2027-04-01T12:00:00Z')
    await run()
    boat.at('2027-05-01T12:00:00Z')
    await run()
    expect(priority(id)).toBe('normal')
    boat.at('2027-05-02T12:00:00Z')
    await run()
    expect(priority(id)).toBe('high')
  })

  it('goes by an old reading that shows it already, and by no reading that does not', async () => {
    const [over, under] = [oil({}, 7 * 86_400), oil({ usageLead: 20 * HOUR }, 7 * 86_400)]
    read(over.meterId, 1010)
    read(under.meterId, 990)
    await run()
    boat.at('2027-06-01T12:00:00Z')
    await run()
    expect(boat.services.meters.get(over.meterId).freshness).toBe('stale')
    expect([over.id, under.id].map(priority)).toEqual(['high', 'normal'])
  })

  it('goes by whichever of the date and the meter came first', async () => {
    const both = { ownProcedure: { ...every100h, calendar: { kind: 'elapsed', interval: 12, unit: 'month' } } } as const
    const meters = [boat.meter(), boat.meter()]
    const ids = meters.map((meterId) => {
      const id = boat.create('shipkeeperDefinitions', { target: vessel, severity: 'major', meterId, calendarLeadDays: 60, ...both })
      // Due on March 1, or at 1,000 h.
      boat.services.schedules.setBaseline(id, 1, { choice: 'baseline', date: '2026-03-01', cumulativeReading: 900 * HOUR })
      return id
    })
    await run()
    boat.at('2027-02-01T12:00:00Z')
    read(meters[0]!, 1001)
    // 31 days after February 1.
    boat.at('2027-03-04T12:30:00Z')
    await run()
    expect(ids.map(priority)).toEqual(['high', 'normal'])
    boat.at('2027-03-20T12:00:00Z')
    read(meters[1]!, 1001)
    // 31 days after March 1.
    boat.at('2027-04-01T12:30:00Z')
    await run()
    expect(ids.map(priority)).toEqual(['high', 'high'])
  })

  it('counts every reading with the last adjustment of its counter', async () => {
    const [shifted, discarded] = [oil({ usageLead: 100 * HOUR }), oil({ usageLead: 100 * HOUR })]
    const { meters } = boat.services
    const adjust = (meterId: string, offset: number) => meters.adjustOffset(ann, meterId, { expectedRevision: meters.get(meterId).revision, offset: offset * HOUR, reason: 'Wrong start' })
    read(shifted.meterId, 1040)
    read(discarded.meterId, 900)
    await run()
    boat.at('2027-01-20T12:00:00Z')
    // So it was at 990 h on the 15th, and first over 1,000 h today.
    read(shifted.meterId, 1100)
    adjust(shifted.meterId, -50)
    // The reading that was adjusted goes. The one before it counts 1,050 h with that adjustment.
    const { observationId } = read(discarded.meterId, 950)
    adjust(discarded.meterId, 150)
    meters.dismissReadings(discarded.meterId, meters.get(discarded.meterId).revision, 'lastAccepted', observationId)
    expect(meters.get(discarded.meterId).cumulativeReading).toBe(1050 * HOUR)
    boat.at('2027-02-15T14:00:00Z')
    await run()
    expect([shifted.id, discarded.id].map(priority)).toEqual(['normal', 'high'])
    boat.at('2027-02-20T14:00:00Z')
    await run()
    expect(priority(shifted.id)).toBe('high')
  })

  it('is not put off by a lower reading that was entered late', async () => {
    const { id, meterId } = oil()
    boat.at('2027-01-20T12:00:00Z')
    read(meterId, 1010)
    boat.at('2027-02-10T12:00:00Z')
    read(meterId, 1020)
    // Mistyped, for a day between the two.
    read(meterId, 101, '2027-02-01T12:00:00Z')
    boat.at('2027-02-20T12:00:00Z')
    await run()
    expect(priority(id)).toBe('normal')
    boat.at('2027-03-23T12:00:00Z')
    await run()
    expect(priority(id)).toBe('high')
  })

  it('reads old numbers as they count now, and a changed counter by its final total', async () => {
    const [adjusted, replaced] = [oil({ usageLead: 100 * HOUR }), oil({ usageLead: 100 * HOUR })]
    read(adjusted.meterId, 1100)
    read(replaced.meterId, 950)
    await run()
    const { meters } = boat.services
    // The counter ran 200 h ahead, so nothing was overdue yet.
    boat.at('2027-01-16T12:00:00Z')
    meters.adjustOffset(ann, adjusted.meterId, { expectedRevision: meters.get(adjusted.meterId).revision, offset: -200 * HOUR, reason: 'Wrong start' })
    boat.at('2027-02-20T12:00:00Z')
    meters.confirmReset(ann, replaced.meterId, {
      expectedRevision: meters.get(replaced.meterId).revision, kind: 'replacement', effectiveAt: '2027-02-01T12:00:00Z', reason: 'New counter', finalCumulative: 1005 * HOUR, initialPhysical: 0
    })
    read(replaced.meterId, 10)
    read(adjusted.meterId, 1210)
    await run()
    expect([adjusted.id, replaced.id].map((id) => boat.forecast(id).status)).toEqual(['overdue', 'overdue'])
    boat.at('2027-03-03T12:00:00Z')
    await run()
    expect([adjusted.id, replaced.id].map(priority)).toEqual(['normal', 'normal'])
    // 31 days after the old counter came off, and 12 after the other one passed the due point.
    boat.at('2027-03-04T12:00:00Z')
    await run()
    expect([adjusted.id, replaced.id].map(priority)).toEqual(['normal', 'high'])
    boat.at('2027-03-23T13:00:00Z')
    await run()
    expect(priority(adjusted.id)).toBe('high')
  })
})

describe('what someone sets themselves (D125)', () => {
  const raised = async () => {
    const id = dueOn('2027-01-15')
    await run()
    boat.at('2027-03-01T12:00:00Z')
    await run()
    expect(priority(id)).toBe('high')
    return id
  }
  const edit = (id: string, change: object) => boat.create('shipkeeperTasks', { revision: boat.task(id).revision, ...change }, id)

  it('never raises a task again that was set back to normal', async () => {
    const id = await raised()
    const { id: taskId } = only(id)
    edit(taskId, { priority: 'normal' })
    boat.later(24 * 60)
    expect(outcomeOf(generation().preview(), id)).toBe('reused')
    expect(outcomeOf(await run(), id)).toBe('reused')
    boat.restart()
    await run()
    expect(boat.task(taskId)).toMatchObject({ priority: 'normal', priorityRaised: null })
    // High is then their own choice.
    edit(taskId, { priority: 'high' })
    expect(boat.task(taskId)).toMatchObject({ priority: 'high', priorityRaised: null })
  })

  it('says that it was raised through other edits, and when it is done and undone', async () => {
    const { id: taskId } = only(await raised())
    const { priorityRaised } = boat.task(taskId)
    // A client may send back all it has read.
    edit(taskId, { notes: 'Parts are ordered', priority: 'high', priorityRaised })
    expect(boat.task(taskId)).toMatchObject({ notes: 'Parts are ordered', priorityRaised: { afterDays: 30 } })
    expect(() => edit(taskId, { priorityRaised: null })).toThrow(expect.objectContaining({ code: 'managedField' }))
    const { tasks } = boat.services
    tasks.complete(ann, taskId, boat.task(taskId).revision, { serviceDate: '2027-03-01', dateQuality: 'actual' })
    expect(boat.task(taskId)).toMatchObject({ state: 'completed', priorityRaised })
    tasks.undo(taskId, boat.task(taskId).revision)
    expect(boat.task(taskId)).toMatchObject({ state: 'pending', priority: 'high', priorityRaised })
  })

  it('starts afresh with the next task of the schedule', async () => {
    const id = await raised()
    const { id: taskId, revision } = only(id)
    boat.services.tasks.complete(ann, taskId, revision, { serviceDate: '2027-03-01', dateQuality: 'actual' })
    boat.at('2028-01-15T12:00:00Z')
    await run()
    expect(only(id)).toMatchObject({ priority: 'normal', priorityRaised: null })
    boat.at('2028-02-15T12:00:00Z')
    await run()
    expect(only(id)).toMatchObject({ priority: 'high' })
  })
})

describe('the setting (D125)', () => {
  it('starts at 30 days, takes 1 or more, and is off when empty', async () => {
    const id = dueOn('2027-01-15')
    await run()
    expect(generation().settings().raisePriorityAfterDays).toBe(30)
    for (const wrong of [0, -1, 1.5, NaN]) await expect(setDays(wrong)).rejects.toMatchObject({ code: 'invalidInput', fields: { raisePriorityAfterDays: expect.any(String) } })
    await setDays(null)
    boat.at('2028-01-01T12:00:00Z')
    expect(generation().preview().raisedCount).toBe(0)
    expect(await run()).toMatchObject({ raisedCount: 0, reusedCount: 1 })
    expect(priority(id)).toBe('normal')
    // Another setting leaves it off, and so does a restart.
    await generation().updateSettings({ expectedRevision: generation().settings().revision, retentionDays: 60 })
    boat.restart()
    expect(generation().settings()).toMatchObject({ raisePriorityAfterDays: null, retentionDays: 60 })
    // Far more than any calendar has. It raises nothing, and breaks nothing.
    await setDays(9_000_000)
    expect(await run()).toMatchObject({ outcome: 'succeeded', raisedCount: 0 })
    await setDays(1)
    expect(await run()).toMatchObject({ raisedCount: 1 })
    expect(only(id).priorityRaised).toMatchObject({ afterDays: 1 })
  })

  it('goes with a copy of the records on another server, and so does the mark of each task', async () => {
    const [kept, back] = [dueOn('2027-01-15'), dueOn('2027-01-15')]
    await run()
    await setDays(20)
    boat.at('2027-03-01T12:00:00Z')
    await run()
    const taskId = only(back).id
    boat.create('shipkeeperTasks', { revision: only(back).revision, priority: 'normal' }, taskId)
    const dir = mkdtempSync(join(tmpdir(), 'shipkeeper-copy-'))
    const { now } = boat
    boat.services.generation.stop()
    cpSync(boat.dir, dir, { recursive: true })
    const db = new Database(join(dir, 'shipkeeper.sqlite'))
    try {
      const copy = new Services(db, { clock: { now: () => new Date(Date.parse(now) + 86_400_000), timeZone: () => 'UTC' }, timers: { set: () => 0, clear() {} } })
      expect(copy.generation.settings().raisePriorityAfterDays).toBe(20)
      expect(await copy.generation.runNow()).toMatchObject({ raisedCount: 0, reusedCount: 2 })
      expect(copy.tasks.list({ definitionId: kept })).toMatchObject([{ priority: 'high', priorityRaised: { afterDays: 20 } }])
      expect(copy.tasks.get(taskId)).toMatchObject({ priority: 'normal', priorityRaised: null })
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('which runs (D125)', () => {
  it('previews what a run raises, also while automatic tasks are off, and stores nothing', async () => {
    const id = dueOn('2027-01-15')
    await run()
    const { id: taskId, revision } = only(id)
    boat.at('2027-03-01T12:00:00Z')
    expect(generation().settings().enabled).toBe(false)
    const changes: unknown[] = []
    const stop = boat.services.core.onChanges((c) => changes.push(...c))
    expect(generation().preview()).toMatchObject({ raisedCount: 1, reusedCount: 0, details: [{ outcome: 'raised', taskId }] })
    expect(boat.task(taskId)).toMatchObject({ revision, priority: 'normal', priorityRaised: null })
    expect([changes, generation().runs().total]).toEqual([[], 1])
    stop()
    expect(await run()).toMatchObject({ raisedCount: 1 })
    expect(generation().settings().enabled).toBe(false)
  })

  it('raises when automatic tasks are turned on and at startup, but not after a single change', async () => {
    const [first, second] = [dueOn('2027-01-15'), dueOn('2027-02-15')]
    await run()
    boat.at('2027-03-01T12:00:00Z')
    expect(await boat.enable()).toMatchObject({ trigger: 'enable', raisedCount: 1, createdCount: 1 })
    expect([first, second].map(priority)).toEqual(['high', 'normal'])
    boat.at('2027-06-01T12:00:00Z')
    const { revision } = boat.services.schedules.get(second)
    boat.create('shipkeeperDefinitions', { revision, category: 'inspection' }, second)
    expect(generation().evaluateDefinitions([second], 'change')).toBeNull()
    expect(priority(second)).toBe('normal')
    boat.restart()
    expect(generation().runs().items[0]).toMatchObject({ trigger: 'startup', raisedCount: 1 })
    expect(priority(second)).toBe('high')
  })

  it('leaves a task that has just come back to the list for the next run', async () => {
    const id = dueOn('2027-02-01', { calendarLeadDays: 30 })
    await run()
    const { id: taskId, revision } = only(id)
    boat.services.tasks.returnToForecast(taskId, revision)
    boat.at('2027-04-01T12:00:00Z')
    expect(await run()).toMatchObject({ reactivatedCount: 1, raisedCount: 0 })
    expect(await run()).toMatchObject({ reactivatedCount: 0, raisedCount: 1 })
    expect(boat.task(taskId).priority).toBe('high')
  })
})
