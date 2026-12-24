// Transfers of everything the API can express: replacements and counter changes
// from input, then lifecycle work done in the sandbox of a vessel in use.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type TestServer, startServer } from './server.js'
import { Api, HOUR, Workspace, cleanUp, startProxy } from './toolkit-helpers.js'

let server: TestServer
let vessel: Api
let installation: string
beforeAll(async () => {
  server = await startServer()
  vessel = new Api(server.origin, server.token('writer'))
  installation = (await vessel.settings()).installationId
})
afterAll(async () => {
  await cleanUp()
  await server?.dispose()
})
const sandboxOf = async (w: Workspace, ...args: string[]) => new Api(new URL((await w.ok('sandbox', args[0] ?? 'start')).url).origin)
const transfer = async (w: Workspace) => {
  const plan = await w.run('plan', '--to', server.origin)
  if (plan.code !== 0) throw new Error(plan.text)
  const { code, out } = await w.run('apply', '--to', server.origin, '--plan', plan.out.id, '--confirm', installation)
  if (!out.verification) throw new Error(JSON.stringify(out, null, 2))
  return { plan: plan.out, code, failed: out.failed, problems: out.verification?.problems, out }
}
const done = { code: 0, failed: [], problems: [] }
const revisionOf = async (api: Api, type: string, id: string) => (await api.get(type, id)).revision

describe('an installation with a long history', () => {
  let w: Workspace
  let sandbox: Api
  beforeAll(async () => {
    w = new Workspace(server.token('writer'), { example: true })
    w.edit((i) => {
      i.systems.push({ key: 'hull', name: 'Hull' })
      i.components.push(
        // An assembly replaced twice, with a part that was retired along the way.
        { key: 'gen-1', name: 'Generator', location: 'engine-room', systems: ['electrical'], serialNumber: 'G1', retired: { on: '2022-05-01' } },
        { key: 'gen-1-fan', name: 'Generator Fan', parent: 'gen-1', location: 'engine-room', systems: ['electrical'], retired: { on: '2021-03-01' } },
        { key: 'gen-2', name: 'Generator', location: 'engine-room', systems: ['electrical'], serialNumber: 'G2', installedOn: '2022-05-01', replaces: 'gen-1', retired: {} },
        { key: 'gen-3', name: 'New Generator', parent: 'engine-port', location: 'engine-room', systems: ['electrical', 'hull'], serialNumber: 'G3', replaces: 'gen-2' },
        { key: 'gen-3-fan', name: 'Generator Fan', parent: 'gen-3', location: 'engine-room', systems: ['electrical'] },
        { key: 'head', name: 'Head', location: 'engine-room', systems: ['hull'] },
        { key: 'hoist', name: 'Dinghy hoist', location: 'engine-room', systems: ['hull'] }
      )
      i.meters.push(
        {
          key: 'meter-gen', name: 'Generator hours', component: 'gen-3', quantity: { kind: 'runtime' }, sourceMode: 'manual',
          changes: [
            { kind: 'replacement', effectiveAt: '2024-01-10T12:00:00Z', reason: 'New hour meter', finalCumulative: { value: 1200, unit: 'h' }, initialPhysical: { value: 0, unit: 'h' } },
            { kind: 'adjustment', effectiveAt: '2025-01-10T12:00:00Z', reason: 'Hours run while disconnected', offset: { value: 1210, unit: 'h' } }
          ],
          currentReading: { value: 340, unit: 'h', observedAt: '2026-06-01T08:00:00Z' }
        },
        { key: 'meter-old-log', name: 'Paper log', component: 'gen-1-fan', quantity: { kind: 'runtime' }, sourceMode: 'manual' },
        { key: 'meter-flush', name: 'Head flushes', component: 'head', quantity: { kind: 'cycles' }, sourceMode: 'signalk', path: 'sanitation.head.flushes', maxAge: 3600 },
        { key: 'meter-hoist', name: 'Hoist lifts', component: 'hoist', quantity: { kind: 'custom', name: 'lifts', unit: 'lift' }, sourceMode: 'signalkWithFallback', path: 'deck.hoist.lifts' }
      )
      i.schedules.push(
        { key: 'sched-gen-oil', target: { kind: 'component', key: 'gen-3' }, title: 'Generator oil', usage: { quantity: { kind: 'runtime' }, interval: { value: 150, unit: 'h' } }, usageLead: { value: 10, unit: 'h' }, meter: 'meter-gen' },
        { key: 'sched-gen1', target: { kind: 'component', key: 'gen-1' }, title: 'Old generator oil', usage: { quantity: { kind: 'runtime' }, interval: { value: 150, unit: 'h' } }, meter: 'meter-gen', baseline: { choice: 'baseline', usage: { value: 100, unit: 'h' } } },
        { key: 'sched-hull', target: { kind: 'system', key: 'hull' }, title: 'Haul out', calendar: { kind: 'elapsed', interval: 2, unit: 'year' }, baseline: { choice: 'dueNow' } },
        { key: 'sched-paused', target: { kind: 'vessel' }, title: 'Winter layup', calendar: { kind: 'fixedAnnual', firstDate: '2020-11-30' }, paused: true },
        { key: 'sched-monthly', target: { kind: 'location', key: 'saloon' }, title: 'Test smoke alarms', calendar: { kind: 'fixedMonthly', firstDate: '2026-01-31' } }
      )
      const known = { dateQuality: 'actual' }
      i.services.push(
        { key: 's-g1', schedule: 'sched-gen1', serviceDate: '2021-02-01', ...known, reading: { quality: 'estimated', value: 900, unit: 'h' } },
        // Read from a meter the schedule no longer uses.
        { key: 's-log', schedule: 'sched-gen-oil', serviceDate: '2023-02-01', dateQuality: 'estimated', reading: { meter: 'meter-old-log', quality: 'actual', value: 1000, unit: 'h' } },
        { key: 's-g3a', schedule: 'sched-gen-oil', serviceDate: '2023-06-01', ...known, reading: { quality: 'actual', value: 1100, unit: 'h' } },
        // The day the counter changed, so the date alone doesn't settle which one it was.
        { key: 's-g3b', schedule: 'sched-gen-oil', serviceDate: '2024-01-10', ...known, reading: { quality: 'actual', value: 1199, unit: 'h', counter: 'original' } },
        { key: 's-g3c', schedule: 'sched-gen-oil', serviceDate: '2025-08-01', ...known, reading: { quality: 'actual', value: 200, unit: 'h' }, cost: '0', currency: 'USD', taskNotes: 'Free under warranty' },
        { key: 's-unknown', schedule: 'sched-gen-oil', dateQuality: 'unknown', reading: { quality: 'unknown' } },
        { key: 's-alarm-early', schedule: 'sched-monthly', serviceDate: '2026-02-25', ...known, fixedDate: '2026-02-28' },
        { key: 's-alarm-jan', schedule: 'sched-monthly', serviceDate: '2026-02-01', ...known, fixedDate: '2026-01-31' },
        // A job with steps, one of them done again later.
        { key: 'job', target: { kind: 'vessel' }, title: 'Spring refit', serviceDate: '2026-04-30', ...known },
        { key: 'job-1', target: { kind: 'system', key: 'hull' }, title: 'Antifouling', serviceDate: '2026-04-10', ...known, partOf: 'job', severity: 'minor' },
        { key: 'job-2', target: { kind: 'system', key: 'hull' }, title: 'Antifouling touch-up', serviceDate: '2026-04-20', ...known, partOf: 'job', followUpOf: 'job-1' }
      )
      i.tasks.push(
        { key: 'todo', title: 'Plan winter work', target: { kind: 'vessel' }, due: { date: '2027-01-15' } },
        { key: 'todo-1', title: 'Quote for canvas', target: { kind: 'location', key: 'saloon' }, partOf: 'todo', documents: ['doc-raft-certificate'], due: { meter: 'meter-gen', usage: { value: 2000, unit: 'h' } } }
      )
    })
    sandbox = await sandboxOf(w)
  })

  it('populates retired units, counter changes and every quality of date and reading', async () => {
    const result = await w.ok('populate')
    expect(result).toMatchObject({ failed: [], conflicts: [], held: [], limits: [] })
    const units = Object.values(await sandbox.list('Components'))
    const bySerial = (s: string) => units.find((u) => u.serialNumber === s)
    expect(bySerial('G2')).toMatchObject({ status: 'retired', removedOn: null, replacesId: bySerial('G1').id })
    expect(bySerial('G3')).toMatchObject({ status: 'installed', replacesId: bySerial('G2').id, parentComponentId: bySerial('NL-1001').id })
    const meter = await sandbox.named('Meters', 'Generator hours')
    expect(meter).toMatchObject({ currentOffset: 1210 * HOUR, cumulativeReading: 1550 * HOUR })
    const oil = await sandbox.scheduleOf('New Generator', 'Generator oil')
    expect(oil.meterId).toBe(meter.id)
    expect((await sandbox.call('getForecast', { definitionId: oil.id })).due.usage).toBe((1410 + 150) * HOUR)
    const tasks = Object.values(await sandbox.list('Tasks')).filter((t) => t.definitionId === oil.id)
    expect(tasks.map((t) => (t.completion.reading?.cumulativeReading ?? null) && t.completion.reading.cumulativeReading / HOUR).sort()).toEqual([1000, 1100, 1199, 1410, null])
    const followUp = await sandbox.named('Tasks', 'Antifouling touch-up')
    expect(followUp).toMatchObject({ state: 'completed', followUpOfTaskId: (await sandbox.named('Tasks', 'Antifouling')).id, parentTaskId: (await sandbox.named('Tasks', 'Spring refit')).id })
    const alarms = Object.values(await sandbox.list('Definitions')).find((d) => d.procedure.title === 'Test smoke alarms')
    expect(alarms.schedule.nextFixedDate).toBe('2026-03-31')
    expect((await w.ok('populate')).written).toBe(0)
  })

  it('transfers all of it to an empty vessel, losing an answer and dying every few writes', async () => {
    const proxy = await startProxy(server.origin)
    const plan = await w.ok('plan', '--to', proxy.origin)
    expect(plan.limits).toEqual([])
    const run = () => w.run('apply', '--to', proxy.origin, '--plan', plan.id, '--confirm', installation)
    let kills = 0
    for (;;) {
      // Strides of different lengths, so that over time every kind of write is hit.
      let left = 3 + (kills % 4)
      proxy.once({
        match: (method, path) => (method === 'PUT' || (method === 'POST' && !/\/(validate|review)/.test(path))) && --left < 0,
        after: () => {
          w.running!.kill('SIGKILL')
          return false
        }
      })
      const result = await run()
      if (result.code === null) {
        kills++
        continue
      }
      expect({ code: result.code, failed: result.out.failed, problems: result.out.verification?.problems }).toEqual(done)
      expect(result.out.verification.forecasts).toBeGreaterThan(5)
      break
    }
    expect(kills).toBeGreaterThan(8)
    proxy.clear()
    expect((await run()).out.done).toBe(0)
    await proxy.close()
    expect(await vessel.counts()).toEqual(await sandbox.counts())
    const [a, b] = [await sandbox.meaning(), await vessel.meaning()]
    expect(b).toEqual(a)
  }, 240_000)

  it('gets the same result from the other direction, into a new sandbox', async () => {
    const aboard = await vessel.meaning()
    const copy = new Workspace(server.token('writer'))
    await copy.ok('pull', '--from', server.origin)
    const target = await sandboxOf(copy)
    // Killed halfway, then run again.
    const first = copy.run('populate', '--baseline')
    while (Object.keys(await target.list('Components')).length < 3) await new Promise((next) => setImmediate(next))
    copy.running!.kill('SIGKILL')
    expect((await first).code).toBe(null)
    const seeded = await copy.ok('populate', '--baseline')
    expect({ failed: seeded.failed, limits: seeded.limits, differences: seeded.differences }).toEqual({ failed: [], limits: [], differences: [] })
    expect(await target.counts()).toEqual(await vessel.counts())
    const meaning = await target.meaning()
    expect(meaning.forecasts).toEqual(aboard.forecasts)
    expect(meaning).toEqual(aboard)
    expect((await copy.ok('plan', '--to', server.origin)).changes).toBe(0)
  })
})

describe('work done in the sandbox of a vessel in use', () => {
  let w: Workspace
  let sandbox: Api
  const ids: Record<string, string> = {}
  const call = async (api: Api, op: string, type: string, id: string, args: object, param: string) =>
    api.call(op, { [param]: id, expectedRevision: await revisionOf(api, type, id), ...args })

  beforeAll(async () => {
    // Outstanding work aboard on three schedules, made by the owner.
    for (const [key, title] of [['winch', 'Service winches'], ['anchor', 'Inspect anchor chain'], ['bilge', 'Clean bilge']] as const) {
      ids[key] = await vessel.create('Definitions', { target: { kind: 'vessel' }, ownProcedure: { title, calendar: { kind: 'elapsed', interval: 6, unit: 'month' } } })
      await vessel.call('recordService', { definitionId: ids[key], completion: { serviceDate: '2026-01-10', dateQuality: 'actual' } })
      ids[`${key}Task`] = (await vessel.call('createNextOccurrence', { definitionId: ids[key]!, notes: `Open ${key}` })).task.id
    }
    w = new Workspace(server.token('writer'))
    await w.ok('pull', '--from', server.origin)
    sandbox = await sandboxOf(w)
    expect(await w.ok('populate', '--baseline')).toMatchObject({ failed: [], differences: [] })
  })

  it('carries over completions, cancellations, follow-ups, new terms and pauses', async () => {
    const open = async (key: string) => Object.values(await sandbox.list('Tasks')).find((t) => t.definitionId === ids[key] && t.state === 'pending')
    expect((await open('winch')).notes).toBe('Open winch')
    expect((await open('winch')).id).not.toBe(ids.winchTask)
    await call(sandbox, 'completeTask', 'Tasks', (await open('winch')).id, { completion: { serviceDate: '2026-07-01', dateQuality: 'actual', notes: 'Greased', cost: '12.50', currency: 'EUR' } }, 'taskId')
    const todo = await sandbox.named('Tasks', 'Quote for canvas')
    await call(sandbox, 'cancelTask', 'Tasks', todo.id, { reason: 'Not this year' }, 'taskId')
    const winch = Object.values(await sandbox.list('Tasks')).find((t) => t.definitionId === ids.winch && t.completion?.serviceDate === '2026-07-01')
    await sandbox.call('createFollowUp', { taskId: winch.id, title: 'Replace worn pawl', priority: 'high' })
    const raft = Object.values(await sandbox.list('Definitions')).find((d) => d.procedure.title === 'Haul out')
    await sandbox.edit('Definitions', raft.id, { ownProcedure: { ...raft.procedure, description: 'Book the yard early', calendar: { kind: 'elapsed', interval: 18, unit: 'month' } }, calendarLeadDays: 14 })
    const impeller = await sandbox.scheduleOf('Port Engine', 'Inspect raw water impeller')
    await call(sandbox, 'suspendSchedule', 'Definitions', impeller.id, {}, 'definitionId')
    const layup = Object.values(await sandbox.list('Definitions')).find((d) => d.procedure.title === 'Winter layup')
    await call(sandbox, 'resumeSchedule', 'Definitions', layup.id, {}, 'definitionId')

    const { plan, ...result } = await transfer(w)
    expect(result).toMatchObject(done)
    expect(plan.conflicts).toEqual([])
    const finished = await vessel.get('Tasks', ids.winchTask!)
    expect(finished).toMatchObject({ state: 'completed', notes: 'Open winch', completion: { serviceDate: '2026-07-01', notes: 'Greased', cost: '12.50', currency: 'EUR' } })
    expect(await vessel.named('Tasks', 'Replace worn pawl')).toMatchObject({ followUpOfTaskId: ids.winchTask, priority: 'high', state: 'pending' })
    expect(await vessel.get('Tasks', todo.id)).toMatchObject({ state: 'canceled', cancellation: { reason: 'Not this year' } })
    expect(await vessel.get('Definitions', raft.id)).toMatchObject({ calendarLeadDays: 14, procedure: { description: 'Book the yard early', calendar: { interval: 18 } } })
    expect((await vessel.scheduleOf('Port Engine', 'Inspect raw water impeller')).status).toBe('suspended')
    expect((await vessel.get('Definitions', layup.id)).status).toBe('active')
  })

  it('carries over replacements, model changes, moves and counter changes', async () => {
    const pump = Object.values(await sandbox.list('Components')).find((c) => c.serialNumber === 'TW-412')
    const starboard = await sandbox.named('Components', 'Starboard Engine')
    const fan = Object.values(await sandbox.list('Components')).find((c) => c.displayName === 'Generator Fan' && c.status === 'installed')
    const job = await sandbox.create('Tasks', { title: 'Check pump bolts', target: { kind: 'component', id: pump.id } })
    // The owner's own schedule outlives a model change, and so does its open task.
    const own = await sandbox.create('Definitions', { target: { kind: 'component', id: starboard.id }, ownProcedure: { title: 'Clean engine', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    await sandbox.call('recordService', { definitionId: own, completion: { serviceDate: '2026-01-01', dateQuality: 'actual' } })
    await sandbox.call('createNextOccurrence', { definitionId: own })
    expect(await transfer(w)).toMatchObject(done)

    await call(sandbox, 'retireComponent', 'Components', pump.id, { removedOn: '2026-08-01', tasks: [{ taskId: job, revision: await revisionOf(sandbox, 'Tasks', job), action: 'transfer' }], replacement: { displayName: 'Bronze Pump', serialNumber: 'BR-1' } }, 'componentId')
    const model = await sandbox.create('Models', { manufacturer: 'Northlight', modelNumber: 'D120' })
    const template = await sandbox.create('Templates', { modelId: model, procedure: { title: 'Change oil, D120', usage: { quantity: { kind: 'runtime' }, interval: 250 * HOUR } } })
    const review = await sandbox.call('reviewModelChange', { componentId: starboard.id, modelId: model })
    const oil = review.retiring.find((r: any) => r.procedure.title === 'Change engine oil and filter')
    await call(sandbox, 'changeComponentModel', 'Components', starboard.id, { modelId: model, matches: [{ definitionId: oil.definitionId, templateId: template }] }, 'componentId')
    await sandbox.edit('Components', fan.id, { parentComponentId: starboard.id })
    const meter = await sandbox.named('Meters', 'Starboard engine hours')
    await call(sandbox, 'confirmMeterReset', 'Meters', meter.id, { kind: 'reset', effectiveAt: '2026-08-02T10:00:00Z', reason: 'Display replaced', finalCumulative: 1030 * HOUR, initialPhysical: 0 }, 'meterId')

    expect(await transfer(w)).toMatchObject(done)
    expect(Object.values(await vessel.list('Tasks')).filter((t) => t.definitionId === own && t.state === 'pending')).toHaveLength(1)
    const bronze = await vessel.named('Components', 'Bronze Pump')
    expect(bronze).toMatchObject({ replacesId: pump.id, modelNumber: 'P20' })
    expect((await vessel.get('Components', pump.id)).removedOn).toBe('2026-08-01')
    expect((await vessel.get('Tasks', job)).target.id).toBe(bronze.id)
    const next = await vessel.scheduleOf('Starboard Engine', 'Change oil, D120')
    expect(next.schedule.initial).toMatchObject({ choice: 'baseline', cumulativeReading: 960 * HOUR })
    expect((await vessel.call('getForecast', { definitionId: next.id })).due.usage).toBe(1210 * HOUR)
    expect((await vessel.call('listServiceHistory', { componentId: starboard.id })).items.some((i: any) => i.task.definitionId && i.task.title === 'Change engine oil and filter')).toBe(true)
    expect((await vessel.get('Components', fan.id)).parentComponentId).toBe(starboard.id)
    expect((await vessel.get('Meters', meter.id)).currentOffset).toBe(1030 * HOUR)
  })

  it('asks before evidence or new terms touch outstanding work aboard', async () => {
    const before = await vessel.get('Tasks', ids.anchorTask!)
    await sandbox.call('cancelTask', await (async () => {
      const t: any = Object.values(await sandbox.list('Tasks')).find((x) => x.definitionId === ids.anchor && x.state === 'pending')
      return { taskId: t.id, expectedRevision: t.revision, action: 'suspend', reason: 'Trying something' }
    })())
    // Canceling in the sandbox is an edit like any other. Reopen the question aboard instead.
    const anchor = await sandbox.get('Definitions', ids.anchor!)
    await sandbox.call('resumeSchedule', { definitionId: anchor.id, expectedRevision: anchor.revision })
    await sandbox.call('recordService', { definitionId: ids.anchor, completion: { serviceDate: '2026-08-05', dateQuality: 'actual' } })
    const plan = await w.run('plan', '--to', server.origin)
    // The task canceled in the sandbox is canceled aboard by the plan, so the new service meets no open work.
    expect(plan.out.conflicts.filter((c: any) => !c.decision)).toEqual([])
    expect(w.read(`.shipkeeper/plans/${plan.out.id}/plan.json`).changes.map((c: any) => [c.add, c.type]).sort()).toEqual([[false, 'shipkeeperDefinitions'], [false, 'shipkeeperTasks'], [true, 'shipkeeperTasks']])
    expect(await vessel.get('Tasks', ids.anchorTask!)).toEqual(before)

    // New terms on the third schedule, whose task aboard is open.
    const bilge = Object.values(await sandbox.list('Tasks')).find((t) => t.definitionId === ids.bilge && t.state === 'pending')
    const own = await sandbox.get('Definitions', ids.bilge!)
    await sandbox.call('changeSchedule', { definitionId: own.id, expectedRevision: own.revision, procedure: { title: 'Clean bilge', calendar: { kind: 'elapsed', interval: 9, unit: 'month' } }, tasks: [{ taskId: bilge.id, revision: bilge.revision, action: 'apply' }] })
    const again = await w.run('plan', '--to', server.origin)
    expect(again.code).toBe(2)
    const terms = again.out.conflicts.find((c: any) => c.id === `shipkeeperDefinitions/${ids.bilge}/terms`)
    expect(terms).toMatchObject({ kind: 'review', choices: ['apply', 'keep', 'vessel'] })
    w.decide(Object.fromEntries(again.out.conflicts.filter((c: any) => !c.decision).map((c: any) => [c.id, { choose: c.group === 'terms' ? 'apply' : 'reschedule' }])))
    const result = await transfer(w)
    expect(result).toMatchObject(done)
    expect(await vessel.get('Tasks', ids.bilgeTask!)).toMatchObject({ state: 'pending', notes: 'Open bilge', due: { date: '2026-10-10' } })
    expect((await vessel.call('listServiceHistory', { search: 'anchor' })).total).toBe(2)
  })
})

describe('new equipment with history, sent to a vessel that generates tasks', () => {
  it('keeps every service and leaves one open task for what is still due', async () => {
    const settings = await vessel.settings()
    await vessel.call('updateGenerationSettings', { expectedRevision: settings.revision, enabled: true })
    const before = await vessel.settings()
    const w = new Workspace(server.token('writer'))
    await w.ok('pull', '--from', server.origin)
    const sandbox = await sandboxOf(w)
    await w.ok('populate', '--baseline')
    const room = await sandbox.named('Locations', 'Engine Room')
    const hull = await sandbox.named('Systems', 'Hull')
    const pump = await sandbox.create('Components', { displayName: 'Bilge Pump', locationId: room.id, systemIds: [hull.id] })
    const schedule = await sandbox.create('Definitions', { target: { kind: 'component', id: pump }, ownProcedure: { title: 'Test bilge pump', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
    await sandbox.call('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', date: '2024-01-01' })
    for (const serviceDate of ['2024-03-01', '2025-03-01', '2024-09-01']) {
      await sandbox.call('recordService', { definitionId: schedule, completion: { serviceDate, dateQuality: 'actual' } })
    }
    const { plan, ...result } = await transfer(w)
    expect(result).toMatchObject(done)
    expect(plan.conflicts).toEqual([])
    const tasks = Object.values(await vessel.list('Tasks')).filter((t) => t.definitionId === schedule)
    expect(tasks.filter((t) => t.state === 'completed').map((t) => t.completion.serviceDate).sort()).toEqual(['2024-03-01', '2024-09-01', '2025-03-01'])
    expect(tasks.filter((t) => t.state === 'pending').map((t) => t.due.date)).toEqual(['2025-04-01'])
    expect(await vessel.settings()).toEqual(before)
  })
})

it('D107: counts the schedules and tasks without a severity in one line, as something to ask the owner', async () => {
  const w = new Workspace(null, { example: true })
  const sandbox = await sandboxOf(w)
  await w.ok('populate')
  const report = async () => (await w.ok('gaps')).gaps.filter((g: any) => g.kind === 'severity')
  const without = async (type: string, fits: (r: any) => boolean) => Object.values(await sandbox.list(type)).filter((r) => fits(r) && r.severity === null)
  // The impeller of the pump that was replaced has a schedule too, which is retired, and its services have no severity either.
  const schedules = await without('Definitions', (d) => d.status === 'active')
  const [task, ...more] = await without('Tasks', (t) => t.state === 'pending')
  expect([schedules.length, more]).toEqual([2, []])
  expect(await report()).toEqual([{ kind: 'severity', type: null, id: null, name: null, records: expect.any(Array), message: expect.stringMatching(/^2 active schedules and 1 open task have no severity yet\. Nothing is wrong with that\. Ask the owner/) }])
  expect(await w.text('gaps')).toMatch(/^Severity, to go through with the owner:\n {2}2 active schedules and 1 open task have/m)
  expect((await report())[0].records.map((r: any) => r.name)).toEqual([...schedules.map((d) => expect.stringContaining(d.procedure.title)), expect.stringContaining(task.title)])
  await sandbox.call('suspendSchedule', { definitionId: schedules[0].id, expectedRevision: schedules[0].revision })
  expect((await report())[0].message).toContain('1 active schedule and 1 open task have')
  await sandbox.edit('Definitions', schedules[1].id, { severity: 'major' })
  expect((await report())[0].message).toContain('0 active schedules and 1 open task have')
  await sandbox.edit('Tasks', task.id, { severity: 'minor' })
  expect(await report()).toEqual([])
})

describe('missing files', () => {
  it('are reported by gaps and refused by pull', async () => {
    const w = new Workspace(null, { example: true })
    const sandbox = await sandboxOf(w)
    await w.ok('populate')
    const status = await w.ok('sandbox', 'status')
    rmSync(join(status.directory, 'plugin-config-data/signalk-shipkeeper/uploads'), { recursive: true })
    const { gaps } = await w.ok('gaps')
    expect(gaps.filter((g: any) => g.kind === 'file')).toHaveLength(2)
    const other = new Workspace(null)
    const pulled = await other.run('pull', '--from', sandbox.origin)
    expect(pulled.code).toBe(1)
    expect(pulled.out.error).toMatch(/missing on the vessel, so a copy would be incomplete/)
  })
})
