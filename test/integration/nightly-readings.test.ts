// The nightly reading on a real server, with a small history provider and a
// clock that starts just before 00:05.
import { randomUUID } from 'node:crypto'
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { PLUGIN_BASE, RESOURCE_BASE } from '../../src/api/openapi.js'
import { type TestServer, startServer } from './server.js'

const HOUR = 3600
const PATH = 'propulsion.port.runTime'
const FIXTURES = resolve('test/integration/fixtures')
let server: TestServer | undefined
afterEach(async () => {
  await server?.dispose()
  server = undefined
})

/** A server with a small history provider and one connected meter, whose work was last done at 900 h and is due every 100 h. */
async function engineAt999Hours(env: Record<string, string>) {
  const s = (server = await startServer({ env, preload: [join(FIXTURES, 'clock.cjs')], start: false }))
  symlinkSync(join(FIXTURES, 'fake-history'), join(s.configDir, 'node_modules', 'shipkeeper-test-history'), 'dir')
  // The server directory may hold other plugins that keep a history.
  const settingsFile = join(s.configDir, 'settings.json')
  const serverSettings = JSON.parse(readFileSync(settingsFile, 'utf8'))
  writeFileSync(settingsFile, JSON.stringify({ ...serverSettings, historyApi: { defaultProvider: 'shipkeeper-test-history' } }))
  const record = (samples: object) => writeFileSync(join(s.configDir, 'history.json'), JSON.stringify(samples))
  record({ [PATH]: [['2027-02-20T09:00:00.000Z', 998 * HOUR], ['2027-02-20T10:00:07.000Z', 999 * HOUR]] })
  await s.start()

  const get = async (path: string) => (await s.request(path, { as: 'reader' })).body
  // ShipKeeper may answer before the other plugin has started.
  await expect.poll(async () => Object.keys(await get('/signalk/v2/api/history/_providers')), { timeout: 20_000 }).toContain('shipkeeper-test-history')
  const create = async (type: string, body: object) => {
    const id = randomUUID()
    expect((await s.request(`${RESOURCE_BASE}/${type}/${id}`, { as: 'writer', method: 'PUT', body })).status).toBe(200)
    return id
  }
  const post = async (path: string, body: object) => {
    const result = await s.request(PLUGIN_BASE + path, { as: 'writer', method: 'POST', body: { requestId: randomUUID(), ...body } })
    expect(result.status, JSON.stringify(result.body)).toBe(200)
    return result.body
  }
  const locationId = await create('shipkeeperLocations', { name: 'Engine room' })
  const systemIds = [await create('shipkeeperSystems', { name: 'Propulsion' })]
  const componentId = await create('shipkeeperComponents', { displayName: 'Port engine', locationId, systemIds })
  const meterId = await create('shipkeeperMeters', { componentId, displayName: 'Port hours', quantity: { kind: 'runtime' }, sourceMode: 'signalk', path: PATH })
  const meter = () => get(`${RESOURCE_BASE}/shipkeeperMeters/${meterId}`)
  // Added while the engine is off. Signal K has no value, but the history does.
  await expect.poll(async () => (await meter()).physicalReading).toBe(999 * HOUR)
  expect((await meter()).observedAt).toBe('2027-02-20T10:00:07.000Z')

  const definition = await create('shipkeeperDefinitions', {
    target: { kind: 'component', id: componentId }, meterId,
    ownProcedure: { title: 'Port oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } }
  })
  await post(`/schedules/${definition}/baseline`, { expectedRevision: 1, choice: 'baseline', cumulativeReading: 900 * HOUR })
  const { settings } = await get(`${PLUGIN_BASE}/generation`)
  await s.request(`${PLUGIN_BASE}/generation/settings`, { as: 'writer', method: 'POST', body: { expectedRevision: settings.revision, enabled: true } })
  const work = async () => (await get(`${PLUGIN_BASE}/tasks/outstanding`)).items
  expect(await work()).toEqual([])
  return { s, record, get, post, meterId, meter, work }
}

it('reads the meters from the history at 00:05, then creates the work that has come due (D19, D22, D69)', async () => {
  const env: Record<string, string> = { TZ: 'UTC', TEST_CLOCK: '2027-03-01T17:00:00Z' }
  const { s, record, get, post, meterId, meter, work } = await engineAt999Hours(env)

  // The engine runs that evening, and the server restarts, so Signal K forgets the value.
  record({ [PATH]: [['2027-02-20T10:00:07.000Z', 999 * HOUR], ['2027-03-01T21:29:00.000Z', 1000 * HOUR], ['2027-03-01T21:30:12.000Z', 1001 * HOUR]] })
  await s.stop()
  env.TEST_CLOCK = '2027-03-02T00:04:45Z'
  await s.start()
  expect(await work()).toEqual([])
  await expect.poll(work, { timeout: 40_000, interval: 250 }).toHaveLength(1)
  expect(await meter()).toMatchObject({ physicalReading: 1001 * HOUR, observedAt: '2027-03-01T21:30:12.000Z' })
  await expect.poll(async () => (await get(`${PLUGIN_BASE}/generation/runs`)).items.map((r: any) => r.trigger)).toContain('nightly')
  const readings = await get(`${PLUGIN_BASE}/meters/${meterId}/readings`)
  expect(readings.map((r: any) => r.physicalReading / HOUR)).toEqual([1001, 999])

  // The engine runs on, and the work is done with what the history shows then (D88).
  record({ [PATH]: [['2027-03-01T21:30:12.000Z', 1001 * HOUR], ['2027-03-02T00:04:46.000Z', 1003 * HOUR]] })
  const current = await get(`${PLUGIN_BASE}/meters/${meterId}/current`)
  expect(current).toMatchObject({ source: 'history', physicalReading: 1003 * HOUR, observedAt: '2027-03-02T00:04:46.000Z', needsReview: false })
  const [{ task }] = await work()
  const done = await post(`/tasks/${task.id}/complete`, { expectedRevision: task.revision, completion: { serviceDate: '2027-03-02', dateQuality: 'actual', observationId: current.observationId } })
  expect(done.observation).toMatchObject({ observationId: current.observationId, current: true })
  expect(await meter()).toMatchObject({ physicalReading: 1003 * HOUR, observedAt: '2027-03-02T00:04:46.000Z' })
  expect((await get(`${RESOURCE_BASE}/shipkeeperTasks/${task.id}`)).completion.reading.physicalReading).toBe(1003 * HOUR)
})

it('Run Now reads the meters from the history first, and creates the work that has come due (D19, D70)', async () => {
  const { s, record, get, meter } = await engineAt999Hours({ TZ: 'UTC', TEST_CLOCK: '2027-03-01T17:00:00Z' })
  record({ [PATH]: [['2027-02-20T10:00:07.000Z', 999 * HOUR], ['2027-03-01T16:30:12.000Z', 1001 * HOUR]] })
  const run = await s.request(`${PLUGIN_BASE}/generation/run`, { as: 'writer', method: 'POST', body: {} })
  expect(run).toMatchObject({ status: 200, body: { trigger: 'manual', outcome: 'succeeded', createdCount: 1, metersPending: false } })
  expect(await meter()).toMatchObject({ physicalReading: 1001 * HOUR, observedAt: '2027-03-01T16:30:12.000Z' })
  // The same while generation is off (D124). The task is there already.
  record({ [PATH]: [['2027-03-01T16:40:00.000Z', 1002 * HOUR]] })
  const { settings } = await get(`${PLUGIN_BASE}/generation`)
  await s.request(`${PLUGIN_BASE}/generation/settings`, { as: 'writer', method: 'POST', body: { expectedRevision: settings.revision, enabled: false } })
  expect(await s.request(`${PLUGIN_BASE}/generation/run`, { as: 'writer', method: 'POST', body: {} })).toMatchObject({ status: 200, body: { outcome: 'succeeded', createdCount: 0, reusedCount: 1 } })
  expect((await meter()).physicalReading).toBe(1002 * HOUR)

  // The engine ran while generation was off. A preview counts with current readings once they were asked for.
  record({ [PATH]: [['2027-03-01T16:45:00.000Z', 1003 * HOUR]] })
  const as = (user: 'reader' | 'writer') => s.request(`${PLUGIN_BASE}/meters/read`, { as: user, method: 'POST', body: {} })
  expect((await as('reader')).status).toBe(401)
  expect(await as('writer')).toMatchObject({ status: 200, body: { metersPending: false } })
  expect((await meter()).physicalReading).toBe(1003 * HOUR)
})

it('turning generation on reads the meters first, and creates the work that has come due (D19, D36, D70)', async () => {
  const { s, record, get, meter, work } = await engineAt999Hours({ TZ: 'UTC', TEST_CLOCK: '2027-03-01T17:00:00Z' })
  const turn = async (enabled: boolean) => {
    const { settings } = await get(`${PLUGIN_BASE}/generation`)
    return s.request(`${PLUGIN_BASE}/generation/settings`, { as: 'writer', method: 'POST', body: { expectedRevision: settings.revision, enabled } })
  }
  await turn(false)
  record({ [PATH]: [['2027-02-20T10:00:07.000Z', 999 * HOUR], ['2027-03-01T16:30:12.000Z', 1001 * HOUR]] })
  expect(await turn(true)).toMatchObject({
    status: 200, body: { settings: { enabled: true }, run: { trigger: 'enable', outcome: 'succeeded', createdCount: 1, metersPending: false } }
  })
  expect((await meter()).physicalReading).toBe(1001 * HOUR)
  expect(await work()).toHaveLength(1)
})
