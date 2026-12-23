// Reads connected meters: from Signal K's history if there is one, or else the
// last value received. Every night, before a retry or a check of the schedules that
// someone asked for, on request, and when someone is about to use a reading.
import type { ServerAPI } from '@signalk/server-api'
import type { SignalKSample } from '../domain/types.js'
import type { ReadOutcome } from '../service/generation.js'
import type { Services } from '../service/services.js'
import { type Sample, lastRecorded, unlessAborted } from './history.js'

/** A provider this far behind the live value isn't recording the path. */
const HISTORY_LAG_MS = 10 * 60_000
/** How long to wait for the history of one meter, of all of them together, and of one while a person or the other meters wait. */
const LIMITS = { meter: 30_000, pass: 5 * 60_000, short: 3_000 }
/** The live value of the latest reading may have come between two samples of the history, so look a little further back. */
const LOOK_BACK_MS = 24 * 60 * 60_000

export class Telemetry {
  #unsubscribes: Array<() => void> = []
  #stopListening: () => void = () => {}
  /** The path of every connected meter, by meter. */
  #paths = new Map<string, string>()
  #signature = ''
  /** The last value received on each path. Equipment that is switched off, or a restart, clears it from Signal K. */
  #live = new Map<string, Sample>()
  /**
   * Meters that had nothing new when they were read. They take the next value that
   * arrives, which has the hours run since, even if they are never seen at night.
   */
  #waiting = new Set<string>()
  /** Meters whose last value was refused. They wait for a new one once the meter is changed. */
  #refused = new Set<string>()
  /** Meters are read one at a time. */
  #queue: Promise<void> = Promise.resolve()
  #reading = new Set<AbortController>()
  #stopped = false

  constructor(
    private readonly app: ServerAPI,
    private readonly services: Services,
    private readonly limits = LIMITS
  ) {}

  start() {
    this.#paths = this.#connected()
    for (const id of this.#paths.keys()) if (this.services.meters.newestSample(id) === null) this.#waiting.add(id)
    this.#subscribe()
    this.#stopListening = this.services.core.onChanges((changes) => {
      const changed = changes.filter((c) => c.type === 'shipkeeperMeters').map((c) => c.id)
      if (!changed.length) return
      for (const id of changed) if (this.#refused.delete(id)) this.#waiting.add(id)
      const before = this.#paths
      this.#paths = this.#connected()
      this.#subscribe()
      for (const [id, path] of this.#paths) if (before.get(id) !== path) void this.#enqueue(async () => void (await this.#read(id, this.limits.meter, true)))
    })
  }

  stop() {
    // Only this server run knows these values, and Signal K forgets them too.
    for (const [id, path] of this.#paths) {
      const live = this.#live.get(path)
      if (live && !this.#refused.has(id)) this.#record(id, path, live)
    }
    this.#stopped = true
    for (const reading of this.#reading) reading.abort()
    this.#stopListening()
    this.#unsubscribes.forEach((u) => u())
    this.#unsubscribes = []
  }

  /**
   * Reads every connected meter. One that can't be read leaves the others, and
   * never rejects. A history that is slow for one meter must not hold up the
   * rest, so those without any new value by then get more time at the end.
   */
  async readAll(): Promise<ReadOutcome> {
    // What stands if it is stopped or breaks off.
    let outcome: ReadOutcome = 'incomplete'
    await this.#enqueue(async () => {
      const end = performance.now() + this.limits.pass
      const slow: string[] = []
      const outcomes = new Set<ReadOutcome>()
      for (const id of [...this.#paths.keys()]) {
        if (this.#stopped) return
        const read = await this.#read(id, Math.min(this.limits.short, end - performance.now()))
        read === 'incomplete' ? slow.push(id) : outcomes.add(read)
      }
      for (const id of slow) {
        if (this.#stopped) return
        outcomes.add(await this.#read(id, Math.min(this.limits.meter, end - performance.now()), true))
      }
      outcome = outcomes.has('incomplete') ? 'incomplete' : outcomes.has('noHistory') ? 'noHistory' : 'complete'
    })
    return outcome
  }

  /**
   * What Signal K shows for a meter now. It records nothing, and doesn't wait
   * for a nightly reading that is under way. Null if neither source knows (D88).
   */
  async latest(id: string): Promise<SignalKSample | null> {
    const path = this.#paths.get(id)
    if (path === undefined) return null
    const { meters } = this.services
    const newest = meters.newestSample(id)
    const recorded = await this.#fromHistory(path, newest === null ? null : Date.parse(newest) - LOOK_BACK_MS, this.limits.short, () => {})
    // Stopped, or connected to another path meanwhile.
    if (this.#stopped || this.#paths.get(id) !== path || !this.#unitFits(id, path)) return null
    return this.#choose(id, path, recorded ?? null)
  }

  #enqueue(work: () => Promise<void>): Promise<void> {
    this.#queue = this.#queue
      .then(() => (this.#stopped ? undefined : work()))
      .catch((error: unknown) => this.app.error(`Could not read the meters: ${messageOf(error)}`))
    return this.#queue
  }

  #connected(): Map<string, string> {
    return new Map(this.services.meters.list().flatMap(({ id, path }) => (path === null ? [] : [[id, path]])))
  }

  #subscribe() {
    const signature = [...new Set(this.#paths.values())].sort().join('\n')
    if (signature === this.#signature) return
    this.#signature = signature
    this.#unsubscribes.forEach((u) => u())
    this.#unsubscribes = []
    if (!signature) return
    this.app.subscriptionmanager.subscribe(
      {
        context: 'vessels.self',
        subscribe: signature.split('\n').map((path) => ({ path, period: 1000, policy: 'fixed' }))
      } as never,
      this.#unsubscribes,
      (error) => this.app.error(String(error)),
      (delta) => {
        for (const update of delta.updates) {
          if (!('values' in update)) continue
          for (const { path, value } of update.values) this.#receive(path as string, value, update.timestamp as string)
        }
      }
    )
  }

  #receive(path: string, value: unknown, timestamp: string | undefined) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return
    const now = this.services.core.clock.now().getTime()
    const sample = { value, at: Math.min(Date.parse(timestamp ?? '') || now, now) }
    this.#live.set(path, sample)
    for (const id of this.#waiting) {
      if (this.#paths.get(id) === path && this.services.meters.isNewSample(id, sample.at)) this.#record(id, path, sample)
    }
  }

  /** incomplete is worth another try. Only the last one reports why, and waits for the next value received. */
  async #read(id: string, limit: number, isLast = false): Promise<ReadOutcome> {
    const path = this.#paths.get(id)
    if (path === undefined) return 'complete'
    const newest = this.services.meters.newestSample(id)
    const problems: string[] = []
    const recorded = limit > 0 ? await this.#fromHistory(path, newest === null ? null : Date.parse(newest), limit, (problem) => problems.push(problem)) : null
    // The meter may have been removed or connected to another path meanwhile.
    if (this.#stopped || this.#paths.get(id) !== path) return 'complete'
    const sample = this.#choose(id, path, recorded ?? null)
    const isNew = sample !== null && this.services.meters.isNewSample(id, sample.at)
    const isIncomplete = !isNew && (problems.length > 0 || limit <= 0)
    if (isIncomplete && !isLast) return 'incomplete'
    for (const problem of problems) this.app.error(problem)
    if (isNew) this.#record(id, path, sample)
    else this.#waiting.add(id)
    if (isIncomplete) return 'incomplete'
    return recorded === undefined && sample === null ? 'noHistory' : 'complete'
  }

  /** The history goes first, unless only the live value is new or the history is far behind it. */
  #choose(id: string, path: string, recorded: Sample | null): SignalKSample | null {
    const live = this.#live.get(path)
    const isNew = (sample: Sample) => this.services.meters.isNewSample(id, sample.at)
    const useHistory = recorded && (isNew(recorded) ? !(live && live.at - recorded.at > HISTORY_LAG_MS) : !(live && isNew(live)))
    if (useHistory) return { ...recorded, source: 'history' }
    return live ? { ...live, source: 'live' } : null
  }

  #unitFits(id: string, path: string): boolean {
    const units = unitsOf(this.app, path)
    return units === undefined || units === this.services.meters.quantity(id).unit
  }

  /** Undefined if there is no provider. Null if it has nothing new, fails or doesn't answer in time. */
  async #fromHistory(path: string, since: number | null, limit: number, report: (problem: string) => void): Promise<Sample | null | undefined> {
    if (!this.app.getHistoryApi) return undefined
    const reading = new AbortController()
    this.#reading.add(reading)
    const timer = setTimeout(() => reading.abort(new Error('It did not answer in time')), limit)
    try {
      // Rejects if no provider is installed, which is nothing to report.
      const history = await unlessAborted(reading.signal, () => this.app.getHistoryApi!()).catch(() => {
        reading.signal.throwIfAborted()
        return null
      })
      if (!history) return undefined
      return await lastRecorded(history, path, { since, now: this.services.core.clock.now().getTime(), signal: reading.signal })
    } catch (error) {
      if (this.#stopped) return null
      report(`Signal K history could not be read for ${path}. ShipKeeper uses the last value received instead.`)
      // What a provider reports may name its server or account.
      this.app.debug(messageOf(error))
      return null
    } finally {
      clearTimeout(timer)
      this.#reading.delete(reading)
    }
  }

  #record(id: string, path: string, { value, at }: Sample) {
    try {
      const { meters } = this.services
      if (!this.#unitFits(id, path)) return
      meters.observeSignalK(id, value, new Date(at).toISOString())
      this.#waiting.delete(id)
    } catch (error) {
      this.#waiting.delete(id)
      this.#refused.add(id)
      this.app.error(`Could not record a reading from ${path}: ${messageOf(error)}`)
    }
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function unitsOf(app: ServerAPI, path: string): string | undefined {
  return (app.getMetadata?.(`vessels.self.${path}`) as { units?: string } | undefined)?.units
}
