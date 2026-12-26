// Moving finished one-off work to the equipment it was really done on (D122).
import { randomUUID } from 'node:crypto'
import { buffer } from 'node:stream/consumers'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Incident, TaskTarget } from '../../src/domain/types.js'
import { exportHistory } from '../../src/export/export.js'
import { csv } from '../browser/records.js'
import { Boat, HOUR, ann, runtime, vessel } from './acceptance-boat.js'
import { type Agent, startAgent } from './mcp-agent.js'

let boat: Boat
let port: string
let starboard: string
beforeEach(() => {
  boat = new Boat('2027-03-05T12:00:00Z')
  port = boat.component('Port Engine')
  starboard = boat.component('Starboard Engine')
})
afterEach(() => {
  boat.services.texts.stop()
  boat.dispose()
  expect(boat.errors).toEqual([])
})
const on = (id: string): TaskTarget => ({ kind: 'component', id })
const dated = (more: object = {}) => ({ serviceDate: '2027-02-01', dateQuality: 'actual' as const, ...more })
/** One-off work that was entered for the port engine. */
const mistaken = (completion: object = {}, more: object = {}) => boat.past(dated(completion), { title: 'Replace impeller', target: on(port), ...more })
const correct = (id: string, change: object) => boat.services.tasks.correct(ann, id, boat.task(id).revision, change)
const refused = (work: () => unknown): any => {
  try {
    work()
  } catch (error) {
    return error
  }
  throw new Error('was not refused')
}
const history = (componentId: string) => boat.services.queries.history({ componentId })
const listed = (componentId: string) => history(componentId).items.map((i) => i.task.id)
const documents = (componentId: string) => boat.services.queries.relatedDocuments(on(componentId)).map((d) => d.document.title)
const paper = (title: string) => boat.create('shipkeeperDocuments', { title, type: 'invoice', sourceKind: 'external', locator: 'Binder 2' })
const retire = (id: string) => boat.services.lifecycle.retire(id, { expectedRevision: boat.services.catalog.components.get(id).revision })

describe('work without a schedule', () => {
  it('moves to any unit, system or location, or to the vessel, and stays the same service', () => {
    const id = mistaken({ cost: '120.00', currency: 'USD', notes: 'Six blades' })
    const before = boat.task(id)
    const { locationId, systemIds } = boat.services.catalog.components.get(port)
    for (const target of [on(starboard), { kind: 'system', id: systemIds[0]! }, { kind: 'location', id: locationId! }, vessel] as TaskTarget[]) {
      correct(id, { target })
      const { revision, ...now } = boat.task(id)
      expect({ ...now, revision: before.revision }).toEqual({ ...before, target })
      expect(revision).toBeGreaterThan(before.revision)
    }
    expect(boat.tasks()).toHaveLength(1)
  })

  it('moves to a unit that was retired, before or after the work was entered', () => {
    const id = mistaken()
    retire(starboard)
    correct(id, { target: on(starboard) })
    expect(boat.task(id).target).toEqual(on(starboard))
    // And away from one.
    correct(id, { target: on(port) })
    expect(listed(starboard)).toEqual([])
  })

  it('is refused for something that does not exist, and then nothing else changes either', () => {
    const id = mistaken({ notes: 'Six blades' })
    const before = boat.task(id)
    expect(refused(() => correct(id, { target: on(randomUUID()), notes: 'Changed' })).fields).toHaveProperty(['target.id'])
    expect(refused(() => correct(id, { target: { ...vessel, id: port }, notes: 'Changed' })).fields).toHaveProperty(['target.id'])
    expect(refused(() => correct(id, { target: on(starboard), cost: 'free' })).fields).toHaveProperty('cost')
    expect(boat.task(id)).toEqual(before)
  })

  it('takes its cost and documents along, and leaves nothing on the old unit', () => {
    const invoice = paper('Yard invoice')
    const id = mistaken({ cost: '120.00', currency: 'USD', documentIds: [invoice] })
    mistaken({ cost: '30.00', currency: 'USD' }, { title: 'Change belt' })
    boat.past(dated({ cost: '7.50', currency: 'USD' }), { title: 'Change belt', target: on(starboard) })
    expect([history(port).costs, history(starboard).costs]).toEqual([{ USD: '150.00' }, { USD: '7.50' }])
    expect([documents(port), documents(starboard)]).toEqual([['Yard invoice'], []])
    correct(id, { target: on(starboard) })
    expect([history(port).costs, history(starboard).costs]).toEqual([{ USD: '30.00' }, { USD: '127.50' }])
    expect([documents(port), documents(starboard)]).toEqual([[], ['Yard invoice']])
    expect([listed(port), listed(starboard)].map((l) => l.includes(id))).toEqual([false, true])
    expect(boat.services.queries.history({}).costs).toEqual({ USD: '157.50' })
  })

  it('lets go of a unit that was added by mistake, so that it can be deleted', () => {
    const wrong = boat.component('Port Engien')
    const id = mistaken({}, { target: on(wrong) })
    const remove = () => boat.services.remove('shipkeeperComponents', wrong, boat.services.catalog.components.get(wrong).revision)
    expect(refused(remove).code).toBe('inUse')
    correct(id, { target: on(port) })
    remove()
    expect(boat.task(id).target).toEqual(on(port))
  })

  it('is exported for the unit it moved to, in the list of that unit alone', async () => {
    const id = mistaken({ cost: '120.00', currency: 'USD' })
    correct(id, { target: on(starboard) })
    const rows = async (componentId: string) => {
      const { content } = await exportHistory(boat.services, { format: 'csv', scope: 'filtered', filters: { componentId } })
      return csv(Buffer.isBuffer(content) ? content : await buffer(content))
    }
    expect(await rows(port)).toEqual([])
    const [row, ...more] = await rows(starboard)
    expect(more).toEqual([])
    expect(row).toMatchObject({ 'Service ID': id, Cost: '120.00' })
    expect(Object.values(row!)).toContain('Starboard Engine')
    expect(Object.values(row!)).not.toContain('Port Engine')
  })

  it('gives no credit to the schedules of the unit it moves to', () => {
    const definitionId = boat.create('shipkeeperDefinitions', { target: on(starboard), ownProcedure: { title: 'Replace impeller', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    const before = boat.forecast(definitionId)
    correct(mistaken(), { target: on(starboard) })
    expect({ ...boat.forecast(definitionId), evaluatedAt: before.evaluatedAt }).toEqual(before)
  })

  it('can be undone afterwards, and is then a task for the right unit', () => {
    const id = boat.create('shipkeeperTasks', { title: 'Replace impeller', target: on(port) })
    boat.services.tasks.complete(ann, id, 1, dated())
    correct(id, { target: on(starboard) })
    boat.services.tasks.undo(id, boat.task(id).revision)
    expect(boat.task(id)).toMatchObject({ state: 'pending', target: on(starboard) })
  })

  it('is refused while someone else has changed it since', () => {
    const id = mistaken()
    const { revision } = boat.task(id)
    correct(id, { target: on(starboard) })
    expect(refused(() => boat.services.tasks.correct(ann, id, revision, { target: vessel })).code).toBe('staleRevision')
    expect(refused(() => boat.services.tasks.correct(ann, id, revision, { cost: '5', currency: 'USD' })).code).toBe('staleRevision')
    expect(boat.task(id)).toMatchObject({ target: on(starboard), completion: { cost: null } })
  })

  it('changes only through a correction, never as an ordinary edit', () => {
    const id = mistaken()
    const edit = (change: object) => boat.services.put('shipkeeperTasks', id, { revision: boat.task(id).revision, ...change })
    expect(refused(() => edit({ target: on(starboard) })).fields.target).toContain('Correct the service')
    // An unchanged echo of the record is no change.
    edit({ target: on(port), title: 'Replace the impeller' })
    expect(boat.task(id)).toMatchObject({ target: on(port), title: 'Replace the impeller' })
    // Canceled work has no service to correct.
    const canceled = boat.create('shipkeeperTasks', { title: 'Paint', target: on(port) })
    boat.services.tasks.cancel(canceled, 1, {})
    expect(refused(() => correct(canceled, { target: on(starboard) })).code).toBe('notCompleted')
    expect(refused(() => boat.services.put('shipkeeperTasks', canceled, { revision: 2, target: on(starboard) })).fields.target).not.toContain('Correct')
  })
})

describe('work from a schedule', () => {
  it('stays with its schedule, says why, and can still be corrected otherwise', () => {
    const definitionId = boat.create('shipkeeperDefinitions', { target: on(port), ownProcedure: { title: 'Change oil', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    const id = boat.past(dated(), { definitionId })
    const due = boat.forecast(definitionId).due
    const error = refused(() => correct(id, { target: on(starboard), notes: 'Changed' }))
    expect(error).toMatchObject({ status: 400, code: 'scheduled' })
    expect(error.fields.target).toContain('belongs to a schedule')
    expect(boat.task(id)).toMatchObject({ target: on(port), completion: { notes: null } })
    // A client that sends the whole record back changes nothing by it.
    correct(id, { target: on(port), notes: 'Used 15W-40' })
    expect(boat.task(id)).toMatchObject({ target: on(port), completion: { notes: 'Used 15W-40' } })
    expect(boat.forecast(definitionId).due).toEqual(due)
    // Its schedule still decides what the reading measures.
    const engine = boat.meter({ componentId: port })
    const usage = boat.create('shipkeeperDefinitions', { target: on(port), meterId: engine, ownProcedure: { title: 'Change filter', usage: { quantity: runtime, interval: 100 * HOUR } } })
    const counted = boat.past(dated({ reading: { meterId: engine, quality: 'actual', physicalReading: 50 * HOUR } }), { definitionId: usage })
    const water = boat.meter({ componentId: port, displayName: 'Water', quantity: { kind: 'volume' } })
    expect(refused(() => correct(counted, { reading: { meterId: water, quality: 'actual', physicalReading: 1 } })).fields).toHaveProperty(['reading.meterId'])
    correct(counted, { reading: null })
    expect(boat.task(counted).completion!.reading).toMatchObject({ meterId: engine, quality: 'unknown' })
  })
})

describe('the reading of a service that moves', () => {
  const reading = (meterId: string, hours: number) => ({ meterId, quality: 'actual' as const, physicalReading: hours * HOUR })

  it('stays as it was taken until someone says otherwise', () => {
    const [old, own] = [boat.meter({ componentId: port, displayName: 'Port hours' }), boat.meter({ componentId: starboard, displayName: 'Starboard hours' })]
    const id = mistaken({ reading: reading(old, 920) })
    const taken = boat.task(id).completion!.reading
    correct(id, { target: on(starboard) })
    expect(boat.task(id).completion!.reading).toEqual(taken)
    // Null says nothing about the reading unless it is given as the reading.
    correct(id, { observationId: null })
    expect(boat.task(id).completion!.reading).toEqual(taken)
    // Read on the other counter after all, in the same correction or a later one.
    correct(id, { target: on(port) })
    correct(id, { target: on(starboard), reading: reading(own, 920) })
    expect(boat.task(id).completion!.reading).toMatchObject({ meterId: own, physicalReading: 920 * HOUR, cumulativeReading: 920 * HOUR })
    expect(boat.services.meters.get(own).physicalReading).toBeNull()
  })

  it('can be of another kind of meter, or go, which frees a meter that is on the wrong unit', () => {
    const maker = boat.component('Watermaker')
    const [old, water] = [boat.meter({ componentId: port, displayName: 'Port hours' }), boat.meter({ componentId: maker, displayName: 'Water made', quantity: { kind: 'volume' } })]
    const id = mistaken({ reading: reading(old, 920) })
    const remove = () => boat.services.remove('shipkeeperMeters', old, boat.services.meters.get(old).revision)
    expect(refused(remove).code).toBe('inUse')
    correct(id, { target: on(maker), reading: { meterId: water, quality: 'estimated', physicalReading: 12.5 } })
    expect(boat.task(id).completion!.reading).toMatchObject({ meterId: water, quality: 'estimated', physicalReading: 12.5 })
    correct(id, { reading: null })
    expect(boat.task(id).completion!.reading).toBeNull()
    remove()
    // A change of something else brings none back.
    correct(id, { serviceDate: '2027-01-20' })
    expect(boat.task(id).completion).toMatchObject({ reading: null, serviceDate: '2027-01-20' })
  })
})

describe('what is around a service that moves', () => {
  it('leaves the equipment of its steps, its job and its follow-ups alone', () => {
    const job = boat.create('shipkeeperTasks', { title: 'Yard period', target: on(port) })
    const pump = boat.component('Raw Water Pump', { parentComponentId: port })
    const step = boat.create('shipkeeperTasks', { title: 'Replace impeller', target: on(pump), parentTaskId: job })
    boat.services.tasks.complete(ann, step, 1, dated())
    boat.services.tasks.complete(ann, job, boat.task(job).revision, dated({ cost: '900', currency: 'USD' }))
    const next = boat.services.tasks.followUp(job, { title: 'Check for leaks' }).id!
    expect(history(port).sharedJobs.total).toBe(0)

    correct(job, { target: on(starboard) })
    expect([job, step, next].map((id) => boat.task(id).target)).toEqual([on(starboard), on(pump), on(port)])
    expect(boat.task(step).parentTaskId).toBe(job)
    // The step is listed for the port engine, and the cost of its job is now elsewhere, which the total says (D121).
    expect(history(port)).toMatchObject({ total: 1, costs: {}, sharedJobs: { total: 1, services: 1, costs: { USD: '900.00' }, items: [{ taskId: job, targetName: 'Starboard Engine' }] } })
    expect(history(starboard)).toMatchObject({ total: 1, costs: { USD: '900.00' }, sharedJobs: { total: 0 } })

    // A step moves by itself, also while its job is closed.
    correct(step, { target: on(starboard) })
    expect(boat.task(job)).toMatchObject({ target: on(starboard), childCount: 1, completedChildCount: 1 })
    expect(history(port).total).toBe(0)
    expect(history(starboard)).toMatchObject({ total: 2, costs: { USD: '900.00' }, sharedJobs: { total: 0 } })
  })

  it('leaves its incidents with the equipment they name', () => {
    const id = mistaken()
    const incidentId = boat.create('shipkeeperIncidents', { title: 'Engine ran hot', targets: [on(port)], taskIds: [id] })
    const before = boat.services.incidents.get(incidentId)
    correct(id, { target: on(starboard) })
    expect(boat.services.incidents.get(incidentId)).toEqual(before)
    const titles = (query: Record<string, string>) => (boat.services.list('shipkeeperIncidents', query) as Incident[]).map((i) => i.title)
    expect([titles({ componentId: port }), titles({ componentId: starboard }), titles({ taskId: id })]).toEqual([['Engine ran hot'], [], ['Engine ran hot']])
  })
})

describe('over MCP', () => {
  let agent: Agent
  afterEach(() => agent.close())

  it('corrects the target with the same tool, and says why scheduled work stays', async () => {
    agent = await startAgent(() => boat.services)
    const id = mistaken()
    const { revision } = boat.task(id)
    retire(starboard)
    await agent.call('correct_service', { taskId: id, expectedRevision: revision, target: on(starboard), requestId: randomUUID() })
    expect(boat.task(id).target).toEqual(on(starboard))
    const definitionId = boat.create('shipkeeperDefinitions', { target: on(port), ownProcedure: { title: 'Change oil', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    const scheduled = boat.past(dated(), { definitionId })
    const refusal = await agent.refusal('correct_service', { taskId: scheduled, expectedRevision: 1, target: vessel, requestId: randomUUID() })
    expect(refusal).toMatchObject({ code: 'scheduled', fields: { target: expect.stringContaining('record it there') } })
  })

  it('is refused for an account that may only read', async () => {
    agent = await startAgent(() => boat.services, { write: false })
    const id = mistaken()
    const { client } = agent
    // No tool that writes is offered to it, so the call is made by hand.
    const result: any = await client.callTool({ name: 'run_read_tool', arguments: { tool: 'correct_service', arguments: { taskId: id, expectedRevision: 1, target: on(starboard) } } })
    expect(result.isError).toBe(true)
    expect(JSON.parse(result.content[0].text).code).toBe('forbidden')
    expect(boat.task(id).target).toEqual(on(port))
  })
})
