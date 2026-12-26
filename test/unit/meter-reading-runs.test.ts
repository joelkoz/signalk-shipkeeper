// The plugin's own wiring of the scheduler and the meters, with a history
// provider and a clock the test moves (D19, D36, D69, D70).
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Telemetry } from '../../src/api/telemetry.js'
import type { Timers } from '../../src/service/generation.js'
import { Services } from '../../src/service/services.js'
import { Database } from '../../src/storage/database.js'
import { FakeHistory } from './fake-history.js'
import { unitFor } from './harness.js'

const H = 3600
const START = Date.parse('2027-01-15T15:00:00Z')
const PORT = 'propulsion.port.runTime'
const STARBOARD = 'propulsion.starboard.runTime'
let db: Database
let now: number
let history: FakeHistory | null
let problems: string[]
let pending: Array<{ at: number; callback: () => void }>
let receive: (delta: unknown) => void
let running: { services: Services; telemetry: Telemetry }

const timers: Timers = {
  set(callback, ms) {
    const timer = { at: now + ms, callback }
    pending.push(timer)
    return timer
  },
  clear: (handle) => void (pending = pending.filter((t) => t !== handle))
}
/** Moves the clock, and lets what was due finish. */
async function advance(seconds: number) {
  now += seconds * 1000
  for (const timer of pending.filter((t) => t.at <= now)) {
    timers.clear(timer)
    timer.callback()
  }
  await settled()
}
const settled = () => new Promise((done) => setTimeout(done, 10))

function start() {
  const app = {
    error: (m: string) => problems.push(m),
    debug: () => {},
    getMetadata: () => ({ units: 's' }),
    getHistoryApi: () => (history ? Promise.resolve(history) : Promise.reject(new Error('No history api provider configured'))),
    subscriptionmanager: {
      subscribe: (_command: unknown, _unsubscribes: unknown, _error: unknown, callback: (delta: unknown) => void) => void (receive = callback)
    }
  }
  const services: Services = new Services(db, { clock: { now: () => new Date(now), timeZone: () => 'UTC' }, timers, readMeters: () => telemetry.readAll() })
  const telemetry = new Telemetry(app as never, services, { meter: 5000, pass: 5000, short: 100 })
  running = { services, telemetry }
  telemetry.start()
  services.generation.start()
}
function stop() {
  running.telemetry.stop()
  running.services.generation.stop()
}
const add = async (path: string) => {
  const { services } = running
  const id = services.core.newId()
  services.put('shipkeeperMeters', id, { componentId: unitFor(db, path), displayName: path, quantity: { kind: 'runtime' }, sourceMode: 'signalk', path })
  await settled()
  return id
}
const hours = (id: string) => {
  const { physicalReading } = running.services.meters.get(id)
  return physicalReading === null ? null : physicalReading / H
}
/** Oil every 100 h, last changed at 900 h. */
function oil(meterId: string) {
  const { services } = running
  const id = services.core.newId()
  services.put('shipkeeperDefinitions', id, {
    target: { kind: 'component', id: services.meters.get(meterId).componentId }, meterId,
    ownProcedure: { title: 'Oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * H } }
  })
  services.schedules.setBaseline(id, 1, { choice: 'baseline', cumulativeReading: 900 * H } as never)
  return id
}
const deliver = (path: string, value: number) => receive({ updates: [{ timestamp: new Date(now).toISOString(), values: [{ path, value: value * H }] }] })
const enable = () => running.services.generation.updateSettings({ expectedRevision: running.services.generation.settings().revision, enabled: true })

beforeEach(() => {
  now = START
  history = null
  problems = []
  pending = []
  db = new Database(':memory:')
  start()
})
afterEach(() => {
  stop()
  expect(problems).toEqual([])
  db.close()
})

it('reads the meters of a copied database whose server found nothing that day, two minutes after startup', async () => {
  const [port, starboard] = [await add(PORT), await add(STARBOARD)]
  await advance(120)
  expect(db.get('SELECT last_reading_date AS d FROM scheduler')!.d).toBe('2027-01-15')
  stop()
  // The same records on a server that has a history.
  history = new FakeHistory()
  history.add(PORT, START - 30 * 86_400_000, 1001 * H)
  history.add(STARBOARD, START - 60_000, 850 * H)
  start()
  await advance(119)
  expect([port, starboard].map(hours)).toEqual([null, null])
  await advance(1)
  expect([port, starboard].map(hours)).toEqual([1001, 850])
  // Every meter has a reading now, so the next startup reads nothing.
  stop()
  const asked = history.queries.length
  start()
  await advance(3600)
  expect(history.queries).toHaveLength(asked)
})

it('creates the work that a meter has come due for the moment generation is turned on, before the late reading', async () => {
  const [port, starboard] = [await add(PORT), await add(STARBOARD)]
  const definitions = [oil(port), oil(starboard)]
  stop()
  history = new FakeHistory()
  history.add(PORT, START - 60_000, 1001 * H)
  history.add(STARBOARD, START - 60_000, 950 * H)
  start()
  await advance(30)
  const { generation } = running.services
  expect(generation.preview()).toMatchObject({ createdCount: 0, forecastCount: 2 })
  // What the webapp does before it asks.
  expect(await generation.readMetersNow()).toEqual({ metersPending: false })
  expect(generation.preview()).toMatchObject({ createdCount: 1, forecastCount: 1 })
  const { run } = await enable()
  expect(run).toMatchObject({ trigger: 'enable', createdCount: 1, forecastCount: 1, metersPending: false })
  expect(run!.details.find((d) => d.outcome === 'created')!.definitionId).toBe(definitions[0])
  expect(generation.runs().items.map((r) => r.trigger)).toEqual(['enable'])
})

it.each([
  ['never had a reading', null],
  ['was read last night', 950]
])('turns on without the history that has not started, says so, and adds the work with the late reading, for a meter that %s', async (_which, before) => {
  if (before) {
    history = new FakeHistory()
    history.add(PORT, START - 3_600_000, before * H)
  }
  const port = await add(PORT)
  oil(port)
  // The reading of the day is done, so nothing but this gap asks for another.
  await advance(120)
  expect(db.get('SELECT last_reading_date AS d FROM scheduler')!.d).toBe('2027-01-15')
  expect(hours(port)).toBe(before)
  stop()
  history = null
  start()
  await advance(30)
  expect((await enable()).run).toMatchObject({ outcome: 'succeeded', createdCount: 0, metersPending: true })
  history = new FakeHistory()
  history.add(PORT, START - 60_000, 1001 * H)
  await advance(90)
  expect(hours(port)).toBe(1001)
  expect(running.services.generation.runs().items.map((r) => [r.trigger, r.createdCount])).toContainEqual(['meter', 1])
})

it('says that a meter is missing when its history fails at once, although it has an older reading', async () => {
  history = new FakeHistory()
  history.add(PORT, START - 3_600_000, 950 * H)
  oil(await add(PORT))
  await advance(600)
  history.fail = () => {
    throw new Error('Connection refused')
  }
  expect((await enable()).run).toMatchObject({ outcome: 'succeeded', metersPending: true })
  expect(problems.splice(0)).toHaveLength(1)
  history.fail = undefined
  expect(await running.services.generation.runNow()).toMatchObject({ metersPending: false })
  // A server that has no history at all is not reported for ever.
  history = null
  expect(await running.services.generation.runNow()).toMatchObject({ metersPending: false })
})

it('creates the work that a meter has come due for when someone runs the check', async () => {
  const definition = oil(await add(PORT))
  await enable()
  history = new FakeHistory()
  history.add(PORT, START - 60_000, 1001 * H)
  const run = await running.services.generation.runNow()
  expect(run).toMatchObject({ trigger: 'manual', createdCount: 1, metersPending: false, details: [{ definitionId: definition, outcome: 'created' }] })
  expect(running.services.generation.runs().items.map((r) => r.trigger)).toEqual(['manual', 'enable'])
})

it.each([
  ['first', 0],
  ['last', 2]
])('goes on without a meter whose history never answers, wherever it is in the list (%s), and adds it later', async (_place, index) => {
  const ids = [await add(PORT), await add(STARBOARD), await add('electrical.genset.runTime')]
  for (const id of ids) oil(id)
  await enable()
  history = new FakeHistory()
  const paths = running.services.meters.list().map((m) => m.path!)
  for (const path of paths) history.add(path, START - 60_000, 1001 * H)
  let answer = () => {}
  history.fail = (path) => (path === paths[index] ? new Promise<void>((done) => (answer = done)) : undefined)
  const waiting = running.services.generation.runNow()
  await expect.poll(() => ids.map(hours).filter((h) => h === 1001)).toHaveLength(2)
  await advance(20)
  expect(await waiting).toMatchObject({ createdCount: 2, metersPending: true })
  history.fail = undefined
  await new Promise((done) => setTimeout(done, 150))
  answer()
  await expect.poll(() => ids.map(hours)).toEqual([1001, 1001, 1001])
  expect(db.get("SELECT count(*) AS n FROM tasks WHERE state = 'pending'")!.n).toBe(3)
})

it('adds the work of a slow meter to a run while generation is off, and nothing by itself after that (D124)', async () => {
  const [port, starboard] = [await add(PORT), await add(STARBOARD)]
  for (const id of [port, starboard]) oil(id)
  await advance(600)
  const { generation } = running.services
  const due = () => db.get("SELECT count(*) AS n FROM tasks WHERE state = 'pending'")!.n
  history = new FakeHistory()
  for (const path of [PORT, STARBOARD]) history.add(path, now - 60_000, 1001 * H)
  let answer = () => {}
  history.fail = (path) => (path === STARBOARD ? new Promise<void>((done) => (answer = done)) : undefined)
  const waiting = generation.runNow()
  await expect.poll(() => hours(port)).toBe(1001)
  await advance(20)
  expect(await waiting).toMatchObject({ trigger: 'manual', createdCount: 1, metersPending: true })
  expect([generation.settings().enabled, due()]).toEqual([false, 1])
  history.fail = undefined
  await new Promise((done) => setTimeout(done, 150))
  answer()
  await expect.poll(() => [hours(starboard), due()]).toEqual([1001, 2])
  // The nights go on reading, and create nothing.
  oil(port)
  await advance(86_400)
  await expect.poll(() => db.get('SELECT last_reading_date AS d FROM scheduler')!.d).toBe('2027-01-16')
  expect(due()).toBe(2)
})

it('adds the work of a run in the first two minutes with the late reading, also while generation is off (D124)', async () => {
  const port = await add(PORT)
  oil(port)
  await advance(30)
  expect(await running.services.generation.runNow()).toMatchObject({ createdCount: 0, metersPending: true })
  history = new FakeHistory()
  history.add(PORT, START - 60_000, 1001 * H)
  await advance(90)
  expect(hours(port)).toBe(1001)
  expect(running.services.generation.runs().items.map((r) => [r.trigger, r.createdCount])).toEqual([['meter', 1], ['manual', 0]])
})

it('creates nothing by itself for a meter without a reading, once a run while generation is off has looked for one (D124)', async () => {
  const port = await add(PORT)
  oil(port)
  await advance(600)
  const { generation } = running.services
  expect(await generation.runNow()).toMatchObject({ createdCount: 0, metersPending: true })
  await advance(60)
  // The engine is started.
  deliver(PORT, 1001)
  await expect.poll(() => hours(port)).toBe(1001)
  expect(generation.runs().items.map((r) => r.trigger)).toEqual(['manual'])
  expect(await generation.runNow()).toMatchObject({ createdCount: 1, metersPending: false })
})

it('waits for the late reading after a startup too, if the one that a run began while generation is off finds nothing (D124)', async () => {
  const port = await add(PORT)
  oil(port)
  stop()
  history = new FakeHistory()
  history.add(PORT, START - 60_000, 1001 * H)
  // The reading that the run begins tries the meter twice, and fails both times.
  let [asked, give] = [0, () => {}]
  history.fail = () => (++asked > 2 ? undefined : new Promise<void>((_, fail) => (give = () => fail(new Error('Not started yet')))))
  start()
  await advance(110)
  const run = running.services.generation.runNow()
  await advance(20)
  expect(await run).toMatchObject({ createdCount: 0, metersPending: true })
  await expect.poll(() => asked).toBe(2)
  give()
  await expect.poll(() => hours(port)).toBe(1001)
  expect(running.services.generation.runs().items.map((r) => [r.trigger, r.createdCount])).toEqual([['meter', 1], ['manual', 0]])
  problems = []
})

it('uses what Signal K shows when no history answers', async () => {
  const id = await add(PORT)
  oil(id)
  await enable()
  deliver(PORT, 1000.5)
  deliver(PORT, 1001)
  history = new FakeHistory()
  history.fail = () => new Promise(() => {})
  expect(hours(id)).toBe(1000.5)
  now += 60_000
  deliver(PORT, 1002)
  await running.services.generation.runNow()
  expect(hours(id)).toBe(1002)
  expect(problems.splice(0)).toHaveLength(1)
})

it('leaves the late reading after a startup to find a history that had not started for Run Now', async () => {
  const ids = [await add(PORT), await add(STARBOARD)]
  await enable()
  stop()
  history = new FakeHistory()
  for (const path of [PORT, STARBOARD]) history.add(path, START - 60_000, 1001 * H)
  // The reading that Run Now begins tries each meter twice, and fails every time.
  let [asked, give] = [0, () => {}]
  history.fail = () => (++asked > 4 ? undefined : new Promise<void>((_, fail) => (give = () => fail(new Error('Not started yet')))))
  const tries = (n: number) => expect.poll(() => asked).toBe(n)
  start()
  await advance(60)
  const run = running.services.generation.runNow()
  await advance(20)
  expect(await run).toMatchObject({ metersPending: true })
  await tries(3)
  await advance(40)
  give()
  await tries(4)
  expect(ids.map(hours)).toEqual([null, null])
  give()
  await expect.poll(() => ids.map(hours)).toEqual([1001, 1001])
  expect(db.get('SELECT last_reading_date AS d FROM scheduler')!.d).toBe('2027-01-15')
  problems = []
})

it('ends at once when the plugin stops in the middle, and keeps what it had read', async () => {
  const [port, starboard] = [await add(PORT), await add(STARBOARD)]
  await enable()
  history = new FakeHistory()
  for (const path of [PORT, STARBOARD]) history.add(path, START - 60_000, 500 * H)
  const slow = running.services.meters.list().at(-1)!.path!
  history.fail = (path) => (path === slow ? new Promise(() => {}) : undefined)
  const refused = expect(running.services.generation.runNow()).rejects.toMatchObject({ status: 503, code: 'stopped' })
  await settled()
  stop()
  await refused
  expect([port, starboard].map(hours).sort()).toEqual([500, null])
  start()
})
