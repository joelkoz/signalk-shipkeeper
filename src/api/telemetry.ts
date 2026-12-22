// Reads connected meters: from Signal K's history if there is one, or else the
// last value received.
import type { ServerAPI } from '@signalk/server-api'
import type { Services } from '../service/services.js'
import { type Sample, lastRecorded, unlessAborted } from './history.js'

/** A provider this far behind the live value isn't recording the path. */
const HISTORY_LAG_MS = 10 * 60_000
/** How long to wait for the history of one meter, and of all of them on one night. */
const LIMITS = { meter: 30_000, pass: 5 * 60_000 }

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
  #reading: AbortController | null = null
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
      for (const [id, path] of this.#paths) if (before.get(id) !== path) void this.#enqueue(() => this.#read(id))
    })
  }

  stop() {
    // Only this server run knows these values, and Signal K forgets them too.
    for (const [id, path] of this.#paths) {
      const live = this.#live.get(path)
      if (live && !this.#refused.has(id)) this.#record(id, path, live)
    }
    this.#stopped = true
    this.#reading?.abort()
    this.#stopListening()
    this.#unsubscribes.forEach((u) => u())
    this.#unsubscribes = []
  }

  /** Reads every connected meter. One that can't be read leaves the others, and never rejects. */
  readAll(): Promise<void> {
    return this.#enqueue(async () => {
      const end = performance.now() + this.limits.pass
      for (const id of [...this.#paths.keys()]) {
        if (this.#stopped) return
        await this.#read(id, end - performance.now())
      }
    })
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

  async #read(id: string, remaining = Infinity) {
    const path = this.#paths.get(id)
    if (path === undefined) return
    const recorded = remaining > 0 ? await this.#fromHistory(id, path, Math.min(remaining, this.limits.meter)) : null
    // The meter may have been removed or connected to another path meanwhile.
    if (this.#stopped || this.#paths.get(id) !== path) return
    const isNew = (sample: Sample | null | undefined): sample is Sample => !!sample && this.services.meters.isNewSample(id, sample.at)
    const live = this.#live.get(path)
    const useHistory = isNew(recorded) && !(live && live.at - recorded.at > HISTORY_LAG_MS)
    const sample = useHistory ? recorded : live
    if (isNew(sample)) this.#record(id, path, sample)
    else this.#waiting.add(id)
  }

  /** Null if there is no provider, or it has nothing new or doesn't answer in time. */
  async #fromHistory(id: string, path: string, limit: number): Promise<Sample | null> {
    if (!this.app.getHistoryApi) return null
    const { meters, core } = this.services
    const reading = (this.#reading = new AbortController())
    const timer = setTimeout(() => reading.abort(new Error('It did not answer in time')), limit)
    try {
      // Rejects if no provider is installed, which is nothing to report.
      const history = await unlessAborted(reading.signal, () => this.app.getHistoryApi!()).catch(() => null)
      if (!history) return null
      const newest = meters.newestSample(id)
      const since = newest === null ? null : Date.parse(newest)
      return await lastRecorded(history, path, { since, now: core.clock.now().getTime(), signal: reading.signal })
    } catch (error) {
      if (this.#stopped) return null
      this.app.error(`Signal K history could not be read for ${path}. ShipKeeper uses the last value received instead.`)
      // What a provider reports may name its server or account.
      this.app.debug(messageOf(error))
      return null
    } finally {
      clearTimeout(timer)
      this.#reading = null
    }
  }

  #record(id: string, path: string, { value, at }: Sample) {
    try {
      const { meters } = this.services
      const units = unitsOf(this.app, path)
      if (units !== undefined && units !== meters.quantity(id).unit) return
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
