// How the toolkit follows the server's rules about waiting readings, reviews,
// links and schedules that come back.
import { readFileSync } from 'node:fs'
import { afterAll, describe, expect, it } from 'vitest'
import { type Boat, cleanUpBoats, correct, done, newBoat, open, outcome, sandboxOf, toolsFor } from './toolkit-boat.js'
import { type Api, HOUR, Workspace } from './toolkit-helpers.js'

afterAll(cleanUpBoats)
const planText = (r: any) => readFileSync(r.out.path, 'utf8')
const vessel = { kind: 'vessel' }
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const revision = async (api: Api, type: string, id: string) => (await api.get(type, id)).revision
const document = (api: Api, title: string) => api.create('Documents', { title, type: 'invoice', sourceKind: 'external', locator: 'Binder' })
const complete = async (api: Api, taskId: string, completion: object) =>
  api.call('completeTask', { taskId, expectedRevision: await revision(api, 'Tasks', taskId), completion: { dateQuality: 'actual', ...completion } })

/** A workspace whose sandbox holds what the vessel holds now. */
async function copyOf(b: Boat) {
  const w = new Workspace(b.server.token('writer'))
  await w.ok('pull', '--from', b.proxy.origin)
  const sandbox = await sandboxOf(w)
  const seeded = await w.ok('populate', '--baseline')
  return { w, sandbox, seeded, tools: toolsFor(w, b) }
}

describe('readings waiting aboard', () => {
  it('are shown and settled with a counter change, but never one that came later', async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const meter = await b.vessel.create('Meters', { componentId: await b.vessel.unit(), displayName: 'Hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    const enter = async (api: Api, hours: number, minutes: number) => (await api.call('recordReading', { meterId: meter, physicalReading: hours * HOUR, observedAt: ago(minutes) })).observationId
    await enter(b.vessel, 1000, 90)
    const job = await b.vessel.create('Tasks', { title: 'Change oil', target: vessel })
    const { w, sandbox, tools } = await copyOf(b)
    const early = await enter(b.vessel, 49, 80)
    const at = ago(20)
    const reading = { meterId: meter, quality: 'actual', physicalReading: 52 * HOUR, observedAt: at }
    await complete(b.vessel, job, { serviceDate: at.slice(0, 10), reading, updateCurrentMeter: true })
    const waited = async () => (await b.vessel.get('Tasks', job)).completion.reading
    expect(await waited()).toMatchObject({ physicalReading: 52 * HOUR, cumulativeReading: null })

    await sandbox.call('confirmMeterReset', { meterId: meter, expectedRevision: await revision(sandbox, 'Meters', meter), kind: 'replacement', effectiveAt: ago(40), reason: 'New counter', finalCumulative: 1000 * HOUR, initialPhysical: 50 * HOUR })
    const first = await tools.plan()
    const text = planText(first)
    for (const part of ['Readings waiting for review aboard', 'discards the waiting reading, taken before the counter change: 49 h', 'moves to the new counter, if it fits, the waiting reading: 52 h', 'the total, of the service: Change oil']) expect(text).toContain(part)

    let late = ''
    b.proxy.once({ match: (method, path) => method === 'POST' && path.endsWith('/reset'), before: async () => void (late = await enter(b.vessel, 53, 5)) })
    const stopped = await tools.apply(first.out.id)
    expect([stopped.code, stopped.out.state, stopped.out.requests]).toEqual([2, 'replanned', 0])
    expect(stopped.out.error).toBeUndefined()
    expect((await b.vessel.get('Meters', meter)).currentOffset).toBe(0)

    const again = await tools.plan()
    expect(planText(again)).toContain('the waiting reading: 53 h')
    expect(outcome(await tools.apply(again.out.id))).toEqual(done)
    const status = Object.fromEntries((await b.vessel.call('listReadings', { meterId: meter })).map((o: any) => [o.id, o.status]))
    expect([status[early], status[late]]).toEqual(['dismissed', 'accepted'])
    expect(await waited()).toMatchObject({ offset: 950 * HOUR, cumulativeReading: 1002 * HOUR })
    expect((await w.ok('verify', '--to', b.proxy.origin)).ok).toBe(true)
  })
})

describe('a replaced hour meter', () => {
  it.each([['while nothing waits aboard', false], ['while a reading of the new one waits aboard', true]])('and its readings go aboard without a question, %s', async (_, waits) => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const meter = await b.vessel.create('Meters', { componentId: await b.vessel.unit(), displayName: 'Hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    const enter = async (api: Api, hours: number, minutes: number) => api.call('recordReading', { meterId: meter, physicalReading: hours * HOUR, observedAt: ago(minutes) })
    await enter(b.vessel, 1000, 90)
    const { w, sandbox, tools } = await copyOf(b)
    if (waits) expect((await enter(b.vessel, 3, 30)).status).toBe('held')
    await sandbox.call('confirmMeterReset', { meterId: meter, expectedRevision: await revision(sandbox, 'Meters', meter), kind: 'replacement', effectiveAt: ago(60), reason: 'New counter', finalCumulative: 1000 * HOUR, initialPhysical: 2 * HOUR })
    for (const [hours, minutes] of [[2.5, 40], [4, 10]] as const) expect((await enter(sandbox, hours, minutes)).status).toBe('accepted')
    // Readings entered in the sandbox count as trials until the owner says otherwise.
    await tools.plan()
    w.decide({ [`shipkeeperMeters/${meter}/reading`]: { choose: 'sandbox' } })
    const { out } = await tools.plan()
    expect([out.conflicts, out.changes, out.steps]).toEqual([[], 1, 2])
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect(await b.vessel.get('Meters', meter)).toMatchObject({ physicalReading: 4 * HOUR, cumulativeReading: 1002 * HOUR, reviewPending: false })
    expect((await tools.plan()).out.changes).toBe(0)
  })

  it.each([
    ['the last reading of the old counter', 1010, 70, 1010],
    ['a reading of the new counter', 3, 20, 1013]
  ])('goes from setup.json to the vessel together with %s', async (_, value, minutes, total) => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const [systemId, locationId] = [await b.vessel.create('Systems', { name: 'Power' }), await b.vessel.create('Locations', { name: 'Hold' })]
    const engine = await b.vessel.create('Components', { displayName: 'Engine', systemIds: [systemId], locationId })
    const meter = await b.vessel.create('Meters', { componentId: engine, displayName: 'Hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    await b.vessel.call('recordReading', { meterId: meter, physicalReading: 1000 * HOUR, observedAt: ago(90) })
    const { w, tools } = await copyOf(b)
    const hours = (value: number) => ({ value, unit: 'h' })
    w.write('setup.json', {
      format: 1,
      systems: [{ key: 's', id: systemId, name: 'Power' }],
      locations: [{ key: 'l', id: locationId, name: 'Hold' }],
      components: [{ key: 'e', id: engine, name: 'Engine', location: 'l', systems: ['s'] }],
      meters: [{
        key: 'hours', id: meter, name: 'Hours', component: 'e', quantity: { kind: 'runtime' }, sourceMode: 'manual',
        currentReading: { ...hours(value), observedAt: ago(minutes) },
        changes: [{ kind: 'replacement', effectiveAt: ago(50), reason: 'New counter', finalCumulative: hours(1010), initialPhysical: hours(0) }]
      }]
    })
    expect((await w.ok('populate')).conflicts).toEqual([])
    const { out } = await tools.plan()
    expect(out.conflicts).toEqual([])
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect((await b.vessel.get('Meters', meter)).cumulativeReading).toBe(total * HOUR)
    const [newest] = await b.vessel.call('listReadings', { meterId: meter })
    expect([newest.physicalReading, newest.cumulativeReading]).toEqual([value * HOUR, total * HOUR])
  })
})

describe('a service reading without a total', () => {
  it('is copied and sent without one, and never gets an invented one', async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const meter = await b.vessel.create('Meters', { componentId: await b.vessel.unit(), displayName: 'Hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    await b.vessel.call('recordReading', { meterId: meter, physicalReading: 600 * HOUR, observedAt: ago(90) })
    const [aboard, here] = [await b.vessel.create('Tasks', { title: 'Change oil', target: vessel }), await b.vessel.create('Tasks', { title: 'Grease pump', target: vessel })]
    const wait = async (api: Api, id: string) => {
      const at = ago(10)
      await complete(api, id, { serviceDate: at.slice(0, 10), reading: { meterId: meter, quality: 'actual', physicalReading: 5 * HOUR, observedAt: at }, updateCurrentMeter: true })
    }
    await wait(b.vessel, aboard)
    const { sandbox, seeded, tools, w } = await copyOf(b)
    expect([seeded.failed, seeded.limits]).toEqual([[], [expect.stringContaining('Change oil')]])
    expect((await sandbox.get('Tasks', aboard)).completion.reading?.cumulativeReading ?? null).toBeNull()
    expect((await tools.plan()).out.changes).toBe(0)

    await wait(sandbox, here)
    const plan = await tools.plan()
    expect(planText(plan)).toMatch(/Grease pump.*its reading of 5 h has no total/)
    expect(outcome(await tools.apply(plan.out.id))).toEqual(done)
    const sent = (await b.vessel.get('Tasks', here)).completion
    expect([sent.serviceDate, sent.reading?.physicalReading ?? null]).toEqual([expect.any(String), null])

    // The sandbox's own entry has a total, while the one aboard still waits.
    await correct(sandbox, aboard, { reading: { meterId: meter, quality: 'actual', physicalReading: 5 * HOUR } })
    const asked = open(await tools.plan())
    expect(asked).toEqual([expect.objectContaining({ group: 'reading', shown: expect.objectContaining({ vessel: expect.stringContaining('without a total') }) })])
    w.decide({ [asked[0].id]: { choose: 'vessel' } })
    const kept = await tools.plan()
    expect([kept.out.unresolved, kept.out.changes]).toEqual([0, 0])
  })
})

describe('a review that an undo raised aboard', () => {
  it('is left to the crew, even if this plan corrects the service it names', async () => {
    const b = await newBoat()
    const id = await b.vessel.create('Definitions', { target: vessel, ownProcedure: { title: 'Wax the hull', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
    const past = async (serviceDate: string) => (await b.vessel.call('recordService', { definitionId: id, completion: { serviceDate, dateQuality: 'actual' } })).task.id
    await past('2026-06-01')
    const { task } = await b.vessel.call('createNextOccurrence', { definitionId: id })
    await complete(b.vessel, task.id, { serviceDate: '2026-07-01' })
    const later = await past('2026-08-10')
    const { sandbox, tools } = await copyOf(b)
    await b.vessel.call('undoCompletion', { taskId: task.id, expectedRevision: await revision(b.vessel, 'Tasks', task.id) })
    const review = async () => (await b.vessel.get('Definitions', id)).schedule.conflict
    const raised = await review()
    expect(raised).toMatchObject({ cause: 'undo', serviceTaskId: later })
    await correct(sandbox, later, { serviceDate: '2026-08-12' })
    const plan = await tools.plan()
    expect(open(plan).map((c: any) => [c.group, c.choices])).toEqual([['underReview', ['vessel']]])
    expect(outcome(await tools.apply(plan.out.id, '--partial')).code).toBe(2)
    expect(await review()).toEqual(raised)
    expect((await b.vessel.get('Tasks', later)).completion.serviceDate).toBe('2026-08-10')
  })
})

describe('documents linked to a task', () => {
  it('do not reopen an answered question when this transfer linked them, even if it was killed then', async () => {
    const b = await newBoat()
    const id = await b.vessel.create('Definitions', { target: vessel, ownProcedure: { title: 'Wax the hull', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
    await b.vessel.call('recordService', { definitionId: id, completion: { serviceDate: '2026-06-01', dateQuality: 'actual' } })
    const { task } = await b.vessel.call('createNextOccurrence', { definitionId: id })
    const quote = await document(b.vessel, 'Yard quote')
    const { w, sandbox, tools } = await copyOf(b)
    const mine = (Object.values(await sandbox.list('Tasks')) as any[]).find((t) => t.state === 'pending')
    await sandbox.call('linkDocument', { ownerKind: 'task', ownerId: mine.id, documentId: quote })
    const entered = await sandbox.call('recordService', { definitionId: id, completion: { serviceDate: '2026-07-15', dateQuality: 'actual' } })
    expect(entered.outcome).toBe('reviewRequired')
    const [schedule, waiting] = [await sandbox.get('Definitions', id), await sandbox.get('Tasks', mine.id)]
    await sandbox.call('resolveScheduleConflict', { definitionId: id, expectedRevision: schedule.revision, taskRevision: waiting.revision, resolution: 'reschedule' })

    const [question] = open(await tools.plan())
    expect(question.group).toBe('outstanding')
    w.decide({ [question.id]: { choose: 'reschedule' } })
    const { out } = await tools.plan()
    expect(out.unresolved).toBe(0)
    // The service is refused, the document is linked, and the toolkit dies before it hears of it.
    b.proxy.fail((method, path) => method === 'POST' && path.endsWith('/history'), 422)
    b.proxy.once({ match: (method, path) => method === 'POST' && path.endsWith(`/links/task/${task.id}`), after: () => (w.running!.kill('SIGKILL'), false) })
    expect((await tools.apply(out.id)).code).toBeNull()
    b.proxy.fail(null)
    const linked = await b.vessel.get('Tasks', task.id)
    expect([linked.documentIds, linked.revision > task.revision]).toEqual([[quote], true])
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', task.id)).documentIds).toEqual([quote])
  })

  it('stay aboard after reopening, if they were there before the work was done', async () => {
    const b = await newBoat()
    const [quote, invoice, note] = [await document(b.vessel, 'Quote'), await document(b.vessel, 'Invoice'), await document(b.vessel, 'Note')]
    const job = await b.vessel.create('Tasks', { title: 'Splice a line', target: vessel })
    await b.vessel.call('linkDocument', { ownerKind: 'task', ownerId: job, documentId: quote })
    const { sandbox, tools } = await copyOf(b)
    const completion = { serviceDate: '2026-07-01', documentIds: [invoice] }
    await complete(sandbox, job, completion)
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', job)).evidenceIds).toEqual([invoice])

    await sandbox.call('undoCompletion', { taskId: job, expectedRevision: await revision(sandbox, 'Tasks', job) })
    await sandbox.call('linkDocument', { ownerKind: 'task', ownerId: job, documentId: note })
    const plan = await tools.plan()
    expect(planText(plan)).toContain('also erases: its service details, and the links to Invoice')
    expect(outcome(await tools.apply(plan.out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', job)).documentIds.toSorted()).toEqual([quote, note].toSorted())
  })
})

describe('a schedule that comes back with an earlier model', () => {
  it('is announced if it stays paused', async () => {
    const b = await newBoat()
    const [system, place] = [await b.vessel.create('Systems', { name: 'Deck' }), await b.vessel.create('Locations', { name: 'Bow' })]
    const [one, two] = [await b.vessel.create('Models', { manufacturer: 'Acme', modelNumber: 'W1' }), await b.vessel.create('Models', { manufacturer: 'Acme', modelNumber: 'W2' })]
    for (const title of ['Grease winch', 'Inspect winch']) await b.vessel.create('Templates', { modelId: one, procedure: { title, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    const winch = await b.vessel.create('Components', { displayName: 'Winch', modelId: one, locationId: place, systemIds: [system] })
    const { id, revision: at } = (await b.vessel.scheduleOf('Winch', 'Grease winch'))!
    await b.vessel.call('suspendSchedule', { definitionId: id, expectedRevision: at })
    const change = async (api: Api, modelId: string) => api.call('changeComponentModel', { componentId: winch, expectedRevision: await revision(api, 'Components', winch), modelId })
    await change(b.vessel, two)
    const { sandbox, tools } = await copyOf(b)
    await change(sandbox, one)
    const plan = await tools.plan()
    expect(planText(plan).match(/also brings back a paused schedule.*/g)).toEqual(['also brings back a paused schedule, which creates no tasks until it is resumed: Grease winch (Winch)'])
    expect(outcome(await tools.apply(plan.out.id))).toEqual(done)
    expect((await b.vessel.get('Definitions', id)).status).toBe('suspended')
  })
})
