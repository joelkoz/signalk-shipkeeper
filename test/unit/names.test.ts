// What the IDs in a record stand for, as an agent gets it beside the record (D120).
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { checkValue, resourceInput } from '../../src/api/validate.js'
import { TOOLS } from '../../src/mcp/tools.js'
import type { ResourceType } from '../../src/service/core.js'
import { namesIn } from '../../src/service/names.js'
import { Boat, HOUR, ann, runtime, vessel } from './acceptance-boat.js'
import { type Agent, startAgent } from './mcp-agent.js'

let boat: Boat
let agent: Agent
beforeEach(async () => {
  boat = new Boat('2027-03-05T12:00:00Z')
  agent = await startAgent(() => boat.services)
})
afterEach(async () => {
  await agent.close()
  boat.services.texts.stop()
  boat.dispose()
  expect([...agent.errors, ...boat.errors]).toEqual([])
})

const set = (sql: string, id: string) => boat.services.core.write(() => boat.services.core.db.run(sql, id))

function populate() {
  const yard = boat.create('shipkeeperParties', { displayName: 'Harbor Yard', kind: 'organization' })
  const model = boat.create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'P20' })
  const recommendation = boat.create('shipkeeperTemplates', { modelId: model, procedure: { title: 'Replace impeller', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
  const engine = boat.component('Port engine')
  const old = boat.component('Old pump', { parentComponentId: engine })
  const pump = boat.component('Raw water pump', { parentComponentId: engine, modelId: model })
  const meter = boat.meter({ componentId: engine, displayName: 'Engine hours' })
  const invoice = boat.create('shipkeeperDocuments', { title: 'Invoice 7', type: 'invoice', sourceKind: 'external', locator: 'Binder 2' })
  const [schedule] = boat.services.schedules.list().filter((s) => s.templateId === recommendation)
  const on = (id: string) => ({ kind: 'component', id }) as const
  const service = boat.past({ serviceDate: '2027-03-02', dateQuality: 'actual', performerId: yard, documentIds: [invoice] }, { definitionId: schedule!.id })
  const job = boat.create('shipkeeperTasks', { title: 'Spring work', target: vessel })
  const task = boat.create('shipkeeperTasks', { title: 'Check strainer', target: on(pump), parentTaskId: job, assigneeId: yard, readingMeterId: meter, documentIds: [invoice], due: { date: '2027-03-01' } })
  const system = boat.services.catalog.components.get(pump).systemIds[0]!
  const incident = boat.create('shipkeeperIncidents', { title: 'Overheated', targets: [on(old), on(pump), { kind: 'system', id: system }], taskIds: [service, task], documentIds: [invoice] })
  return { yard, model, recommendation, engine, old, pump, meter, invoice, schedule: schedule!.id, service, job, task, system, incident }
}
const READS = { get_component: 'shipkeeperComponents', get_schedule: 'shipkeeperDefinitions', get_incident: 'shipkeeperIncidents', get_task: 'shipkeeperTasks' } as const satisfies Record<string, ResourceType>
/** These stand for something that has no name. */
const NAMELESS = ['id', 'occurrenceId', 'openOccurrenceId', 'memoId', 'observationId', 'offsetId']
/** Every ID in a record that should have a name, with its field. */
function idsIn(value: unknown, field = ''): Array<[field: string, id: string]> {
  if (Array.isArray(value)) return value.flatMap((v) => idsIn(v, field))
  if (value && typeof value === 'object') {
    const { kind } = value as { kind?: string }
    return Object.entries(value).flatMap(([name, v]) => idsIn(v, name === 'id' && kind && ['component', 'system', 'location'].includes(kind) ? 'target' : name))
  }
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(value) && !NAMELESS.includes(field) ? [[field, value]] : []
}

it('D120: names every record that a unit, a schedule, an incident or a task refers to, with its state', async () => {
  const ids = populate()
  set("UPDATE components SET status = 'retired', removed_on = '2027-02-01' WHERE id = ?", ids.old)
  const records = { get_component: [ids.pump, ids.engine], get_schedule: [ids.schedule], get_incident: [ids.incident], get_task: [ids.service, ids.task] }
  for (const [name, these] of Object.entries(records)) {
    for (const id of these) {
      const { names, ...record } = await agent.call(name, { id })
      expect(record).toEqual(boat.services.get(READS[name as keyof typeof READS], id))
      expect(Object.keys(names).sort(), name).toEqual([...new Set(idsIn(record).map(([, one]) => one))].sort())
      checkValue(`test:${name}`, TOOLS.find((t) => t.name === name)!.output!, { ...record, names })
    }
  }
  const place = boat.services.catalog.components.get(ids.pump).locationId!
  expect((await agent.call('get_component', { id: ids.pump })).names).toEqual({
    [ids.model]: { model: 'Acme P20' }, [ids.engine]: { component: 'Port engine' }, [place]: { location: 'Engine Room' }, [ids.system]: { system: 'Propulsion' }
  })
  expect((await agent.call('get_incident', { id: ids.incident })).names).toEqual({
    [ids.old]: { component: 'Old pump', partOf: 'Port engine', status: 'retired', removedOn: '2027-02-01' },
    [ids.pump]: { component: 'Raw water pump', partOf: 'Port engine' },
    [ids.system]: { system: 'Propulsion' },
    [ids.service]: { task: 'Replace impeller', target: 'Raw water pump', state: 'completed', serviceDate: '2027-03-02' },
    [ids.task]: { task: 'Check strainer', target: 'Raw water pump', state: 'pending', dueStatus: 'overdue', dueDate: '2027-03-01' },
    [ids.invoice]: { document: 'Invoice 7', type: 'invoice' }
  })
  expect((await agent.call('get_task', { id: ids.task })).names).toMatchObject({ [ids.job]: { task: 'Spring work', target: 'Vessel' }, [ids.yard]: { party: 'Harbor Yard' }, [ids.meter]: { meter: 'Engine hours' } })
  expect((await agent.call('get_schedule', { id: ids.schedule })).names).toMatchObject({ [ids.recommendation]: { recommendation: 'Replace impeller' } })
  // Nothing to name.
  expect(await agent.call('get_task', { id: ids.job })).not.toHaveProperty('names')
})

it('D120: takes a record back with the names in it, and stores and changes nothing of them', async () => {
  const ids = populate()
  const names = { [ids.pump]: { component: 'Something else' }, nonsense: 5 }
  for (const [name, id] of [['get_component', ids.pump], ['get_schedule', ids.schedule], ['get_incident', ids.incident], ['get_task', ids.task]] as const) {
    const read = await agent.call(name, { id })
    const put = name.replace('get', 'put')
    const type = READS[name]
    expect(await agent.call('validate_record', { collection: type, id, record: read })).toEqual({ valid: true, error: null })
    const { revision } = await agent.call(put, { id, record: read })
    await agent.call(put, { id, record: { revision, names } })
    expect(boat.services.get(type, id)).toEqual({ ...read, names: undefined, revision: revision + 1 })
    // Nothing else is let through with it, and REST does not know the field.
    expect((await agent.refusal(put, { id, record: { ...read, revision: revision + 1, other: 1 } })).fields).toEqual({ other: 'Unknown field' })
    expect(() => resourceInput(type, { names })).toThrow()
    for (const record of [null, [], 'names']) expect((await agent.refusal(put, { id, record })).code, `${put} ${record}`).toBe('invalidInput')
  }
  expect(boat.services.catalog.components.get(ids.pump).displayName).toBe('Raw water pump')
  expect(boat.stored()).not.toContain('Something else')
  // A record that comes without names does not take them.
  expect((await agent.refusal('put_party', { id: randomUUID(), record: { displayName: 'Ann', names: {} } })).fields).toEqual({ names: 'Unknown field' })
})

it('D120: names what is deeper in a record too, such as the meter of a due point and the service in a review', async () => {
  const { yard, engine, old, pump, meter, invoice, job, service } = populate()
  set("UPDATE components SET status = 'retired' WHERE id = ?", old)
  boat.services.core.write(() => boat.services.core.db.run('UPDATE components SET replaces_id = ? WHERE id = ?', old, pump))
  // The oil by engine hours, with a second meter to read, up to a service that waits for a decision.
  const second = boat.meter({ displayName: 'Generator hours' })
  const read = (physicalReading: number, meterId = meter) => boat.services.meters.observeManually(ann, meterId, { physicalReading: physicalReading * HOUR, observedAt: boat.later() })
  read(900)
  const oil = boat.create('shipkeeperDefinitions', {
    target: { kind: 'component', id: engine }, meterId: meter, readingMeterId: second, ownProcedure: { title: 'Change oil', usage: { interval: 100 * HOUR, quantity: runtime } }
  })
  boat.services.schedules.setBaseline(oil, boat.services.schedules.get(oil).revision, { choice: 'baseline', cumulativeReading: 800 * HOUR, usageQuality: 'actual' })
  const next = () => boat.services.tasks.createNext(oil).task
  const due = next()
  boat.services.tasks.complete(ann, due.id!, due.revision, {
    serviceDate: '2027-03-05', dateQuality: 'actual', reading: { meterId: meter, quality: 'actual', physicalReading: 900 * HOUR }, secondReading: { physicalReading: 50 * HOUR, observedAt: boat.later() }
  })
  read(1000)
  const skipped = next()
  boat.services.tasks.cancel(skipped.id!, skipped.revision, { action: 'skip', reason: 'Laid up' })
  const open = next()
  const late = boat.services.tasks.backfill(ann, {
    definitionId: oil, parentTaskId: job,
    completion: { serviceDate: '2027-03-05', dateQuality: 'actual', performerId: yard, documentIds: [invoice], reading: { meterId: meter, quality: 'actual', physicalReading: 950 * HOUR } }
  })
  expect(late.outcome).toBe('reviewRequired')
  const again = boat.services.tasks.followUp(service, { title: 'Pump weeps' }).id!

  const seen = new Set<string>()
  const complete = async (name: keyof typeof READS, id: string) => {
    const { names, ...record } = await agent.call(name, { id })
    const found = idsIn(record)
    for (const [field] of found) seen.add(field)
    expect(Object.keys(names).sort(), name).toEqual([...new Set(found.map(([, one]) => one))].sort())
    return { names, record }
  }
  const task = await complete('get_task', open.id!)
  expect(task.names[task.record.due.meterId]).toEqual({ meter: 'Engine hours' })
  const canceled = await complete('get_task', skipped.id!)
  expect(canceled.names[canceled.record.cancellation.before.meterId]).toEqual({ meter: 'Engine hours' })
  const done = await complete('get_task', due.id!)
  expect(done.names[done.record.completion.secondReading.meterId]).toEqual({ meter: 'Generator hours' })
  const schedule = await complete('get_schedule', oil)
  expect(schedule.names).toMatchObject({ [yard]: { party: 'Harbor Yard' }, [invoice]: { document: 'Invoice 7' }, [job]: { task: 'Spring work' }, [open.id!]: { task: 'Change oil', state: 'pending' } })
  expect((await complete('get_task', again)).names[service]).toMatchObject({ task: 'Replace impeller', state: 'completed' })
  expect((await complete('get_component', pump)).names[old]).toMatchObject({ component: 'Old pump', status: 'retired' })
  // A corrected service can be behind a review as well.
  expect(namesIn(boat.services, { schedule: { conflict: { serviceTaskId: service } } })).toMatchObject({ [service]: { task: 'Replace impeller' } })
  // The records here have an ID in each of these, so that one that is forgotten is noticed.
  expect([...seen]).toEqual(expect.arrayContaining([
    'meterId', 'readingMeterId', 'performerId', 'parentTaskId', 'followUpOfTaskId', 'taskId', 'usageServiceId', 'documentIds', 'definitionId', 'replacesId', 'parentComponentId', 'target'
  ]))
})

it('D120: leaves out a record that is gone, and says that a file is missing', () => {
  const gone = randomUUID()
  expect(namesIn(boat.services, { taskIds: [gone], conflict: { serviceTaskId: gone }, target: { kind: 'component', id: gone } })).toBeUndefined()
  const document = randomUUID()
  boat.services.core.write(() => boat.services.catalog.createUpload(document, { title: 'Nameplate', type: 'photo', originalFilename: 'plate.jpg', mediaType: 'image/jpeg' }, { fileKey: randomUUID(), digest: 'a'.repeat(64), byteLength: 5 }))
  expect(namesIn(boat.services, { documentIds: [document, gone] })).toEqual({ [document]: { document: 'Nameplate', type: 'photo', fileMissing: true } })
})

it('D120: names a schedule that is suspended, and the service that it counts from', async () => {
  const meter = boat.meter()
  const schedule = boat.create('shipkeeperDefinitions', { target: vessel, meterId: meter, ownProcedure: { title: 'Change oil', calendar: { kind: 'elapsed', interval: 1, unit: 'year' }, usage: { interval: 360_000, quantity: runtime } } })
  const service = boat.past({ serviceDate: '2027-01-10', dateQuality: 'actual' }, { definitionId: schedule })
  set("UPDATE definitions SET status = 'suspended' WHERE id = ?", schedule)
  expect((await agent.call('get_schedule', { id: schedule })).names).toMatchObject({ [meter]: { meter: 'Hours' }, [service]: { task: 'Change oil', target: 'Vessel', state: 'completed', serviceDate: '2027-01-10' } })
  expect((await agent.call('get_task', { id: service })).names).toMatchObject({ [schedule]: { schedule: 'Change oil', status: 'suspended' } })
})
