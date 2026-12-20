// Rare combinations in later rounds: reviews raised by the crew, decisions cut
// short, restored backups, and edits made aboard while the toolkit writes.
import { cpSync, rmSync } from 'node:fs'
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
const meterOn = (api: Api) => api.create('Meters', { displayName: 'Hours', quantity, sourceMode: 'manual' })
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

describe('setup.json in a later round', () => {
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
