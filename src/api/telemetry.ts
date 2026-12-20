// Feeds connected meters from this vessel's Signal K data.
import type { ServerAPI } from '@signalk/server-api'
import type { Meter } from '../domain/types.js'
import type { Services } from '../service/services.js'

/** Running time changes every second. Storing one sample a minute is plenty. */
const MIN_INTERVAL_MS = 60_000

export class Telemetry {
  #unsubscribes: Array<() => void> = []
  #stopListening: () => void = () => {}
  #meters = new Map<string, Meter[]>()
  #signature = ''
  /** The next value at which work could appear, by meter. Recomputed after any change. */
  #thresholds = new Map<string, number>()
  /** The last sample passed on for each meter, whatever became of it. */
  #stored = new Map<string, { at: number; value: number }>()
  /** Why the last sample was refused, by meter, so that a feed doesn't fill the log. */
  #refused = new Map<string, string>()

  constructor(
    private readonly app: ServerAPI,
    private readonly services: Services
  ) {}

  start() {
    this.#subscribe()
    this.#stopListening = this.services.core.onChanges((changes) => {
      this.#thresholds.clear()
      if (changes.some((c) => c.type === 'shipkeeperMeters')) this.#subscribe()
    })
  }

  stop() {
    this.#stopListening()
    this.#unsubscribes.forEach((u) => u())
    this.#unsubscribes = []
  }

  #subscribe() {
    this.#meters = new Map()
    for (const meter of this.services.meters.list()) {
      if (meter.path !== null) this.#meters.set(meter.path, [...(this.#meters.get(meter.path) ?? []), meter])
    }
    const signature = [...this.#meters.keys()].sort().join('\n')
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
          for (const { path, value } of update.values) this.#sample(path as string, value, update.timestamp as string)
        }
      }
    )
  }

  #sample(path: string, value: unknown, timestamp: string | undefined) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return
    for (const meter of this.#meters.get(path) ?? []) {
      try {
        const units = unitsOf(this.app, path)
        if (units !== undefined && units !== meter.quantity.unit) continue
        if (this.#worthStoring(meter.id, value)) {
          this.#stored.set(meter.id, { at: this.services.core.clock.now().getTime(), value })
          this.services.meters.observeSignalK(meter.id, value, timestamp ?? new Date().toISOString())
          this.#refused.delete(meter.id)
        }
      } catch (error) {
        const { message } = error as Error
        if (this.#refused.get(meter.id) === message) continue
        this.#refused.set(meter.id, message)
        this.app.error(`Could not record a reading for ${meter.displayName}: ${message}`)
      }
    }
  }

  /**
   * One sample a minute, plus any that matters sooner: the first decrease, and a
   * value that makes work due. The limit holds even while a meter awaits review.
   */
  #worthStoring(id: string, value: number): boolean {
    const last = this.#stored.get(id)
    if (!last || this.services.core.clock.now().getTime() - last.at >= MIN_INTERVAL_MS) return true
    if (value === last.value || this.#refused.has(id)) return false
    const { physicalReading, currentOffset, reviewPending } = this.services.meters.get(id)
    if (reviewPending) return false
    if (physicalReading === null || value < physicalReading) return true
    return value + currentOffset >= this.#threshold(id, physicalReading + currentOffset)
  }

  /** The lowest due or lead point above the stored reading. */
  #threshold(meterId: string, cumulative: number): number {
    let next = this.#thresholds.get(meterId)
    if (next === undefined) {
      next = Infinity
      for (const d of this.services.schedules.list({ status: 'active' })) {
        if (d.meterId !== meterId) continue
        const { usage } = this.services.schedules.forecast(d.id).due
        if (usage === null) continue
        for (const point of [usage - d.usageLead, usage]) if (point > cumulative && point < next) next = point
      }
      this.#thresholds.set(meterId, next)
    }
    return next
  }
}

export function unitsOf(app: ServerAPI, path: string): string | undefined {
  return (app.getMetadata?.(`vessels.self.${path}`) as { units?: string } | undefined)?.units
}
