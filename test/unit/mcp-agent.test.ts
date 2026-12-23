// What an agent gets over MCP: a tool list and results it can afford to read (D101).
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkValue } from '../../src/api/validate.js'
import { TOOLS } from '../../src/mcp/tools.js'
import { Boat, HOUR, ann, runtime, vessel } from './acceptance-boat.js'
import { type Agent, startAgent } from './mcp-agent.js'

let boat: Boat
let agent: Agent
beforeEach(async () => {
  boat = new Boat('2027-01-15T12:00:00Z')
  agent = await startAgent(() => boat.services)
})
afterEach(async () => {
  await agent.close()
  boat.dispose()
  expect([...agent.errors, ...boat.errors]).toEqual([])
})

it('sends a tool list that leaves room for the work', async () => {
  const size = async (a: Agent) => {
    const { tools } = await a.client.listTools()
    expect(tools.filter((t) => t.outputSchema)).toEqual([])
    return Buffer.byteLength(JSON.stringify({ tools }))
  }
  const reader = await startAgent(() => boat.services, { write: false })
  // Every session of an agent reads this list before it can do anything. If a new tool goes past
  // the limit, first look for text that is there twice. Raise it rather than cut what an agent needs.
  expect(await size(agent)).toBeLessThan(130_000)
  expect(await size(reader)).toBeLessThan(50_000)
  await reader.close()
})

it('sends each result once, as text', async () => {
  const result = await agent.raw('get_status')
  expect(result).not.toHaveProperty('structuredContent')
  expect(result.content).toHaveLength(1)
  expect(JSON.parse(result.content[0].text)).toMatchObject({ running: true })
})

it('takes back a record with the fields an agent is not offered, unless they were changed', async () => {
  const id = randomUUID()
  await agent.call('put_task', { id, record: { title: 'Wash the deck', target: vessel } })
  const task = await agent.call('get_task', { id })
  await agent.call('put_task', { id, record: { ...task, title: 'Wash the hull' } })
  expect(await agent.call('get_task', { id })).toMatchObject({ title: 'Wash the hull', state: 'pending' })
  const { revision } = await agent.call('get_task', { id })
  expect((await agent.refusal('put_task', { id, record: { revision, state: 'completed' } })).code).toBe('managedField')
  expect((await agent.refusal('put_task', { id, record: { revision, colour: 'red' } })).fields).toEqual({ colour: 'Unknown field' })
})

describe('lists (D102)', () => {
  const oil = { title: 'Change oil', calendar: { kind: 'elapsed' as const, interval: 1, unit: 'year' as const }, usage: { quantity: runtime, interval: 100 * HOUR } }
  /** A boat with something in every list. */
  const populate = () => {
    const yard = boat.create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
    const model = boat.create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'D100' })
    const manual = boat.create('shipkeeperDocuments', { title: 'D100 manual', type: 'manual', sourceKind: 'external', locator: 'Binder 1' })
    boat.services.catalog.link('model', model, manual)
    boat.create('shipkeeperTemplates', { modelId: model, procedure: oil })
    const engine = boat.component('Port Engine', { modelId: model, serialNumber: 'SN-1' })
    const meter = boat.meter({ componentId: engine, displayName: 'Engine hours' })
    boat.services.meters.observeManually(ann, meter, { physicalReading: 90 * HOUR, observedAt: boat.now })
    const invoice = boat.create('shipkeeperDocuments', { title: 'Invoice 7', type: 'invoice', partyId: yard, sourceKind: 'external', locator: 'Binder 2' })
    const service = boat.past(
      { serviceDate: '2026-06-01', dateQuality: 'actual', performerId: yard, cost: '120', currency: 'USD', notes: 'Impeller had lost a vane', documentIds: [invoice] },
      { title: 'Raw water service', target: { kind: 'component', id: engine } }
    )
    const canceled = boat.create('shipkeeperTasks', { title: 'Paint the block', target: { kind: 'component', id: engine } })
    boat.services.tasks.cancel(canceled, boat.task(canceled).revision, { reason: 'Not worth it' })
    const job = boat.create('shipkeeperTasks', { title: 'Spring work', target: vessel, severity: 'major' })
    boat.create('shipkeeperTasks', { title: 'Wax the hull', target: vessel, parentTaskId: job, due: { date: '2027-01-10' }, assigneeId: yard })
    return { yard, model, manual, engine, meter, invoice, service, job }
  }

  it('sends short rows that fit their description, and whole ones on request, for every list', async () => {
    const ids = populate()
    const settings = await agent.call('get_generation_status')
    const { run } = await agent.call('update_generation_settings', { expectedRevision: settings.settings.revision, enabled: true })
    expect(run.details[0]).toMatchObject({ title: 'Change oil', targetName: 'Port Engine' })
    const needs: Record<string, object> = {
      list_readings: { meterId: ids.meter }, list_meter_offsets: { meterId: ids.meter }, list_document_links: { ownerKind: 'task', ownerId: ids.service },
      list_related_documents: { targetKind: 'component', targetId: ids.engine }, get_generation_run: { runId: run.id },
      preview_history_export: { export: { format: 'csv', scope: 'all' } }
    }
    for (const tool of TOOLS.filter((t) => t.access === 'read' && (t.pages || t.name === 'get_dashboard'))) {
      const short = await agent.call(tool.name, needs[tool.name] as never)
      try {
        checkValue(`test:${tool.name}`, tool.output!, short)
      } catch (error: any) {
        expect.fail(`${tool.name}: ${JSON.stringify(error.fields)}`)
      }
      if (!tool.pages) continue
      const rows = short[tool.pages]
      expect(short.shown, tool.name).toBe(rows.length ? `All ${rows.length}.` : 'Nothing to list.')
      // A boat like this has something in all of them but one.
      if (tool.name !== 'list_meter_offsets') expect(rows.length, tool.name).toBeGreaterThan(0)
      if (!tool.input.properties!.full) continue
      const whole = await agent.call(tool.name, { ...needs[tool.name], full: true })
      expect(whole[tool.pages], tool.name).toHaveLength(rows.length)
      // Its short row adds the name of the unit.
      if (tool.name !== 'get_maintenance_summaries') expect(JSON.stringify(whole).length, tool.name).toBeGreaterThan(JSON.stringify(short).length)
    }
    const { items } = await agent.call('list_tasks', { full: true })
    expect(items).toEqual(boat.services.tasks.list())
  })

  it('names people and things, and leaves out what has no value', async () => {
    const { engine, service, invoice } = populate()
    expect((await agent.call('list_service_history', { search: 'vane' })).items).toEqual([
      {
        id: service, title: 'Raw water service', state: 'completed', targetKind: 'component', targetId: engine, targetName: 'Port Engine',
        serviceDate: '2026-06-01', doneBy: 'Harbor Yard', cost: '120 USD', hasNotes: true, documents: 1,
        foundIn: [{ field: 'completion.notes', text: 'Impeller had lost a vane' }]
      }
    ])
    expect((await agent.call('list_components')).items[0]).toEqual({
      id: engine, displayName: 'Port Engine', status: 'installed', manufacturer: 'Acme', modelNumber: 'D100', serialNumber: 'SN-1', location: 'Engine Room', systems: ['Propulsion']
    })
    expect((await agent.call('list_schedules')).items[0]).toMatchObject({ title: 'Change oil', targetName: 'Port Engine', every: '1 year or 360000 s (100 h)', dueStatus: 'uncertain', fromModel: true })
    expect((await agent.call('list_meters')).items[0]).toMatchObject({ componentName: 'Port Engine', reads: '324000 s (90 h)' })
    expect((await agent.call('list_documents', { partyId: 'none' })).items[0]).toMatchObject({ title: 'D100 manual' })
    expect((await agent.call('list_documents', { type: 'Invoice' })).items).toEqual([{ id: invoice, title: 'Invoice 7', type: 'invoice', from: 'Harbor Yard', locator: 'Binder 2' }])
    expect((await agent.call('list_outstanding_tasks')).items.map((i: any) => [i.title, i.context, i.steps, i.assignedTo])).toEqual([['Spring work', undefined, 1, undefined], ['Wax the hull', undefined, undefined, 'Harbor Yard']])
  })

  it('D103: answers with everything about a unit, and finds the word that a search has too many of', async () => {
    const { engine, service } = populate()
    const unit = await agent.call('get_equipment_overview', { component_id: engine }).catch((error) => String(error))
    expect(unit).toContain('componentId')
    expect(await agent.call('get_equipment_overview', { componentId: engine })).toMatchObject({
      unit: { displayName: 'Port Engine' }, services: { total: 1, items: [{ id: service }] }, canceledTasks: 1, meters: [{ displayName: 'Engine hours' }]
    })
    expect(await agent.call('search_everything', { search: 'port vane' })).toMatchObject({ total: 1, services: { items: [{ id: service, foundIn: [{ field: 'completion.notes' }] }] } })
    expect(await agent.call('search_everything', { search: 'vane gremlin' })).toMatchObject({ total: 0, words: [{ word: 'vane', total: 1 }, { word: 'gremlin', total: 0 }] })
  })

  it('says so when a default leaves out units that match', async () => {
    const units = ['Bilge pump', 'Old bilge pump', 'Older bilge pump'].map((name) => boat.component(name))
    const retire = (id: string) => boat.services.lifecycle.retire(id, { expectedRevision: boat.services.catalog.components.get(id).revision })
    expect((await agent.call('explore_equipment', { search: 'bilge' })).shown).toBe('All 3.')
    retire(units[1]!)
    expect((await agent.call('explore_equipment', { search: 'bilge' })).shown).toBe('All 2. 1 retired unit matches too, and is not listed. Ask with status all to see it.')
    retire(units[2]!)
    expect((await agent.call('explore_equipment', { search: 'bilge old' })).shown).toBe('Nothing to list. 2 retired units match too, and are not listed. Ask with status all to see them.')
    expect((await agent.call('explore_equipment', { search: 'bilge', status: 'all' })).shown).toBe('All 3.')
  })

  it('says how much there is, and gives every row once over all pages', async () => {
    const made = Array.from({ length: 123 }, (_, i) => boat.create('shipkeeperTasks', { title: `Task ${i}`, target: vessel }))
    for (const [tool, key] of [['list_tasks', 'id'], ['list_outstanding_tasks', 'id']] as const) {
      const first = await agent.call(tool)
      expect(first).toMatchObject({ shown: '1 to 50 of 123. There is more: ask for page 2.', total: 123, page: 1, pageSize: 50 })
      const second = await agent.call(tool, { page: 2 })
      const third = await agent.call(tool, { page: 3 })
      expect(third.shown).toBe('101 to 123 of 123. This is the last page.')
      expect([first, second, third].flatMap((p) => p.items.map((i: any) => i[key])).sort()).toEqual([...made].sort())
      expect(await agent.call(tool, { page: 9 })).toMatchObject({ shown: 'Page 9 is past the end. There are only 123.', items: [] })
      expect((await agent.call(tool, { pageSize: 200 })).shown).toBe('All 123.')
      expect((await agent.refusal(tool, { pageSize: 201 })).fields).toHaveProperty('pageSize')
      expect((await agent.refusal(tool, { pageSize: 200, full: true })).fields).toHaveProperty('pageSize')
    }
  })

  it('reads every reading of a meter, and does not run generation again for the rest of its rows', async () => {
    const meter = boat.meter()
    for (let i = 1; i <= 130; i++) boat.services.meters.observeManually(ann, meter, { physicalReading: i * 60, observedAt: boat.later(1) })
    expect(await agent.call('list_readings', { meterId: meter, page: 3 })).toMatchObject({ total: 130, shown: '101 to 130 of 130. This is the last page.' })
    expect((await agent.refusal('list_readings', { meterId: meter, limit: 5 })).fields).toEqual({ limit: 'Use page and pageSize' })
    for (let i = 0; i < 60; i++) boat.schedule({ title: `Check ${i}`, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } })
    await boat.enable()
    const run = await agent.call('run_generation')
    expect(run).toMatchObject({ shown: '1 to 50 of 60. Use get_generation_run for the rest.', listed: { total: 60 } })
    expect((await agent.refusal('run_generation', { page: 2 })).code).toBe('invalidInput')
    expect((await agent.call('get_generation_run', { runId: run.id, page: 2 })).details).toHaveLength(10)
  })
})
