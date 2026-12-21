import { afterEach, beforeEach, expect, it } from 'vitest'
import { Telemetry } from '../../src/api/telemetry.js'
import { Services } from '../../src/service/services.js'
import { Database } from '../../src/storage/database.js'
import { unitFor } from './harness.js'

const H = 3600
const PATH = 'propulsion.port.runTime'
let db: Database
let s: Services
let telemetry: Telemetry
let now: number
let units: string | undefined
let subscription: { subscribe: Array<{ path: string; period: number; policy: string }> } | undefined
let deliver: (delta: unknown) => void
let meter: string
let stored: number
let problems: string[]

beforeEach(() => {
  now = Date.parse('2027-01-15T12:00:00Z')
  units = 's'
  problems = []
  subscription = undefined
  db = new Database(':memory:')
  s = new Services(db, { clock: { now: () => new Date(now), timeZone: () => 'UTC' } })
  const app = {
    error: (m: string) => problems.push(m),
    getMetadata: () => (units ? { units } : undefined),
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
  meter = s.core.newId()
  s.put('shipkeeperMeters', meter, { componentId: unitFor(db), displayName: 'Port', quantity: { kind: 'runtime' }, sourceMode: 'signalk', path: PATH })
  stored = 0
  s.core.onChanges((c) => (stored += c.filter((x) => x.id === meter).length))
})
afterEach(() => {
  telemetry.stop()
  expect(problems).toEqual([])
  db.close()
})
const feed = (hours: number, path = PATH) =>
  deliver({ updates: [{ timestamp: new Date(now).toISOString(), values: [{ path, value: hours * H }] }] })

it('subscribes at a fixed rate when a connected meter appears, and stops cleanly', () => {
  expect(subscription!.subscribe).toEqual([{ path: PATH, period: 1000, policy: 'fixed' }])
  telemetry.stop()
  expect(subscription).toBeUndefined()
})

it('stores one sample a minute from a counter that changes every second', () => {
  for (let i = 0; i < 600; i++) {
    feed(100 + i / H)
    now += 1000
  }
  expect(stored).toBe(10)
})

it('stores no more than that while a lower reading waits for review (D20)', () => {
  feed(100)
  now += 5 * 60_000
  for (let i = 0; i < 600; i++) {
    feed(5 + i / H)
    now += 1000
  }
  expect(s.meters.get(meter)).toMatchObject({ physicalReading: 100 * H, reviewPending: true })
  expect(stored).toBeLessThanOrEqual(11)
  expect(s.meters.observations(meter).length).toBeLessThanOrEqual(3)
})

it('reports a decrease at once, even within the same minute', () => {
  feed(100)
  now += 1000
  feed(5)
  expect(s.meters.get(meter).reviewPending).toBe(true)
})

it('ignores a path that reports another unit (D18)', () => {
  units = 'm'
  feed(100)
  expect(s.meters.get(meter).physicalReading).toBeNull()
})

it('ignores values that are not readings', () => {
  for (const value of [null, 'x', NaN, -1, { a: 1 }]) deliver({ updates: [{ values: [{ path: PATH, value }] }] })
  expect(stored).toBe(0)
})

it('logs once when a feed cannot be used with the offset, and works again after it is corrected', () => {
  const adjust = (hours: number) =>
    s.meters.adjustOffset({ principal: 'ann' }, meter, { expectedRevision: s.meters.get(meter).revision, offset: hours * H, reason: 'Test' })
  adjust(-500)
  for (let i = 0; i < 300; i++) {
    feed(100 + i / H)
    now += 1000
  }
  expect(problems.splice(0)).toEqual([expect.stringContaining('Correct the offset first')])
  adjust(0)
  now += 60_000
  feed(101)
  expect(s.meters.get(meter).physicalReading).toBe(101 * H)
})
