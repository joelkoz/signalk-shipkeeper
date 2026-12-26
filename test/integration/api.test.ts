import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OPERATIONS } from '../../src/api/operations.js'
import { PLUGIN_BASE, RESOURCE_BASE } from '../../src/api/openapi.js'
import { checkResponse } from '../../src/api/validate.js'
import { type TestServer, type User, startServer } from './server.js'

const HOUR = 3600
let server: TestServer
beforeAll(async () => {
  server = await startServer()
})
afterAll(() => server?.dispose())

/** Calls an operation by ID, and checks a success against the published contract. */
async function call(id: string, args: Record<string, any> = {}, as: User = 'writer') {
  const operation = OPERATIONS.find((o) => o.id === id)!
  const rest = { ...args }
  const path = operation.path.replace(/\{(\w+)\}/g, (_, name) => {
    const value = rest[name]
    delete rest[name]
    return value
  })
  const query = operation.method === 'get' ? `?${new URLSearchParams(rest)}` : ''
  const result = await server.request(PLUGIN_BASE + path + query, {
    as,
    method: operation.method.toUpperCase(),
    body: operation.method === 'post' ? (operation.once ? { requestId: randomUUID(), ...rest } : rest) : undefined
  })
  if (result.status === 200) checkResponse(operation, result.body)
  return result
}
const ok = async (id: string, args?: Record<string, any>, as?: User) => {
  const { status, body } = await call(id, args, as)
  expect(body, `${id}: ${JSON.stringify(body)}`).not.toHaveProperty('code')
  expect(status).toBe(200)
  return body
}
const put = (type: string, id: string, record: object, as: User = 'writer') =>
  server.request(`${RESOURCE_BASE}/${type}/${id}`, { as, method: 'PUT', body: record })
const read = async (type: string, id: string) => (await server.request(`${RESOURCE_BASE}/${type}/${id}`, { as: 'reader' })).body
async function create(type: string, record: object) {
  const id = randomUUID()
  const { status } = await put(type, id, record)
  expect(status, JSON.stringify((await call('validateRecord', { collection: type, id, record })).body)).toBe(200)
  return id
}

/** Collects v2 deltas and notifications as a second client sees them. */
async function listen(as: User) {
  const socket = new WebSocket(
    `${server.origin.replace('http', 'ws')}/signalk/v1/stream?subscribe=none&token=${server.token(as)}`
  )
  const seen: Array<{ path: string; value: any }> = []
  const waiting = new Set<() => void>()
  socket.on('message', (data) => {
    for (const u of JSON.parse(String(data)).updates ?? []) for (const v of u.values ?? []) seen.push(v)
    waiting.forEach((w) => w())
  })
  await new Promise((done, fail) => socket.on('open', done).on('error', fail))
  socket.send(JSON.stringify({ context: 'vessels.self', subscribe: [{ path: 'resources.*' }, { path: 'notifications.*' }] }))
  return {
    seen,
    close: () => socket.close(),
    until(match: (v: { path: string; value: any }) => boolean) {
      return new Promise<{ path: string; value: any }>((done, fail) => {
        const timer = setTimeout(() => fail(new Error(`Not seen. Got ${seen.map((v) => v.path).join(', ')}`)), 10_000)
        const look = () => {
          const found = seen.find(match)
          if (!found) return
          clearTimeout(timer)
          waiting.delete(look)
          done(found)
        }
        waiting.add(look)
        look()
      })
    }
  }
}
const feed = (path: string, value: number, secondsAgo = 0) =>
  new Promise<void>((done, fail) => {
    const socket = new WebSocket(`${server.origin.replace('http', 'ws')}/signalk/v1/stream?subscribe=none&token=${server.token('admin')}`)
    socket.on('error', fail).on('open', () => {
      const timestamp = new Date(Date.now() - secondsAgo * 1000).toISOString()
      socket.send(JSON.stringify({ updates: [{ timestamp, values: [{ path, value }] }] }), () => {
        socket.close()
        done()
      })
    })
  })
async function eventually<T>(get: () => Promise<T>, good: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 10_000
  for (;;) {
    const value = await get()
    if (good(value)) return value
    if (Date.now() > deadline) throw new Error(`Gave up waiting. Last value ${JSON.stringify(value)}`)
    await new Promise((done) => setTimeout(done, 100))
  }
}

describe('the two-engine cycle over HTTP', () => {
  const ids: Record<string, string> = {}
  let task: { id: string; revision: number }

  it('sets up equipment through the resources API, with inherited schedules', async () => {
    ids.system = await create('shipkeeperSystems', { name: 'Propulsion' })
    ids.room = await create('shipkeeperLocations', { name: 'Engine Room' })
    ids.model = await create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'D100' })
    ids.yard = await create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
    ids.oil = await create('shipkeeperTemplates', {
      modelId: ids.model,
      procedure: { title: 'Change oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } }
    })
    ids.invoice = await create('shipkeeperDocuments', { title: 'Invoice 7', type: 'invoice', sourceKind: 'external', locator: 'Binder 2' })
    for (const side of ['port', 'starboard']) {
      ids[side] = await create('shipkeeperComponents', {
        displayName: side, modelId: ids.model, locationId: ids.room, systemIds: [ids.system]
      })
      ids[`${side}Meter`] = await create('shipkeeperMeters', { componentId: ids[side], displayName: side, quantity: { kind: 'runtime' }, sourceMode: 'manual' })
      const { body } = await server.request(`${RESOURCE_BASE}/shipkeeperDefinitions?componentId=${ids[side]}`, { as: 'reader' })
      const [schedule] = Object.values<any>(body)
      ids[`${side}Schedule`] = schedule.id
      expect((await put('shipkeeperDefinitions', schedule.id, { ...schedule, meterId: ids[`${side}Meter`] })).status).toBe(200)
    }
    expect(Object.keys((await server.request(`${RESOURCE_BASE}/shipkeeperDefinitions`, { as: 'reader' })).body)).toHaveLength(2)
  })

  it('records past work, previews without saving, and generates only what is due', async () => {
    for (const [side, h] of [['port', 920], ['starboard', 960]] as const) {
      await ok('recordService', {
        definitionId: ids[`${side}Schedule`],
        completion: {
          serviceDate: '2026-06-01', dateQuality: 'actual', performerId: ids.yard, documentIds: [ids.invoice],
          reading: { meterId: ids[`${side}Meter`], quality: 'actual', physicalReading: h * HOUR }
        }
      })
      await ok('recordReading', { meterId: ids[`${side}Meter`], physicalReading: 1025 * HOUR, observedAt: new Date().toISOString() })
    }
    const preview = await ok('previewGeneration', {}, 'reader')
    expect([preview.createdCount, preview.forecastCount]).toEqual([1, 1])
    expect((await ok('listOutstandingTasks')).total).toBe(0)
    // Also while automatic tasks are off, and turning them on then repeats nothing (D124).
    expect(await ok('runGeneration')).toMatchObject({ trigger: 'manual', outcome: 'succeeded', createdCount: 1 })
    const { settings } = await ok('getGenerationStatus')
    expect(settings.enabled).toBe(false)
    const { run } = await ok('updateGenerationSettings', { expectedRevision: settings.revision, enabled: true })
    expect(run).toMatchObject({ trigger: 'enable', outcome: 'succeeded', createdCount: 0, reusedCount: 1 })
    expect((await ok('runGeneration')).reusedCount).toBe(1)
    const work = await ok('listOutstandingTasks')
    expect(work.items.map((i: any) => i.targetName)).toEqual(['port'])
    task = work.items[0].task
  })

  it('refuses a generic write that tries to complete a task, and leaves it unchanged', async () => {
    const before = await read('shipkeeperTasks', task.id)
    const record = { ...before, state: 'completed' }
    expect((await put('shipkeeperTasks', task.id, record)).status).toBeGreaterThanOrEqual(400)
    expect((await ok('validateRecord', { collection: 'shipkeeperTasks', id: task.id, record })).error).toMatchObject({
      code: 'managedField', fields: { state: expect.any(String) }
    })
    expect(await read('shipkeeperTasks', task.id)).toEqual(before)
    expect((await put('shipkeeperTasks', task.id, { revision: before.revision, assigneeId: ids.yard })).status).toBe(200)
    task = await read('shipkeeperTasks', task.id)
    expect(task).toMatchObject({ assigneeId: ids.yard })
  })

  it('refuses writes from a read-only user on both surfaces, without side effects', async () => {
    const completion = { dateQuality: 'unknown' }
    const refused = await call('completeTask', { taskId: task.id, expectedRevision: task.revision, completion }, 'reader')
    expect([401, 403]).toContain(refused.status)
    expect([401, 403]).toContain((await put('shipkeeperSystems', randomUUID(), { name: 'Nope' }, 'reader')).status)
    expect(await read('shipkeeperTasks', task.id)).toEqual(task)
  })

  it('completes once across a lost response, attributes the recorder and tells a second client', async () => {
    const second = await listen('second')
    const { currentObservationId } = await read('shipkeeperMeters', ids.portMeter!)
    const request = {
      requestId: randomUUID(), taskId: task.id, expectedRevision: task.revision,
      completion: { serviceDate: (await ok('getDashboard')).vesselDate, dateQuality: 'actual', observationId: currentObservationId }
    }
    const first = await ok('completeTask', request)
    const delta = await second.until((v) => v.path === `resources.shipkeeperTasks.${task.id}` && v.value.state === 'completed')
    expect(delta.value.completion).toMatchObject({ recorderId: 'writer', performerId: null })
    expect(await ok('completeTask', request)).toEqual(first)
    const changed = { ...request, completion: { dateQuality: 'unknown' } }
    expect((await call('completeTask', changed)).body.code).toBe('requestIdReused')
    expect((await ok('listServiceHistory', { componentId: ids.port! })).total).toBe(2)
    expect((await ok('getForecast', { definitionId: ids.portSchedule! })).due.usage).toBe(1125 * HOUR)
    expect((await ok('getForecast', { definitionId: ids.starboardSchedule! })).due.usage).toBe(1060 * HOUR)
    second.close()
  })

  it('announces a resource write exactly once', async () => {
    const second = await listen('second')
    const id = await create('shipkeeperSystems', { name: 'Electrical' })
    const marker = await create('shipkeeperSystems', { name: 'Marker' })
    await second.until((v) => v.path.endsWith(marker))
    expect(second.seen.filter((v) => v.path.endsWith(id))).toHaveLength(1)
    const { revision } = await read('shipkeeperSystems', id)
    await ok('removeRecord', { type: 'systems', id, expectedRevision: revision })
    expect((await second.until((v) => v.path.endsWith(id) && v.value === null)).value).toBeNull()
    expect((await server.request(`${RESOURCE_BASE}/shipkeeperSystems/${id}`, { as: 'reader' })).status).toBe(404)
    second.close()
  })

  it('sends deletions through the operation that checks the revision', async () => {
    const path = `${RESOURCE_BASE}/shipkeeperSystems/${ids.system}`
    expect((await server.request(path, { as: 'writer', method: 'DELETE' })).status).toBeGreaterThanOrEqual(400)
    expect(await read('shipkeeperSystems', ids.system!)).toMatchObject({ name: 'Propulsion' })
  })

  it('keeps every record, schedule and setting across a restart', async () => {
    const snapshot = async () => ({
      history: (await ok('listServiceHistory')).items,
      definitions: (await server.request(`${RESOURCE_BASE}/shipkeeperDefinitions`, { as: 'reader' })).body,
      links: await ok('listDocumentLinks', { ownerKind: 'model', ownerId: ids.model! }),
      settings: (await ok('getGenerationStatus')).settings
    })
    const before = await snapshot()
    await server.stop()
    await server.start()
    expect(await snapshot()).toEqual(before)
    expect((await ok('listGenerationRuns')).items[0].trigger).toBe('startup')
  })

  it('has published the contract it serves', async () => {
    const { status, body } = await server.request('/skServer/openapi/plugins/signalk-shipkeeper', { as: 'admin' })
    expect(status).toBe(200)
    expect(body.paths).toHaveProperty([`${PLUGIN_BASE}/history`])
  })
})

describe('a meter fed by Signal K', () => {
  it('takes the first reading from this vessel, reads a new path at once and refuses manual entry', async () => {
    const path = 'electrical.generators.0.runTime'
    const unit = {
      locationId: await create('shipkeeperLocations', { name: 'Lazarette' }),
      systemIds: [await create('shipkeeperSystems', { name: 'Power' })]
    }
    const generator = await create('shipkeeperComponents', { displayName: 'Generator', ...unit })
    const meter = await create('shipkeeperMeters', {
      componentId: generator, displayName: 'Generator hours', quantity: { kind: 'runtime' }, sourceMode: 'signalk', path
    })
    await feed(path, 999 * HOUR)
    await eventually(() => read('shipkeeperMeters', meter), (m) => m.physicalReading === 999 * HOUR)
    const schedule = await create('shipkeeperDefinitions', {
      target: { kind: 'component', id: generator }, meterId: meter,
      ownProcedure: { title: 'Generator oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } }
    })
    await ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 900 * HOUR })
    expect((await ok('listOutstandingTasks')).items.filter((i: any) => i.targetName === 'Generator')).toEqual([])
    // Kept for the night, but another path is read as soon as the meter has it.
    await feed(path, 1000 * HOUR)
    await feed(`${path}2`, 1001 * HOUR)
    const connect = async (to: string) => {
      const { revision } = await read('shipkeeperMeters', meter)
      const { status } = await server.request(`${RESOURCE_BASE}/shipkeeperMeters/${meter}`, { as: 'writer', method: 'PUT', body: { revision, path: to } })
      expect(status).toBe(200)
    }
    expect(await read('shipkeeperMeters', meter)).toMatchObject({ physicalReading: 999 * HOUR })
    await connect(`${path}2`)
    const work = await eventually(
      async () => (await ok('listOutstandingTasks')).items.filter((i: any) => i.targetName === 'Generator'),
      (items) => items.length > 0
    )
    expect(work).toHaveLength(1)
    expect((await call('recordReading', { meterId: meter, physicalReading: 1, observedAt: new Date().toISOString() })).body.code).toBe('readOnlyMeter')
    await feed(path, 5 * HOUR)
    await connect(path)
    const held = await eventually(() => read('shipkeeperMeters', meter), (m) => m.reviewPending)
    expect(held.physicalReading).toBe(1001 * HOUR)
  })
})
