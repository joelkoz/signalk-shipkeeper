// Acceptance scenarios from REQUIREMENTS.md that need a running server: what it
// refuses to store, and what a client finds after an answer is lost.
import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PLUGIN_BASE, RESOURCE_BASE } from '../../src/api/openapi.js'
import { type TestServer, startServer } from './server.js'
import { Api, HOUR, cleanUp, startProxy } from './toolkit-helpers.js'

let server: TestServer
let api: Api
beforeAll(async () => {
  server = await startServer()
  api = new Api(server.origin, server.token('writer'))
})
afterAll(async () => {
  await cleanUp()
  await server?.dispose()
})
const ids = (records: Record<string, unknown>) => Object.keys(records).sort()

it('refuses work for more than one target, on every way in, and stores nothing (D09)', async () => {
  const place = { locationId: await api.create('Locations', { name: 'Engine Room' }), systemIds: [await api.create('Systems', { name: 'Propulsion' })] }
  const [port, starboard] = [await api.create('Components', { displayName: 'Port', ...place }), await api.create('Components', { displayName: 'Starboard', ...place })]
  const on = (id: unknown) => ({ kind: 'component', id })
  const before = [ids(await api.list('Tasks')), ids(await api.list('Definitions'))]
  const several = [[on(port), on(starboard)], on([port, starboard]), { ...on(port), systemId: place.systemIds[0] }, { kind: ['component', 'vessel'], id: port }]
  const procedure = { title: 'Change oil', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } }
  for (const target of several) {
    const said = JSON.stringify(target)
    for (const [type, record] of [['shipkeeperTasks', { title: 'Change oil', target }], ['shipkeeperDefinitions', { target, ownProcedure: procedure }]] as const) {
      // Signal K answers for a provider that refused, so only the failure shows.
      const { status } = await server.request(`${RESOURCE_BASE}/${type}/${randomUUID()}`, { as: 'writer', method: 'PUT', body: record })
      expect(status, said).toBeGreaterThanOrEqual(400)
    }
    const entered = await server.request(`${PLUGIN_BASE}/history`, {
      as: 'writer', method: 'POST', body: { requestId: randomUUID(), title: 'Change oil', target, completion: { dateQuality: 'unknown' } }
    })
    expect([entered.status, entered.body.code], said).toEqual([400, 'invalidInput'])
  }
  expect([ids(await api.list('Tasks')), ids(await api.list('Definitions'))]).toEqual(before)
  // The same requests with one target are fine, so it was the target that was refused.
  await api.create('Tasks', { title: 'Change oil', target: on(port) })
  await api.create('Definitions', { target: on(port), ownProcedure: procedure })
  await api.call('recordService', { title: 'Change oil', target: on(port), completion: { dateQuality: 'unknown' } })
})

it("leaves a stale feed's services alone when its offset is adjusted (D19, D20)", async () => {
  const path = 'electrical.generators.1.runTime'
  const meterId = await api.create('Meters', { componentId: await api.unit(), displayName: 'Generator', quantity: { kind: 'runtime' }, sourceMode: 'signalk', path, maxAgeSeconds: 1 })
  const schedule = await api.create('Definitions', { target: { kind: 'vessel' }, meterId, ownProcedure: { title: 'Generator oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
  const reading = { meterId, quality: 'actual', physicalReading: 650 * HOUR }
  const { task } = await api.call('recordService', { definitionId: schedule, completion: { serviceDate: '2026-03-01', dateQuality: 'actual', reading } })
  const feed = new WebSocket(`${server.origin.replace('http', 'ws')}/signalk/v1/stream?subscribe=none&token=${server.token('admin')}`)
  await new Promise((done, fail) => feed.on('open', done).on('error', fail))
  feed.send(JSON.stringify({ updates: [{ timestamp: new Date().toISOString(), values: [{ path, value: 700 * HOUR }] }] }))
  const meter = () => api.get('Meters', meterId)
  await expect.poll(async () => (({ physicalReading, freshness }) => [physicalReading, freshness])(await meter()), { timeout: 15_000 }).toEqual([700 * HOUR, 'stale'])
  feed.close()
  const [before, service] = [await meter(), await api.get('Tasks', task.id)]
  await api.call('adjustMeterOffset', { meterId, expectedRevision: before.revision, offset: 50 * HOUR, reason: 'Earlier counter' })
  expect(await api.get('Tasks', task.id)).toEqual(service)
  expect(await meter()).toMatchObject({ physicalReading: 700 * HOUR, observedAt: before.observedAt, cumulativeReading: 750 * HOUR })
  expect((await api.call('getForecast', { definitionId: schedule })).due.usage).toBe(750 * HOUR)
})

describe('a lost answer (D44, D48, D51)', () => {
  it('leaves one component and one schedule for each recommendation, however often it is created again', async () => {
    const place = { locationId: await api.create('Locations', { name: 'Lazarette' }), systemIds: [await api.create('Systems', { name: 'Power' })] }
    const modelId = await api.create('Models', { manufacturer: 'Acme', modelNumber: 'G9' })
    const templates = await Promise.all(['Change oil', 'Clean filter'].map((title) =>
      api.create('Templates', { modelId, procedure: { title, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    ))
    const proxy = await startProxy(server.origin)
    try {
      const lossy = new Api(proxy.origin, server.token('writer'))
      const id = randomUUID()
      const record = { displayName: 'Generator G9', modelId, ...place }
      proxy.once({ match: (method, path) => method === 'PUT' && path.endsWith(id), after: () => false })
      await expect(lossy.put('Components', id, record)).rejects.toThrow()
      expect(proxy.pending()).toBe(0)
      expect(await lossy.get('Components', id)).toMatchObject({ id, displayName: 'Generator G9', revision: 1 })
      for (const again of [record, { ...record, displayName: 'Another name' }]) await expect(lossy.put('Components', id, again)).rejects.toThrow(/40\d/)

      const units = Object.values(await api.list('Components')).filter((c) => c.modelId === modelId)
      expect(units.map((c) => [c.id, c.displayName, c.revision])).toEqual([[id, 'Generator G9', 1]])
      const schedules = Object.values(await api.list('Definitions')).filter((d) => d.target.id === id)
      expect(schedules.map((d) => d.templateId).sort()).toEqual([...templates].sort())

      // A specialized write answers its repeat with what it did the first time.
      const body = { requestId: randomUUID(), definitionId: schedules[0].id, completion: { serviceDate: '2026-05-01', dateQuality: 'actual' } }
      const send = (change: object = {}) => lossy.request('POST', `${PLUGIN_BASE}/history`, { ...body, ...change })
      proxy.once({ match: (method, path) => method === 'POST' && path.endsWith('/history'), after: () => false })
      await expect(send()).rejects.toThrow()
      const first = await send()
      expect(await send()).toEqual(first)
      const services = Object.values(await api.list('Tasks')).filter((t) => t.target.id === id)
      expect(services.map((t) => t.id)).toEqual([first.task.id])
      await expect(send({ completion: { dateQuality: 'unknown' } })).rejects.toThrow(/requestIdReused/)
      expect(await api.get('Tasks', first.task.id)).toEqual(services[0])
    } finally {
      await proxy.close()
    }
  })
})
