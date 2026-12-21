// What only a running server can show: whose data counts, a copied data
// directory, and the failure warning as another client sees it.
import { randomUUID } from 'node:crypto'
import { cpSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { WebSocket } from 'ws'
import { afterEach, expect, it } from 'vitest'
import { PLUGIN_BASE, RESOURCE_BASE } from '../../src/api/openapi.js'
import { type TestServer, startServer } from './server.js'

const HOUR = 3600
const servers: TestServer[] = []
const start = async () => {
  const server = await startServer()
  servers.push(server)
  return server
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.dispose()))
})

const dataDir = (s: TestServer) => join(s.configDir, 'plugin-config-data', 'signalk-shipkeeper')
async function post(s: TestServer, path: string, body: object) {
  const result = await s.request(PLUGIN_BASE + path, { as: 'writer', method: 'POST', body: { requestId: randomUUID(), ...body } })
  expect(result.status, JSON.stringify(result.body)).toBe(200)
  return result.body
}
const get = async (s: TestServer, path: string) => (await s.request(path, { as: 'reader' })).body
/** A unit of its own, for a meter whose equipment the test leaves open (D17). */
async function unitOn(s: TestServer) {
  const locationId = await create(s, 'shipkeeperLocations', { name: 'Metered' })
  const systemIds = [await create(s, 'shipkeeperSystems', { name: 'Metered' })]
  return create(s, 'shipkeeperComponents', { displayName: 'Metered unit', locationId, systemIds })
}
async function create(s: TestServer, type: string, record: object) {
  const id = randomUUID()
  const { status } = await s.request(`${RESOURCE_BASE}/${type}/${id}`, { as: 'writer', method: 'PUT', body: record })
  expect(status).toBe(200)
  return id
}
const meterOf = (s: TestServer, id: string) => get(s, `${RESOURCE_BASE}/shipkeeperMeters/${id}`)
const settings = async (s: TestServer) => (await get(s, `${PLUGIN_BASE}/generation`)).settings
async function enable(s: TestServer) {
  const { revision } = await settings(s)
  const result = await s.request(`${PLUGIN_BASE}/generation/settings`, {
    as: 'writer', method: 'POST', body: { expectedRevision: revision, enabled: true }
  })
  expect(result.status).toBe(200)
}
async function until<T>(read: () => Promise<T>, good: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 15_000
  for (;;) {
    const value = await read()
    if (good(value)) return value
    if (Date.now() > deadline) throw new Error(`Gave up waiting. Last value ${JSON.stringify(value)}`)
    await new Promise((done) => setTimeout(done, 50))
  }
}
async function socket(s: TestServer, as: 'admin' | 'second') {
  const ws = new WebSocket(`${s.origin.replace('http', 'ws')}/signalk/v1/stream?subscribe=none&token=${s.token(as)}`)
  await new Promise((done, fail) => ws.on('open', done).on('error', fail))
  return ws
}
const sample = (ws: WebSocket, path: string, value: number, context?: string) =>
  ws.send(JSON.stringify({ ...(context ? { context } : {}), updates: [{ timestamp: new Date().toISOString(), values: [{ path, value }] }] }))

it('D02: takes readings from this vessel only', async () => {
  const s = await start()
  const meter = async (path: string) =>
    create(s, 'shipkeeperMeters', { componentId: await unitOn(s), displayName: path, quantity: { kind: 'runtime' }, sourceMode: 'signalk', path })
  const [port, marker] = [await meter('propulsion.port.runTime'), await meter('propulsion.starboard.runTime')]
  const feed = await socket(s, 'admin')
  sample(feed, 'propulsion.port.runTime', 5000 * HOUR, 'vessels.urn:mrn:imo:mmsi:366000001')
  // Sent after it on the same connection, so once this arrives the first has been handled.
  sample(feed, 'propulsion.starboard.runTime', 10 * HOUR)
  await until(() => meterOf(s, marker), (m) => m.physicalReading === 10 * HOUR)
  expect(await meterOf(s, port)).toMatchObject({ physicalReading: null, freshness: 'missing' })
  sample(feed, 'propulsion.port.runTime', 20 * HOUR)
  await until(() => meterOf(s, port), (m) => m.physicalReading === 20 * HOUR)
  feed.close()
})

it('D19, D20: keeps three live meters and a manual one independent', async () => {
  const s = await start()
  const paths = { port: 'propulsion.port.runTime', starboard: 'propulsion.starboard.runTime', generator: 'electrical.generators.0.runTime' }
  const ids: Record<string, string> = {}
  for (const [name, path] of Object.entries(paths)) {
    ids[name] = await create(s, 'shipkeeperMeters', {
      componentId: await unitOn(s), displayName: name, quantity: { kind: 'runtime' }, sourceMode: 'signalk', path, maxAgeSeconds: name === 'generator' ? 1 : null
    })
  }
  ids.dinghy = await create(s, 'shipkeeperMeters', { componentId: await unitOn(s), displayName: 'dinghy', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  const feed = await socket(s, 'admin')
  Object.values(paths).forEach((path, i) => sample(feed, path, (100 + i) * HOUR))
  for (const [i, name] of Object.keys(paths).entries()) {
    await until(() => meterOf(s, ids[name]!), (m) => m.physicalReading === (100 + i) * HOUR)
  }
  feed.close()
  const stale = await until(() => meterOf(s, ids.generator!), (m) => m.freshness === 'stale')
  const enter = (id: string) =>
    s.request(`${PLUGIN_BASE}/meters/${id}/readings`, {
      as: 'writer', method: 'POST', body: { requestId: randomUUID(), physicalReading: 500 * HOUR, observedAt: new Date().toISOString() }
    })
  for (const name of Object.keys(paths)) expect((await enter(ids[name]!)).body.code).toBe('readOnlyMeter')
  expect((await enter(ids.dinghy)).status).toBe(200)
  const others = async () => Promise.all([ids.port!, ids.starboard!, ids.dinghy!].map((id) => meterOf(s, id)))
  const before = await others()
  await post(s, `/meters/${ids.generator}/offset`, { expectedRevision: stale.revision, offset: 50 * HOUR, reason: 'Earlier counter' })
  expect(await meterOf(s, ids.generator!)).toMatchObject({
    physicalReading: stale.physicalReading, observedAt: stale.observedAt, sourceMode: 'signalk',
    cumulativeReading: stale.physicalReading + 50 * HOUR
  })
  expect(await others()).toEqual(before)
})

it('D30, D31: runs from a copy of the data directory, without repeating work', async () => {
  const [a, b] = await Promise.all([start(), start()])
  const meter = await create(a, 'shipkeeperMeters', { componentId: await unitOn(a), displayName: 'Hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  const reading = (h: number) =>
    post(a, `/meters/${meter}/readings`, { physicalReading: h * HOUR, observedAt: new Date().toISOString() })
  await reading(2450)
  const { revision } = await meterOf(a, meter)
  await post(a, `/meters/${meter}/offset`, { expectedRevision: revision, offset: 100 * HOUR, reason: 'Earlier counter' })
  await create(a, 'shipkeeperDefinitions', {
    target: { kind: 'vessel' }, ownProcedure: { title: 'Renew registration', calendar: { kind: 'fixedAnnual', firstDate: '2026-01-01' } }
  })
  await create(a, 'shipkeeperDocuments', { title: 'Receipt', type: 'invoice', sourceKind: 'external', locator: 'Drawer 2' })
  const file = randomUUID()
  const query = new URLSearchParams({ title: 'Manual', type: 'manual', originalFilename: 'm.txt', mediaType: 'text/plain' })
  const uploaded = await fetch(`${a.origin}${PLUGIN_BASE}/documents/${file}/content?${query}`, {
    method: 'POST', headers: { authorization: `Bearer ${a.token('writer')}`, 'content-type': 'application/octet-stream' }, body: 'the manual'
  })
  expect(uploaded.status).toBe(200)
  await enable(a)
  const snapshot = async (s: TestServer) => ({
    settings: await settings(s),
    meter: await meterOf(s, meter),
    documents: await get(s, `${RESOURCE_BASE}/shipkeeperDocuments`),
    work: (await get(s, `${PLUGIN_BASE}/tasks/outstanding`)).items.map((i: any) => i.task)
  })
  const before = await snapshot(a)
  expect(before.work).toHaveLength(1)
  expect(before.settings.enabled).toBe(true)

  await Promise.all([a.stop(), b.stop()])
  rmSync(dataDir(b), { recursive: true, force: true })
  cpSync(dataDir(a), dataDir(b), { recursive: true })
  rmSync(dataDir(a), { recursive: true })
  await b.start()
  expect(await snapshot(b)).toEqual(before)
  const back = await fetch(`${b.origin}${PLUGIN_BASE}/documents/${file}/content`, { headers: { authorization: `Bearer ${b.token('reader')}` } })
  expect(await back.text()).toBe('the manual')
  await b.request(`${PLUGIN_BASE}/generation/run`, { as: 'writer', method: 'POST' })
  expect((await snapshot(b)).work).toEqual(before.work)
})

it('D72: shows other clients an unresolved failure after a restart, and clears it on recovery', async () => {
  const s = await start()
  await s.stop()
  const db = new DatabaseSync(join(dataDir(s), 'shipkeeper.sqlite'))
  const message = 'Some tasks may be missing.'
  db.prepare('UPDATE scheduler SET failure = ?').run(
    JSON.stringify({ failedAt: '2027-01-01T00:05:00.000Z', runId: randomUUID(), vesselWide: true, definitionIds: [], message })
  )
  db.close()
  await s.start()

  const warning = () => get(s, '/signalk/v1/api/vessels/self/notifications/shipkeeper/taskGeneration')
  expect((await until(warning, (w) => w?.value !== undefined)).value).toMatchObject({ state: 'warn', method: ['visual'], message })
  const client = await socket(s, 'second')
  const seen: any[] = []
  const normal = new Promise<any>((done) =>
    client.on('message', (data) => {
      for (const u of JSON.parse(String(data)).updates ?? []) {
        for (const v of u.values ?? []) {
          seen.push(v)
          if (v.path === 'notifications.shipkeeper.taskGeneration' && v.value.state === 'normal') done(v.value)
        }
      }
    })
  )
  client.send(JSON.stringify({ context: 'vessels.self', subscribe: [{ path: 'notifications.shipkeeper.*' }] }))
  await s.request(`${PLUGIN_BASE}/generation/preview`, { as: 'reader' })
  expect((await get(s, `${PLUGIN_BASE}/generation`)).failure).toMatchObject({ message })
  await enable(s)
  expect(await normal).toMatchObject({ state: 'normal', method: [] })
  expect((await get(s, `${PLUGIN_BASE}/generation`)).failure).toBeNull()
  client.close()
})

it('D44, D70: tells other clients when the generation settings change, even if no work results', async () => {
  const s = await start()
  const client = await socket(s, 'second')
  const told = new Promise<void>((done) =>
    client.on('message', (data) => {
      for (const u of JSON.parse(String(data)).updates ?? []) {
        if (u.values?.some((v: any) => v.path === 'resources.shipkeeperGeneration.status')) done()
      }
    })
  )
  client.send(JSON.stringify({ context: 'vessels.self', subscribe: [{ path: 'resources.shipkeeper*', policy: 'instant' }] }))
  await enable(s)
  await told
  client.close()
})
