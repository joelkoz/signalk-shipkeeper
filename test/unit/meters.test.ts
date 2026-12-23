import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Core } from '../../src/service/core.js'
import { Meters } from '../../src/service/meters.js'
import { Database } from '../../src/storage/database.js'
import { unitFor } from './harness.js'

const H = 3600
const ann = { principal: 'ann' }
let db: Database
let core: Core
let meters: Meters
let now: string
let changed: string[]
const at = (time: string) => (now = time)
const refusal = (code: string) => expect.objectContaining({ code })

beforeEach(() => {
  at('2027-03-01T12:00:00Z')
  db = new Database(':memory:')
  core = new Core(db, { now: () => new Date(now), timeZone: () => 'America/New_York' })
  changed = []
  meters = new Meters(core, { changed: (id, cause) => changed.push(`${id}:${cause}`) })
  const runtime = { kind: 'runtime' as const }
  meters.put('hand', { componentId: unitFor(db), displayName: 'Port hours', quantity: runtime, sourceMode: 'manual' })
  meters.put('feed', { componentId: unitFor(db), displayName: 'Generator hours', quantity: runtime, sourceMode: 'signalk', path: 'electrical.generators.0.runTime' })
  meters.put('both', { componentId: unitFor(db), displayName: 'Starboard hours', quantity: runtime, sourceMode: 'signalkWithFallback', path: 'propulsion.starboard.runTime' })
})
afterEach(() => db.close())

const read = (id: string, hours: number, observedAt = now) =>
  meters.observeManually(ann, id, { physicalReading: hours * H, observedAt })
const hours = (id: string) => {
  const m = meters.get(id)
  return [m.physicalReading, m.currentOffset, m.cumulativeReading].map((v) => (v === null ? null : v / H))
}
const replaceAt2450 = () => {
  read('hand', 2450)
  at('2027-03-02T12:00:00Z')
  return meters.confirmReset(ann, 'hand', {
    expectedRevision: 1,
    kind: 'replacement',
    effectiveAt: now,
    reason: 'New gauge',
    finalCumulative: 2450 * H,
    initialPhysical: 0
  })
}

describe('source modes (D19)', () => {
  it('tells a reading that came from Signal K by itself from one that somebody used (D70, D88)', () => {
    const sample = (hours: number) => ({ source: 'live' as const, value: hours * H, at: Date.parse(now) })
    meters.observeSignalK('feed', 900 * H, now)
    at('2027-03-01T13:00:00Z')
    const { observationId } = meters.currentReading('feed', sample(901))
    core.write(() => void meters.storeSuggested(observationId!, '2027-03-01', 'observationId'))
    expect(hours('feed')).toEqual([901, 0, 901])
    expect(changed).toEqual(['feed:feed', 'feed:reading'])
  })

  it('refuses manual readings on a read-only feed, even when it is stale', () => {
    const m = meters.get('feed')
    meters.put('feed', { revision: m.revision, maxAgeSeconds: 60 })
    meters.observeSignalK('feed', 900 * H, now)
    at('2027-03-03T12:00:00Z')
    expect(meters.get('feed').freshness).toBe('stale')
    expect(() => read('feed', 910)).toThrow(refusal('readOnlyMeter'))
    expect(hours('feed')).toEqual([900, 0, 900])
  })

  it('ignores a sensor sample taken before a manual reading, and keeps the path', () => {
    read('both', 500, '2027-03-01T11:00:00Z')
    expect(meters.observeSignalK('both', 480 * H, '2027-03-01T10:00:00Z')).toBeNull()
    expect(hours('both')).toEqual([500, 0, 500])
    expect(meters.get('both').path).toBe('propulsion.starboard.runTime')
  })

  it('stores an earlier manual reading without making it current', () => {
    read('hand', 500)
    expect(read('hand', 450, '2027-01-01T00:00:00Z')).toMatchObject({ status: 'accepted', current: false })
    expect(hours('hand')).toEqual([500, 0, 500])
  })

  it('adjusts an offset without changing the reading, its time or other meters', () => {
    meters.observeSignalK('feed', 920 * H, now)
    read('hand', 10)
    const before = meters.get('feed')
    at('2027-03-01T13:00:00Z')
    meters.adjustOffset(ann, 'feed', { expectedRevision: 1, offset: 100 * H, reason: 'Counter replaced before install' })
    expect(hours('feed')).toEqual([920, 100, 1020])
    expect(meters.get('feed').observedAt).toBe(before.observedAt)
    expect(hours('hand')).toEqual([10, 0, 10])
    at('2027-03-01T14:00:00Z')
    meters.observeSignalK('feed', 921 * H, now)
    expect(hours('feed')).toEqual([921, 100, 1021])
  })
})

describe('resets and replacements (D20)', () => {
  it('holds a decrease and what follows it, changing nothing until reviewed', () => {
    read('hand', 2450)
    at('2027-03-02T12:00:00Z')
    expect(read('hand', 5)).toMatchObject({ status: 'held', current: false })
    at('2027-03-02T13:00:00Z')
    expect(read('hand', 2460).status).toBe('held')
    expect(hours('hand')).toEqual([2450, 0, 2450])
    expect(meters.get('hand').reviewPending).toBe(true)
  })

  it('carries cumulative usage across a replacement, before and after the first new reading', () => {
    replaceAt2450()
    expect(hours('hand')).toEqual([0, 2450, 2450])
    at('2027-03-03T12:00:00Z')
    expect(read('hand', 49).status).toBe('accepted')
    expect(hours('hand')).toEqual([49, 2450, 2499])
  })

  it('computes the offset for a counter that does not start at zero', () => {
    read('hand', 2450)
    at('2027-03-02T12:00:00Z')
    meters.confirmReset(ann, 'hand', {
      expectedRevision: 1, kind: 'replacement', effectiveAt: now, reason: 'New gauge',
      finalCumulative: 2450 * H, initialPhysical: 10 * H
    })
    at('2027-03-03T12:00:00Z')
    read('hand', 60)
    expect(hours('hand')).toEqual([60, 2440, 2500])
  })

  it('accepts readings held after the change and dismisses those from before it', () => {
    read('hand', 2450)
    at('2027-03-02T10:00:00Z')
    read('hand', 1)
    at('2027-03-02T14:00:00Z')
    read('hand', 3)
    at('2027-03-02T15:00:00Z')
    meters.confirmReset(ann, 'hand', {
      expectedRevision: 1, kind: 'reset', effectiveAt: '2027-03-02T12:00:00Z', reason: 'Battery change',
      finalCumulative: 2451 * H, initialPhysical: 2 * H
    })
    expect(hours('hand')).toEqual([3, 2449, 2452])
    expect(meters.get('hand').reviewPending).toBe(false)
    expect(meters.observations('hand').map((o) => o.status)).toEqual(['accepted', 'dismissed', 'accepted'])
  })

  it('refuses a second confirmation planned against the same version', () => {
    replaceAt2450()
    at('2027-03-02T13:00:00Z')
    expect(() =>
      meters.confirmReset(ann, 'hand', {
        expectedRevision: 1, kind: 'replacement', effectiveAt: now, reason: 'New gauge',
        finalCumulative: 2450 * H, initialPhysical: 0
      })
    ).toThrow(refusal('staleRevision'))
    expect(hours('hand')).toEqual([0, 2450, 2450])
  })

  it('refuses a final value below the last accepted one', () => {
    read('hand', 2450)
    at('2027-03-02T12:00:00Z')
    expect(() =>
      meters.confirmReset(ann, 'hand', {
        expectedRevision: 1, kind: 'reset', effectiveAt: now, reason: 'x', finalCumulative: 2400 * H, initialPhysical: 0
      })
    ).toThrow(refusal('invalidInput'))
  })

  it('returns to the accepted value when held readings are dismissed', () => {
    read('hand', 2450)
    at('2027-03-02T12:00:00Z')
    read('hand', 245)
    meters.dismissReadings('hand', 1)
    at('2027-03-02T13:00:00Z')
    expect(read('hand', 2455).status).toBe('accepted')
    expect(hours('hand')).toEqual([2455, 0, 2455])
  })
})

describe('service readings (D66)', () => {
  const service = (value: number, date: string | null, offsetId?: string | null) =>
    meters.serviceReading({ meterId: 'hand', physicalReading: value * H, quality: 'actual', offsetId }, date)

  it('applies the offset of the counter in use on the service date', () => {
    replaceAt2450()
    at('2027-03-09T12:00:00Z')
    expect(service(2400, '2027-02-01').cumulativeReading).toBe(2400 * H)
    expect(service(150, '2027-03-08').cumulativeReading).toBe(2600 * H)
  })

  it('asks which counter when the date cannot settle it', () => {
    replaceAt2450()
    for (const date of ['2027-03-02', null]) {
      expect(() => service(150, date)).toThrow(refusal('ambiguousMeterPeriod'))
      expect(service(150, date, null).cumulativeReading).toBe(150 * H)
      expect(service(150, date, meters.offsets('hand')[0]!.id).cumulativeReading).toBe(2600 * H)
    }
    expect(() => service(150, '2027-02-01', meters.offsets('hand')[0]!.id)).toThrow(refusal('invalidInput'))
  })

  it('snapshots the current reading with a later adjustment applied once', () => {
    const { observationId } = read('hand', 920)
    at('2027-03-01T13:00:00Z')
    meters.adjustOffset(ann, 'hand', { expectedRevision: 1, offset: 100 * H, reason: 'Calibrated' })
    expect(meters.readingFromObservation(observationId, 'hand')).toMatchObject({
      physicalReading: 920 * H, cumulativeReading: 1020 * H, observationId
    })
    expect(() => meters.readingFromObservation(observationId, 'both')).toThrow(refusal('invalidInput'))
  })

  it('keeps an observation from before a replacement on its own counter', () => {
    const { observationId } = read('hand', 2450)
    at('2027-03-02T12:00:00Z')
    meters.confirmReset(ann, 'hand', {
      expectedRevision: 1, kind: 'replacement', effectiveAt: now, reason: 'New gauge',
      finalCumulative: 2450 * H, initialPhysical: 0
    })
    expect(meters.readingFromObservation(observationId, 'hand').cumulativeReading).toBe(2450 * H)
  })
})

describe('configuration', () => {
  it('requires whole counts and standard units, and named custom quantities (D18)', () => {
    const put = (quantity: object) =>
      meters.put('x', { componentId: unitFor(db), displayName: 'X', quantity: quantity as never, sourceMode: 'manual' })
    expect(() => put({ kind: 'runtime', unit: 'h' })).toThrow(refusal('incompatibleUnit'))
    expect(() => put({ kind: 'custom', unit: 'kg' })).toThrow(refusal('invalidInput'))
    put({ kind: 'cycles' })
    expect(() => meters.observeManually(ann, 'x', { physicalReading: 1.5, observedAt: now })).toThrow(refusal('invalidInput'))
  })

  it('keeps what a meter measures once it has readings, but allows renaming (D17)', () => {
    read('hand', 5)
    expect(() => meters.put('hand', { revision: 1, quantity: { kind: 'distance' } })).toThrow(refusal('meterInUse'))
    expect(meters.put('hand', { revision: 1, displayName: 'Port engine' }).revision).toBe(2)
    expect(hours('hand')).toEqual([5, 0, 5])
  })

  it('accepts an unchanged derived field and refuses a changed one', () => {
    read('hand', 5)
    const record = meters.get('hand')
    meters.put('hand', { ...record, displayName: 'Port engine' } as never)
    expect(() => meters.put('hand', { revision: 2, currentOffset: 7 } as never)).toThrow(refusal('managedField'))
  })

  describe('a number that Signal K reports again (D21)', () => {
    const day = (n: number, time = '00:00:00') => `2027-02-${String(n).padStart(2, '0')}T${time}.000Z`

    it('adds no reading, and counts the current one as seen then', () => {
      meters.observeSignalK('feed', 900 * H, day(1))
      expect(meters.observeSignalK('feed', 900 * H, day(2))).toMatchObject({ status: 'accepted', current: true })
      expect(meters.observations('feed')).toMatchObject([{ observedAt: day(1), confirmedAt: day(2) }])
      expect(meters.get('feed').observedAt).toBe(day(2))
      expect(meters.view('feed').observedAt).toBe(day(2))
      expect(meters.observeSignalK('feed', 901 * H, day(1, '12:00:00'))).toBeNull()
      // Schedules are checked again, because an old reading may have become a usable one.
      expect(changed).toEqual(['feed:feed', 'feed:feed'])
    })

    it('does the same for a reading typed in, which stays the person’s own', () => {
      read('both', 500, day(1))
      meters.observeSignalK('both', 500 * H, day(2))
      expect(meters.observations('both')).toMatchObject([{ source: 'manual', recorderId: 'ann', observedAt: day(1), confirmedAt: day(2) }])
    })

    it('answers a repeated entry with the reading it made, although Signal K has confirmed it since', () => {
      const { observationId } = read('both', 500, day(1))
      meters.observeSignalK('both', 500 * H, day(2))
      expect(read('both', 500, day(1)).observationId).toBe(observationId)
    })

    it('keeps an older sample from a new path beside the one that waits, though both show the same number', () => {
      meters.observeSignalK('feed', 900 * H, day(1))
      meters.observeSignalK('feed', 5 * H, day(5))
      meters.put('feed', { revision: 1, path: 'other.runTime' })
      expect(meters.observeSignalK('feed', 5 * H, day(3))).toMatchObject({ status: 'held' })
      expect(meters.observations('feed').map((o) => o.observedAt)).toEqual([day(5), day(3), day(1)])
    })

    it('goes back to the reading that was seen last when a wrong one is taken back', () => {
      meters.observeSignalK('both', 100 * H, day(1))
      meters.observeSignalK('both', 100 * H, day(10))
      read('both', 98, day(5))
      const { observationId } = meters.observeSignalK('both', 900 * H, day(11))!
      meters.dismissReadings('both', 1, 'lastAccepted', observationId)
      expect(meters.get('both')).toMatchObject({ physicalReading: 100 * H, observedAt: day(10) })
    })

    it('refuses a counter change from before the old counter was last seen (D20)', () => {
      meters.observeSignalK('feed', 900 * H, day(1))
      meters.observeSignalK('feed', 900 * H, day(5))
      const reset = (effectiveAt: string) =>
        meters.confirmReset(ann, 'feed', { expectedRevision: 1, kind: 'reset', effectiveAt, reason: 'Test', finalCumulative: 900 * H, initialPhysical: 0 })
      expect(() => reset(day(3))).toThrow(refusal('invalidInput'))
      reset(day(6))
      // The new counter shows the number of the old one by chance. It is still a reading of its own.
      meters.observeSignalK('feed', 900 * H, day(7))
      expect(meters.observations('feed')).toHaveLength(2)
      expect(hours('feed')).toEqual([900, 900, 1800])
    })
  })

  it('removes an unused meter with its readings', () => {
    read('hand', 5)
    meters.remove('hand', 1)
    expect(core.read('shipkeeperMeters', 'hand')).toBeNull()
  })
})

describe('a reading with a negative offset', () => {
  // The counter ran 100 h before the engine did.
  const offsetHand = (id: string) => {
    at('2027-03-01T12:00:00Z')
    read(id, 500)
    at('2027-03-02T12:00:00Z')
    meters.adjustOffset(ann, id, { expectedRevision: 1, offset: -100 * H, reason: 'Ran on the bench' })
    at('2027-03-03T12:00:00Z')
  }

  it('holds a replaced counter for review, from a person or a feed', () => {
    offsetHand('hand')
    expect(read('hand', 5)).toMatchObject({ status: 'held', current: false })
    expect(meters.get('hand')).toMatchObject({ reviewPending: true, physicalReading: 500 * H })
    offsetHand('both')
    expect(meters.observeSignalK('both', 5 * H, now)).toMatchObject({ status: 'held' })
  })

  it('accepts a late reading from before the adjustment', () => {
    offsetHand('hand')
    expect(read('hand', 50, '2027-02-01T12:00:00Z')).toMatchObject({ status: 'accepted', current: false })
    expect(meters.observations('hand').find((o) => o.physicalReading === 50 * H)!.cumulativeReading).toBe(50 * H)
    expect(hours('hand')).toEqual([500, -100, 400])
  })

  it('still refuses one that would become current below zero', () => {
    meters.adjustOffset(ann, 'hand', { expectedRevision: 1, offset: -100 * H, reason: 'Ran on the bench' })
    expect(() => read('hand', 50)).toThrow(refusal('invalidInput'))
    expect(meters.get('hand').physicalReading).toBeNull()
  })
})
