import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Telemetry } from '../../src/api/telemetry.js'
import { Services } from '../../src/service/services.js'
import { Database } from '../../src/storage/database.js'
import { FakeHistory } from './fake-history.js'
import { unitFor } from './harness.js'

const H = 3600
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const PATH = 'propulsion.port.runTime'
let db: Database
let s: Services
let telemetry: Telemetry
let now: number
let units: string | undefined
let subscription: { subscribe: Array<{ path: string; period: number; policy: string }> } | undefined
let deliver: (delta: unknown) => void
let history: FakeHistory
/** What the server offers. Older ones have no History API, and it rejects without a provider. */
let provider: 'none' | 'missing' | 'installed'
let problems: string[]
let app: unknown

beforeEach(() => {
  now = Date.parse('2027-01-15T00:05:00Z')
  units = 's'
  problems = []
  subscription = undefined
  provider = 'missing'
  history = new FakeHistory()
  db = new Database(':memory:')
  s = new Services(db, { clock: { now: () => new Date(now), timeZone: () => 'UTC' }, latestSample: (id) => telemetry.latest(id) })
  app = {
    error: (m: string) => problems.push(m),
    debug: () => {},
    getMetadata: () => (units ? { units } : undefined),
    get getHistoryApi() {
      if (provider === 'none') return undefined
      return () => (provider === 'installed' ? Promise.resolve(history) : Promise.reject(new Error('No history api provider configured')))
    },
    subscriptionmanager: {
      subscribe(command: typeof subscription, unsubscribes: Array<() => void>, _error: unknown, callback: typeof deliver) {
        subscription = command
        deliver = callback
        unsubscribes.push(() => (subscription = undefined))
      }
    }
  }
  telemetry = new Telemetry(app as never, s)
  telemetry.start()
})
afterEach(() => {
  telemetry.stop()
  expect(problems).toEqual([])
  db.close()
})
const add = async (path = PATH, extra: object = {}) => {
  const id = s.core.newId()
  s.put('shipkeeperMeters', id, { componentId: unitFor(db), displayName: path, quantity: { kind: 'runtime' }, sourceMode: 'signalk', path, ...extra })
  await settled()
  return id
}
/** Lets a meter that was just added be read. */
const settled = () => new Promise((done) => setTimeout(done, 5))
const feed = (hours: number, path = PATH, at = now) =>
  deliver({ updates: [{ timestamp: new Date(at).toISOString(), values: [{ path, value: hours * H }] }] })
const recorded = (id: string) => s.meters.observations(id).map((o) => o.physicalReading / H)
const night = async () => {
  now += DAY
  await telemetry.readAll()
}

it('subscribes at a fixed rate when a connected meter appears, and stops cleanly', async () => {
  await add()
  expect(subscription!.subscribe).toEqual([{ path: PATH, period: 1000, policy: 'fixed' }])
  telemetry.stop()
  expect(subscription).toBeUndefined()
})

describe('without a history provider', () => {
  it.each(['none', 'missing'] as const)('records the first value, then the last one received each night (%s)', async (kind) => {
    provider = kind
    const id = await add()
    for (let i = 0; i < 600; i++) {
      feed(100 + i / H)
      now += 1000
    }
    expect(recorded(id)).toEqual([100])
    await telemetry.readAll()
    expect(recorded(id)).toEqual([100 + 599 / H, 100])
    expect(s.meters.get(id).observedAt).toBe(new Date(now - 1000).toISOString())
  })

  it('keeps the last value of an engine that has been switched off, with its own time', async () => {
    const id = await add()
    feed(100)
    now += 60 * MINUTE
    feed(101)
    const stopped = now
    deliver({ updates: [{ timestamp: new Date(now).toISOString(), values: [{ path: PATH, value: null }] }] })
    await night()
    expect(s.meters.get(id)).toMatchObject({ physicalReading: 101 * H, observedAt: new Date(stopped).toISOString() })
  })

  /** What a restart leaves: nothing but the database. A power cut does not even stop the plugin. */
  const restart = async ({ cleanly = true } = {}) => {
    if (cleanly) telemetry.stop()
    telemetry = new Telemetry(app as never, s)
    telemetry.start()
    now += 2 * MINUTE
    await telemetry.readAll()
  }

  it('keeps the hours run before the server was restarted', async () => {
    const id = await add()
    feed(100)
    now += 6 * 60 * MINUTE
    feed(106)
    const stopped = new Date(now).toISOString()
    now += 60 * MINUTE
    await restart()
    expect(s.meters.get(id)).toMatchObject({ physicalReading: 106 * H, observedAt: stopped })
  })

  it.each([true, false])('keeps up on a boat whose server is off at night (clean shutdown: %s)', async (cleanly) => {
    const id = await add()
    feed(100)
    for (let day = 1; day <= 10; day++) {
      now += DAY - 2 * MINUTE
      await restart({ cleanly })
      const hours = 100 + (day - 1) * 6
      // The engine starts with the total of the day before.
      feed(hours)
      expect(s.meters.get(id).physicalReading).toBe(hours * H)
      now += 6 * 60 * MINUTE
      feed(hours + 6)
      now -= 6 * 60 * MINUTE
    }
    expect(recorded(id).length).toBeLessThanOrEqual(11)
  })

  it('leaves a reading as old as it is when nothing arrives (D21)', async () => {
    const id = await add(PATH, { maxAgeSeconds: 2 * 86_400 })
    feed(100)
    const { observedAt } = s.meters.get(id)
    for (let i = 0; i < 3; i++) await night()
    expect(s.meters.get(id)).toMatchObject({ physicalReading: 100 * H, observedAt, freshness: 'stale' })
    expect(recorded(id)).toEqual([100])
  })

  it('adds nothing for an unchanged number, but counts it as seen (D21)', async () => {
    const id = await add(PATH, { maxAgeSeconds: 2 * 86_400 })
    feed(100)
    const first = new Date(now).toISOString()
    for (let i = 0; i < 5; i++) {
      now += DAY
      feed(100)
      await telemetry.readAll()
    }
    const last = new Date(now).toISOString()
    expect(s.meters.get(id)).toMatchObject({ observedAt: last, freshness: 'current' })
    expect(s.meters.observations(id)).toMatchObject([{ observedAt: first, confirmedAt: last }])
  })
})

describe('with a history provider', () => {
  beforeEach(() => {
    provider = 'installed'
  })

  it('takes the last recorded value, although Signal K no longer has it', async () => {
    const at = now - 5 * 60 * MINUTE + 17_000
    history.add(PATH, at - 90_000, 499 * H)
    history.add(PATH, at, 500 * H)
    const id = await add()
    expect(s.meters.get(id)).toMatchObject({ physicalReading: 500 * H, observedAt: new Date(at).toISOString() })
  })

  it('goes before the live value', async () => {
    history.add(PATH, now - 2 * MINUTE, 500 * H)
    const id = await add()
    history.add(PATH, now + DAY - 2 * MINUTE, 501 * H)
    now += DAY
    feed(502)
    await telemetry.readAll()
    expect(recorded(id)).toEqual([501, 500])
  })

  it('gives way to the live value if the path is not being recorded', async () => {
    history.add(PATH, now - 30 * DAY, 400 * H)
    const id = await add()
    expect(recorded(id)).toEqual([400])
    feed(500)
    await telemetry.readAll()
    expect(recorded(id)).toEqual([500, 400])
  })

  it('uses a slightly newer live value once the history has nothing more', async () => {
    history.add(PATH, now - 9 * MINUTE, 105 * H)
    const id = await add()
    feed(105.15)
    await night()
    expect(recorded(id)).toEqual([105.15, 105])
  })

  it('finds an engine that has been idle for months, and keeps its real time', async () => {
    const at = now - 400 * DAY + 5_000
    history.add(PATH, at, 700 * H)
    const id = await add()
    expect(s.meters.get(id)).toMatchObject({ physicalReading: 700 * H, observedAt: new Date(at).toISOString() })
    await night()
    expect(recorded(id)).toEqual([700])
    expect(s.meters.get(id).observedAt).toBe(new Date(at).toISOString())
  })

  it('takes no average for a reading', async () => {
    for (let i = 0; i < 600; i++) history.add(PATH, now - DAY / 2 + i * 1000, 100 * H + i)
    const id = await add()
    expect(s.meters.get(id).physicalReading).toBe(100 * H + 599)
  })

  it('looks no further back than the newest sample it knows', async () => {
    history.add(PATH, now - MINUTE, 500 * H)
    await add()
    history.queries = []
    await night()
    expect(Math.min(...history.queries.map((q) => q.from))).toBeGreaterThanOrEqual(now - DAY - MINUTE)
  })

  it('falls back for a meter whose history fails, reads the others, and says so without the details', async () => {
    const other = 'electrical.generators.0.runTime'
    const [port, generator] = [await add(), await add(other)]
    feed(100)
    feed(200, other)
    await night()
    history.add(other, now, 201 * H)
    history.fail = (path) => {
      if (path === PATH) throw new Error('http://ann:secret@influx refused')
    }
    feed(101)
    now += MINUTE
    feed(102)
    await telemetry.readAll()
    expect([recorded(port)[0], recorded(generator)[0]]).toEqual([102, 201])
    expect(problems.splice(0)).toEqual([expect.stringMatching(/could not be read for propulsion\.port\.runTime/)])
  })

  it('tries again, and says so once, when the provider itself cannot be had in time', async () => {
    const id = await add()
    telemetry.stop()
    let asked = 0
    const slow = Object.defineProperty(Object.create(app as object), 'getHistoryApi', { value: () => (asked++, new Promise(() => {})) })
    telemetry = new Telemetry(slow as never, s, { meter: 20, pass: 1000, short: 20 })
    telemetry.start()
    await telemetry.readAll()
    expect([asked, recorded(id)]).toEqual([2, []])
    expect(problems.splice(0)).toEqual([expect.stringMatching(/could not be read for propulsion\.port\.runTime/)])
  })

  it('does not wait for one that never answers', async () => {
    telemetry.stop()
    telemetry = new Telemetry(app as never, s, { meter: 20, pass: 30, short: 20 })
    telemetry.start()
    // Far more than the night has time for. A timer can end a little early, which leaves a moment for another one or two.
    const paths = [PATH, ...Array.from({ length: 11 }, (_, i) => `tank${i}.runTime`)]
    history.fail = () => new Promise<never>(() => {})
    const ids = []
    for (const path of paths) ids.push(await add(path))
    await telemetry.readAll()
    problems.length = 0
    now += DAY
    for (const path of paths) feed(100, path)
    now += DAY
    for (const path of paths) feed(101, path)
    const asked = history.queries.length
    await telemetry.readAll()
    expect(ids.map((id) => recorded(id)[0])).toEqual(paths.map(() => 101))
    // The night as a whole has a limit too, after which no more history is asked for.
    expect(history.queries.length - asked).toBeLessThan(paths.length)
    expect(problems.splice(0).length).toBeGreaterThan(0)
  })

  it('writes nothing once the plugin has stopped', async () => {
    const id = await add()
    feed(100)
    let answer = () => {}
    history.fail = () => new Promise<void>((done) => (answer = done))
    history.add(PATH, now + DAY, 101 * H)
    now += DAY
    const reading = telemetry.readAll()
    await settled()
    telemetry.stop()
    answer()
    await reading
    expect(recorded(id)).toEqual([100])
  })

  it('drops the answer for a meter that was removed or given another path meanwhile', async () => {
    const [gone, moved] = [await add(), await add('b.runTime')]
    now += DAY
    history.add(PATH, now, 100 * H)
    history.add('b.runTime', now, 200 * H)
    history.fail = (path) => {
      if (path === PATH && s.core.exists('shipkeeperMeters', gone)) s.meters.remove(gone, 1)
      if (path === 'b.runTime' && s.meters.get(moved).path === path) s.meters.put(moved, { revision: 1, path: 'c.runTime' })
    }
    await telemetry.readAll()
    expect(s.meters.list().map((m) => [m.path, m.physicalReading])).toEqual([['c.runTime', null]])
  })

  it('does not bring a discarded reading back the next night (D20)', async () => {
    history.add(PATH, now - 3 * MINUTE, 500 * H)
    const id = await add()
    history.add(PATH, now + 1500, 5 * H)
    await night()
    expect(s.meters.get(id).reviewPending).toBe(true)
    s.meters.dismissReadings(id, s.meters.get(id).revision)
    await night()
    expect(s.meters.get(id)).toMatchObject({ reviewPending: false, physicalReading: 500 * H })
  })
})

it('holds a lower reading, and keeps only the first and the newest (D20)', async () => {
  const id = await add()
  feed(100)
  for (let i = 0; i < 6; i++) {
    now += DAY
    feed(5 + i)
    await telemetry.readAll()
  }
  expect(s.meters.get(id)).toMatchObject({ physicalReading: 100 * H, reviewPending: true })
  expect(recorded(id)).toEqual([10, 5, 100])
  now += DAY
  feed(10)
  await telemetry.readAll()
  expect(recorded(id)).toEqual([10, 5, 100])
})

it('reads a meter at once when it is given another path', async () => {
  const id = await add()
  feed(100)
  await add('b.runTime')
  now += MINUTE
  feed(120, 'b.runTime')
  s.meters.put(id, { revision: 1, path: 'b.runTime' })
  await settled()
  expect(recorded(id)).toEqual([120, 100])
})

it('ignores a path that reports another unit (D18)', async () => {
  units = 'm'
  provider = 'installed'
  history.add(PATH, now, 100)
  units = undefined
  const id = s.core.newId()
  s.put('shipkeeperMeters', id, { componentId: unitFor(db), displayName: 'Port', quantity: { kind: 'runtime' }, sourceMode: 'signalk', path: PATH })
  units = 'm'
  await settled()
  feed(100)
  await telemetry.readAll()
  expect(s.meters.get(id).physicalReading).toBeNull()
})

it('ignores values that are not readings', async () => {
  const id = await add()
  for (const value of [null, 'x', NaN, -1, { a: 1 }]) deliver({ updates: [{ values: [{ path: PATH, value }] }] })
  await telemetry.readAll()
  expect(recorded(id)).toEqual([])
})

it('logs once when a feed cannot be used with the offset, and works again after it is corrected', async () => {
  const id = await add()
  const adjust = (hours: number) =>
    s.meters.adjustOffset({ principal: 'ann' }, id, { expectedRevision: s.meters.get(id).revision, offset: hours * H, reason: 'Test' })
  adjust(-500)
  const observe = vi.spyOn(s.meters, 'observeSignalK')
  for (let i = 0; i < 300; i++) {
    feed(100 + i / H)
    now += 1000
  }
  expect(observe).toHaveBeenCalledTimes(1)
  expect(problems.splice(0)).toEqual([expect.stringContaining('Correct the offset first')])
  adjust(0)
  now += MINUTE
  feed(101)
  expect(recorded(id)).toEqual([101])
})

describe('the reading to suggest now (D88)', () => {
  const caller = { principal: 'owner', source: 'webapp' } as never
  const suggest = (id: string) => s.currentReading(id)
  const at = (ms: number) => new Date(ms).toISOString()
  /** A one-off task that asks for the reading of this meter, completed with a suggestion. */
  const complete = (meterId: string, observationId: string | null) => {
    const id = s.core.newId()
    s.put('shipkeeperTasks', id, { title: 'Look it over', target: { kind: 'vessel' }, readingMeterId: meterId })
    return s.tasks.complete(caller, id, 1, { serviceDate: at(now).slice(0, 10), dateQuality: 'actual', observationId } as never)
  }
  const reading = (result: ReturnType<typeof complete>) => (s.get('shipkeeperTasks', result.task.id!) as any).completion.reading
  const known = async (extra: object = {}) => {
    provider = 'installed'
    history.add(PATH, now - DAY, 100 * H)
    return add(PATH, extra)
  }

  it('is the last value in the history, with its own time, and stores nothing', async () => {
    const id = await known()
    history.add(PATH, now - MINUTE, 108 * H)
    feed(109)
    expect(await suggest(id)).toMatchObject({ source: 'history', physicalReading: 108 * H, cumulativeReading: 108 * H, observedAt: at(now - MINUTE), needsReview: false })
    expect(recorded(id)).toEqual([100])
  })

  it.each(['none', 'missing', 'failing'])('is the live value when the history is %s', async (state) => {
    const id = await known()
    if (state === 'failing') history.fail = () => { throw new Error('http://ann:secret@influx refused') }
    else provider = state as never
    feed(109)
    expect(await suggest(id)).toMatchObject({ source: 'live', physicalReading: 109 * H, observedAt: at(now) })
  })

  it('falls back to the latest stored reading when neither answers, without waiting long', async () => {
    const id = await known()
    telemetry.stop()
    telemetry = new Telemetry(app as never, s, { meter: 20, pass: 30, short: 20 })
    telemetry.start()
    history.fail = () => new Promise<never>(() => {})
    expect(await suggest(id)).toMatchObject({ source: 'stored', physicalReading: 100 * H, observedAt: at(now - DAY), observationId: s.meters.get(id).currentObservationId })
  })

  it('counts an old reading as current while the history has nothing newer', async () => {
    const id = await known({ maxAgeSeconds: 3600 })
    now += 40 * DAY
    expect(s.meters.get(id).freshness).toBe('stale')
    expect(await suggest(id)).toMatchObject({ source: 'history', physicalReading: 100 * H, observationId: s.meters.get(id).currentObservationId })
  })

  it('goes into the meter with the service, under the ID it was suggested with', async () => {
    const id = await known()
    feed(108.25)
    now += 11 * MINUTE
    const { observationId } = await suggest(id)
    const result = complete(id, observationId)
    expect(result.observation).toMatchObject({ observationId, status: 'accepted', current: true })
    expect(reading(result)).toMatchObject({ physicalReading: 108.25 * H, cumulativeReading: 108.25 * H, quality: 'actual', observationId })
    expect(s.meters.observations(id)[0]).toMatchObject({ id: observationId, source: 'signalk', observedAt: at(now - 11 * MINUTE) })
    // The same reading serves another task, and the next night adds nothing.
    expect(reading(complete(id, observationId)).observationId).toBe(observationId)
    await telemetry.readAll()
    expect(recorded(id)).toEqual([108.25, 100])
  })

  it('stays the number that was shown when the counter moves on meanwhile', async () => {
    const id = await known()
    feed(108)
    const { observationId } = await suggest(id)
    now += 30 * MINUTE
    feed(108.5)
    await telemetry.readAll()
    const result = complete(id, observationId)
    expect(reading(result)).toMatchObject({ physicalReading: 108 * H, cumulativeReading: 108 * H })
    expect(result.observation).toMatchObject({ current: false })
    expect(s.meters.get(id).physicalReading).toBe(108.5 * H)
  })

  it('refers to the reading that the night recorded from the same sample', async () => {
    const id = await known()
    feed(108)
    const { observationId } = await suggest(id)
    await telemetry.readAll()
    expect(reading(complete(id, observationId)).observationId).toBe(s.meters.get(id).currentObservationId)
    expect(recorded(id)).toEqual([108, 100])
  })

  it('adds no reading for a number that has not changed, but notes when it was seen', async () => {
    const id = await known()
    feed(100)
    const { observationId, observedAt } = await suggest(id)
    expect(observedAt).toBe(at(now))
    const current = s.meters.get(id).currentObservationId
    expect(reading(complete(id, observationId)).observationId).toBe(current)
    expect(s.meters.get(id)).toMatchObject({ currentObservationId: current, observedAt })
    expect(recorded(id)).toEqual([100])
  })

  it('applies the offset, and points out a number that needs review', async () => {
    const id = await known()
    s.meters.adjustOffset(caller, id, { expectedRevision: 1, offset: 50 * H, reason: 'Hours on the old counter' })
    feed(108)
    expect(await suggest(id)).toMatchObject({ physicalReading: 108 * H, cumulativeReading: 158 * H })
    now += MINUTE
    feed(3)
    provider = 'missing'
    expect(await suggest(id)).toMatchObject({ source: 'live', physicalReading: 3 * H, cumulativeReading: null, observationId: null, needsReview: true })
    expect(recorded(id)).toEqual([100])
  })

  it('refuses a suggestion that no longer holds, and records nothing', async () => {
    const id = await known({ sourceMode: 'signalkWithFallback' })
    feed(108)
    const { observationId } = await suggest(id)
    s.meters.observeManually(caller, id, { physicalReading: 120 * H, observedAt: at(now - 1000) })
    expect(() => complete(id, observationId)).toThrow(/Read the meter again/)
    expect(recorded(id)).toEqual([120, 100])
    s.put('shipkeeperMeters', id, { ...(s.get('shipkeeperMeters', id) as object), path: 'propulsion.other.runTime' })
    expect(() => complete(id, observationId)).toThrow(/path of this meter has changed/)
    // Forgotten, as after a restart.
    expect(() => complete(id, s.core.newId())).toThrow(/not available any more/)
    await settled()
  })

  it('suggests nothing while a lower number typed by hand waits for review', async () => {
    const id = await known({ sourceMode: 'signalkWithFallback' })
    feed(108)
    const { observationId } = await suggest(id)
    now += MINUTE
    s.meters.observeManually(caller, id, { physicalReading: 4 * H, observedAt: at(now) })
    expect(await suggest(id)).toMatchObject({ needsReview: true, source: 'live', observationId: null })
    provider = 'missing'
    expect(() => complete(id, observationId)).toThrow(/waits for review/)
    expect(s.meters.get(id).physicalReading).toBe(100 * H)
  })

  it('refuses it once a newer reading is lower, and takes the newer one of the same number', async () => {
    const id = await known({ sourceMode: 'signalkWithFallback' })
    feed(108)
    const { observationId } = await suggest(id)
    now += 5 * MINUTE
    s.meters.observeManually(caller, id, { physicalReading: 105 * H, observedAt: at(now) })
    expect(() => complete(id, observationId)).toThrow(/Read the meter again/)
    expect(recorded(id)).toEqual([105, 100])

    const other = await add('propulsion.other.runTime')
    feed(50, 'propulsion.other.runTime')
    const early = await suggest(other)
    now += 5 * MINUTE
    feed(50, 'propulsion.other.runTime')
    await telemetry.readAll()
    expect(reading(complete(other, early.observationId)).observationId).toBe(s.meters.get(other).currentObservationId)
    expect(recorded(other)).toEqual([50])
  })

  it('is judged by the current reading, whatever else was entered for an earlier day', async () => {
    const id = await known({ sourceMode: 'signalkWithFallback' })
    now += 4 * DAY
    feed(100)
    await telemetry.readAll()
    s.meters.observeManually(caller, id, { physicalReading: 130 * H, observedAt: at(now - 2 * DAY) })
    now += MINUTE
    feed(101)
    const { observationId, needsReview } = await suggest(id)
    expect(needsReview).toBe(false)
    expect(reading(complete(id, observationId)).physicalReading).toBe(101 * H)
    expect(s.meters.get(id).physicalReading).toBe(101 * H)
    // Also when the night has confirmed the same number since.
    now += DAY
    feed(101)
    const again = await suggest(id)
    await telemetry.readAll()
    s.meters.observeManually(caller, id, { physicalReading: 140 * H, observedAt: at(now - 60 * MINUTE) })
    now += DAY
    feed(101)
    await telemetry.readAll()
    now -= DAY
    expect(reading(complete(id, again.observationId)).physicalReading).toBe(101 * H)
  })

  it('has the total that was shown, also when the offset changed after the sample', async () => {
    const id = await known({ sourceMode: 'signalkWithFallback' })
    feed(108)
    now += MINUTE
    s.meters.adjustOffset(caller, id, { expectedRevision: s.meters.get(id).revision, offset: 50 * H, reason: 'Hours on the old counter' })
    const { observationId, cumulativeReading } = await suggest(id)
    expect(cumulativeReading).toBe(158 * H)
    now += MINUTE
    s.meters.observeManually(caller, id, { physicalReading: 109 * H, observedAt: at(now) })
    expect(reading(complete(id, observationId))).toMatchObject({ physicalReading: 108 * H, cumulativeReading: 158 * H })
  })

  it('is for a day on which the counter showed it', async () => {
    const id = await known()
    feed(108)
    const { observationId } = await suggest(id)
    for (const [serviceDate, dateQuality] of [[at(now - 30 * DAY).slice(0, 10), 'actual'], [at(now).slice(0, 10), 'estimated'], [null, 'unknown']]) {
      expect(() => s.tasks.backfill(caller, { title: 'Belt', target: { kind: 'vessel' }, completion: { serviceDate, dateQuality, observationId } } as never)).toThrow(/did not show this reading on the service date/)
    }
    expect(recorded(id)).toEqual([100])
  })

  it.each(['stored', 'new'])('counts as read today for equipment that has not run for days, with a %s reading (D86)', async (kind) => {
    const id = await known()
    if (kind === 'new') history.add(PATH, now, 108 * H)
    now += 3 * DAY
    const { observationId, source } = await suggest(id)
    expect(source).toBe('history')
    expect(reading(complete(id, observationId)).physicalReading).toBe((kind === 'new' ? 108 : 100) * H)
    // Nobody looked today, so without an answer from Signal K it is refused.
    now += 3 * DAY
    provider = 'none'
    expect(await suggest(id)).toMatchObject({ source: 'stored' })
    expect(() => complete(id, s.meters.get(id).currentObservationId)).toThrow(/did not show that reading on the service date/)
  })

  it('leaves a meter that is read by hand as it is, and ignores a path in another unit', async () => {
    const manual = s.core.newId()
    s.put('shipkeeperMeters', manual, { componentId: unitFor(db), displayName: 'Pump', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    expect(await suggest(manual)).toMatchObject({ source: null, physicalReading: null, observationId: null })
    const id = await known()
    units = 'm'
    feed(500)
    expect(await suggest(id)).toMatchObject({ source: 'stored', physicalReading: 100 * H })
    await expect(suggest(s.core.newId())).rejects.toThrow(/No meter/)
  })

  it('gives the second reading of a service too', async () => {
    const counted = s.core.newId()
    s.put('shipkeeperMeters', counted, { componentId: unitFor(db), displayName: 'Main engine', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    s.meters.observeManually(caller, counted, { physicalReading: 900 * H, observedAt: at(now - DAY) })
    const id = await known()
    feed(108)
    const definition = s.core.newId()
    s.put('shipkeeperDefinitions', definition, {
      target: { kind: 'component', id: s.meters.get(counted).componentId }, meterId: counted, readingMeterId: id,
      ownProcedure: { title: 'Oil change', usage: { quantity: { kind: 'runtime' }, interval: 100 * H } }
    })
    s.schedules.setBaseline(definition, 1, { choice: 'baseline', cumulativeReading: 800 * H, usageQuality: 'actual' } as never)
    const { task } = s.tasks.createNext(definition) as any
    const { observationId } = await suggest(id)
    const result = s.tasks.complete(caller, task.id, 1, {
      serviceDate: at(now).slice(0, 10), dateQuality: 'actual', observationId: s.meters.get(counted).currentObservationId, secondReading: { observationId }
    })
    expect(result.secondObservation).toMatchObject({ observationId, status: 'accepted', current: true })
    expect((s.get('shipkeeperTasks', task.id) as any).completion.secondReading).toMatchObject({ id: observationId, physicalReading: 108 * H })
  })
})
