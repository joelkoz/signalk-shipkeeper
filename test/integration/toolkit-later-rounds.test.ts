// Rare combinations in later rounds: reviews raised by the crew, decisions cut
// short, restored backups, and edits made aboard while the toolkit writes.
import { cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { type Boat, cleanUpBoats, correct, done, killOn, newBoat, open, outcome, sandboxOf, toolsFor } from './toolkit-boat.js'
import { type Api, HOUR, Workspace, scratch } from './toolkit-helpers.js'

afterAll(cleanUpBoats)
const vessel = { kind: 'vessel' }
const quantity = { kind: 'runtime' }
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const revision = async (api: Api, type: string, id: string) => (await api.get(type, id)).revision
const monthly = (title: string, more = {}) => ({ target: vessel, ownProcedure: { title, calendar: { kind: 'elapsed', interval: 1, unit: 'month' } }, ...more })
const past = async (api: Api, definitionId: string, serviceDate: string, more = {}) => (await api.call('recordService', { definitionId, completion: { serviceDate, dateQuality: 'actual', ...more } })).task?.id as string
const meterOn = async (api: Api) => api.create('Meters', { componentId: await api.unit(), displayName: 'Hours', quantity, sourceMode: 'manual' })
const enter = (api: Api, meterId: string, hours: number, at: string) => api.call('recordReading', { meterId, physicalReading: hours * HOUR, observedAt: at })
const replace = async (api: Api, meterId: string, at: string, final: number) =>
  api.call('confirmMeterReset', { meterId, expectedRevision: await revision(api, 'Meters', meterId), kind: 'replacement', effectiveAt: at, reason: 'New', finalCumulative: final * HOUR, initialPhysical: 0 })
const remove = async (api: Api, name: string) => {
  const { id, revision } = await api.named('Parties', name)
  await api.call('removeRecord', { type: 'parties', id, expectedRevision: revision })
}
async function copyOf(b: Boat) {
  const w = new Workspace(b.server.token('writer'))
  await w.ok('pull', '--from', b.proxy.origin)
  const sandbox = await sandboxOf(w)
  const seeded = await w.run('populate', '--baseline')
  return { w, sandbox, seeded: seeded.out, tools: toolsFor(w, b) }
}
const confirmReading = async (w: Workspace, tools: ReturnType<typeof toolsFor>, meter: string) => {
  await tools.plan()
  w.decide({ [`shipkeeperMeters/${meter}/reading`]: { choose: 'sandbox' } })
  return tools.plan()
}

describe('hour meters changed more than once', () => {
  it('hold their history back while a reading waits aboard', async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const meter = await meterOn(b.vessel)
    await enter(b.vessel, meter, 1000, ago(90))
    const { sandbox, tools } = await copyOf(b)
    await enter(b.vessel, meter, 5, ago(10))
    await replace(sandbox, meter, ago(60), 1000)
    await replace(sandbox, meter, ago(30), 1020)
    const plan = await tools.plan()
    expect([plan.code, open(plan).map((c: any) => [c.group, c.choices])]).toEqual([2, [['offsets', ['vessel']]]])
    expect((await tools.apply(plan.out.id, '--partial')).out.requests).toBe(0)
    // The crew settles it, and then both changes can go.
    await b.vessel.call('dismissHeldReadings', { meterId: meter, expectedRevision: await revision(b.vessel, 'Meters', meter) })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect((await b.vessel.get('Meters', meter)).cumulativeReading).toBe(1020 * HOUR)
  })

  it('are copied into the sandbox as they are, with readings taken at the moment of each change', async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const meter = await meterOn(b.vessel)
    const at = [90, 60, 40, 20].map(ago)
    await enter(b.vessel, meter, 1000, at[0]!)
    expect((await enter(b.vessel, meter, 3, at[1]!)).status).toBe('held')
    await replace(b.vessel, meter, at[1]!, 1000)
    await enter(b.vessel, meter, 200, at[2]!)
    await enter(b.vessel, meter, 2, at[3]!)
    await replace(b.vessel, meter, at[3]!, 1200)
    await b.vessel.create('Definitions', { target: vessel, meterId: meter, ownProcedure: { title: 'Oil', usage: { quantity, interval: 100 * HOUR } } })
    const { sandbox, seeded } = await copyOf(b)
    expect([seeded.failed, seeded.differences]).toEqual([[], []])
    expect((await sandbox.get('Meters', meter)).cumulativeReading).toBe(1202 * HOUR)
    expect(Object.keys(await sandbox.list('Definitions'))).toHaveLength(1)
  })
})

describe('a review of service evidence', () => {
  it('raised by the crew is never settled with an answer given before', async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const meter = await meterOn(b.vessel)
    const reading = (hours: number) => ({ reading: { meterId: meter, quality: 'actual', physicalReading: hours * HOUR } })
    const id = await b.vessel.create('Definitions', monthly('Oil', { meterId: meter, ownProcedure: { title: 'Oil', calendar: { kind: 'elapsed', interval: 1, unit: 'month' }, usage: { quantity, interval: 100 * HOUR } } }))
    const service = await past(b.vessel, id, '2026-06-01', reading(100))
    const { task } = await b.vessel.call('createNextOccurrence', { definitionId: id })
    const { w, sandbox, tools } = await copyOf(b)
    await correct(sandbox, service, reading(110))
    const [question] = open(await tools.plan())
    w.decide({ [question.id]: { choose: 'reschedule' } })
    const { out } = await tools.plan()
    expect(out.unresolved).toBe(0)
    await correct(b.vessel, service, { serviceDate: '2026-06-20' })
    const review = async () => (await b.vessel.get('Definitions', id)).schedule.conflict
    const theirs = await review()
    expect(theirs).toMatchObject({ cause: 'correction', serviceTaskId: service })
    const stopped = await tools.apply(out.id)
    expect([stopped.code, stopped.out.state, stopped.out.requests]).toEqual([2, 'replanned', 0])
    expect(open({ out: stopped.out.plan })).toEqual([expect.objectContaining({ group: 'underReview', shown: expect.objectContaining({ vessel: expect.stringContaining('2026-07-20') }) })])
    expect([await review(), (await b.vessel.get('Tasks', task.id)).due.date]).toEqual([theirs, '2026-07-01'])
  })

  it.each([
    ['the toolkit dies', () => false],
    ['the crew corrects the same service', async (b: Boat, service: string) => void (await correct(b.vessel, service, { notes: 'Seen aboard' }))]
  ])('raised by this plan is settled, unless the crew took it over: %s', async (_, meanwhile) => {
    const b = await newBoat()
    const id = await b.vessel.create('Definitions', monthly('Wax'))
    const service = await past(b.vessel, id, '2026-06-01')
    const { task } = await b.vessel.call('createNextOccurrence', { definitionId: id })
    const { w, sandbox, tools } = await copyOf(b)
    await correct(sandbox, service, { serviceDate: '2026-06-15' })
    const [question] = open(await tools.plan())
    w.decide({ [question.id]: { choose: 'reschedule' } })
    const { out } = await tools.plan()
    // The vessel has corrected the service, and the toolkit never hears of it.
    b.proxy.once({ match: (method, path) => method === 'POST' && path.endsWith('/correct'), after: () => (w.running!.kill('SIGKILL'), false) })
    expect((await tools.apply(out.id)).code).toBeNull()
    const taken = (await meanwhile(b, service)) !== false
    tools.meanwhile.push(`Tasks/${service}`, `Tasks/${task.id}`, `Definitions/${id}`)
    const resumed = await tools.apply(out.id)
    const conflict = (await b.vessel.get('Definitions', id)).schedule.conflict
    const { due } = await b.vessel.get('Tasks', task.id)
    if (taken) expect([resumed.code, conflict !== null, due.date]).toEqual([2, true, '2026-07-01'])
    else expect([outcome(resumed), conflict, due.date]).toEqual([done, null, '2026-07-15'])
  })
})

describe('work that appears at the last moment', () => {
  it('leaves the new evidence to the crew, and does not block later runs', async () => {
    const b = await newBoat()
    const id = await b.vessel.create('Definitions', monthly('Wax'))
    await past(b.vessel, id, '2026-01-01')
    const { sandbox, tools } = await copyOf(b)
    const service = await past(sandbox, id, '2026-06-01')
    await sandbox.create('Parties', { kind: 'person', displayName: 'Pat' })
    const { out } = await tools.plan()
    // After the toolkit's last look, and before its request arrives.
    let task: any
    b.proxy.once({ match: (method, path) => method === 'POST' && path.endsWith('/history'), before: async () => {
      ;({ task } = await b.vessel.call('createNextOccurrence', { definitionId: id }))
      tools.meanwhile.push(`Tasks/${task.id}`)
    } })
    tools.meanwhile.push(`Definitions/${id}`)
    const stopped = await tools.apply(out.id)
    expect([stopped.code, stopped.out.state]).toEqual([2, 'replanned'])
    expect((await b.vessel.get('Definitions', id)).schedule.conflict).toMatchObject({ cause: 'backfill', taskId: task.id })
    const schedule = await b.vessel.get('Definitions', id)
    await b.vessel.call('resolveScheduleConflict', { definitionId: id, expectedRevision: schedule.revision, taskRevision: task.revision, resolution: 'reschedule' })
    expect((await b.vessel.get('Tasks', service)).state).toBe('completed')
    const rest = await tools.plan()
    expect([rest.code, rest.out.interrupted]).toEqual([0, []])
    expect(outcome(await tools.apply(rest.out.id))).toEqual(done)
  })
})

describe('an interrupted service', () => {
  it('that satisfies no fixed date does not keep the one the server chose', async () => {
    const b = await newBoat()
    const id = await b.vessel.create('Definitions', { target: vessel, ownProcedure: { title: 'Survey', calendar: { kind: 'fixedAnnual', firstDate: '2024-05-01' } } })
    const { w, sandbox, tools } = await copyOf(b)
    const service = await past(sandbox, id, '2025-06-01')
    await correct(sandbox, service, { fixedDate: null })
    const { out } = await tools.plan()
    killOn(w, b, '/correct')
    expect((await tools.apply(out.id)).code).toBeNull()
    expect((await b.vessel.get('Tasks', service)).completion.fixedDate).toBe('2024-05-01')
    expect((await tools.verify()).out.problems).toContainEqual(expect.stringContaining('only a part of it was done'))
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', service)).completion.fixedDate).toBeNull()
  })
})

describe('a current reading', () => {
  it('goes after the service that it would otherwise make due', async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const meter = await meterOn(b.vessel)
    await enter(b.vessel, meter, 950, ago(90))
    const oil = (hours: number) => ({ reading: { meterId: meter, quality: 'actual', physicalReading: hours * HOUR } })
    const id = await b.vessel.create('Definitions', { target: vessel, meterId: meter, ownProcedure: { title: 'Oil', usage: { quantity, interval: 100 * HOUR } } })
    await past(b.vessel, id, '2026-06-01', oil(900))
    await b.vessel.call('updateGenerationSettings', { expectedRevision: (await b.vessel.settings()).revision, enabled: true })
    const { w, sandbox, tools } = await copyOf(b)
    await past(sandbox, id, '2026-12-01', oil(1001))
    await enter(sandbox, meter, 1005, ago(5))
    const { out } = await confirmReading(w, tools, meter)
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect(Object.values(await b.vessel.list('Tasks')).map((t) => t.state)).toEqual(['completed', 'completed'])
  })
})

describe('records of an earlier transfer that are gone', () => {
  it('are asked about once, and only a lower revision proves a restored backup', async () => {
    const b = await newBoat()
    await b.vessel.create('Systems', { name: 'Deck' })
    const { w, sandbox, tools } = await copyOf(b)
    for (const name of ['Pat', 'Sam', 'Kim']) await sandbox.create('Parties', { kind: 'person', displayName: name })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    for (const name of ['Pat', 'Sam']) await remove(b.vessel, name)
    const asked = await tools.plan()
    expect([asked.code, asked.out.error, asked.out.details]).toEqual([1, expect.stringContaining('2 records of an earlier transfer'), expect.arrayContaining([expect.stringContaining('Pat'), expect.stringContaining('Sam')])])
    w.decide({ 'vessel/missing': { choose: 'deleted' } })
    for (let i = 0; i < 2; i++) expect((await tools.plan()).code).toBe(0)
    expect((await w.ok('pull', '--from', b.proxy.origin)).restored).toBe(false)

    // A backup from before the second transfer. Nothing left aboard has a lower revision.
    const data = join(b.server.configDir, 'plugin-config-data/signalk-shipkeeper')
    const backup = join(scratch('backup'), 'data')
    const again = await sandboxOf(w, 'rebuild')
    await w.ok('populate', '--baseline')
    await b.server.stop()
    cpSync(data, backup, { recursive: true })
    await b.server.start()
    await again.call('recordService', { target: vessel, title: 'Rigging check', completion: { serviceDate: '2026-06-01', dateQuality: 'actual' } })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    await b.server.stop()
    rmSync(data, { recursive: true })
    cpSync(backup, data, { recursive: true })
    await b.server.start()
    const lost = await tools.plan()
    expect([lost.code, lost.out.details[0]]).toEqual([1, expect.stringContaining('Rigging check')])
    expect((await w.run('pull', '--from', b.proxy.origin)).code).toBe(1)
    w.decide({ 'vessel/missing': { choose: 'restored' } })
    expect((await w.ok('pull', '--from', b.proxy.origin)).restored).toBe(true)
    expect((await tools.plan()).out.error).toContain('restored from a backup after this sandbox was made')
  })
})

describe('what the crew does while the toolkit writes', () => {
  it('is never blamed on the server', async () => {
    const b = await newBoat()
    const meter = await meterOn(b.vessel)
    const paper = await b.vessel.create('Documents', { title: 'Quote', type: 'invoice', sourceKind: 'external', locator: 'Binder' })
    const job = await b.vessel.create('Tasks', { title: 'Splice', target: vessel })
    const { w, sandbox, tools } = await copyOf(b)
    await enter(sandbox, meter, 10, ago(5))
    await sandbox.call('linkDocument', { ownerKind: 'task', ownerId: job, documentId: paper })
    const { out } = await confirmReading(w, tools, meter)
    tools.meanwhile.push(`Meters/${meter}/displayName`, `Tasks/${job}/notes`)
    b.proxy.once({ match: (method, path) => method === 'POST' && path.endsWith('/readings'), before: () => b.vessel.edit('Meters', meter, { displayName: 'Engine hours' }) })
    b.proxy.once({ match: (method, path) => method === 'POST' && path.endsWith(`/links/task/${job}`), before: () => b.vessel.edit('Tasks', job, { notes: 'Parts ordered' }) })
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect([(await b.vessel.get('Meters', meter)).displayName, (await b.vessel.get('Tasks', job)).notes]).toEqual(['Engine hours', 'Parts ordered'])
  })
})

describe('a record that the crew edits between two steps of one plan', () => {
  const bill = { serviceDate: '2026-06-01', dateQuality: 'actual', cost: '10.00', currency: 'EUR', notes: 'Old' }
  const prepare = async () => {
    const b = await newBoat()
    const paper = await b.vessel.create('Documents', { title: 'Invoice', type: 'invoice', sourceKind: 'external', locator: 'Binder' })
    const { task } = await b.vessel.call('recordService', { target: vessel, title: 'Wax', completion: bill })
    return { b, paper, service: task.id as string, ...(await copyOf(b)) }
  }
  const stops = async (tools: ReturnType<typeof toolsFor>) => {
    const { out } = await tools.plan()
    expect(out.unresolved).toBe(0)
    const stopped = await tools.apply(out.id)
    expect([stopped.code, stopped.out.state]).toEqual([2, 'replanned'])
    return open({ out: stopped.out.plan }).map((c: any) => c.group)
  }

  it('is not overwritten: a correction after linking its invoice', async () => {
    const { b, paper, service, sandbox, tools } = await prepare()
    await correct(sandbox, service, { serviceDate: '2026-06-15', notes: 'Sandbox' })
    await sandbox.call('linkDocument', { ownerKind: 'task', ownerId: service, documentId: paper })
    b.proxy.once({ match: (method, path) => method === 'POST' && path.includes('/links/task/'), before: () => correct(b.vessel, service, { serviceDate: '2026-07-07', notes: 'Crew' }) })
    tools.meanwhile.push(`Tasks/${service}`)
    expect(await stops(tools)).toEqual(['serviceDate', 'serviceNotes'])
    expect((await b.vessel.get('Tasks', service)).completion).toMatchObject({ serviceDate: '2026-07-07', notes: 'Crew' })
  })
  it('is not overwritten: a correction after an ordinary edit', async () => {
    const { b, service, sandbox, tools } = await prepare()
    await sandbox.edit('Tasks', service, { priority: 'high' })
    await correct(sandbox, service, { cost: '20.00' })
    b.proxy.once({ match: (method) => method === 'PUT', before: () => correct(b.vessel, service, { cost: '999.00' }) })
    tools.meanwhile.push(`Tasks/${service}`)
    expect(await stops(tools)).toEqual(['cost'])
    expect((await b.vessel.get('Tasks', service)).completion.cost).toBe('999.00')
  })
  it('is not erased: reopening after an ordinary edit', async () => {
    const b = await newBoat()
    const job = await b.vessel.create('Tasks', { title: 'Sew', target: vessel })
    const { sandbox, tools } = await copyOf(b)
    for (const api of [sandbox, b.vessel]) await api.call('completeTask', { taskId: job, expectedRevision: await revision(api, 'Tasks', job), completion: bill })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    await sandbox.call('undoCompletion', { taskId: job, expectedRevision: await revision(sandbox, 'Tasks', job) })
    await sandbox.edit('Tasks', job, { priority: 'high' })
    b.proxy.once({ match: (method) => method === 'PUT', before: () => correct(b.vessel, job, { cost: '999.00' }) })
    tools.meanwhile.push(`Tasks/${job}`)
    expect(await stops(tools)).toEqual(['lifecycle'])
    expect((await b.vessel.get('Tasks', job)).completion.cost).toBe('999.00')
  })
  it('does not get a reading of a counter that the crew has just replaced', async () => {
    const b = await newBoat()
    const meter = await meterOn(b.vessel)
    await enter(b.vessel, meter, 1000, ago(90))
    const { w, sandbox, tools } = await copyOf(b)
    await sandbox.edit('Meters', meter, { displayName: 'Engine hours' })
    await enter(sandbox, meter, 1005, ago(5))
    const { out } = await confirmReading(w, tools, meter)
    b.proxy.once({ match: (method) => method === 'PUT', before: () => replace(b.vessel, meter, ago(30), 1003) })
    tools.meanwhile.push(`Meters/${meter}`)
    const stopped = await tools.apply(out.id)
    expect([stopped.code, stopped.out.state, open({ out: stopped.out.plan }).map((c: any) => c.id.split('/')[2])]).toEqual([2, 'replanned', ['reading-counter']])
    expect((await b.vessel.call('listReadings', { meterId: meter })).map((o: any) => o.physicalReading / HOUR)).toEqual([1000])
  })
})

describe('readings around a counter change aboard', () => {
  it('asks about the last reading of the old counter, taken at the very moment of the change', async () => {
    const b = await newBoat()
    const meter = await meterOn(b.vessel)
    await enter(b.vessel, meter, 1000, ago(90))
    const { w, sandbox, tools } = await copyOf(b)
    const at = ago(30)
    await enter(sandbox, meter, 1005, at)
    await replace(sandbox, meter, at, 1005)
    // The change goes first, because the reading still counts as a trial.
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    const [question] = open(await confirmReading(w, tools, meter))
    expect([question.id.split('/')[2], question.choices]).toEqual(['reading-counter', ['vessel']])
    w.decide({ [question.id]: { choose: 'vessel' } })
    const { out } = await tools.plan()
    expect([out.unresolved, out.changes]).toEqual([0, 0])
    expect((await b.vessel.get('Meters', meter)).cumulativeReading).toBe(1005 * HOUR)
  })

  it('finds the same number with another total', async () => {
    const b = await newBoat()
    const meter = await meterOn(b.vessel)
    await enter(b.vessel, meter, 1000, ago(90))
    const { sandbox, tools } = await copyOf(b)
    const at = ago(30)
    await enter(sandbox, meter, 1005, at)
    await replace(sandbox, meter, at, 1005)
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    // Someone enters it aboard, where it lands on the new counter.
    await enter(b.vessel, meter, 1005, at)
    const { code, out } = await tools.verify()
    expect([code, out.problems]).toEqual([2, [expect.stringContaining('counts as 2010 h in total aboard, and as 1005 h in the sandbox')]])
  })

  it('counts an accepted reading as present, also if the crew replaced the counter since', async () => {
    const b = await newBoat()
    const meter = await meterOn(b.vessel)
    await enter(b.vessel, meter, 1000, ago(90))
    const { w, sandbox, tools } = await copyOf(b)
    await enter(sandbox, meter, 1005, ago(30))
    await replace(b.vessel, meter, ago(10), 1010)
    const { out } = await confirmReading(w, tools, meter)
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect((await tools.verify()).code).toBe(0)
    expect((await tools.plan()).out.changes).toBe(0)
    expect((await b.vessel.call('listReadings', { meterId: meter })).map((o: any) => [o.physicalReading / HOUR, o.cumulativeReading / HOUR])).toEqual([[1005, 1005], [1000, 1000]])
    expect((await b.vessel.get('Meters', meter)).cumulativeReading).toBe(1010 * HOUR)
  })
})

describe('a model that a unit had only in the sandbox', () => {
  it('leaves nothing behind, or asks about the services entered meanwhile', async () => {
    const b = await newBoat()
    const [system, place] = [await b.vessel.create('Systems', { name: 'Deck' }), await b.vessel.create('Locations', { name: 'Bow' })]
    const models: string[] = []
    for (const modelNumber of ['A', 'B']) {
      const modelId = await b.vessel.create('Models', { manufacturer: 'Acme', modelNumber })
      await b.vessel.create('Templates', { modelId, procedure: { title: `Oil ${modelNumber}`, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
      models.push(modelId)
    }
    const [a, other] = models
    const unit = await b.vessel.create('Components', { displayName: 'Winch', modelId: a, systemIds: [system], locationId: place })
    const { w, sandbox, tools } = await copyOf(b)
    const change = async (modelId: string) => sandbox.call('changeComponentModel', { componentId: unit, expectedRevision: await revision(sandbox, 'Components', unit), modelId })
    await change(other!)
    await change(a!)
    await sandbox.edit('Components', unit, { displayName: 'Bow winch' })
    const first = await tools.plan()
    expect([first.out.changes, first.out.limits]).toEqual([1, [expect.stringContaining('Oil B (Bow winch) is left out')]])
    expect(outcome(await tools.apply(first.out.id))).toEqual(done)

    await change(other!)
    const service = await past(sandbox, (await sandbox.scheduleOf('Bow winch', 'Oil B'))!.id, '2026-06-01')
    await change(a!)
    const [question] = open(await tools.plan())
    expect([question.group, question.choices]).toEqual(['passingModel', ['vessel']])
    // Both ways out work: leaving the service out, or deleting it in the sandbox.
    w.decide({ [question.id]: { choose: 'vessel' } })
    const left = await tools.plan()
    expect([left.out.unresolved, left.out.changes]).toEqual([0, 0])
    await sandbox.call('deleteServiceEntry', { taskId: service, expectedRevision: await revision(sandbox, 'Tasks', service) })
    const deleted = await tools.plan()
    expect([open(deleted), deleted.out.changes]).toEqual([[], 0])
  })
})

describe('files that the vessel has lost', () => {
  it('are reported by every later check, although they were right once', async () => {
    const b = await newBoat()
    const w = new Workspace(b.server.token('writer'), { example: true })
    const tools = toolsFor(w, b)
    await sandboxOf(w)
    await w.ok('populate')
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    const files: string[] = []
    const count = () => b.proxy.once({ match: (method, path) => method === 'GET' && path.endsWith('/content') && files.push(path) < 0 })
    count()
    expect((await tools.verify()).out).toMatchObject({ ok: true, files: 3 })
    expect(files).toHaveLength(3)
    const uploads = join(b.server.configDir, 'plugin-config-data/signalk-shipkeeper/uploads')
    for (const f of readdirSync(uploads)) rmSync(join(uploads, f), { recursive: true })
    const { code, out } = await tools.verify()
    // The third is a text that can be edited, which the database has.
    expect([code, out.problems]).toEqual([2, Array(2).fill(expect.stringContaining('has lost the file'))])
  })
})

describe('what a run reports', () => {
  it('includes what was written if the vessel can not be checked afterwards', async () => {
    const b = await newBoat()
    await b.vessel.create('Definitions', monthly('Wax'))
    const { w, sandbox, tools } = await copyOf(b)
    await sandbox.create('Parties', { kind: 'person', displayName: 'Pat' })
    const { out } = await tools.plan()
    b.proxy.fail((method, path) => method === 'GET' && path.endsWith('/forecast'), 500)
    const run = await tools.apply(out.id)
    expect([run.code, run.out.done, run.out.error]).toEqual([1, 1, expect.stringContaining('Everything in the plan was written')])
    await sandbox.create('Parties', { kind: 'person', displayName: 'Sam' })
    const next = await tools.plan()
    expect(await w.text('apply', '--to', b.proxy.origin, '--plan', next.out.id, '--confirm', b.installation)).toContain('1 change was written.')
    b.proxy.fail(null)
    expect((await tools.verify()).code).toBe(0)
  })

  it('does not blame the vessel for changes of its own, however many schedules there are', async () => {
    const b = await newBoat()
    const ids = await Promise.all(Array.from({ length: 10 }, (_, i) => b.vessel.create('Definitions', monthly(`Wax ${i}`))))
    for (const id of ids) await past(b.vessel, id, '2026-01-01')
    const { w, sandbox, tools } = await copyOf(b)
    for (const id of ids) {
      await b.vessel.call('createNextOccurrence', { definitionId: id })
      for (const date of ['2026-05-01', '2026-06-01']) await past(sandbox, id, date)
    }
    w.decide(Object.fromEntries(open(await tools.plan()).map((c: any) => [c.id, { choose: 'cancelObsolete' }])))
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
  })
})

describe('a half-written service and a new plan', () => {
  it('still clears the date that the server chose', async () => {
    const b = await newBoat()
    const id = await b.vessel.create('Definitions', { target: vessel, ownProcedure: { title: 'Survey', calendar: { kind: 'fixedAnnual', firstDate: '2024-05-01' } } })
    const { w, sandbox, tools } = await copyOf(b)
    const service = await past(sandbox, id, '2025-06-01')
    await correct(sandbox, service, { fixedDate: null })
    const first = await tools.plan()
    killOn(w, b, '/correct')
    expect((await tools.apply(first.out.id)).code).toBeNull()
    await sandbox.create('Parties', { kind: 'person', displayName: 'Pat' })
    const second = await tools.plan()
    expect([second.out.kept, second.out.changes, second.out.interrupted.length]).toEqual([[], 2, 1])
    expect(outcome(await tools.apply(second.out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', service)).completion.fixedDate).toBeNull()
  })
})

describe('a connection that keeps dropping', () => {
  it('does not keep the files from being checked', async () => {
    const b = await newBoat()
    const { sandbox, tools } = await copyOf(b)
    const query = (title: string) => new URLSearchParams({ title, type: 'manual', originalFilename: 'm.txt', mediaType: 'text/plain' })
    for (let i = 0; i < 6; i++) await fetch(`${sandbox.origin}/plugins/signalk-shipkeeper/documents/${crypto.randomUUID()}/content?${query(`Manual ${i}`)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: `manual ${i}`.repeat(500) })
    const { out } = await tools.plan()
    const seen: string[] = []
    const isFile = (method: string, path: string) => method === 'GET' && path.endsWith('/content')
    // One drop is made up for within the run.
    b.proxy.once({ match: (method, path) => isFile(method, path) && seen.push(path) === 3, before: () => false })
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    // A check that was cut short goes on with the files it had not reached.
    seen.length = 0
    let first = true
    b.proxy.fail((method, path) => isFile(method, path) && (first ? seen.push(path) > 3 : false), 500)
    expect((await tools.verify()).code).toBe(1)
    const cut = new Set(seen.slice(0, 3))
    first = false
    const rest: string[] = []
    b.proxy.once({ match: (method, path) => isFile(method, path) && rest.push(path) < 0 })
    expect((await tools.verify()).out).toMatchObject({ ok: true, files: 6 })
    expect([rest.length, rest.some((path) => cut.has(path))]).toEqual([3, false])
    // Once finished, the next one reads every file again.
    b.proxy.fail(null)
    rest.length = 0
    expect((await tools.verify()).code).toBe(0)
    expect(rest).toHaveLength(6)
  })
})

describe('setup.json in a later round', () => {
  it('says that a service can not move to another schedule', async () => {
    const w = new Workspace(null)
    const own = (key: string) => ({ key, target: vessel, title: `${key} oil`, calendar: { kind: 'elapsed', interval: 1, unit: 'month' } })
    const input = (schedule: string, key = 'oil') => ({ format: 1, schedules: [own('port'), own('starboard')], services: [{ key, schedule, serviceDate: '2026-06-01', dateQuality: 'actual' }] })
    w.write('setup.json', input('port'))
    const sandbox = await sandboxOf(w)
    await w.ok('populate')
    w.write('setup.json', input('starboard'))
    const moved = await w.run('populate')
    expect([moved.code, moved.out.conflicts]).toEqual([2, [expect.objectContaining({ key: 'oil', label: 'its schedule', shown: expect.objectContaining({ sandbox: 'starboard oil (the vessel)', vessel: 'port oil (the vessel)' }) })]])
    expect(await w.text('populate')).toContain('new key')
    const service = Object.values(await sandbox.list('Tasks'))[0]
    await sandbox.call('deleteServiceEntry', { taskId: service.id, expectedRevision: service.revision })
    w.write('setup.json', input('starboard', 'oil-starboard'))
    await w.ok('populate')
    const [after] = Object.values(await sandbox.list('Tasks'))
    expect((await sandbox.get('Definitions', after.definitionId)).procedure.title).toBe('starboard oil')
  })


  it('makes an edit again that was never sent, and keeps what the crew changed', async () => {
    const b = await newBoat()
    const [deck, hull] = [await b.vessel.create('Systems', { name: 'Deck' }), await b.vessel.create('Systems', { name: 'Hull' })]
    const { w } = await copyOf(b)
    const system = (key: string, id: string, name: string) => ({ key, id, name })
    w.write('setup.json', { format: 1, systems: [system('deck', deck, 'Foredeck'), system('hull', hull, 'Hull')] })
    expect((await w.ok('populate')).written).toBe(1)
    await b.vessel.edit('Systems', hull, { name: 'Underwater hull' })
    await w.ok('pull', '--from', b.proxy.origin)
    const sandbox = await sandboxOf(w, 'rebuild')
    await w.ok('populate', '--baseline')
    const again = await w.run('populate')
    expect([again.out.written, again.out.conflicts.map((c: any) => c.key)]).toEqual([1, ['hull']])
    expect([(await sandbox.get('Systems', deck)).name, (await sandbox.get('Systems', hull)).name]).toEqual(['Foredeck', 'Underwater hull'])
  })
})

it('D110: carries notes and links to a new boat, through a replacement, and in later rounds on either side', async () => {
  const b = await newBoat()
  const w = new Workspace(b.server.token('writer'))
  const [volts, circuit] = [{ kind: 'signalkPath', target: 'electrical.batteries.house.voltage', label: 'Volts' }, { kind: 'signalkResource', target: 'wiring/house', label: null }]
  const bank = { location: 'salon', systems: ['power'] }
  const input: any = {
    format: 1,
    systems: [{ key: 'power', name: 'Electrical' }],
    locations: [{ key: 'salon', name: 'Salon' }],
    components: [
      { ...bank, key: 'old', name: 'Old bank', notes: 'Never equalize', links: [volts, circuit], retired: {} },
      { ...bank, key: 'new', name: 'New bank', notes: 'Absorption 28.4 V', links: [{ kind: 'signalkPath', target: volts.target }], replaces: 'old' },
      { ...bank, key: 'lamp', name: 'Lamp' }
    ]
  }
  w.write('setup.json', input)
  const sandbox = await sandboxOf(w)
  expect((await w.run('populate')).out).toMatchObject({ conflicts: [], failed: [], held: [] })
  expect((await w.run('populate')).out.written).toBe(0)
  const id = (key: string) => w.read('.shipkeeper/keys.json').keys[key].id as string
  const known = async (api: Api) => Promise.all(['old', 'new', 'lamp'].map(async (key) => (({ notes, links }) => ({ notes, links }))(await api.get('Components', id(key)))))
  const first = [{ notes: 'Never equalize', links: [volts, circuit] }, { notes: 'Absorption 28.4 V', links: [{ ...volts, label: null }] }, { notes: null, links: [] }]
  expect(await known(sandbox)).toEqual(first)
  const tools = toolsFor(w, b)
  expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
  expect(await known(b.vessel)).toEqual(first)
  expect((await tools.plan()).out).toMatchObject({ steps: 0, conflicts: [] })

  // Cleared here, left out here and changed aboard, and both at once.
  Object.assign(input.components[1], { links: [], notes: undefined })
  w.write('setup.json', input)
  expect((await w.run('populate')).out).toMatchObject({ conflicts: [], failed: [] })
  await b.vessel.edit('Components', id('lamp'), { notes: 'Red at night', links: [circuit] })
  await b.vessel.edit('Components', id('new'), { notes: 'Absorption 28.6 V' })
  expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
  expect(await known(b.vessel)).toEqual([first[0], { notes: 'Absorption 28.6 V', links: [] }, { notes: 'Red at night', links: [circuit] }])
  await b.vessel.edit('Components', id('old'), { links: [volts] })
  await sandbox.edit('Components', id('old'), { links: [circuit] })
  const plan = await tools.plan()
  expect(open(plan).map((c: any) => c.id)).toEqual([`shipkeeperComponents/${id('old')}/links`])
  expect(readFileSync(join(w.dir, `.shipkeeper/plans/${plan.out.id}/plan.md`), 'utf8')).toContain('Volts (electrical.batteries.house.voltage)')
})

describe('who a document is from (D98)', () => {
  it('goes to a new boat with uploads and references, and follows later changes on either side', async () => {
    const b = await newBoat()
    const w = new Workspace(b.server.token('writer'))
    const input: any = {
      format: 1,
      parties: [{ key: 'yard', kind: 'organization', name: 'Example Yard' }, { key: 'diver', kind: 'person', name: 'Example Diver' }],
      documents: [
        { key: 'bill', title: 'Bill', type: 'invoice', party: 'yard', file: 'bill.txt' },
        { key: 'quote', title: 'Quote', type: 'quote', party: 'diver', locator: 'Binder' },
        { key: 'manual', title: 'Manual', type: 'manual', locator: 'Shelf' }
      ],
      services: [{ key: 'job', title: 'Clean the hull', target: vessel, serviceDate: '2026-05-01', dateQuality: 'actual', performer: 'diver', documents: ['bill', 'manual'] }]
    }
    w.write('bill.txt', 'One bill')
    w.write('setup.json', input)
    const sandbox = await sandboxOf(w)
    expect((await w.run('populate')).out).toMatchObject({ conflicts: [], failed: [], held: [] })
    const id = (key: string) => w.read('.shipkeeper/keys.json').keys[key].id as string
    const from = async (api: Api) => Promise.all(['bill', 'quote', 'manual'].map(async (key) => (await api.get('Documents', id(key))).partyId))
    // The one who did the work is never taken for the sender.
    expect(await from(sandbox)).toEqual([id('yard'), id('diver'), null])
    const tools = toolsFor(w, b)
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect(await from(b.vessel)).toEqual([id('yard'), id('diver'), null])
    expect((await tools.plan()).out).toMatchObject({ steps: 0, conflicts: [] })

    // One is cleared in setup.json, one is left out of it, and one is set aboard.
    input.documents[0].party = null
    delete input.documents[1].party
    w.write('setup.json', input)
    expect((await w.run('populate')).out).toMatchObject({ conflicts: [], failed: [] })
    await b.vessel.edit('Documents', id('manual'), { partyId: id('yard') })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect(await from(b.vessel)).toEqual([null, id('diver'), id('yard')])

    // Two answers to one question are the owner's to settle, in names they know.
    await b.vessel.edit('Documents', id('quote'), { partyId: id('yard') })
    await sandbox.edit('Documents', id('quote'), { partyId: null })
    const plan = await tools.plan()
    expect(open(plan).map((c: any) => c.id)).toEqual([`shipkeeperDocuments/${id('quote')}/party`])
    expect(readFileSync(join(w.dir, `.shipkeeper/plans/${plan.out.id}/plan.md`), 'utf8')).toMatch(/from or with[^]*Example Yard/)
  })

  it('still sends a document, and the service that rests on it, when the vessel removed the person it names', async () => {
    const b = await newBoat()
    const w = new Workspace(b.server.token('writer'))
    const input: any = {
      format: 1,
      parties: [{ key: 'yard', kind: 'organization', name: 'Example Yard' }],
      documents: [{ key: 'manual', title: 'Manual', type: 'manual', locator: 'Shelf' }]
    }
    w.write('setup.json', input)
    await sandboxOf(w)
    expect((await w.run('populate')).out).toMatchObject({ conflicts: [], failed: [] })
    const id = (key: string) => w.read('.shipkeeper/keys.json').keys[key].id as string
    const tools = toolsFor(w, b)
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    const { revision } = await b.vessel.get('Parties', id('yard'))
    await b.vessel.call('removeRecord', { type: 'parties', id: id('yard'), expectedRevision: revision })

    w.write('bill.txt', 'One bill')
    Object.assign(input.documents[0], { party: 'yard', title: 'Pump manual' })
    input.documents.push({ key: 'bill', title: 'Bill', type: 'invoice', party: 'yard', file: 'bill.txt' })
    input.services = [{ key: 'job', title: 'Clean the hull', target: vessel, serviceDate: '2026-05-01', dateQuality: 'actual', documents: ['bill'] }]
    w.write('setup.json', input)
    expect((await w.run('populate')).out).toMatchObject({ conflicts: [], failed: [] })
    const questions = ['bill', 'manual'].map((key) => `shipkeeperDocuments/${id(key)}/party-removed`)
    expect((await tools.plan()).out.error).toContain('no longer aboard')
    w.decide({ 'vessel/missing': { choose: 'deleted' } })
    expect(open(await tools.plan()).map((c: any) => c.id).sort()).toEqual([...questions].sort())
    w.decide(Object.fromEntries(questions.map((q) => [q, { choose: 'vessel' }])))
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect(await b.vessel.get('Documents', id('bill'))).toMatchObject({ title: 'Bill', partyId: null })
    expect(await b.vessel.get('Documents', id('manual'))).toMatchObject({ title: 'Pump manual', partyId: null })
    const [job] = Object.values<any>(await b.vessel.list('Tasks'))
    expect(job).toMatchObject({ title: 'Clean the hull', documentIds: [id('bill')] })
    // The answer still holds, so there is nothing left to send or to ask.
    expect((await tools.plan()).out).toMatchObject({ steps: 0, unresolved: 0 })
  })
})

describe('texts that can be edited (D113)', () => {
  it('go to a new boat, and follow what is written on either side', async () => {
    const b = await newBoat()
    const w = new Workspace(b.server.token('writer'))
    const input: any = {
      format: 1,
      documents: [
        { key: 'log', title: 'Log', type: 'notes', file: 'log.md', readOnly: false },
        { key: 'emails', title: 'Emails', type: 'emails', file: 'emails.md', mediaType: 'text/plain' },
        { key: 'list', title: 'List', type: 'notes', file: 'list.txt' }
      ]
    }
    writeFileSync(join(w.dir, 'log.md'), '# Log\r\n\r\nGröße 5\r\n')
    writeFileSync(join(w.dir, 'emails.md'), 'As sent')
    writeFileSync(join(w.dir, 'list.txt'), 'Plain')
    w.write('setup.json', input)
    const sandbox = await sandboxOf(w)
    expect((await w.run('populate')).out).toMatchObject({ conflicts: [], failed: [] })
    expect((await w.run('populate')).out).toMatchObject({ conflicts: [], failed: [], done: 0 })
    const id = (key: string) => w.read('.shipkeeper/keys.json').keys[key].id as string
    const of = async (api: Api, key: string) => {
      const { memoId, readOnly } = await api.get('Documents', id(key))
      return [readOnly, memoId && (await api.call('readMemo', { memoId })).content]
    }
    const write = async (api: Api, key: string, content: string) => {
      const { memoId } = await api.get('Documents', id(key))
      const [{ revision }] = await api.call('listMemoRevisions', { memoId })
      await api.call('editMemo', { memoId, expectedRevision: revision, content })
    }
    const tools = toolsFor(w, b)
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    for (const api of [sandbox, b.vessel]) {
      expect(await of(api, 'log')).toEqual([false, '# Log\r\n\r\nGröße 5\r\n'])
      expect(await of(api, 'emails')).toEqual([true, 'As sent'])
      expect(await of(api, 'list')).toEqual([null, null])
    }
    expect((await tools.verify()).out).toMatchObject({ ok: true })

    // Written in the sandbox: populate leaves it alone, and it goes to the boat as a new version.
    await write(sandbox, 'log', 'Sandbox')
    expect((await w.run('populate')).out).toMatchObject({ failed: [], done: 0 })
    expect(await of(sandbox, 'log')).toEqual([false, 'Sandbox'])
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect(await of(b.vessel, 'log')).toEqual([false, 'Sandbox'])
    const { memoId } = await b.vessel.get('Documents', id('log'))
    expect((await b.vessel.call('listMemoRevisions', { memoId })).map((r: any) => r.revision)).toEqual([2, 1])

    // Written aboard: nothing is sent over it. Written on both sides: the owner decides.
    await write(b.vessel, 'log', 'Vessel')
    expect((await tools.plan()).out).toMatchObject({ steps: 0, conflicts: [] })
    await write(sandbox, 'log', 'Sandbox again')
    expect(open(await tools.plan()).map((c: any) => c.id)).toEqual([`shipkeeperDocuments/${id('log')}/text`])
    w.decide({ [`shipkeeperDocuments/${id('log')}/text`]: { choose: 'sandbox' } })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect(await of(b.vessel, 'log')).toEqual([false, 'Sandbox again'])

    // A new file for a text that is read only is a question, until it may be edited.
    writeFileSync(join(w.dir, 'emails.md'), 'Another text')
    const refused = await w.run('populate')
    // The log, which the sandbox has in a newer version, is only mentioned.
    expect(refused.out.conflicts.map((c: any) => [c.key, c.kind])).toEqual(expect.arrayContaining([['emails', 'protected'], ['log', 'kept']]))
    expect(await of(sandbox, 'emails')).toEqual([true, 'As sent'])
    input.documents[1].readOnly = false
    w.write('setup.json', input)
    expect((await w.run('populate')).out.conflicts.map((c: any) => [c.key, c.kind])).toEqual([['log', 'kept']])
    expect(await of(sandbox, 'emails')).toEqual([false, 'Another text'])
  })
})

describe('meters to read', () => {
  const schedules = async (api: Api) => Object.values(await api.list('Definitions')) as any[]
  const services = async (api: Api) => (Object.values(await api.list('Tasks')) as any[]).filter((t) => t.state === 'completed').map((t) => [t.title, t.completion.serviceDate, t.completion.reading?.physicalReading])

  it('go to a new boat from setup.json, with a reminder and the readings that completed it', async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const w = new Workspace(b.server.token('writer'))
    const meter = (key: string, component: string) => ({ key, name: key, component, quantity, sourceMode: 'manual' })
    const every = { kind: 'elapsed', interval: 1, unit: 'month' }
    const input: any = {
      format: 1,
      systems: [{ key: 'deck', name: 'Deck' }],
      locations: [{ key: 'bow', name: 'Bow' }],
      components: ['engine', 'genset'].map((key) => ({ key, name: key, location: 'bow', systems: ['deck'] })),
      meters: [meter('engine-hours', 'engine'), meter('genset-hours', 'genset')],
      schedules: [
        { key: 'read', target: { kind: 'component', key: 'genset' }, title: 'Read genset-hours', calendar: every, readMeter: 'genset-hours', reminder: true },
        { key: 'look', target: { kind: 'component', key: 'engine' }, title: 'Look it over', calendar: every, readMeter: 'genset-hours' }
      ],
      tasks: [{ key: 'log', title: 'Write the log', target: vessel, readMeter: 'engine-hours' }]
    }
    w.write('setup.json', input)
    const sandbox = await sandboxOf(w)
    expect((await w.run('populate')).out).toMatchObject({ conflicts: [], failed: [], held: [] })
    // A reading in the sandbox's webapp completes the reminder there.
    const id = (key: string) => w.read('.shipkeeper/keys.json').keys[key].id as string
    await enter(sandbox, id('genset-hours'), 250, ago(5))
    expect(await services(sandbox)).toEqual([['Read genset-hours', ago(5).slice(0, 10), 250 * HOUR]])
    const tools = toolsFor(w, b)
    const plan = await confirmReading(w, tools, id('genset-hours'))
    expect(outcome(await tools.apply(plan.out.id))).toEqual(done)
    // Once, although the reading arrives there too.
    expect(await services(b.vessel)).toEqual(await services(sandbox))
    expect((await schedules(b.vessel)).map((s) => [s.procedure.title, s.readingMeterId, s.completedByReading]).sort()).toEqual([
      ['Look it over', id('genset-hours'), false], ['Read genset-hours', id('genset-hours'), true]
    ])
    expect((await b.vessel.get('Tasks', id('log'))).readingMeterId).toBe(id('engine-hours'))
    expect((await tools.plan()).out).toMatchObject({ steps: 0, conflicts: [] })

    // Another meter goes there as any other change does.
    input.tasks[0].readMeter = null
    w.write('setup.json', input)
    expect((await w.run('populate')).out).toMatchObject({ conflicts: [], failed: [] })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', id('log'))).readingMeterId).toBeNull()
  })

  /** A boat with a reminder that was last done ten days ago, and a copy of it. */
  const reminded = async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const meter = await meterOn(b.vessel)
    await enter(b.vessel, meter, 100, ago(10 * 24 * 60))
    const reminder = await b.vessel.create('Definitions', monthly('Read Hours', { readingMeterId: meter, completedByReading: true }))
    return { b, meter, reminder }
  }

  it('get a service once, although the reading goes there before a counter change', async () => {
    const { b, meter } = await reminded()
    const { w, sandbox, tools } = await copyOf(b)
    await enter(sandbox, meter, 120, ago(30))
    await replace(sandbox, meter, ago(5), 120)
    expect(await services(sandbox)).toHaveLength(1)
    const { out } = await confirmReading(w, tools, meter)
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect(await services(b.vessel)).toEqual(await services(sandbox))
    expect((await b.vessel.get('Meters', meter)).cumulativeReading).toBe(120 * HOUR)
    expect((await tools.plan()).out).toMatchObject({ steps: 0, conflicts: [] })
  })

  it('let a reading complete the reminder that is open aboard', async () => {
    const { b, meter, reminder } = await reminded()
    const { task } = await b.vessel.call('createNextOccurrence', { definitionId: reminder })
    const { w, sandbox, tools } = await copyOf(b)
    await enter(sandbox, meter, 120, ago(5))
    const { out } = await confirmReading(w, tools, meter)
    expect(readFileSync(out.path, 'utf8')).toMatch(/also completes the open reminder: Read Hours/)
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', task.id)).completion).toMatchObject({ reading: { physicalReading: 120 * HOUR } })
    expect(await services(b.vessel)).toEqual(await services(sandbox))
    expect((await tools.plan()).out).toMatchObject({ steps: 0, conflicts: [] })
  })

  it('ask about a reminder that is open aboard and was done twice in the sandbox', async () => {
    const { b, meter, reminder } = await reminded()
    const { task } = await b.vessel.call('createNextOccurrence', { definitionId: reminder })
    const { w, sandbox, tools } = await copyOf(b)
    await enter(sandbox, meter, 110, ago(2 * 24 * 60))
    await enter(sandbox, meter, 120, ago(5))
    expect(await services(sandbox)).toHaveLength(2)
    const first = await confirmReading(w, tools, meter)
    expect(open(first).map((c: any) => c.id)).toEqual([`shipkeeperDefinitions/${reminder}/outstanding`])
    w.decide({ [`shipkeeperDefinitions/${reminder}/outstanding`]: { choose: 'reschedule' } })
    const { out } = await tools.plan()
    expect(out.limits.join()).toContain('A newer reading of that meter completes it too')
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect(await services(b.vessel)).toEqual([['Read Hours', ago(5).slice(0, 10), 120 * HOUR]])
    expect((await b.vessel.get('Tasks', task.id)).state).toBe('pending')
  })

  it('are copied from a boat, where work that asks for a reading can only be completed in its webapp', async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const meter = await meterOn(b.vessel)
    await enter(b.vessel, meter, 100, ago(3 * 24 * 60))
    const reminder = await b.vessel.create('Definitions', monthly('Read Hours', { readingMeterId: meter, completedByReading: true }))
    await enter(b.vessel, meter, 120, ago(5))
    const task = await b.vessel.create('Tasks', { title: 'Write the log', target: vessel, readingMeterId: meter })
    const { sandbox, seeded, tools } = await copyOf(b)
    expect([seeded.failed, seeded.differences]).toEqual([[], []])
    expect((await sandbox.get('Definitions', reminder)).schedule.initial).toMatchObject({ choice: 'baseline', date: ago(3 * 24 * 60).slice(0, 10) })
    expect(await services(sandbox)).toEqual(await services(b.vessel))
    expect(await services(sandbox)).toHaveLength(1)
    const at = new Date().toISOString()
    await sandbox.call('completeTask', { taskId: task, expectedRevision: await revision(sandbox, 'Tasks', task), completion: { serviceDate: at.slice(0, 10), dateQuality: 'actual', reading: { meterId: meter, quality: 'actual', physicalReading: 121 * HOUR, observedAt: at } } })
    const plan = await tools.plan()
    expect(plan.out.limits.join()).toMatch(/Write the log .* asks for a meter reading, so it can only be completed in the webapp there/)
  })
})
