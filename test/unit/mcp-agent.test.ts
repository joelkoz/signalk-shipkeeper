// What an agent gets over MCP: a tool list and results it can afford to read (D101).
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkValue } from '../../src/api/validate.js'
import { describeText, onDemand, runnerOf } from '../../src/mcp/on-demand.js'
import { instructionsFor } from '../../src/mcp/server.js'
import { TOOLS, standalone } from '../../src/mcp/tools.js'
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
  expect(await size(agent)).toBeLessThan(59_000)
  expect(await size(reader)).toBeLessThan(24_000)
  await reader.close()
})

describe('tools on demand (D105)', () => {
  it('names every tool that is not in the list, by what it does, in the one place every client shows', async () => {
    const reader = await startAgent(() => boat.services, { write: false })
    for (const [who, write] of [[agent, true], [reader, false]] as const) {
      const { tools } = await who.client.listTools()
      const { description } = tools.find((t) => t.name === 'describe_tools')!
      expect(description).toBe(describeText(write))
      const named = new Map(description!.split('\n').slice(1).flatMap((line) => line.split(': ')[1]!.split(' ').map((name) => [name, line.split(': ')[0]!] as const)))
      const listed = new Set(tools.map((t) => t.name))
      for (const { name, inputSchema } of tools) {
        const tool = TOOLS.find((t) => t.name === name)
        if (tool) expect(inputSchema, name).toEqual(standalone(tool.input))
      }
      for (const tool of TOOLS) {
        const allowed = write || tool.access === 'read'
        // Each is either in the list or named, and what an account may not do is in neither.
        expect([listed.has(tool.name), named.get(tool.name)], tool.name).toEqual([allowed && tool.everyday, allowed && !tool.everyday ? runnerOf(tool) : undefined])
      }
      // Some clients cut a description, and the instructions, at 2 KB.
      for (const t of tools) expect(Buffer.byteLength(t.description!), t.name).toBeLessThan(2048)
    }
    for (const write of [true, false]) expect(Buffer.byteLength(instructionsFor(write))).toBeLessThan(2048)
    await reader.close()
  })

  it('tells a client which run tool to ask about', async () => {
    const { tools } = await agent.client.listTools()
    const hints = Object.fromEntries(tools.map((t) => [t.name, t.annotations]))
    expect(hints.run_read_tool).toEqual({ readOnlyHint: true, openWorldHint: false })
    expect(hints.run_write_tool).toEqual({ destructiveHint: false, openWorldHint: false })
    expect(hints.run_destructive_tool).toEqual({ destructiveHint: true, openWorldHint: false })
    // Nothing in the list itself deletes or overwrites.
    expect(tools.filter((t) => t.annotations!.destructiveHint).map((t) => t.name)).toEqual(['run_destructive_tool'])
  })

  it('describes several at once, with what it takes to call each', async () => {
    const { tools } = await agent.call('describe_tools', { names: ['put_system', 'retire_component', 'list_tasks', 'put_task'] })
    expect(tools.map((t: any) => [t.name, t.runWith ?? t.inYourList])).toEqual([
      ['put_system', 'run_write_tool'], ['retire_component', 'run_destructive_tool'], ['list_tasks', 'run_read_tool'], ['put_task', true]
    ])
    for (const { name, inputSchema, description } of tools) {
      const tool = TOOLS.find((t) => t.name === name)!
      expect(inputSchema).toEqual(standalone(tool.input))
      expect(description).toContain(tool.summary)
    }
    const lines = await agent.call('describe_tools')
    expect(Object.values(lines).flat()).toHaveLength(onDemand(true).length)
    expect(lines.run_destructive_tool).toContainEqual({ name: 'remove_record', summary: expect.stringContaining('Delete a record') })
    expect(await agent.call('describe_tools', { names: ['put_sistem', 'list_models'] })).toMatchObject({ unknown: ['put_sistem'], tools: [{ name: 'list_models' }] })
    expect((await agent.refusal('describe_tools', { names: Array(21).fill('put_system') })).fields).toHaveProperty('names')
  })

  it('runs a tool as if it were listed, and refuses the wrong run tool with the name of the right one', async () => {
    const id = randomUUID()
    const direct = async (name: string, args: Record<string, unknown>) => {
      const result: any = await agent.client.callTool({ name, arguments: args })
      return { failed: Boolean(result.isError), ...JSON.parse(result.content[0].text) }
    }
    const put = { tool: 'put_system', arguments: { id, record: { name: 'Propulsion' } } }
    for (const [runner, call, right] of [
      ['run_read_tool', put, 'run_write_tool'], ['run_destructive_tool', put, 'run_write_tool'],
      ['run_write_tool', { tool: 'remove_record' }, 'run_destructive_tool'], ['run_write_tool', { tool: 'list_tasks' }, 'run_read_tool'],
      // By its own name too, for a client that passes on a name its agent read somewhere.
      ['put_system', put.arguments, 'run_write_tool']
    ] as const) {
      const refused = await direct(runner, call)
      expect(refused).toMatchObject({ failed: true, code: 'wrongTool', details: { runWith: right } })
      expect(refused.message).toContain(right)
    }
    expect(boat.services.catalog.systems.list()).toEqual([])
    expect((await direct('run_write_tool', put)).failed).toBe(false)
    expect((await direct('run_write_tool', { tool: 'put_system', arguments: { id: randomUUID(), record: { name: 5 } } })).fields).toEqual({ name: expect.any(String) })
    expect((await direct('run_read_tool', { tool: 'list_models', arguments: { page: 0 } })).fields).toHaveProperty('page')
    expect(await direct('run_read_tool', { tool: 'list_models' })).toMatchObject({ shown: 'Nothing to list.', page: 1 })
    expect((await direct('run_read_tool', { tool: 'list_model' })).code).toBe('unknownTool')
    expect((await direct('run_read_tool', { name: 'list_models' })).fields).toHaveProperty('tool')
    // A tool that is in the list can be run this way too.
    expect((await direct('run_read_tool', { tool: 'list_systems' })).total).toBe(1)
  })

  it('tells an account that may only read of no tool that writes', async () => {
    const reader = await startAgent(() => boat.services, { write: false })
    const { tools } = await reader.client.listTools()
    const names = onDemand(false).map((t) => t.name)
    const described = []
    for (let i = 0; i < names.length; i += 20) described.push(await reader.call('describe_tools', { names: names.slice(i, i + 20) }))
    const text = JSON.stringify([reader.client.getInstructions(), tools, await reader.call('describe_tools'), described])
    expect(text).toContain('run_read_tool')
    for (const name of [...TOOLS.filter((t) => t.access === 'write').map((t) => t.name), 'run_write_tool', 'run_destructive_tool']) expect(text, name).not.toMatch(new RegExp(`\\b${name}\\b`))
    expect(agent.client.getInstructions()).toContain('run_write_tool')
    await reader.close()
  })

  it('goes by the access of the tool that is run, whichever way a reader calls it', async () => {
    const reader = await startAgent(() => boat.services, { write: false })
    const args = { id: randomUUID(), record: { name: 'Propulsion' } }
    expect((await reader.refusal('run_read_tool', { tool: 'put_system', arguments: args })).code).toBe('forbidden')
    expect(await reader.call('describe_tools', { names: ['put_system', 'list_models'] })).toMatchObject({ needsAccountThatMayWrite: ['put_system'], tools: [{ name: 'list_models' }] })
    for (const name of ['put_system', 'put_task', 'run_write_tool', 'run_destructive_tool']) {
      const call = { name, arguments: name.startsWith('run_') ? { tool: 'put_system', arguments: args } : args }
      expect(await reader.client.callTool(call).then((r) => Boolean(r.isError), () => true), name).toBe(true)
    }
    expect(boat.services.catalog.systems.list()).toEqual([])
    await reader.close()
  })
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

it('D106: passes the system and the location on, in every list and in an export', async () => {
  const unit = (name: string) => {
    const [system, location] = [boat.create('shipkeeperSystems', { name: `${name} system` }), boat.create('shipkeeperLocations', { name: `${name} place` })]
    const target = { kind: 'component' as const, id: boat.create('shipkeeperComponents', { displayName: name, locationId: location, systemIds: [system] }) }
    boat.past({ dateQuality: 'unknown' }, { title: 'Serviced', target })
    boat.create('shipkeeperTasks', { title: 'Open', target })
    boat.services.tasks.cancel(boat.create('shipkeeperTasks', { title: 'Canceled', target }), 1, {})
    boat.create('shipkeeperDefinitions', { target, ownProcedure: { title: 'Yearly', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    return { systemId: system, locationId: location }
  }
  const [pump] = [unit('Pump'), unit('Lamp')]
  for (const [name, id] of Object.entries(pump)) {
    for (const tool of ['list_service_history', 'list_outstanding_tasks', 'list_canceled_tasks', 'list_upcoming']) {
      expect((await agent.call(tool)).total, tool).toBe(2)
      expect((await agent.call(tool, { [name]: id })).items.map((i: any) => i.targetName), `${tool} by ${name}`).toEqual(['Pump'])
    }
    const preview = (filters: object) => agent.call('preview_history_export', { export: { format: 'csv', scope: 'filtered', filters } })
    expect([(await preview({})).total, (await preview({ [name]: id })).total], name).toEqual([2, 1])
  }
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
    const memo = boat.services.core.write(() => {
      const memoId = boat.services.memos.create(ann, 'Never above 1,800 rpm')
      boat.services.catalog.createUpload(randomUUID(), { title: 'Log', type: 'notes', originalFilename: 'log.md', mediaType: 'text/markdown' }, { memoId, readOnly: false })
      return memoId
    })
    boat.create('shipkeeperIncidents', { title: 'Engine overheated', targets: [{ kind: 'component', id: engine }], causeCertainty: 'suspected', cause: 'Worn impeller', taskIds: [service, job] })
    return { yard, model, manual, engine, meter, invoice, service, job, memo }
  }

  it('sends short rows that fit their description, and whole ones on request, for every list', async () => {
    const ids = populate()
    const settings = await agent.call('get_generation_status')
    const { run } = await agent.call('update_generation_settings', { expectedRevision: settings.settings.revision, enabled: true })
    expect(run.details[0]).toMatchObject({ title: 'Change oil', targetName: 'Port Engine' })
    const needs: Record<string, object> = {
      list_readings: { meterId: ids.meter }, list_meter_offsets: { meterId: ids.meter }, list_document_links: { ownerKind: 'task', ownerId: ids.service },
      list_related_documents: { targetKind: 'component', targetId: ids.engine }, get_generation_run: { runId: run.id },
      preview_history_export: { export: { format: 'csv', scope: 'all' } }, list_memo_revisions: { memoId: ids.memo }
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

  it('says first what the numbers of the dashboard and of a history leave out, and nothing when that is nothing (D121)', async () => {
    const engine = boat.component('Port Engine')
    const on = { kind: 'component', id: engine } as const
    const ask = async () => {
      const dashboard = await agent.call('get_dashboard')
      return { first: Object.keys(dashboard)[0], about: dashboard.about }
    }
    boat.create('shipkeeperTasks', { title: 'Stop a leak', target: on, severity: 'minor' })
    expect(await ask()).toEqual({ first: 'evaluatedAt', about: undefined })
    expect((await agent.call('list_service_history', { componentId: engine })).shown).toBe('Nothing to list.')

    const pump = boat.create('shipkeeperDefinitions', { target: on, severity: 'critical', ownProcedure: { title: 'Test the pump', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    boat.services.schedules.setBaseline(pump, 1, { choice: 'baseline', date: '2020-01-01' })
    boat.create('shipkeeperTasks', { title: 'Look at the hose', target: on })
    expect(await ask()).toEqual({
      first: 'about',
      about:
        'overdue and due count tasks only (0 and 0). Of the schedules without a pending task, 1 is overdue and 0 are due: see dueWithoutTask. ' +
        'critical counts tasks only (0). 1 schedule of critical severity is overdue or due without a pending task. ' +
        'Nobody has said how serious some of the work is: 1 of 2 open tasks has no severity. So critical can leave out something serious.'
    })
    expect(await agent.call('get_equipment_overview', { componentId: engine, limit: 1 })).toMatchObject({
      openTasks: { total: 2, critical: 0, unassessed: 1 }, comingUp: { total: 1, overdue: 1, due: 0, critical: 1, unassessed: 0 }
    })
    expect((await agent.call('get_maintenance_summaries', { componentIds: [engine] })).items).toEqual([
      { componentId: engine, displayName: 'Port Engine', overdue: 1, due: 0, critical: 1, unassessed: 1, uncertain: 0 }
    ])

    // A task that went back to the forecast counts by its own severity, and its row says the same.
    const belt = boat.create('shipkeeperDefinitions', { target: on, severity: 'critical', ownProcedure: { title: 'Change the belt', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    boat.services.schedules.setBaseline(belt, 1, { choice: 'baseline', date: '2026-01-20' })
    const taskId = boat.services.tasks.createNext(belt).task.id!
    boat.services.tasks.put(taskId, { ...boat.services.tasks.get(taskId), severity: 'minor' } as never)
    boat.services.tasks.returnToForecast(taskId, boat.services.tasks.get(taskId).revision)
    boat.at('2027-01-25T12:00:00Z')
    expect((await agent.call('get_dashboard')).dueWithoutTask).toMatchObject({
      total: 2, critical: 1, items: [{ title: 'Test the pump', severity: 'critical' }, { title: 'Change the belt', severity: 'minor', taskId }]
    })

    const record = (title: string, target: object, more: object, parentTaskId: string | null = null) =>
      (boat.services.tasks.backfill(ann, { title, target, parentTaskId, completion: { serviceDate: '2026-05-01', dateQuality: 'actual', ...more } } as never) as { task: { id: string } }).task.id
    const visit = record('Yard visit', vessel, { cost: '900', currency: 'USD' })
    record('Change oil', on, {}, visit)
    const { shown, costs, sharedJobs } = await agent.call('list_service_history', { componentId: engine })
    expect(shown).toBe(
      'All 1. costs leaves out 900.00 USD for 1 job. 1 of these services is part of it, but it is not among them: see sharedJobs. ' +
      'Such a job can cover other equipment too, so never add it up across units. Of the 1 without a cost, 1 is a step of a job that has one.'
    )
    expect([costs, sharedJobs.items[0].title]).toEqual([{}, 'Yard visit'])
    const preview = { format: 'csv', scope: 'filtered', filters: { componentId: engine } }
    expect((await agent.call('preview_history_export', { export: preview })).shown).toContain('costs leaves out 900.00 USD for 1 job.')
    expect((await agent.call('preview_history_export', { export: { ...preview, exclude: ['costs'] } })).shown).toBe('Nothing to list.')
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

  it('D128: lists documents with the units they are linked to, wherever they are in the list', async () => {
    const units = ['Pump A', 'Pump B', 'Pump C', 'Pump D'].map((name) => boat.component(name))
    for (const title of ['Belt sizes', 'Paint codes']) {
      const document = boat.create('shipkeeperDocuments', { title, type: 'owner notes', sourceKind: 'external', locator: 'Locker' })
      for (const id of [...units].reverse()) boat.services.catalog.link('component', id, document)
    }
    const { items } = await agent.call('list_documents', { type: 'owner notes' })
    const named = ['Pump A', 'Pump B', 'Pump C'].map((displayName, i) => ({ componentId: units[i], displayName }))
    expect(items.map((d: any) => [d.title, d.units, d.unitCount])).toEqual([['Belt sizes', named, 4], ['Paint codes', named, 4]])
    // The unit that was asked about is never among those left out.
    const { items: related } = await agent.call('list_related_documents', { targetKind: 'component', targetId: units[3] })
    expect(related.map((d: any) => d.units.map((u: any) => u.displayName))).toEqual([['Pump D', 'Pump A', 'Pump B'], ['Pump D', 'Pump A', 'Pump B']])
  })

  it('D123: keeps one order for an agent, whether a task comes from a schedule or not', async () => {
    boat.create('shipkeeperDefinitions', { target: vessel, ownProcedure: { title: 'Yearly check', calendar: { kind: 'fixedAnnual', firstDate: '2027-01-10' } } })
    boat.create('shipkeeperTasks', { title: 'Stop the leak', target: vessel, priority: 'urgent' })
    await boat.enable()
    const list = await agent.call('list_outstanding_tasks')
    expect(list.items.map((i: any) => i.title)).toEqual(['Stop the leak', 'Yearly check'])
    expect(list).not.toHaveProperty('origins')
    const { tools } = await agent.client.listTools()
    expect(Object.keys(tools.find((t) => t.name === 'list_outstanding_tasks')!.inputSchema.properties!)).not.toContain('origins')
    expect((await agent.refusal('list_outstanding_tasks', { origins: true })).fields).toHaveProperty('origins')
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
