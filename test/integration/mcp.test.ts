// The agent-led setup in docs/mcp.md, driven by a real MCP client.
import { randomUUID } from 'node:crypto'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PLUGIN_BASE, RESOURCE_BASE } from '../../src/api/openapi.js'
import { RUNNERS, everyday } from '../../src/mcp/on-demand.js'
import { reach } from '../unit/mcp-agent.js'
import { type TestServer, type User, startServer } from './server.js'

const HOUR = 3600
const URL_PATH = `${PLUGIN_BASE}/mcp`

async function connect(server: TestServer, as?: User) {
  const client = new Client({ name: 'test-agent', version: '1.0.0' })
  const headers = as ? { authorization: `Bearer ${server.token(as)}` } : undefined
  await client.connect(new StreamableHTTPClientTransport(new URL(server.origin + URL_PATH), { requestInit: { headers } }))
  const raw = (name: string, args: Record<string, unknown> = {}) => client.callTool(reach(name, args))
  return {
    client,
    raw,
    async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
      const result: any = await raw(name, args)
      expect(result.isError, `${name}: ${JSON.stringify(result.content)}`).toBeFalsy()
      return JSON.parse(result.content[0].text)
    },
    async refusal(name: string, args: Record<string, unknown> = {}): Promise<any> {
      const result: any = await raw(name, args)
      expect(result.isError, name).toBe(true)
      return JSON.parse(result.content[0].text)
    }
  }
}
type Agent = Awaited<ReturnType<typeof connect>>
const create = async (agent: Agent, kind: string, record: object, id = randomUUID()) => {
  await agent.call(`put_${kind}`, { id, record })
  return id
}

describe('on a secured server', () => {
  let server: TestServer
  let agent: Agent
  const ids: Record<string, string> = {}
  beforeAll(async () => {
    server = await startServer()
    agent = await connect(server, 'writer')
  })
  afterAll(async () => {
    await agent?.client.close()
    await server?.dispose()
  })

  it('is on by default, refuses anonymous callers and leaves generation off', async () => {
    const anonymous = await fetch(server.origin + URL_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(anonymous.status).toBe(401)
    // Signal K answers this itself, before the request reaches the plugin. README.md and docs/ai-setup.md say what to do about it.
    expect(await anonymous.text()).toBe('Unauthorized')
    expect((await agent.call('get_generation_status')).settings).toMatchObject({ enabled: false, mcpEnabled: true })
  })

  it('lists the everyday tools and the way to the others to a writer, and only what reads to a reader', async () => {
    const names = async (a: Agent) => (await a.client.listTools()).tools.map((t) => t.name).sort()
    expect(await names(agent)).toEqual([...everyday(true).map((t) => t.name), 'describe_tools', ...RUNNERS].sort())
    const reader = await connect(server, 'reader')
    expect(await names(reader)).toEqual([...everyday(false).map((t) => t.name), 'describe_tools', 'run_read_tool'].sort())
    await reader.client.close()
  })

  it('serves the skills and their references', async () => {
    const client = new Client({ name: 'skilled', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(server.origin + URL_PATH), {
        requestInit: { headers: { authorization: `Bearer ${server.token('reader')}` } }
      })
    )
    const skills = new SkillsClient(client)
    expect(skills.supported).toBe(true)
    const listed = (await skills.list()).skills
    const read = await Promise.all(listed.map((s) => skills.read(s)))
    expect(read.map((r: any) => r.frontmatter.name).sort()).toEqual(['shipkeeper-setup', 'shipkeeper-troubleshooting'])
    const at = read.findIndex((r: any) => r.frontmatter.name === 'shipkeeper-setup')
    const skill = listed[at]
    const entry = read[at]!
    expect(entry).toMatchObject({ verified: true, frontmatter: { name: 'shipkeeper-setup' } })
    expect(entry.body).toContain('Search before creating')
    expect(await skills.read(skill!, 'references/recovery.md')).toMatchObject({ verified: true })
    expect(JSON.stringify(skill)).not.toContain(server.configDir)
    await client.close()
  })

  it('builds the catalog, with one recommendation inherited by both engines', async () => {
    ids.propulsion = await create(agent, 'system', { name: 'Propulsion' })
    ids.electrical = await create(agent, 'system', { name: 'Electrical' })
    ids.room = await create(agent, 'location', { name: 'Engine Room' })
    ids.forward = await create(agent, 'location', { name: 'Forward', parentLocationId: ids.room })
    ids.model = await create(agent, 'model', { manufacturer: 'Acme', modelNumber: 'D100' })
    ids.manual = randomUUID()
    const manual = {
      documentId: ids.manual, title: 'D100 manual', type: 'manual', originalFilename: 'd100.txt', mediaType: 'text/plain',
      contentBase64: Buffer.from('Change oil every 100 hours.').toString('base64')
    }
    await agent.call('upload_document', manual)
    expect((await agent.call('upload_document', manual)).id).toBe(ids.manual)
    await agent.call('link_document', { requestId: randomUUID(), ownerKind: 'model', ownerId: ids.model, documentId: ids.manual })
    ids.oil = await create(agent, 'recommendation', {
      modelId: ids.model, procedure: { title: 'Change oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } }
    })
    for (const side of ['port', 'starboard']) {
      ids[side] = await create(agent, 'component', {
        displayName: side, modelId: ids.model, locationId: ids.room, systemIds: [ids.propulsion]
      })
      ids[`${side}Meter`] = await create(agent, 'meter', { componentId: ids[side], displayName: `${side} hours`, quantity: { kind: 'runtime' }, sourceMode: 'manual' })
      // The engine's schedule finds the engine's meter itself (D84).
      const { items } = await agent.call('list_schedules', { componentId: ids[side] })
      expect(items).toHaveLength(1)
      expect(items[0].meterId).toBe(ids[`${side}Meter`])
      ids[`${side}Schedule`] = items[0].id
    }
    ids.alternator = await create(agent, 'component', {
      displayName: 'Alternator', parentComponentId: ids.port, locationId: ids.forward, systemIds: [ids.propulsion, ids.electrical]
    })
    expect(await agent.call('get_component', { id: ids.alternator })).toMatchObject({
      systemIds: expect.arrayContaining([ids.propulsion, ids.electrical]), locationId: ids.forward
    })
    expect((await agent.call('list_schedules')).items).toHaveLength(2)
  })

  it('D128: links a note to one unit and finds that unit by it', async () => {
    const note = await create(agent, 'document', { title: 'Belt squeals when cold', type: 'owner notes', sourceKind: 'external', locator: 'Logbook' })
    const request = { requestId: randomUUID(), ownerKind: 'component', ownerId: ids.starboard, documentId: note }
    expect(await agent.call('link_document', request)).toEqual(await agent.call('link_document', request))
    const { documents } = await agent.call('search_everything', { search: 'squeals' })
    expect(documents.items).toMatchObject([{ id: note, units: [{ componentId: ids.starboard, displayName: 'starboard' }] }])
    const titles = async (side: string) => (await agent.call('list_related_documents', { targetKind: 'component', targetId: ids[side] })).items.map((d: any) => d.title)
    expect([await titles('port'), await titles('starboard')]).toEqual([['D100 manual'], ['D100 manual', 'Belt squeals when cold']])
    const unit = await agent.call('get_component', { id: ids.starboard })
    expect(unit).toMatchObject({ documentIds: [note], names: { [note]: { document: 'Belt squeals when cold', type: 'owner notes' } } })
    // Sent back as it was read, it changes nothing about its documents.
    await agent.call('put_component', { id: ids.starboard, record: { ...unit, serialNumber: 'S-2' } })
    expect(await agent.call('get_component', { id: ids.starboard })).toMatchObject({ serialNumber: 'S-2', documentIds: [note] })
    await agent.call('unlink_document', { requestId: randomUUID(), ownerKind: 'component', ownerId: ids.starboard, documentId: note })
    expect(await titles('starboard')).toEqual(['D100 manual'])
    await agent.call('remove_record', { requestId: randomUUID(), type: 'documents', id: note, expectedRevision: 1 })
  })

  it('records two services from one invoice, and a repeat after a lost response adds nothing', async () => {
    ids.invoice = await create(agent, 'document', { title: 'Yard invoice', type: 'invoice', sourceKind: 'external', locator: 'Binder 1' })
    for (const [side, h] of [['port', 920], ['starboard', 960]] as const) {
      const request = {
        requestId: randomUUID(), definitionId: ids[`${side}Schedule`],
        completion: {
          serviceDate: '2026-06-01', dateQuality: 'actual', documentIds: [ids.invoice],
          reading: { meterId: ids[`${side}Meter`], quality: 'actual', physicalReading: h * HOUR }
        }
      }
      expect(await agent.call('record_service', request)).toEqual(await agent.call('record_service', request))
    }
    expect((await agent.call('list_service_history')).total).toBe(2)
    expect((await agent.call('list_documents')).items).toHaveLength(2)
    expect((await agent.call('list_outstanding_tasks')).total).toBe(0)
  })

  it('renames a unit on a rerun, keeping its ID and links, and surfaces an edit made in between', async () => {
    const before = await agent.call('get_component', { id: ids.port })
    await agent.call('put_component', { id: ids.port, record: { revision: before.revision, displayName: 'Port Engine' } })
    const refused = await agent.refusal('put_component', { id: ids.port, record: { revision: before.revision, displayName: 'Other' } })
    expect(refused).toMatchObject({ code: 'staleRevision', details: { currentRevision: before.revision + 1 } })
    expect((await agent.call('explore_equipment', { search: 'Port Engine' })).items.map((c: any) => c.id)).toEqual([ids.port])
    expect((await agent.call('list_service_history', { componentId: ids.port })).total).toBe(1)
  })

  it('previews, creates only port work with a run while off, and repeats nothing when turned on', async () => {
    for (const side of ['port', 'starboard']) {
      await agent.call('record_reading', {
        requestId: randomUUID(), meterId: ids[`${side}Meter`], physicalReading: 1025 * HOUR, observedAt: new Date().toISOString()
      })
    }
    expect((await agent.call('get_forecast', { definitionId: ids.portSchedule })).due.usage).toBe(1020 * HOUR)
    expect((await agent.call('get_forecast', { definitionId: ids.starboardSchedule })).due.usage).toBe(1060 * HOUR)
    expect(await agent.call('read_meters')).toEqual({ metersPending: expect.any(Boolean) })
    expect(await agent.call('preview_generation')).toMatchObject({ createdCount: 1, forecastCount: 1 })
    expect((await agent.call('list_outstanding_tasks')).total).toBe(0)
    expect(await agent.call('run_generation')).toMatchObject({ createdCount: 1, forecastCount: 1 })
    const { settings } = await agent.call('get_generation_status')
    expect(settings.enabled).toBe(false)
    await agent.call('update_generation_settings', { expectedRevision: settings.revision, enabled: true })
    const { items } = await agent.call('list_outstanding_tasks')
    expect(items.map((i: any) => i.targetName)).toEqual(['Port Engine'])
    ids.task = items[0].id
    await agent.call('run_generation')
    expect((await agent.call('list_outstanding_tasks')).items.map((i: any) => i.id)).toEqual([ids.task])
  })

  it('refuses a known write tool from a read-only account, and attributes the same call from a writer', async () => {
    const task = await agent.call('get_task', { id: ids.task })
    const request = { requestId: randomUUID(), taskId: ids.task, expectedRevision: task.revision, completion: { dateQuality: 'unknown' } }
    const reader = await connect(server, 'reader')
    const refused = await reader.raw('complete_task', request).then((r: any) => Boolean(r.isError), () => true)
    expect(refused).toBe(true)
    // Nor does it get there through a tool that it does have (D105).
    expect((await reader.refusal('run_read_tool', { tool: 'complete_task', arguments: request })).code).toBe('forbidden')
    expect((await reader.refusal('run_read_tool', { tool: 'read_meters' })).code).toBe('forbidden')
    await reader.client.close()
    expect(await agent.call('get_task', { id: ids.task })).toEqual(task)
    const second = await connect(server, 'second')
    await second.call('complete_task', request)
    await second.client.close()
    expect((await agent.call('get_task', { id: ids.task })).completion).toMatchObject({ recorderId: 'second' })
  })

  it('D111: finds units by their links from a read-only account, over REST and MCP alike', async () => {
    const link = { kind: 'signalkResource', target: 'wiringDevices/bus-4', label: 'Port bus' }
    const { revision } = await agent.call('get_component', { id: ids.port })
    await agent.call('put_component', { id: ids.port, record: { revision, links: [link] } })
    const reader = await connect(server, 'reader')
    const targets = [link.target, 'wiringDevices/none']
    const answer = await reader.call('find_equipment_by_link', { targets })
    expect(answer).toMatchObject({ about: expect.stringContaining('no link recorded'), targets: [{ target: link.target, units: [{ id: ids.port, linkLabel: 'Port bus' }] }, { target: 'wiringDevices/none', units: [] }] })
    const rest = await server.request(`${PLUGIN_BASE}/equipment/by-link`, { as: 'reader', method: 'POST', body: { targets } })
    expect([rest.status, rest.body]).toEqual([200, answer])
    for (const wrong of [{ targets: [] }, { targets: Array(51).fill(link.target) }, { targets, kind: 'web' }, {}]) {
      expect((await reader.refusal('find_equipment_by_link', wrong)).code).toBe('invalidInput')
      expect((await server.request(`${PLUGIN_BASE}/equipment/by-link`, { as: 'reader', method: 'POST', body: wrong })).status).toBe(400)
    }
    // Nothing on this server has wiring records, and nothing here needs them.
    expect((await reader.call('search_everything', { search: 'wiringDevices/bus-4' })).equipment.items).toMatchObject([{ id: ids.port }])
    await reader.client.close()
  })

  it('shows REST the same records, and returns files and field errors', async () => {
    const rest = await server.request(`${PLUGIN_BASE}/history`, { as: 'reader' })
    expect(await agent.call('list_service_history', { full: true })).toEqual({ shown: 'All 3.', ...rest.body })
    // Over MCP the rows are short, and REST and the resources API go on sending everything (D102).
    expect((await agent.call('list_service_history')).items[0]).not.toHaveProperty('task')
    const all = await server.request(`${RESOURCE_BASE}/shipkeeperTasks`, { as: 'reader' })
    expect((await agent.call('list_tasks', { full: true })).items).toEqual(Object.values(all.body))
    const some = await server.request(`${RESOURCE_BASE}/shipkeeperDocuments?type=Manual`, { as: 'reader' })
    expect(Object.keys(some.body)).toEqual([ids.manual])
    const unassessed = await server.request(`${RESOURCE_BASE}/shipkeeperDefinitions?severity=none`, { as: 'reader' })
    expect(Object.keys(unassessed.body).sort()).toEqual((await agent.call('list_schedules', { severity: 'none' })).items.map((i: any) => i.id).sort())
    expect(await agent.call('list_schedules', { severity: 'critical' })).toMatchObject({ total: 0 })
    // By system, with everything in it, over both (D106).
    const system = await server.request(`${PLUGIN_BASE}/history?systemId=${ids.propulsion}`, { as: 'reader' })
    expect(system.body.total).toBe(3)
    expect((await agent.call('list_service_history', { systemId: ids.electrical })).total).toBe(0)
    const component = await server.request(`${RESOURCE_BASE}/shipkeeperComponents/${ids.port}`, { as: 'reader' })
    // Over MCP the names of what its IDs stand for are beside it, and no part of the record (D120).
    const { names, ...unit } = await agent.call('get_component', { id: ids.port })
    expect(unit).toEqual(component.body)
    expect(names[ids.propulsion!]).toEqual({ system: 'Propulsion' })
    const file: any = await agent.raw('download_document', { documentId: ids.manual })
    expect(file.content[0].resource.text).toBe('Change oil every 100 hours.')
    expect((await agent.call('find_in_document', { documentId: ids.manual, search: 'oil hours' })).total).toBe(1)
    const csv: any = await agent.raw('export_history', { export: { format: 'csv', scope: 'all' } })
    expect(csv.content[0].resource.text).toContain('Yard invoice')
    expect(await agent.refusal('put_component', { id: randomUUID(), record: { displayName: 5 } })).toMatchObject({
      code: 'invalidInput', fields: { displayName: expect.any(String) }
    })
  })

  it('refuses a page from another site', async () => {
    const response = await fetch(server.origin + URL_PATH, {
      method: 'POST',
      headers: { authorization: `Bearer ${server.token('writer')}`, 'content-type': 'application/json', origin: 'https://elsewhere.example' },
      body: '{}'
    })
    expect(response.status).toBe(403)
  })

  it('can be turned off without touching the rest', async () => {
    const { settings } = await agent.call('get_generation_status')
    await agent.call('update_generation_settings', { expectedRevision: settings.revision, mcpEnabled: false })
    await expect(agent.raw('get_status')).rejects.toThrow()
    expect((await server.request(`${PLUGIN_BASE}/status`, { as: 'reader' })).status).toBe(200)
  })
})

it('gives an open server full access, and names no recorder (D47)', async () => {
  const server = await startServer({ secure: false })
  try {
    const agent = await connect(server)
    const { task } = await agent.call('record_service', {
      requestId: randomUUID(), title: 'Wash', target: { kind: 'vessel' }, completion: { dateQuality: 'unknown' }
    })
    expect((await agent.call('get_task', { id: task.id })).completion.recorderId).toBeNull()
    await agent.client.close()
  } finally {
    await server.dispose()
  }
})
