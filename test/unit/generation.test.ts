import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Core } from '../../src/service/core.js'
import { Generation, type GenerationWarning, type ReadOutcome, type Timers } from '../../src/service/generation.js'
import { Meters } from '../../src/service/meters.js'
import { type EvaluationResult, type Outcome, Schedules } from '../../src/service/schedules.js'
import { Database } from '../../src/storage/database.js'
import { unitFor } from './harness.js'

const HOUR_MS = 3_600_000

let db: Database
let core: Core
let now: number
let zone: string
let timers: FakeTimers
let warnings: Array<GenerationWarning | null>
let errors: unknown[]
/** What the stub does for each definition. Anything else is a forecast. */
let outcomes: Map<string, Outcome>
let evaluated: string[]
let generation: Generation

/** Timers on the test clock. Advancing fires each one at exactly its own time. */
class FakeTimers implements Timers {
  pending = new Map<number, { at: number; callback: () => void }>()
  delays: number[] = []
  #next = 1
  set(callback: () => void, ms: number) {
    this.delays.push(ms)
    this.pending.set(this.#next, { at: now + ms, callback })
    return this.#next++
  }
  clear(handle: unknown) {
    this.pending.delete(handle as number)
  }
  fireNext() {
    const [id, timer] = [...this.pending].sort(([, a], [, b]) => a.at - b.at)[0]!
    this.pending.delete(id)
    timer.callback()
  }
  advanceTo(time: string) {
    const end = Date.parse(time)
    for (let fired = 0; ; fired++) {
      if (fired > 5000) throw new Error('Timers keep firing without the clock moving')
      const next = [...this.pending.values()].sort((a, b) => a.at - b.at)[0]
      if (!next || next.at > end) break
      now = Math.max(now, next.at)
      this.fireNext()
    }
    now = end
  }
}

const evaluate = (id: string): EvaluationResult => {
  evaluated.push(id)
  // Written before the failure, so a missing rollback would show.
  const found = db.run('UPDATE definitions SET calendar_lead_days = calendar_lead_days + 1 WHERE id = ?', id)
  if (!found) throw new Error(`No schedule with ID ${id}`)
  const outcome = outcomes.get(id) ?? 'forecast'
  if (outcome === 'failed') throw new Error('UNIQUE constraint failed: tasks.occurrence_id')
  const taskId = ['created', 'reactivated', 'reused'].includes(outcome) ? `task-${id}` : null
  return { definitionId: id, outcome, taskId, due: null, reasons: [] }
}
const stub = { evaluate: vi.fn(evaluate) }

const create = (schedules: Pick<Schedules, 'evaluate'> = stub, read?: () => Promise<ReadOutcome | void>) =>
  new Generation(core, schedules, { timers, onWarning: (w) => warnings.push(w), readMeters: read && (async () => (await read()) ?? 'complete') })

const define = (id: string, meterId: string | null = null) =>
  core.write(() =>
    db.run(
      `INSERT INTO definitions (id, target_kind, own_procedure, initial, skip, meter_id) VALUES (?, 'vessel', '{}', '{}', '{}', ?)`,
      id,
      meterId
    )
  )
const writes = (id: string) => db.get('SELECT calendar_lead_days AS n FROM definitions WHERE id = ?', id)!.n
const enable = () => generation.updateSettings({ expectedRevision: generation.settings().revision, enabled: true })
const disable = () => generation.updateSettings({ expectedRevision: generation.settings().revision, enabled: false })
/** Turns generation on without the run that enabling causes. */
const alreadyEnabled = () => core.write(() => db.run('UPDATE settings SET enabled = 1'))
const fail = (...ids: string[]) => ids.forEach((id) => outcomes.set(id, 'failed'))
const recover = () => outcomes.clear()
/** Like a server restart: nothing survives but the database. */
const restart = () => {
  generation.stop()
  timers.pending.clear()
  generation = create()
  generation.start()
}
const history = () =>
  generation
    .runs({ pageSize: 200 })
    .items.reverse()
    .map((r) => `${r.startedAt.slice(11, 16)} ${r.trigger} ${r.outcome}`)
/**
 * A timer can fire a millisecond before its time, and the clock runs on while
 * the scheduler decides. Here the time comes after so many looks at the clock.
 * The last case must be one that the scheduler never reaches, or some moment
 * would go untested.
 */
const LOOKS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
const ticksAfter = async (looks: number, decide: () => unknown) => {
  let left = looks
  const clock = vi.spyOn(core.clock, 'now').mockImplementation(() => {
    if (left-- === 0) now += 1
    return new Date(now)
  })
  await decide()
  clock.mockRestore()
  if (looks === LOOKS.at(-1)) expect(left).toBeGreaterThanOrEqual(0)
}
const refusal = (code: string) => expect.objectContaining({ code })

beforeEach(() => {
  now = Date.parse('2027-01-01T12:00:00Z')
  zone = 'UTC'
  db = new Database(':memory:')
  errors = []
  db.onCallbackError = (error) => errors.push(error)
  core = new Core(db, { now: () => new Date(now), timeZone: () => zone })
  core.registerReader('shipkeeperDefinitions', (id) => db.get('SELECT * FROM definitions WHERE id = ?', id) ?? null)
  timers = new FakeTimers()
  warnings = []
  outcomes = new Map()
  evaluated = []
  stub.evaluate.mockReset().mockImplementation(evaluate)
  generation = create()
})
afterEach(() => {
  expect(errors).toEqual([])
  db.close()
})

describe('settings', () => {
  it('starts off, with every setting and the server calendar (D36, D68)', () => {
    zone = 'America/New_York'
    now = Date.parse('2027-01-02T00:30:00Z')
    expect(generation.settings()).toEqual({
      revision: 1,
      installationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      enabled: false,
      retentionDays: 30,
      raisePriorityAfterDays: 30,
      serverTimeZone: 'America/New_York',
      vesselDate: '2027-01-01',
      nightlyTime: '00:05',
      mcpEnabled: true
    })
  })

  it('evaluates every definition once when turned on (D22, D36)', async () => {
    define('a')
    define('b')
    outcomes.set('a', 'created')
    const { settings, run } = await enable()
    expect(settings).toMatchObject({ enabled: true, revision: 2 })
    expect(run).toMatchObject({ trigger: 'enable', outcome: 'succeeded', createdCount: 1, forecastCount: 1 })
    expect((await generation.updateSettings({ expectedRevision: 2, enabled: true })).run).toBeNull()
    expect(evaluated).toEqual(['a', 'b'])
  })

  it('stays on when the first run fails, and records the failure (D36, D72)', async () => {
    define('a')
    fail('a')
    const { settings, run } = await enable()
    expect(settings.enabled).toBe(true)
    expect(run).toMatchObject({ outcome: 'failed', failedCount: 1 })
    expect(generation.status()).toMatchObject({ failure: { runId: run!.id }, retry: null })
  })

  it('refuses a stale revision and changes nothing (D44)', async () => {
    await expect(generation.updateSettings({ expectedRevision: 9, enabled: true })).rejects.toThrow(refusal('staleRevision'))
    expect(generation.settings()).toMatchObject({ enabled: false, revision: 1 })
  })

  it('changes the MCP switch without running anything (D47)', async () => {
    define('a')
    const { settings, run } = await generation.updateSettings({ expectedRevision: 1, mcpEnabled: false })
    expect(settings).toMatchObject({ mcpEnabled: false, enabled: false })
    expect(run).toBeNull()
    expect(evaluated).toEqual([])
  })

  it('refuses a retention that is not a positive whole number of days (D71)', async () => {
    for (const retentionDays of [0, -1, 1.5]) {
      await expect(generation.updateSettings({ expectedRevision: 1, retentionDays })).rejects.toThrow(refusal('invalidInput'))
    }
  })
})

describe('startup', () => {
  it('runs one catch-up when on, and nothing when off (D22)', () => {
    define('a')
    generation.start()
    expect(history()).toEqual([])
    alreadyEnabled()
    restart()
    expect(history()).toEqual(['12:00 startup succeeded'])
  })

  it('does not replay nights missed while the server was off (D22, D69)', () => {
    alreadyEnabled()
    generation.start()
    generation.stop()
    now = Date.parse('2027-01-08T09:00:00Z')
    restart()
    timers.advanceTo('2027-01-09T00:10:00Z')
    expect(history()).toEqual(['12:00 startup succeeded', '09:00 startup succeeded', '00:05 nightly succeeded'])
  })

  it('stops every timer, and can start again (D69)', () => {
    alreadyEnabled()
    generation.start()
    generation.stop()
    expect(timers.pending.size).toBe(0)
    generation.start()
    expect(timers.pending.size).toBe(1)
    generation.start()
    expect(timers.pending.size).toBe(1)
  })

  it('marks a run cut off by a crash as failed, and warns until a run succeeds (D71, D72)', () => {
    core.write(() =>
      db.run("INSERT INTO runs (id, trigger_kind, started_at, outcome) VALUES ('old', 'manual', '2027-01-01T11:00:00.000Z', 'running')")
    )
    generation.start()
    expect(generation.run('old')).toMatchObject({
      outcome: 'failed',
      finishedAt: '2027-01-01T12:00:00.000Z',
      error: 'ShipKeeper stopped before this run finished'
    })
    expect(warnings).toMatchObject([{ runId: 'old', vesselWide: true }])
    enable()
    expect(warnings.at(-1)).toBeNull()
  })
})

describe('the nightly run', () => {
  it('runs at 00:05 each day, and not before (D69)', () => {
    alreadyEnabled()
    generation.start()
    timers.advanceTo('2027-01-02T00:04:59Z')
    expect(history()).toEqual(['12:00 startup succeeded'])
    timers.advanceTo('2027-01-04T00:05:00Z')
    expect(history().slice(1)).toEqual(Array(3).fill('00:05 nightly succeeded'))
  })

  it('does not run twice when the server restarts just after 00:05 (D69)', () => {
    alreadyEnabled()
    generation.start()
    timers.advanceTo('2027-01-02T00:05:30Z')
    restart()
    timers.advanceTo('2027-01-02T23:00:00Z')
    expect(history().filter((r) => r.includes('nightly'))).toHaveLength(1)
  })

  it('does not run the same night twice when the clock is set back (D69)', () => {
    alreadyEnabled()
    generation.start()
    timers.advanceTo('2027-01-02T00:05:00Z')
    now = Date.parse('2027-01-01T23:50:00Z')
    restart()
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(history().filter((r) => r.includes('nightly'))).toHaveLength(1)
  })

  it('waits again when a timer fires early (D69)', () => {
    alreadyEnabled()
    generation.start()
    timers.fireNext()
    expect(history()).toEqual(['12:00 startup succeeded'])
    expect(timers.pending.size).toBe(1)
    timers.advanceTo('2027-01-02T00:05:00Z')
    expect(history()).toHaveLength(2)
  })

  it('checks the clock at least hourly, well within what a timer can wait (D69)', () => {
    alreadyEnabled()
    generation.start()
    timers.advanceTo('2027-01-05T00:00:00Z')
    expect(Math.max(...timers.delays)).toBe(HOUR_MS)
    expect(Math.min(...timers.delays)).toBeGreaterThan(0)
  })

  it('runs once after the computer slept through several nights (D22, D69)', () => {
    alreadyEnabled()
    generation.start()
    now = Date.parse('2027-01-05T00:02:00Z')
    timers.fireNext()
    timers.advanceTo('2027-01-05T01:00:00Z')
    expect(history().slice(1)).toEqual(['00:02 nightly succeeded', '00:05 nightly succeeded'])
  })

  it('only prunes while generation is off (D69, D71)', () => {
    define('a')
    enable()
    disable()
    generation.start()
    timers.advanceTo('2027-02-05T00:05:00Z')
    expect(history()).toEqual([])
    expect(evaluated).toEqual(['a'])
  })

  // 00:05 happens twice in Havana in November and never in Havana in March or
  // Cairo in April. New York changes its clocks at 02:00.
  it.each([
    ['America/New_York', '2027-03-12T12:00:00Z', ['2027-03-13T05:05', '2027-03-14T05:05', '2027-03-15T04:05']],
    ['America/New_York', '2027-11-05T12:00:00Z', ['2027-11-06T04:05', '2027-11-07T04:05', '2027-11-08T05:05']],
    ['America/Havana', '2027-03-12T12:00:00Z', ['2027-03-13T05:05', '2027-03-14T05:05', '2027-03-15T04:05']],
    ['America/Havana', '2027-11-05T12:00:00Z', ['2027-11-06T04:05', '2027-11-07T04:05', '2027-11-08T05:05']],
    ['Africa/Cairo', '2027-04-28T12:00:00Z', ['2027-04-28T22:05', '2027-04-29T22:05', '2027-04-30T21:05']],
    ['Africa/Cairo', '2027-10-27T12:00:00Z', ['2027-10-27T21:05', '2027-10-28T22:05', '2027-10-29T22:05']]
  ])('runs once each day across a clock change in %s from %s (D68)', (timeZone, from, expected) => {
    zone = timeZone
    now = Date.parse(from)
    alreadyEnabled()
    generation.start()
    timers.advanceTo(new Date(now + 3 * 86_400_000).toISOString())
    const nights = generation.runs().items.filter((r) => r.trigger === 'nightly')
    expect(nights.map((r) => r.startedAt.slice(0, 16)).reverse()).toEqual(expected)
  })
})

describe('retries', () => {
  beforeEach(() => {
    now = Date.parse('2027-01-01T23:00:00Z')
    define('a')
    alreadyEnabled()
    generation.start()
    fail('a')
  })
  const retries = () => history().filter((r) => r.includes('retry'))

  it('retries three times, 15 minutes apart, and then waits for the next night (D73)', () => {
    timers.advanceTo('2027-01-02T23:59:00Z')
    expect(history().slice(1)).toEqual([
      '00:05 nightly failed',
      '00:20 retry failed',
      '00:35 retry failed',
      '00:50 retry failed'
    ])
    const [third, second, first, nightly] = generation.runs().items
    expect([first, second, third].map((r) => [r!.attempt, r!.originRunId])).toEqual([1, 2, 3].map((n) => [n, nightly!.id]))
    expect(generation.status()).toMatchObject({
      failure: { runId: third!.id, vesselWide: true },
      retry: { attemptsUsed: 3, nextRetryAt: null, nextAttempt: null }
    })
    expect(warnings).not.toContain(null)
    timers.advanceTo('2027-01-03T00:05:00Z')
    expect(history().at(-1)).toBe('00:05 nightly failed')
    expect(generation.status().retry).toMatchObject({ attemptsUsed: 0, nextAttempt: 1 })
  })

  it('counts 15 minutes from when the failure finished (D73)', () => {
    stub.evaluate.mockImplementation((id) => {
      now += 4 * 60_000
      return evaluate(id)
    })
    timers.advanceTo('2027-01-02T00:05:00Z')
    expect(generation.status().retry).toMatchObject({ nextRetryAt: '2027-01-02T00:24:00.000Z', nextAttempt: 1 })
  })

  it('stops after a retry succeeds (D73, D72)', () => {
    timers.advanceTo('2027-01-02T00:05:00Z')
    recover()
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(retries()).toEqual(['00:20 retry succeeded'])
    expect(generation.status()).toMatchObject({ failure: null, retry: null })
    expect(warnings.at(-1)).toBeNull()
  })

  it('stops after a successful Run Now, but not after a failed one (D73, D70)', async () => {
    timers.advanceTo('2027-01-02T00:10:00Z')
    await generation.runNow()
    expect(generation.status().retry).toMatchObject({ attemptsUsed: 0, nextRetryAt: '2027-01-02T00:20:00.000Z' })
    recover()
    await generation.runNow()
    expect(generation.status().retry).toBeNull()
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(retries()).toEqual([])
  })

  it('stops when generation is turned off, and keeps the warning (D73, D72)', () => {
    timers.advanceTo('2027-01-02T00:20:00Z')
    disable()
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(retries()).toEqual(['00:20 retry failed'])
    expect(generation.status()).toMatchObject({ failure: { vesselWide: true }, retry: null })
    expect(warnings).not.toContain(null)
  })

  it('never starts after a failed manual, startup, meter or preview evaluation (D73)', async () => {
    await generation.runNow()
    generation.evaluateDefinitions(['a'], 'meter')
    generation.preview()
    restart()
    expect(generation.status().retry).toBeNull()
  })

  it.each([
    ['nightly run', '00:06'],
    ['first retry', '00:21'],
    ['second retry', '00:36'],
    ['third retry', '00:51']
  ])('keeps only the remaining retries when restarted after the %s and startup fails (D73, D22)', (_after, time) => {
    timers.advanceTo(`2027-01-02T${time}:00Z`)
    restart()
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(retries()).toEqual(['00:20 retry failed', '00:35 retry failed', '00:50 retry failed'])
    expect(generation.status().retry).toMatchObject({ attemptsUsed: 3, nextRetryAt: null })
  })

  it('cancels the remaining retries when startup succeeds after a restart (D73, D22)', () => {
    timers.advanceTo('2027-01-02T00:21:00Z')
    recover()
    restart()
    expect(generation.status()).toMatchObject({ retry: null, failure: null })
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(retries()).toEqual(['00:20 retry failed'])
  })

  it('cancels the remaining retries when turned off after a restart (D73)', () => {
    timers.advanceTo('2027-01-02T00:21:00Z')
    restart()
    disable()
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(retries()).toEqual(['00:20 retry failed'])
  })

  it('spaces out retries that came due while the server was off (D73)', () => {
    timers.advanceTo('2027-01-02T00:21:00Z')
    generation.stop()
    now = Date.parse('2027-01-02T09:00:00Z')
    restart()
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(retries()).toEqual(['00:20 retry failed', '09:15 retry failed', '09:30 retry failed'])
  })

  it.each([
    ['nightly run', '00:05', 3],
    ['first retry', '00:20', 2],
    ['third retry', '00:50', 0]
  ])('spends no extra attempt when the server crashes during the %s (D73)', (_during, time, remaining) => {
    timers.advanceTo(new Date(Date.parse(`2027-01-02T${time}:00Z`) - 1000).toISOString())
    const finish = vi.spyOn(db, 'transaction')
    stub.evaluate.mockImplementationOnce(() => {
      // From here nothing more reaches the database, as if the process had died.
      finish.mockImplementation(() => {
        throw new Error('crashed')
      })
      throw new Error('crashed')
    })
    timers.advanceTo(`2027-01-02T${time}:00Z`)
    expect(errors.splice(0)).toHaveLength(1)
    finish.mockRestore()
    const before = retries().length
    restart()
    expect(generation.runs().items.some((r) => r.outcome === 'running')).toBe(false)
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(retries().length - before).toBe(remaining)
  })
})

describe('raising priorities (D125)', () => {
  /** With how many days the schedules were evaluated since the last look, for each kind of run. */
  const given = () => stub.evaluate.mock.calls.splice(0).map(([, , days]: unknown[]) => days ?? null)

  it('happens in every run over the whole vessel, and in no other', async () => {
    core.write(() =>
      db.run("INSERT INTO meters (id, display_name, component_id, quantity_kind, unit, source_mode) VALUES ('m', 'Hours', ?, 'runtime', 's', 'manual')", unitFor(db))
    )
    define('a', 'm')
    await generation.runNow()
    expect(given()).toEqual([30])
    generation.preview()
    expect(given()).toEqual([30])
    await enable()
    expect(given()).toEqual([30])
    generation.meterChanged('m')
    generation.evaluateDefinitions(['a'], 'change')
    expect(given()).toEqual([null, null])
    restart()
    expect(given()).toEqual([30])
    fail('a')
    timers.advanceTo('2027-01-02T00:05:00Z')
    expect(given()).toEqual([30])
    recover()
    timers.advanceTo('2027-01-02T00:20:00Z')
    expect(given()).toEqual([30])
    expect(history().slice(-2)).toEqual(['00:05 nightly failed', '00:20 retry succeeded'])
    await generation.updateSettings({ expectedRevision: generation.settings().revision, raisePriorityAfterDays: null })
    expect(given()).toEqual([])
    timers.advanceTo('2027-01-03T00:05:00Z')
    expect(given()).toEqual([null])
  })
})

describe('preview (D70)', () => {
  it('evaluates as if turned on, keeps nothing and invents no task ID', () => {
    for (const id of ['a', 'b', 'c', 'd']) define(id)
    outcomes = new Map([['a', 'created'], ['b', 'reused'], ['d', 'failed']])
    const preview = generation.preview()
    expect(preview).toMatchObject({
      evaluatedAt: '2027-01-01T12:00:00.000Z',
      createdCount: 1,
      reusedCount: 1,
      forecastCount: 1,
      failedCount: 1
    })
    expect(preview.details.map((d) => d.taskId)).toEqual([null, 'task-b', null, null])
    expect(['a', 'b', 'c', 'd'].map(writes)).toEqual([0, 0, 0, 0])
  })

  it('changes no history, warning, retry or last success, whether it passes or fails (D70, D72, D73)', () => {
    define('a')
    alreadyEnabled()
    generation.start()
    fail('a')
    timers.advanceTo('2027-01-02T00:06:00Z')
    const before = [generation.status(), generation.runs(), warnings.length]
    generation.preview()
    recover()
    generation.preview()
    expect([generation.status(), generation.runs(), warnings.length]).toEqual(before)
  })
})

describe('Run Now (D70)', () => {
  it('creates what is due once while generation is off, and nothing by itself after that (D124)', async () => {
    define('a')
    define('b')
    generation.start()
    outcomes.set('a', 'created')
    expect(await generation.runNow()).toMatchObject({ trigger: 'manual', outcome: 'succeeded', createdCount: 1, forecastCount: 1 })
    expect([generation.settings().enabled, generation.status().lastSuccessAt]).toEqual([false, '2027-01-01T12:00:00.000Z'])
    // The night, a restart, a reading and a change all leave it at that.
    evaluated = []
    timers.advanceTo('2027-01-03T12:00:00Z')
    restart()
    expect([generation.evaluateDefinitions(['a'], 'meter'), generation.evaluateDefinitions(['a'], 'change')]).toEqual([null, null])
    expect(evaluated).toEqual([])
    expect(history()).toEqual(['12:00 manual succeeded'])
    await generation.runNow()
    expect(evaluated).toEqual(['a', 'b'])
  })

  it('warns after a failure while generation is off, plans no retry, and clears it with the next run (D124, D72, D73)', async () => {
    define('a')
    generation.start()
    fail('a')
    const run = await generation.runNow()
    expect(run).toMatchObject({ outcome: 'failed', failedCount: 1 })
    expect(generation.status()).toMatchObject({ lastSuccessAt: null, failure: { runId: run.id, vesselWide: true }, retry: null })
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(history()).toEqual(['12:00 manual failed'])
    recover()
    await generation.runNow()
    expect(generation.status()).toMatchObject({ failure: null, retry: null })
    expect(warnings.at(-1)).toBeNull()
  })

  it('clears a warning that was there when generation was turned off (D124, D72)', async () => {
    define('a')
    alreadyEnabled()
    generation.start()
    fail('a')
    timers.advanceTo('2027-01-02T00:06:00Z')
    void disable()
    recover()
    expect(generation.status().failure).not.toBeNull()
    await generation.runNow()
    expect(generation.status()).toMatchObject({ failure: null, retry: null })
  })

  it('leaves the nightly run where it was', async () => {
    alreadyEnabled()
    generation.start()
    await generation.runNow()
    timers.advanceTo('2027-01-02T00:05:00Z')
    expect(history()).toEqual(['12:00 startup succeeded', '12:00 manual succeeded', '00:05 nightly succeeded'])
  })
})

describe('evaluating part of the vessel (D22)', () => {
  beforeEach(() => {
    core.write(() => {
      db.run("INSERT INTO meters (id, display_name, component_id, quantity_kind, unit, source_mode) VALUES ('m', 'Hours', ?, 'runtime', 's', 'manual')", unitFor(db))
    })
    define('a', 'm')
    define('b')
    define('c', 'm')
    core.write(() => db.run("UPDATE definitions SET status = 'suspended' WHERE id = 'c'"))
  })

  it('does nothing while generation is off', () => {
    outcomes.set('a', 'created')
    expect(generation.meterChanged('m')).toBeNull()
    expect(evaluated).toEqual([])
  })

  it('evaluates only the active definitions bound to the meter', () => {
    alreadyEnabled()
    outcomes.set('a', 'created')
    expect(generation.meterChanged('m')).toMatchObject({ trigger: 'meter', outcome: 'succeeded', createdCount: 1 })
    expect(evaluated).toEqual(['a'])
  })

  it('records an offset change as a change (D22, D71)', () => {
    alreadyEnabled()
    outcomes.set('a', 'created')
    expect(generation.meterChanged('m', 'offset')).toMatchObject({ trigger: 'change' })
  })

  it('records a run only for new work or a failure (D71)', () => {
    alreadyEnabled()
    for (const outcome of ['forecast', 'reused', 'skipped'] as const) {
      outcomes.set('b', outcome)
      expect(generation.evaluateDefinitions(['b'], 'change')).toBeNull()
    }
    expect(generation.runs().total).toBe(0)
    for (const outcome of ['created', 'reactivated', 'failed'] as const) {
      outcomes.set('b', outcome)
      expect(generation.evaluateDefinitions(['b', 'b'], 'change')?.details).toHaveLength(1)
    }
    expect(generation.runs().total).toBe(3)
  })

  it('does not count as the last successful run (D71)', () => {
    alreadyEnabled()
    outcomes.set('a', 'created')
    generation.meterChanged('m')
    expect(generation.status().lastSuccessAt).toBeNull()
  })

  it('treats a definition that is gone as nothing to do (D72)', () => {
    alreadyEnabled()
    expect(generation.evaluateDefinitions(['gone'], 'change')).toBeNull()
    expect(generation.status().failure).toBeNull()
  })
})

describe('outcomes', () => {
  beforeEach(() => {
    define('a')
    define('b')
    alreadyEnabled()
  })

  it('keeps the other definitions when one fails, and undoes the failed one (D72)', async () => {
    fail('a')
    const run = await generation.runNow()
    expect(run).toMatchObject({ outcome: 'partial', error: '1 of 2 schedules could not be evaluated' })
    expect(run.details).toMatchObject([
      { definitionId: 'a', outcome: 'failed', reasons: ['UNIQUE constraint failed: tasks.occurrence_id'] },
      { definitionId: 'b', outcome: 'forecast' }
    ])
    expect(['a', 'b'].map(writes)).toEqual([0, 1])
  })

  it('reports a run with no success as failed (D72)', async () => {
    fail('a', 'b')
    expect((await generation.runNow()).outcome).toBe('failed')
  })

  it('records a run that broke before evaluating anything (D72)', async () => {
    vi.spyOn(db, 'all').mockImplementationOnce(() => {
      throw new Error('disk I/O error')
    })
    expect(await generation.runNow()).toMatchObject({ outcome: 'failed', error: 'disk I/O error', details: [] })
    expect(generation.status().failure).toMatchObject({ vesselWide: true })
  })

  it('counts expected skips as success (D36, D72)', async () => {
    outcomes.set('a', 'skipped')
    expect(await generation.runNow()).toMatchObject({ outcome: 'succeeded', skippedCount: 1 })
    expect(generation.status()).toMatchObject({ failure: null, lastSuccessAt: '2027-01-01T12:00:00.000Z' })
  })

  it('leaves retired schedules out (D36)', async () => {
    core.write(() => db.run("UPDATE definitions SET status = 'retired' WHERE id = 'a'"))
    expect((await generation.runNow()).details.map((d) => d.definitionId)).toEqual(['b'])
  })

  it.each([
    ['stops creating work', 'the night', ['a'], { outcome: 'partial', error: expect.stringContaining('turned off') }],
    ['goes on', 'someone who asked for it', ['a', 'b'], { outcome: 'succeeded', error: null }]
  ])('%s when turned off partway through a run for %s (D22, D70, D124)', async (_does, who, expected, ended) => {
    generation.start()
    evaluated = []
    if (who === 'the night') timers.advanceTo('2027-01-02T00:04:00Z')
    stub.evaluate.mockImplementation((id) => {
      core.touch('shipkeeperDefinitions', id)
      return evaluate(id)
    })
    const unsubscribe = core.onChanges(() => {
      unsubscribe()
      disable()
    })
    if (who === 'the night') timers.advanceTo('2027-01-02T00:06:00Z')
    else await generation.runNow()
    expect(generation.runs().items[0]).toMatchObject(ended)
    expect(evaluated).toEqual(expected)
    expect([generation.settings().enabled, generation.status()]).toMatchObject([false, { failure: null, retry: null }])
  })

  it('refuses to run inside a transaction, where a failure could not be undone alone (D72)', async () => {
    let run: Promise<unknown>
    core.write(() => {
      run = expect(generation.runNow()).rejects.toThrow('inside a transaction')
    })
    await run!
    expect(generation.runs().total).toBe(0)
  })
})

describe('warnings (D72)', () => {
  beforeEach(() => {
    define('a')
    define('b')
    alreadyEnabled()
  })

  it('keeps one warning through failures, a preview and an unrelated meter, until Run Now succeeds (D72, D70)', async () => {
    generation.start()
    fail('a', 'b')
    timers.advanceTo('2027-01-02T00:21:00Z')
    recover()
    generation.preview()
    generation.evaluateDefinitions(['b'], 'meter')
    expect(warnings).toHaveLength(2)
    expect(generation.status().failure).toEqual(warnings.at(-1))
    await generation.runNow()
    expect(warnings.slice(2)).toEqual([null])
    expect(generation.status().failure).toBeNull()
    expect(history().filter((r) => r.includes('failed'))).toEqual(['00:05 nightly failed', '00:20 retry failed'])
  })

  it('speaks to the owner, without error details (D72)', async () => {
    fail('a')
    await generation.runNow()
    const { message } = warnings[0]!
    expect(message).toMatch(/some tasks may be missing/)
    expect(message).not.toMatch(/UNIQUE|constraint|\bat /)
  })

  it('is announced only after the failure is saved (D72)', async () => {
    const seen: unknown[] = []
    generation = new Generation(core, stub, {
      timers,
      onWarning: (w) => seen.push([db.inTransaction, w?.runId === generation.status().failure?.runId])
    })
    fail('a')
    await generation.runNow()
    expect(seen).toEqual([[false, true]])
  })

  it('clears a narrow failure definition by definition (D72)', () => {
    fail('a', 'b')
    generation.evaluateDefinitions(['a'], 'meter')
    generation.evaluateDefinitions(['b'], 'change')
    expect(generation.status().failure).toMatchObject({ vesselWide: false, definitionIds: ['a', 'b'] })
    recover()
    generation.evaluateDefinitions(['a'], 'meter')
    expect(generation.status().failure).toMatchObject({ definitionIds: ['b'] })
    generation.evaluateDefinitions(['b'], 'meter')
    expect(generation.status().failure).toBeNull()
    expect(warnings.at(-1)).toBeNull()
  })

  it('needs a vessel-wide success after a vessel-wide failure, even a partial one (D72)', async () => {
    fail('a')
    await generation.runNow()
    recover()
    generation.evaluateDefinitions(['a', 'b'], 'meter')
    expect(generation.status().failure).toMatchObject({ vesselWide: true })
  })

  it('stays vessel-wide when a narrower failure follows (D72)', async () => {
    fail('a')
    await generation.runNow()
    const second = generation.evaluateDefinitions(['a'], 'meter')
    expect(generation.status().failure).toMatchObject({ vesselWide: true, runId: second!.id })
  })

  it.each([
    ['deleted', "DELETE FROM definitions WHERE id = 'a'"],
    ['retired', "UPDATE definitions SET status = 'retired' WHERE id = 'a'"]
  ])('is not kept alive by a %s definition (D72)', (_how, sql) => {
    generation.start()
    fail('a')
    generation.evaluateDefinitions(['a'], 'meter')
    core.write(() => {
      db.run(sql)
      core.touch('shipkeeperDefinitions', 'a')
    })
    expect(generation.status().failure).toBeNull()
    expect(warnings.at(-1)).toBeNull()
  })

  it('is announced again after a restart, and survives its run summary expiring (D72, D71)', async () => {
    fail('a')
    await generation.runNow()
    disable()
    now = Date.parse('2027-03-01T12:00:00Z')
    warnings = []
    restart()
    expect(generation.runs().total).toBe(0)
    expect(warnings).toMatchObject([{ vesselWide: true, failedAt: '2027-01-01T12:00:00.000Z' }])
  })
})

describe('run history (D71)', () => {
  const addRun = (id: string, daysAgo: number) =>
    core.write(() => {
      const finished = new Date(now - daysAgo * 86_400_000).toISOString()
      db.run(
        "INSERT INTO runs (id, trigger_kind, started_at, finished_at, outcome) VALUES (?, 'nightly', ?, ?, 'succeeded')",
        id,
        finished,
        finished
      )
      db.run("INSERT INTO run_details (run_id, definition_id, outcome, reasons) VALUES (?, 'a', 'reused', '[]')", id)
    })

  it('expires old summaries when retention changes, without enabling or running anything', () => {
    define('a')
    addRun('old', 8)
    addRun('recent', 6)
    generation.updateSettings({ expectedRevision: 1, retentionDays: 7 })
    restart()
    generation.preview()
    expect(generation.runs()).toMatchObject({ total: 1, items: [{ id: 'recent', reusedCount: 1 }] })
    expect(generation.settings()).toMatchObject({ retentionDays: 7, enabled: false })
    expect(db.get('SELECT count(*) AS n FROM run_details')!.n).toBe(1)
    expect(db.get('SELECT count(*) AS n FROM definitions')!.n).toBe(1)
  })

  it('lists the newest first, a page at a time', () => {
    for (const day of [3, 1, 2]) addRun(`day-${day}`, day)
    expect(generation.runs({ page: 1, pageSize: 2 })).toMatchObject({
      total: 3,
      items: [{ id: 'day-1' }, { id: 'day-2' }]
    })
    expect(generation.runs({ page: 2, pageSize: 2 }).items.map((r) => r.id)).toEqual(['day-3'])
    expect(() => generation.runs({ page: 0 })).toThrow(refusal('invalidInput'))
    expect(() => generation.runs({ pageSize: 201 })).toThrow(refusal('invalidInput'))
  })

  it('refuses a run that does not exist', () => {
    expect(() => generation.run('gone')).toThrow(refusal('notFound'))
  })

  it('keeps the last success when its summary expires', async () => {
    alreadyEnabled()
    await generation.runNow()
    disable()
    now += 40 * 86_400_000
    restart()
    expect(generation.runs().total).toBe(0)
    expect(generation.status().lastSuccessAt).toBe('2027-01-01T12:00:00.000Z')
  })
})

describe('reading the meters first (D19, D69)', () => {
  /** When each reading started. */
  let reads: string[]
  let finish: Array<(error?: Error) => void>
  const readMeters = () => {
    reads.push(new Date(now).toISOString().slice(0, 16))
    return new Promise<void>((done, fail) => finish.push((error) => (error ? fail(error) : done())))
  }
  /** Ends the reading in progress, and lets what follows it run. */
  const finishReading = async (error?: Error) => {
    finish.shift()!(error)
    await new Promise((done) => setImmediate(done))
  }
  const begin = () => {
    generation = create(stub, readMeters)
    generation.start()
  }
  const readToday = () => core.write(() => db.run('UPDATE scheduler SET last_reading_date = ?', core.vesselDate()))
  beforeEach(() => {
    reads = []
    finish = []
  })

  it('checks the schedules only once the readings are in', async () => {
    alreadyEnabled()
    readToday()
    begin()
    timers.advanceTo('2027-01-02T00:05:00Z')
    expect(reads).toEqual(['2027-01-02T00:05'])
    now += 3 * 60_000
    expect(history()).toEqual(['12:00 startup succeeded'])
    await finishReading()
    expect(history()).toEqual(['12:00 startup succeeded', '00:08 nightly succeeded'])
    timers.advanceTo('2027-01-03T00:05:00Z')
    expect(reads).toHaveLength(2)
    await finishReading()
    expect(history()).toHaveLength(3)
  })

  it.each(LOOKS)('runs once, with new readings, if a timer fires early and 00:05 comes after %i looks at the clock', async (looks) => {
    alreadyEnabled()
    readToday()
    begin()
    timers.advanceTo('2027-01-02T00:04:59.999Z')
    await ticksAfter(looks, () => timers.fireNext())
    timers.advanceTo('2027-01-02T00:05:01Z')
    expect(reads).toEqual(['2027-01-02T00:05'])
    expect(history()).toEqual(['12:00 startup succeeded'])
    await finishReading()
    expect(history()).toEqual(['12:00 startup succeeded', '00:05 nightly succeeded'])
    timers.advanceTo('2027-01-03T00:05:00Z')
    await finishReading()
    expect(reads).toHaveLength(2)
    expect(history()).toHaveLength(3)
  })

  it.each(LOOKS)('runs once without meters too, if 00:05 comes after %i looks at the clock', async (looks) => {
    alreadyEnabled()
    generation.start()
    timers.advanceTo('2027-01-02T00:04:59.999Z')
    await ticksAfter(looks, () => timers.fireNext())
    timers.advanceTo('2027-01-02T23:00:00Z')
    expect(history()).toEqual(['12:00 startup succeeded', '00:05 nightly succeeded'])
  })

  it.each(LOOKS)('runs once if a late reading ends just before 00:05, which comes after %i looks at the clock', async (looks) => {
    now = Date.parse('2027-01-02T00:02:50Z')
    alreadyEnabled()
    begin()
    timers.advanceTo('2027-01-02T00:04:59.999Z')
    expect(reads).toEqual(['2027-01-02T00:04'])
    await ticksAfter(looks, finishReading)
    timers.advanceTo('2027-01-02T00:05:01Z')
    while (finish.length) await finishReading()
    timers.advanceTo('2027-01-02T23:00:00Z')
    expect(history()).toEqual(['00:02 startup succeeded', '00:05 nightly succeeded'])
  })

  it('reads them every night although generation is off (D36)', async () => {
    readToday()
    begin()
    for (const day of ['02', '03', '04']) {
      timers.advanceTo(`2027-01-${day}T00:05:00Z`)
      await finishReading()
    }
    expect(reads).toEqual(['2027-01-02T00:05', '2027-01-03T00:05', '2027-01-04T00:05'])
    expect(history()).toEqual([])
  })

  it('checks the schedules even if the readings failed', async () => {
    alreadyEnabled()
    readToday()
    begin()
    timers.advanceTo('2027-01-02T00:05:00Z')
    await finishReading(new Error('No luck'))
    expect(errors.splice(0)).toHaveLength(1)
    expect(history().at(-1)).toBe('00:05 nightly succeeded')
  })

  it('makes up for a missed night once, shortly after startup', async () => {
    alreadyEnabled()
    begin()
    expect(history()).toEqual(['12:00 startup succeeded'])
    timers.advanceTo('2027-01-01T12:01:59Z')
    expect(reads).toEqual([])
    timers.advanceTo('2027-01-01T12:02:00Z')
    await finishReading()
    generation.stop()
    begin()
    timers.advanceTo('2027-01-01T23:00:00Z')
    expect(reads).toEqual(['2027-01-01T12:02'])
  })

  it('reads again after a restart that cut the readings short', async () => {
    readToday()
    begin()
    timers.advanceTo('2027-01-02T00:05:00Z')
    generation.stop()
    now += 60_000
    begin()
    timers.advanceTo('2027-01-02T00:08:00Z')
    expect(reads).toEqual(['2027-01-02T00:05', '2027-01-02T00:08'])
  })

  it('does nothing after it was stopped, or stopped and started again', async () => {
    alreadyEnabled()
    readToday()
    begin()
    timers.advanceTo('2027-01-02T00:05:00Z')
    generation.stop()
    const before = history()
    await finishReading()
    expect(history()).toEqual(before)
    expect(timers.pending.size).toBe(0)
    expect(db.get('SELECT last_reading_date AS d FROM scheduler')!.d).toBe('2027-01-01')
  })

  it('does the nightly run right after a late reading that ran past 00:05', async () => {
    alreadyEnabled()
    now = Date.parse('2027-01-02T00:02:30Z')
    begin()
    timers.advanceTo('2027-01-02T00:04:30Z')
    now = Date.parse('2027-01-02T00:06:00Z')
    await finishReading()
    expect(reads).toHaveLength(1)
    expect(history()).toEqual(['00:02 startup succeeded', '00:06 nightly succeeded'])
  })

  describe('at startup, although that was done today', () => {
    /** A meter as it is stored, and maybe a reading somebody entered. */
    const meter = (id: string, { path = 'propulsion.port.runTime' as string | null, reading = false } = {}) =>
      core.write(() => {
        db.run(
          "INSERT INTO meters (id, display_name, component_id, quantity_kind, unit, source_mode, path) VALUES (?, 'Hours', ?, 'runtime', 's', ?, ?)",
          id, unitFor(db), path === null ? 'manual' : 'signalkWithFallback', path
        )
        if (reading) {
          db.run(
            `INSERT INTO observations (id, meter_id, physical_reading, source, observed_at, recorded_at, status)
             VALUES (?, ?, 5, 'manual', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'accepted')`,
            `${id}-reading`, id
          )
        }
      })

    it('reads them after the usual delay if a connected meter never had a reading', async () => {
      meter('read', { reading: true })
      meter('empty')
      readToday()
      begin()
      timers.advanceTo('2027-01-01T12:01:59Z')
      expect(reads).toEqual([])
      timers.advanceTo('2027-01-01T12:02:00Z')
      await finishReading()
      timers.advanceTo('2027-01-01T23:00:00Z')
      expect(reads).toEqual(['2027-01-01T12:02'])
    })

    it('leaves them alone if every connected meter has a reading', () => {
      meter('read', { reading: true })
      meter('typed', { path: null })
      readToday()
      begin()
      timers.advanceTo('2027-01-01T23:00:00Z')
      expect(reads).toEqual([])
    })
  })

  it.each([
    ['spring', '2027-03-13T12:00:00Z', ['2027-03-14T05:05', '2027-03-15T04:05']],
    ['autumn', '2027-11-06T12:00:00Z', ['2027-11-07T04:05', '2027-11-08T05:05']]
  ])('reads once a night when the clocks change in %s (D68)', async (_season, from, expected) => {
    zone = 'America/New_York'
    now = Date.parse(from)
    readToday()
    begin()
    for (const time of expected) {
      timers.advanceTo(`${time}:00Z`)
      await finishReading()
    }
    expect(reads).toEqual(expected)
  })
})

describe('Run Now reads the meters first (D19, D70)', () => {
  let reads: string[]
  let finish: Array<(error?: Error) => void>
  const tick = () => new Promise((done) => setImmediate(done))
  const finishReading = async (error?: Error) => {
    finish.shift()!(error)
    await tick()
  }
  const readingDate = () => db.get('SELECT last_reading_date AS d FROM scheduler')!.d
  beforeEach(() => {
    reads = []
    finish = []
    core.write(() => {
      db.run("INSERT INTO meters (id, display_name, component_id, quantity_kind, unit, source_mode) VALUES ('m', 'Hours', ?, 'runtime', 's', 'manual')", unitFor(db))
    })
    define('a', 'm')
    define('b')
    alreadyEnabled()
    core.write(() => db.run('UPDATE scheduler SET last_reading_date = ?', core.vesselDate()))
    generation = create(stub, () => {
      reads.push(new Date(now).toISOString().slice(11, 19))
      return new Promise<void>((done, fail) => finish.push((error) => (error ? fail(error) : done())))
    })
    generation.start()
    evaluated = []
  })

  it('checks the schedules with the new readings, in one run that names the new work', async () => {
    const run = generation.runNow()
    await tick()
    expect([reads, evaluated]).toEqual([['12:00:00'], []])
    outcomes.set('a', 'created')
    // What a new reading does. The run would otherwise find this task made already.
    expect(generation.meterChanged('m', 'feed')).toBeNull()
    now += 3000
    await finishReading()
    expect(await run).toMatchObject({ trigger: 'manual', startedAt: '2027-01-01T12:00:03.000Z', createdCount: 1, forecastCount: 1, metersPending: false })
    expect(evaluated).toEqual(['a', 'b'])
    expect(generation.meterChanged('m', 'feed')).toMatchObject({ trigger: 'meter' })
  })

  it('goes on after 20 seconds without the slow meters, whose schedules are checked when they are read', async () => {
    const run = generation.runNow()
    timers.advanceTo('2027-01-01T12:00:19Z')
    await tick()
    expect(evaluated).toEqual([])
    timers.advanceTo('2027-01-01T12:00:20Z')
    expect(await run).toMatchObject({ outcome: 'succeeded', forecastCount: 2, metersPending: true })
    outcomes.set('a', 'created')
    expect(generation.meterChanged('m', 'feed')).toMatchObject({ trigger: 'meter', createdCount: 1 })
    // The next one waits for the same reading instead of starting another.
    const next = generation.runNow()
    await tick()
    await finishReading()
    expect(await next).toMatchObject({ metersPending: false })
    expect(reads).toHaveLength(1)
    // An old reading that ends must not disturb a later run.
    const last = generation.runNow()
    await tick()
    expect(reads).toHaveLength(2)
    await finishReading()
    expect(await last).toMatchObject({ metersPending: false })
  })

  it('checks the schedules even if the readings failed', async () => {
    const run = generation.runNow()
    await finishReading(new Error('No luck'))
    expect(await run).toMatchObject({ outcome: 'succeeded', metersPending: true })
    expect(errors.splice(0)).toHaveLength(1)
  })

  it('gives a second request the same run', async () => {
    const both = Promise.all([generation.runNow(), generation.runNow()])
    await finishReading()
    const [first, second] = await both
    expect(second).toEqual(first)
    expect(reads).toHaveLength(1)
    expect(history()).toEqual(['12:00 startup succeeded', '12:00 manual succeeded'])
  })

  it('checks a reading that someone enters meanwhile right away (D22)', async () => {
    const run = generation.runNow()
    outcomes.set('a', 'created')
    expect(generation.meterChanged('m')).toMatchObject({ trigger: 'meter', createdCount: 1 })
    await finishReading()
    await run
  })

  it('leaves a nightly run that falls due meanwhile a reading of its own', async () => {
    timers.advanceTo('2027-01-02T00:04:50Z')
    const run = generation.runNow()
    timers.advanceTo('2027-01-02T00:05:00Z')
    expect(reads).toEqual(['00:04:50'])
    await finishReading()
    await run
    expect([reads, readingDate()]).toEqual([['00:04:50', '00:05:00'], '2027-01-01'])
    await finishReading()
    expect(history().slice(1)).toEqual(['00:05 manual succeeded', '00:05 nightly succeeded'])
    expect(readingDate()).toBe('2027-01-02')
  })

  it('starts no reading for a nightly run after a stop', async () => {
    timers.advanceTo('2027-01-02T00:04:50Z')
    const refused = expect(generation.runNow()).rejects.toMatchObject({ code: 'stopped' })
    timers.advanceTo('2027-01-02T00:05:00Z')
    generation.stop()
    await refused
    await finishReading()
    expect(reads).toHaveLength(1)
    expect(readingDate()).toBe('2027-01-01')
  })

  it('shares the reading of a nightly run that is under way', async () => {
    timers.advanceTo('2027-01-02T00:05:00Z')
    const run = generation.runNow()
    timers.advanceTo('2027-01-02T00:05:20Z')
    expect(await run).toMatchObject({ metersPending: true })
    expect(reads).toHaveLength(1)
    await finishReading()
    expect(history().slice(1)).toEqual(['00:05 manual succeeded', '00:05 nightly succeeded'])
  })

  it('does not count as the reading of the day, which may still have to find the history plugins started', async () => {
    generation.stop()
    core.write(() => db.run('UPDATE scheduler SET last_reading_date = NULL'))
    generation.start()
    const run = generation.runNow()
    await finishReading()
    await run
    expect(readingDate()).toBeNull()
    timers.advanceTo('2027-01-01T12:02:00Z')
    expect(reads).toEqual(['12:00:00', '12:02:00'])
    await finishReading()
    expect(readingDate()).toBe('2027-01-01')
  })

  it('answers at once when ShipKeeper stops, and checks nothing', async () => {
    const run = generation.runNow()
    const refused = expect(run).rejects.toMatchObject({ status: 503, code: 'stopped' })
    generation.stop()
    await refused
    await finishReading()
    expect(evaluated).toEqual([])
    expect(history()).toEqual(['12:00 startup succeeded'])
    expect(timers.pending.size).toBe(0)
  })

  it('checks every schedule although generation is turned off while the meters are read (D124)', async () => {
    const run = generation.runNow()
    void disable()
    outcomes.set('a', 'created')
    await finishReading()
    expect(await run).toMatchObject({ outcome: 'succeeded', createdCount: 1, forecastCount: 1, error: null })
    expect(evaluated).toEqual(['a', 'b'])
  })

  it('checks the schedules of slower meters when they answer while generation is off too, and of none after that (D124)', async () => {
    void disable()
    const run = generation.runNow()
    timers.advanceTo('2027-01-01T12:00:20Z')
    expect(await run).toMatchObject({ outcome: 'succeeded', forecastCount: 2, metersPending: true })
    evaluated = []
    outcomes.set('a', 'created')
    // What a person enters meanwhile is no part of the run.
    expect(generation.meterChanged('m')).toBeNull()
    expect(generation.meterChanged('m', 'feed')).toMatchObject({ trigger: 'meter', createdCount: 1 })
    expect(evaluated).toEqual(['a'])
    await finishReading()
    expect(generation.meterChanged('m', 'feed')).toBeNull()
    expect(evaluated).toEqual(['a'])
  })

  it('forgets the slower meters when ShipKeeper stops, and starts none for a run that had them all (D124)', async () => {
    void disable()
    const run = generation.runNow()
    await finishReading()
    expect(await run).toMatchObject({ metersPending: false })
    outcomes.set('a', 'created')
    evaluated = []
    expect(generation.meterChanged('m', 'feed')).toBeNull()
    const late = generation.runNow()
    timers.advanceTo('2027-01-01T12:00:20Z')
    await late
    generation.stop()
    generation.start()
    evaluated = evaluated.slice(2)
    expect(generation.meterChanged('m', 'feed')).toBeNull()
    expect(evaluated).toEqual([])
  })

  it('deletes expired summaries, as the nightly run does (D124, D71)', async () => {
    void disable()
    const old = generation.runs().items[0]!.id
    now += 31 * 86_400_000
    const run = generation.runNow()
    await tick()
    await finishReading()
    expect(generation.runs().items.map((r) => r.id)).toEqual([(await run).id])
    expect(() => generation.run(old)).toThrow(refusal('notFound'))
  })
})

describe('turning generation on reads the meters first (D36, D69, D70)', () => {
  let reads: string[]
  let finish: Array<(error?: Error) => void>
  const tick = () => new Promise((done) => setImmediate(done))
  const finishReading = async (error?: Error) => {
    finish.shift()!(error)
    await tick()
  }
  const isOn = () => generation.settings().enabled
  beforeEach(() => {
    reads = []
    finish = []
    core.write(() => {
      db.run("INSERT INTO meters (id, display_name, component_id, quantity_kind, unit, source_mode) VALUES ('m', 'Hours', ?, 'runtime', 's', 'manual')", unitFor(db))
    })
    define('a', 'm')
    define('b')
    core.write(() => db.run('UPDATE scheduler SET last_reading_date = ?', core.vesselDate()))
    generation = create(stub, () => {
      reads.push(new Date(now).toISOString().slice(11, 19))
      return new Promise<void>((done, fail) => finish.push((error) => (error ? fail(error) : done())))
    })
    generation.start()
  })

  it('goes on only once the meters are read, and then checks every schedule in one run', async () => {
    const saved = enable()
    await tick()
    expect([reads, isOn(), evaluated]).toEqual([['12:00:00'], false, []])
    outcomes.set('a', 'created')
    // What a new reading does. The run would otherwise find this task made already.
    expect(generation.meterChanged('m', 'feed')).toBeNull()
    now += 3000
    await finishReading()
    expect(await saved).toMatchObject({
      settings: { enabled: true, revision: 2 },
      run: { trigger: 'enable', startedAt: '2027-01-01T12:00:03.000Z', createdCount: 1, forecastCount: 1, metersPending: false }
    })
    expect(history()).toEqual(['12:00 enable succeeded'])
  })

  it('waits 20 seconds at most, and checks the schedules of slower meters when they are read', async () => {
    const saved = enable()
    timers.advanceTo('2027-01-01T12:00:19Z')
    await tick()
    expect(isOn()).toBe(false)
    timers.advanceTo('2027-01-01T12:00:20Z')
    expect(await saved).toMatchObject({ settings: { enabled: true }, run: { outcome: 'succeeded', metersPending: true } })
    outcomes.set('a', 'created')
    expect(generation.meterChanged('m', 'feed')).toMatchObject({ trigger: 'meter', createdCount: 1 })
  })

  it('goes on even if the readings failed', async () => {
    const saved = enable()
    await finishReading(new Error('No luck'))
    expect(await saved).toMatchObject({ settings: { enabled: true }, run: { outcome: 'succeeded' } })
    expect(errors.splice(0)).toHaveLength(1)
  })

  it('stays off when ShipKeeper stops meanwhile', async () => {
    const refused = expect(enable()).rejects.toMatchObject({ status: 503, code: 'stopped' })
    generation.stop()
    await refused
    await finishReading()
    expect([isOn(), evaluated, timers.pending.size]).toEqual([false, [], 0])
  })

  it('refuses a request that cannot succeed before it reads anything', async () => {
    await expect(generation.updateSettings({ expectedRevision: 9, enabled: true })).rejects.toThrow(refusal('staleRevision'))
    await expect(generation.updateSettings({ expectedRevision: 1, enabled: true, retentionDays: 0 })).rejects.toThrow(refusal('invalidInput'))
    expect(reads).toEqual([])
  })

  it('changes nothing if someone else changed the settings meanwhile', async () => {
    const refused = expect(enable()).rejects.toThrow(refusal('staleRevision'))
    await generation.updateSettings({ expectedRevision: 1, retentionDays: 7 })
    await finishReading()
    await refused
    expect(generation.settings()).toMatchObject({ enabled: false, retentionDays: 7, revision: 2 })
    expect(evaluated).toEqual([])
  })

  it('turns on once for two requests at the same time, which share a reading', async () => {
    const first = enable()
    const refused = expect(enable()).rejects.toThrow(refusal('staleRevision'))
    await finishReading()
    expect((await first).run).toMatchObject({ trigger: 'enable' })
    await refused
    expect(reads).toHaveLength(1)
    expect(history()).toEqual(['12:00 enable succeeded'])
  })

  it('ends every request that waits when ShipKeeper stops', async () => {
    const refused = [enable(), generation.readMetersNow()].map((r) => expect(r).rejects.toMatchObject({ code: 'stopped' }))
    generation.stop()
    await Promise.all(refused)
    await finishReading()
  })

  it('reads nothing for any other change of the settings', async () => {
    await generation.updateSettings({ expectedRevision: 1, retentionDays: 7 })
    await disable()
    expect(reads).toEqual([])
    const saved = enable()
    await finishReading()
    await saved
    await enable()
    await disable()
    expect(reads).toHaveLength(1)
  })

  it('leaves a nightly reading that falls due meanwhile to itself, and does not count as it', async () => {
    timers.advanceTo('2027-01-02T00:04:50Z')
    const saved = enable()
    timers.advanceTo('2027-01-02T00:05:00Z')
    await finishReading()
    await saved
    expect(reads).toEqual(['00:04:50', '00:05:00'])
    expect(db.get('SELECT last_reading_date AS d FROM scheduler')!.d).toBe('2027-01-01')
    await finishReading()
    expect(history()).toEqual(['00:05 enable succeeded', '00:05 nightly succeeded'])
  })

  it('reads them on request while off, and checks no schedule', async () => {
    const answer = generation.readMetersNow()
    await tick()
    await finishReading()
    expect(await answer).toEqual({ metersPending: false })
    const slow = generation.readMetersNow()
    timers.advanceTo('2027-01-01T12:00:20Z')
    expect(await slow).toEqual({ metersPending: true })
    // Turning on waits for that same reading.
    const saved = enable()
    await finishReading()
    expect((await saved).run).toMatchObject({ metersPending: false })
    expect(reads).toHaveLength(2)
  })

  it('checks a new reading at once if the reading was asked for while on, with no run to follow (D22)', async () => {
    alreadyEnabled()
    const answer = generation.readMetersNow()
    outcomes.set('a', 'created')
    expect(generation.meterChanged('m', 'feed')).toMatchObject({ trigger: 'meter', createdCount: 1 })
    await finishReading()
    await answer
  })

  it('says that a meter is missing if it is connected and has never had a reading', async () => {
    core.write(() => db.run("UPDATE meters SET source_mode = 'signalk', path = 'propulsion.port.runTime'"))
    const saved = enable()
    await finishReading()
    expect((await saved).run).toMatchObject({ outcome: 'succeeded', metersPending: true })
  })
})

describe('a reading that did not get everything (D69, D70)', () => {
  let reads: string[]
  let answers: Array<ReadOutcome | Promise<ReadOutcome>>
  const tick = () => new Promise((done) => setImmediate(done))
  beforeEach(() => {
    reads = []
    core.write(() => db.run('UPDATE scheduler SET last_reading_date = ?', core.vesselDate()))
    generation = create(stub, async () => {
      reads.push(new Date(now).toISOString().slice(11, 19))
      return answers.shift() ?? 'complete'
    })
    generation.start()
  })

  it.each([
    ['a history failed', 'incomplete', true],
    ['no history has started yet', 'noHistory', true],
    ['everything answered', 'complete', false]
  ] as const)('says so and is repeated two minutes after a startup, if %s', async (_why, outcome, missing) => {
    answers = [outcome]
    timers.advanceTo('2027-01-01T12:00:30Z')
    expect(await generation.readMetersNow()).toEqual({ metersPending: missing })
    timers.advanceTo('2027-01-01T18:00:00Z')
    await tick()
    expect(reads).toEqual(missing ? ['12:00:30', '12:02:00'] : ['12:00:30'])
  })

  it.each([
    ['was done', '2027-01-01'],
    ['is still due', '2026-12-31']
  ])('is repeated even if it ended after those two minutes, but only once, when the reading of the day %s', async (_which, date) => {
    generation.stop()
    core.write(() => db.run('UPDATE scheduler SET last_reading_date = ?', date))
    generation.start()
    let answer = (_: ReadOutcome) => {}
    answers = [new Promise((done) => (answer = done)), 'incomplete']
    timers.advanceTo('2027-01-01T12:01:50Z')
    const reading = generation.readMetersNow()
    timers.advanceTo('2027-01-01T12:02:30Z')
    await reading
    answer('incomplete')
    await tick()
    timers.advanceTo('2027-01-01T18:00:00Z')
    await tick()
    expect(reads).toEqual(['12:01:50', '12:02:30'])
  })

  it('later on is not repeated, and counts a server without any history as read', async () => {
    answers = ['noHistory', 'incomplete']
    timers.advanceTo('2027-01-01T12:10:00Z')
    expect(await generation.readMetersNow()).toEqual({ metersPending: false })
    expect(await generation.readMetersNow()).toEqual({ metersPending: true })
    timers.advanceTo('2027-01-01T18:00:00Z')
    await tick()
    expect(reads).toHaveLength(2)
  })
})

describe('a retry reads the meters first (D73, D69)', () => {
  let reads: string[]
  let finish: () => void
  const tick = () => new Promise((done) => setImmediate(done))
  const finishReading = async () => {
    finish()
    await tick()
  }
  const readingDate = () => db.get('SELECT last_reading_date AS d FROM scheduler')!.d
  beforeEach(async () => {
    now = Date.parse('2027-01-01T23:00:00Z')
    reads = []
    define('a')
    alreadyEnabled()
    core.write(() => db.run('UPDATE scheduler SET last_reading_date = ?', core.vesselDate()))
    generation = create(stub, () => {
      reads.push(new Date(now).toISOString().slice(11, 16))
      return new Promise<void>((done) => (finish = done))
    })
    generation.start()
    fail('a')
    timers.advanceTo('2027-01-02T00:05:00Z')
    await finishReading()
  })

  it('and then checks every schedule', async () => {
    timers.advanceTo('2027-01-02T00:20:00Z')
    await tick()
    expect([reads, history().at(-1)]).toEqual([['00:05', '00:20'], '00:05 nightly failed'])
    recover()
    now += 5000
    await finishReading()
    expect(history().at(-1)).toBe('00:20 retry succeeded')
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(reads).toHaveLength(2)
  })

  it.each(LOOKS)('also if its timer fires early and its time comes after %i looks at the clock', async (looks) => {
    timers.advanceTo('2027-01-02T00:19:59.999Z')
    recover()
    await ticksAfter(looks, () => timers.fireNext())
    timers.advanceTo('2027-01-02T00:20:01Z')
    await finishReading()
    expect(reads).toEqual(['00:05', '00:20'])
    expect(history().slice(-2)).toEqual(['00:05 nightly failed', '00:20 retry succeeded'])
  })

  it.each(LOOKS)('and leaves the next night to run if its reading ends just before 00:05, which comes after %i looks at the clock', async (looks) => {
    recover()
    const retry = { ...generation.status().retry, nextAttempt: undefined, nextRetryAt: '2027-01-03T00:04:50.000Z' }
    core.write(() => db.run('UPDATE scheduler SET retry = ?', JSON.stringify(retry)))
    timers.advanceTo('2027-01-03T00:04:59.999Z')
    expect(reads).toEqual(['00:05', '00:04'])
    await ticksAfter(looks, finishReading)
    timers.advanceTo('2027-01-03T00:05:01Z')
    if (reads.length > 2) await finishReading()
    timers.advanceTo('2027-01-03T23:00:00Z')
    expect(history().filter((r) => r.includes('nightly'))).toEqual(['00:05 nightly failed', '00:05 nightly succeeded'])
  })

  it('but does nothing more if a run succeeded meanwhile', async () => {
    timers.advanceTo('2027-01-02T00:20:00Z')
    recover()
    const run = generation.runNow()
    timers.advanceTo('2027-01-02T00:20:20Z')
    expect(await run).toMatchObject({ outcome: 'succeeded', metersPending: true })
    await finishReading()
    timers.advanceTo('2027-01-02T12:00:00Z')
    expect(history().filter((r) => r.startsWith('00:2'))).toEqual(['00:20 manual succeeded'])
    expect(reads).toHaveLength(2)
  })

  it('but does nothing more if generation was turned off meanwhile', async () => {
    timers.advanceTo('2027-01-02T00:20:00Z')
    void disable()
    await finishReading()
    expect(history().at(-1)).toBe('00:05 nightly failed')
  })

  it('and leaves the late reading after a startup to come, because the history may not have started', async () => {
    timers.advanceTo('2027-01-02T00:19:00Z')
    generation.stop()
    core.write(() => db.run("UPDATE scheduler SET last_reading_date = '2027-01-01'"))
    generation.start()
    timers.advanceTo('2027-01-02T00:20:00Z')
    await finishReading()
    expect([reads.at(-1), readingDate()]).toEqual(['00:20', '2027-01-01'])
    timers.advanceTo('2027-01-02T00:21:00Z')
    await finishReading()
    expect([reads.at(-1), readingDate()]).toEqual(['00:21', '2027-01-02'])
  })
})

describe('storage trouble', () => {
  it('tries a night again when the run could not even be recorded (D69, D72)', () => {
    alreadyEnabled()
    generation.start()
    timers.advanceTo('2027-01-02T00:04:00Z')
    vi.spyOn(db, 'transaction').mockImplementationOnce(() => {
      throw new Error('database is locked')
    })
    timers.advanceTo('2027-01-02T00:20:00Z')
    expect(errors.splice(0)).toHaveLength(1)
    expect(history()).toEqual(['12:00 startup succeeded', '00:20 nightly succeeded'])
  })

  describe('that lasts (D69, D73)', () => {
    let reads: string[]
    let broken: (sql: string) => boolean
    const tick = () => new Promise((done) => setImmediate(done))
    /** Moves the clock a minute at a time, and lets each reading finish. */
    const until = async (time: string) => {
      while (now < Date.parse(time)) {
        timers.advanceTo(new Date(Math.min(now + 60_000, Date.parse(time))).toISOString())
        await tick()
      }
    }
    const nights = () => history().filter((r) => r.includes('nightly'))
    const all = () => true
    beforeEach(() => {
      reads = []
      broken = () => false
      for (const method of ['get', 'all', 'run', 'transaction'] as const) {
        const real = (db[method] as (...args: unknown[]) => unknown).bind(db)
        vi.spyOn(db, method).mockImplementation(((...args: unknown[]) => {
          if (broken(typeof args[0] === 'string' ? args[0] : method)) throw new Error('disk I/O error')
          return real(...args)
        }) as never)
      }
      alreadyEnabled()
      core.write(() => db.run('UPDATE scheduler SET last_reading_date = ?', core.vesselDate()))
      generation = create(stub, async () => void reads.push(new Date(now).toISOString().slice(8, 16)))
    })

    it.each([
      ['answers', all],
      ['takes changes', (used: string) => used === 'transaction'],
      // As with a full disk: a change that alters nothing still works.
      ['stores changes', (used: string) => /^\s*(INSERT|UPDATE(?!.* SET revision = revision$))/.test(used)]
    ])('goes on once the database %s again, reads the meters first, and says so once', async (_what, trouble) => {
      generation.start()
      await until('2027-01-02T00:04:00Z')
      broken = trouble
      const planned = timers.delays.length
      await until('2027-01-02T03:00:00Z')
      expect(timers.pending.size).toBe(1)
      // Every 15 minutes, and never faster.
      expect(timers.delays.length - planned).toBeLessThanOrEqual(13)
      expect(errors.splice(0)).toEqual([expect.objectContaining({ message: expect.stringMatching(/reports this only once: disk I\/O error$/) })])
      expect(reads).toEqual([])
      broken = () => false
      await until('2027-01-02T03:15:00Z')
      expect(reads).toEqual(['02T03:05'])
      expect(nights()).toEqual(['03:05 nightly succeeded'])
      await until('2027-01-03T12:00:00Z')
      expect(reads).toEqual(['02T03:05', '03T00:05'])
      expect(nights()).toEqual(['03:05 nightly succeeded', '00:05 nightly succeeded'])
    })

    it('says so again the next time', async () => {
      generation.start()
      for (const day of ['02', '03']) {
        await until(`2027-01-${day}T00:04:00Z`)
        broken = all
        await until(`2027-01-${day}T01:00:00Z`)
        broken = () => false
        await until(`2027-01-${day}T02:00:00Z`)
      }
      expect(errors.splice(0)).toHaveLength(2)
      expect(nights()).toHaveLength(2)
    })

    it('makes sure that a change can be stored before it reads the meters', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'shipkeeper-'))
      const file = join(dir, 'test.db')
      const stored = new Database(file)
      const size = () => statSync(`${file}-wal`).size
      let grown = 0
      const own = new Generation(new Core(stored, core.clock), stub, {
        timers, onWarning: () => {},
        readMeters: async () => {
          grown = size() - before
          return 'complete'
        }
      })
      // The first change of this row always stores it anew, because it has gained a column since it was made.
      stored.transaction(() => stored.run('UPDATE scheduler SET revision = revision'))
      own.start()
      let before = size()
      timers.advanceTo('2027-01-01T12:02:00Z')
      expect(grown).toBeGreaterThan(0)
      await tick()
      own.stop()
      stored.close()
      rmSync(dir, { recursive: true })
    })

    it('makes the late reading again if that it was made could not be stored', async () => {
      core.write(() => db.run('UPDATE scheduler SET last_reading_date = NULL'))
      generation.start()
      let failures = 0
      broken = (used) => used.includes('SET last_reading_date') && failures++ === 0
      await until('2027-01-01T13:00:00Z')
      expect(errors.splice(0)).toHaveLength(1)
      expect(reads).toEqual(['01T12:02', '01T12:17'])
      expect(db.get('SELECT last_reading_date AS d FROM scheduler')!.d).toBe('2027-01-01')
    })

    it('makes up for a startup check that failed, and reports a trouble that lasts from the start once', async () => {
      let uses = 0
      // The first change of a start stores nothing, so it works on a full disk too.
      broken = (used) => used === 'transaction' && uses++ > 0
      generation.start()
      await until('2027-01-01T14:00:00Z')
      expect(errors.splice(0)).toHaveLength(1)
      expect(history()).toEqual([])
      broken = () => false
      await until('2027-01-01T18:00:00Z')
      expect(history()).toEqual([expect.stringMatching(/^14:\d\d startup succeeded$/)])
    })

    it('leaves a failed startup check to a nightly run that comes first', async () => {
      now = Date.parse('2027-01-01T23:55:00Z')
      let uses = 0
      broken = (used) => used === 'transaction' && ++uses === 2
      generation.start()
      await until('2027-01-02T02:00:00Z')
      expect(errors.splice(0)).toHaveLength(1)
      expect(history()).toEqual(['00:05 nightly succeeded'])
    })

    it('is on time again after a clock that was ahead during a failure is set right', async () => {
      now = Date.parse('2027-06-01T00:04:00Z')
      generation.start()
      broken = (used) => used === 'transaction'
      await until('2027-06-01T00:06:00Z')
      expect(errors.splice(0)).toHaveLength(1)
      broken = () => false
      // Timers go by the time that passes, not by the clock.
      const back = now - Date.parse('2027-01-02T09:00:00Z')
      now -= back
      for (const timer of timers.pending.values()) timer.at -= back
      await until('2027-01-05T12:00:00Z')
      const january = generation.runs({ pageSize: 200 }).items.map((r) => r.startedAt.slice(0, 16)).filter((at) => at < '2027-02')
      expect(january.reverse()).toEqual(['2027-01-03T00:05', '2027-01-04T00:05', '2027-01-05T00:05'])
    })

    it('is not hurried, and not reported again, by someone who asks for a reading', async () => {
      core.write(() => db.run('UPDATE scheduler SET last_reading_date = ?', '2027-01-02'))
      now = Date.parse('2027-01-02T00:04:30Z')
      generation = create(stub, async () => (reads.push('read'), 'incomplete'))
      generation.start()
      broken = (used) => used === 'transaction'
      await until('2027-01-02T00:05:30Z')
      for (let i = 0; i < 4; i++) {
        await generation.readMetersNow()
        await until(new Date(now + 5000).toISOString())
      }
      expect(reads).toHaveLength(4)
      expect(errors.splice(0)).toHaveLength(1)
      broken = () => false
      await until('2027-01-02T00:19:00Z')
      expect(nights()).toEqual([])
      await until('2027-01-02T00:21:00Z')
      expect(nights()).toEqual(['00:20 nightly succeeded'])
    })

    // Whichever single use of the database fails, from the start on.
    it.each(Array.from({ length: 60 }, (_, i) => i))('keeps every night and its reading when use %i of the database fails', async (which) => {
      await until('2027-01-01T23:40:00Z')
      generation.start()
      let count = 0
      broken = () => count++ === which
      await until('2027-01-04T12:00:00Z')
      expect(count).toBeGreaterThan(which)
      broken = () => false
      expect(timers.pending.size).toBe(1)
      // One failure may be handled as that of a schedule or a run, which has its own report.
      expect(errors.splice(0).length).toBeLessThanOrEqual(1)
      expect(db.get('SELECT last_nightly_date AS d FROM scheduler')!.d).toBe('2027-01-04')
      expect(nights()).toHaveLength(3)
      for (const day of ['02', '03', '04']) expect(reads.some((r) => r.startsWith(day))).toBe(true)
    })

    // A start that fails says so itself, and can be tried again.
    it.each(Array.from({ length: 30 }, (_, i) => i))('starts and runs that night, or refuses to start, when use %i of the database fails at startup', async (which) => {
      let count = 0
      broken = () => count++ === which
      let started = true
      try {
        generation.start()
      } catch {
        started = false
      }
      broken = () => false
      expect(timers.pending.size).toBe(started ? 1 : 0)
      if (which === 29) expect(count).toBeLessThanOrEqual(which)
      if (!started) generation.start()
      await until('2027-01-02T00:06:00Z')
      expect(errors.splice(0).length).toBeLessThanOrEqual(1)
      expect(nights()).toEqual(['00:05 nightly succeeded'])
      // If only storing its result failed, that is recorded and shown as a failed run (D72).
      expect(history().some((r) => /startup (succeeded|failed)$/.test(r))).toBe(true)
      expect(reads.at(-1)).toBe('02T00:05')
    })

    it('survives a reading that breaks at once, and a log that cannot be written', async () => {
      generation = create(stub, () => {
        reads.push('tried')
        throw new Error('No luck')
      })
      db.onCallbackError = () => {
        throw new Error('The log is full')
      }
      generation.start()
      await until('2027-01-03T12:00:00Z')
      broken = all
      await until('2027-01-04T01:00:00Z')
      broken = () => false
      await until('2027-01-04T02:00:00Z')
      expect(reads).toHaveLength(3)
      expect(nights()).toHaveLength(3)
    })

    it('does nothing more after a stop', async () => {
      generation.start()
      await until('2027-01-02T00:04:00Z')
      broken = all
      await until('2027-01-02T00:30:00Z')
      expect(errors.splice(0)).toHaveLength(1)
      generation.stop()
      broken = () => false
      expect(timers.pending.size).toBe(0)
      await until('2027-01-03T12:00:00Z')
      expect(reads).toEqual([])
      expect(nights()).toEqual([])
    })
  })
})

describe('with real schedules', () => {
  let schedules: Schedules
  let meters: Meters
  const annual = (id: string, firstDate: string) =>
    schedules.put(id, {
      target: { kind: 'vessel' },
      ownProcedure: { title: id, calendar: { kind: 'fixedAnnual', firstDate } }
    })
  const tasks = () => db.all<{ id: string }>('SELECT id FROM tasks').map((t) => t.id)

  beforeEach(() => {
    meters = new Meters(core, { changed: (id, cause) => generation.meterChanged(id, cause) })
    schedules = new Schedules(core, meters)
    core.registerReader('shipkeeperTasks', (id) => db.get('SELECT * FROM tasks WHERE id = ?', id) ?? null)
    generation = create(schedules)
  })

  it('previews, runs while off, enables and reuses the same task (D70, D36, D124)', async () => {
    annual('due', '2027-01-01')
    annual('future', '2027-06-01')
    schedules.put('unknown', {
      target: { kind: 'vessel' },
      ownProcedure: { title: 'unknown', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } }
    })
    const changes = vi.fn()
    core.onChanges(changes)
    const preview = generation.preview()
    expect(preview.details).toMatchObject([
      { definitionId: 'due', outcome: 'created', taskId: null },
      { definitionId: 'future', outcome: 'forecast' },
      { definitionId: 'unknown', outcome: 'skipped', reasons: [expect.any(String)] }
    ])
    expect(tasks()).toEqual([])
    expect(changes).not.toHaveBeenCalled()

    expect(await generation.runNow()).toMatchObject({ createdCount: 1, forecastCount: 1, skippedCount: 1 })
    const [id] = tasks()
    expect(tasks()).toHaveLength(1)
    // Work that comes due later waits for someone, and turning generation on repeats nothing.
    annual('later', '2027-01-01')
    expect(tasks()).toEqual([id])
    expect((await enable()).run).toMatchObject({ createdCount: 1, reusedCount: 1, forecastCount: 1, skippedCount: 1 })
    expect(tasks()).toHaveLength(2)
    expect((await generation.runNow()).details[0]).toMatchObject({ outcome: 'reused', taskId: id })
    expect(tasks()).toHaveLength(2)
  })

  it('creates work due at midnight in the nightly run, and keeps it after a restart (D69, D22)', () => {
    annual('due', '2027-01-02')
    alreadyEnabled()
    generation.start()
    timers.advanceTo('2027-01-02T00:04:00Z')
    expect(schedules.forecast('due').status).toBe('due')
    expect(tasks()).toEqual([])
    timers.advanceTo('2027-01-02T00:05:00Z')
    const [id] = tasks()
    expect(id).toBeDefined()
    now = Date.parse('2027-01-02T00:06:00Z')
    generation.stop()
    generation = create(schedules)
    generation.start()
    expect(tasks()).toEqual([id])
  })

  it('enables once for every definition, whatever is missing (D36)', async () => {
    const yearly = (id: string) =>
      schedules.put(id, {
        target: { kind: 'vessel' },
        ownProcedure: { title: id, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } }
      })
    const ids = Array.from({ length: 30 }, (_, i) => `job-${String(i).padStart(2, '0')}`)
    ids.forEach(yearly)
    const baseline = (id: string) => schedules.setBaseline(id, 1, { choice: 'baseline', date: '2025-06-01' })
    ids.slice(0, 12).forEach(baseline)
    const { run } = await enable()
    expect(run).toMatchObject({ outcome: 'succeeded', createdCount: 12, skippedCount: 18 })
    expect(run!.details.filter((d) => d.outcome === 'skipped' && d.reasons.length)).toHaveLength(18)
    baseline(ids[12]!)
    expect(generation.evaluateDefinitions([ids[12]!], 'change')).toMatchObject({ createdCount: 1 })
  })

  it('creates one task the moment a reading crosses the threshold (D22)', () => {
    const HOUR = 3600
    const read = (hours: number) => {
      now += 1000
      meters.observeManually({ principal: 'ann' }, 'hours', {
        physicalReading: hours * HOUR,
        observedAt: new Date(now).toISOString()
      })
    }
    meters.put('hours', { componentId: unitFor(db), displayName: 'Engine hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    schedules.put('oil', {
      target: { kind: 'vessel' },
      meterId: 'hours',
      ownProcedure: { title: 'Oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } }
    })
    schedules.setBaseline('oil', 1, { choice: 'baseline', cumulativeReading: 900 * HOUR })
    alreadyEnabled()
    generation.start()
    read(999)
    expect(tasks()).toEqual([])
    read(1001)
    const [id] = tasks()
    expect(generation.runs().items[0]).toMatchObject({ trigger: 'meter', createdCount: 1 })
    expect(schedules.openOccurrence('oil')!.due.usage).toBe(1000 * HOUR)
    read(1001)
    timers.advanceTo('2027-01-02T00:05:00Z')
    generation.stop()
    generation.start()
    expect(tasks()).toEqual([id])
  })

  it('creates no work overnight while turned off (D69)', () => {
    annual('due', '2027-01-02')
    generation.start()
    timers.advanceTo('2027-01-03T00:00:00Z')
    expect(tasks()).toEqual([])
  })

  it('keeps one task when triggers overlap (D22, D70)', async () => {
    annual('one', '2027-01-01')
    annual('two', '2027-01-01')
    alreadyEnabled()
    const unsubscribe = core.onChanges(() => {
      unsubscribe()
      generation.evaluateDefinitions(['one', 'two'], 'change')
      void generation.runNow()
    })
    const outer = await generation.runNow()
    expect(tasks()).toHaveLength(2)
    expect(outer).toMatchObject({ createdCount: 1, reusedCount: 1 })
  })
})
