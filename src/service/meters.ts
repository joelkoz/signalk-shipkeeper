// Logical meters: readings, review of decreases, and offsets across counter
// changes (D17 to D21, D65, D66).
import { dateAt } from '../domain/dates.js'
import type { MeterView } from '../domain/schedule.js'
import type {
  CurrentReading,
  Instant,
  LocalDate,
  Meter,
  MeterObservation,
  MeterOffset,
  Quality,
  Quantity,
  ServiceReading,
  SignalKSample,
  SourceMode
} from '../domain/types.js'
import type { Row } from '../storage/database.js'
import type { Caller, Core, ResourceVersion } from './core.js'
import { ServiceError, conflict, invalid, notFound } from './errors.js'
import { rejectManaged, requireAmount, requireInstant, requireText } from './input.js'

/** Units follow Signal K: seconds, metres, whole counts and cubic metres. */
export const STANDARD_UNITS = { runtime: 's', distance: 'm', cycles: 'count', volume: 'm3' } as const
/** Allowance for a client's clock running ahead of the server's. */
/** How far a client's clock may be ahead of the server's. */
export const CLOCK_SKEW_MS = 5 * 60_000

export interface MeterInput {
  revision?: number
  displayName?: string
  /** The component it measures (D17). */
  componentId?: string
  quantity?: { kind: Quantity['kind']; unit?: string; name?: string | null }
  sourceMode?: SourceMode
  path?: string | null
  maxAgeSeconds?: number | null
}
export interface ReadingInput {
  meterId: string
  physicalReading?: number | null
  quality: Quality
  observedAt?: Instant | null
  /** The counter period, when the date alone can't settle it. Null is the original period. */
  offsetId?: string | null
}
export interface ObserveResult {
  observationId: string
  status: 'accepted' | 'held'
  /** Whether this became the meter's current reading. */
  current: boolean
  /** The counter period it belongs to. Null is the original one, or still unknown while it is held. */
  offsetId: string | null
  meter: ResourceVersion
}
/** A reading that a person took, as recorded on the meter. */
export interface TakenReading extends Pick<ObserveResult, 'observationId' | 'status' | 'offsetId'> {
  meterId: string
  physicalReading: number
  observedAt: Instant
}
/** A sample that was suggested as the reading now. It is stored only if someone uses it. */
interface Suggestion {
  meterId: string
  path: string
  value: number
  at: number
  /** The last day it was suggested. The counter still showed it then, however old the sample is. */
  day: LocalDate
}
interface OffsetRow extends Row {
  id: string
  kind: MeterOffset['kind']
  effective_at: string
  previous_offset: number
  final_cumulative: number | null
  initial_physical: number | null
  offset_value: number
}

// Readings change without an edit, so what a client sends back for them is ignored.
const MANAGED = ['id', 'currentOffset'] as const
/** A history provider dates a value to the second, so the same one can come back that much later. */
const SAME_SAMPLE_MS = 1000
/** Suggested readings that were not used yet. Forms that were closed leave theirs behind. */
const MAX_SUGGESTIONS = 1000

/** Removes floating point noise from a sum of decimal readings. */
const tidy = (value: number) => Number(value.toPrecision(15))

export class Meters {
  #suggestions = new Map<string, Suggestion>()

  /** `changed` runs after commit when a reading or offset may affect schedules. `feed` is a reading that came from Signal K by itself. */
  constructor(
    private readonly core: Core,
    private readonly hooks: {
      changed(meterId: string, cause: 'reading' | 'feed' | 'offset'): void
      /** Runs `settle`, then follows up on services completed with these readings. */
      settling?(observationIds: string[], settle: () => void): void
      /** Runs in the same write as a reading entered by a person, unless a newer one is known (D87). */
      taken?(caller: Caller, reading: TakenReading): void
      /** The units Signal K reports for a path, if it knows them. */
      unitsOf?(path: string): string | undefined
    }
  ) {
    core.registerReader('shipkeeperMeters', (id) => (core.exists('shipkeeperMeters', id) ? this.get(id) : null))
  }

  list(): Meter[] {
    return this.core.db
      .all<{ id: string }>('SELECT id FROM meters ORDER BY display_name COLLATE NOCASE, id')
      .map((r) => this.get(r.id))
  }

  get(id: string): Meter {
    const row = this.core.row('shipkeeperMeters', id)
    const state = this.#state(row)
    const observation = state.observation
    const maxAge = row.max_age_seconds as number | null
    const observedAt = observation ? seenAt(observation) : null
    const age = observedAt === null ? 0 : this.core.clock.now().getTime() - Date.parse(observedAt)
    return {
      id,
      revision: row.revision as number,
      displayName: row.display_name as string,
      componentId: row.component_id as string,
      quantity: quantityOf(row),
      sourceMode: row.source_mode as SourceMode,
      path: row.path as string | null,
      maxAgeSeconds: maxAge,
      currentObservationId: row.current_observation_id as string | null,
      currentOffset: state.offset,
      physicalReading: state.physical,
      cumulativeReading: state.cumulative,
      observedAt,
      source: (observation?.source as Meter['source'] | undefined) ?? null,
      freshness: !observation ? 'missing' : maxAge !== null && age > maxAge * 1000 ? 'stale' : 'current',
      reviewPending: this.#held(id) !== undefined
    }
  }

  /** What scheduling needs to know about a meter. */
  view(id: string): MeterView {
    const row = this.core.row('shipkeeperMeters', id)
    const state = this.#state(row)
    return {
      cumulative: state.cumulative,
      offset: state.offset,
      observedAt: state.observation ? seenAt(state.observation) : null,
      maxAgeSeconds: row.max_age_seconds as number | null,
      counterStart: this.#offsets(id).findLast((o) => o.kind !== 'adjustment')?.initial_physical ?? 0
    }
  }

  /**
   * What the meter has shown, newest first, with each total as it counts now. A
   * counter that was reset or replaced showed its final total at that moment.
   */
  totals(id: string): Array<{ at: Instant; total: number }> {
    const { reset, cumulative } = this.#state(this.core.row('shipkeeperMeters', id))
    const offsets = this.#offsets(id)
    const readings = this.core.db
      .all("SELECT * FROM observations WHERE meter_id = ? AND status = 'accepted'", id)
      .map((o) => ({ at: o.observed_at as Instant, total: tidy((o.physical_reading as number) + this.#offsetOf(o, offsets)) }))
    const changes = offsets
      .filter((o) => o.kind !== 'adjustment')
      .map((o) => ({ at: o.effective_at, total: o.id === reset?.id ? cumulative! : o.final_cumulative! }))
    return [...readings, ...changes].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.total - a.total))
  }

  /** What a number on the counter in use now means in cumulative usage. */
  cumulativeOf(id: string, physical: number): number {
    return tidy(physical + this.view(id).offset)
  }

  quantity(id: string): Quantity {
    return quantityOf(this.core.row('shipkeeperMeters', id))
  }

  #offsets(meterId: string): OffsetRow[] {
    return this.core.db.all<OffsetRow>('SELECT * FROM meter_offsets WHERE meter_id = ? ORDER BY effective_at', meterId)
  }

  #held(meterId: string, source?: string): Row | undefined {
    return this.core.db.get(
      `SELECT * FROM observations WHERE meter_id = ? AND status = 'held' AND (? IS NULL OR source = ?)
       ORDER BY observed_at LIMIT 1`,
      meterId,
      source ?? null,
      source ?? null
    )
  }

  /**
   * An adjustment recalibrates the current reading. A counter reset after that
   * reading means the counter has since shown its confirmed starting value.
   */
  #state(row: Row) {
    const offsets = this.#offsets(row.id as string)
    const observation =
      row.current_observation_id === null
        ? undefined
        : this.core.db.get('SELECT * FROM observations WHERE id = ?', row.current_observation_id!)
    const offset = offsets.at(-1)?.offset_value ?? 0
    // By period, not time: the old counter can be read at the very moment it is replaced.
    const own = observation ? offsets.findIndex((o) => o.id === observation.offset_id) : -1
    const reset = offsets.slice(own + 1).findLast((o) => o.kind !== 'adjustment')
    const physical = reset ? reset.initial_physical! : ((observation?.physical_reading as number | undefined) ?? null)
    return { observation, offset, reset, physical, cumulative: physical === null ? null : tidy(physical + offset) }
  }

  put(id: string, input: MeterInput): ResourceVersion {
    return this.core.write(() => {
      const current = this.core.exists('shipkeeperMeters', id) ? this.get(id) : null
      if (current) {
        if (!input.revision) throw conflict('alreadyExists', 'A meter with this ID already exists')
        this.core.expect('shipkeeperMeters', id, input.revision)
      } else if (input.revision) throw notFound('meter', id)
      rejectManaged({ ...input, id: (input as { id?: string }).id }, current ?? { id }, MANAGED)

      const displayName = requireText(input.displayName ?? current?.displayName, 'displayName')
      const quantity = input.quantity ? checkQuantity(input.quantity, 'quantity') : current?.quantity
      if (!quantity) throw invalid('quantity', 'Choose what this meter measures')
      const sourceMode = input.sourceMode ?? current?.sourceMode
      if (!sourceMode) throw invalid('sourceMode', 'Choose where readings come from')
      let path = input.path === undefined ? (current?.path ?? null) : input.path
      if (sourceMode === 'manual') {
        if (input.path) throw invalid('path', 'A manual meter has no Signal K path')
        path = null
      } else {
        path = requireText(path, 'path')
        if (/^vessels\./.test(path)) throw invalid('path', 'Leave out the vessel. Meters read this vessel only.')
        const units = this.hooks.unitsOf?.(path)
        if (units !== undefined && units !== quantity.unit) {
          throw invalid('path', `This path reports ${units}, but the meter needs ${quantity.unit}`, 'incompatibleUnit')
        }
      }
      const maxAge = input.maxAgeSeconds === undefined ? (current?.maxAgeSeconds ?? null) : input.maxAgeSeconds
      if (maxAge !== null) requireAmount(maxAge, 'maxAgeSeconds', { whole: true, positive: true })
      if (input.componentId === null) throw invalid('componentId', 'Choose the equipment it measures')
      const componentId = input.componentId ?? current?.componentId
      if (!componentId) throw invalid('componentId', 'Choose the equipment it measures')
      // Only a replacement moves it (D17). A meter added to the wrong unit is deleted and added again.
      if (current && componentId !== current.componentId) {
        throw conflict('meterStaysWithEquipment', 'A meter stays with the equipment it measures. To put it on another unit, delete it and add it there.')
      }
      this.#checkMeasured(id, componentId, quantity)

      const values = [displayName, quantity.kind, quantity.unit, quantity.name, sourceMode, path, maxAge, componentId]
      if (!current) {
        this.core.db.run(
          `INSERT INTO meters (display_name, quantity_kind, unit, quantity_name, source_mode, path, max_age_seconds,
           component_id, id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ...values,
          id
        )
        this.core.touch('shipkeeperMeters', id)
        return { type: 'shipkeeperMeters', id, revision: 1 }
      }
      if (!sameQuantity(quantity, current.quantity) && this.#used(id)) {
        throw conflict('meterInUse', 'What a meter measures cannot change once it has readings or schedules')
      }
      this.core.db.run(
        `UPDATE meters SET display_name = ?, quantity_kind = ?, unit = ?, quantity_name = ?, source_mode = ?,
         path = ?, max_age_seconds = ?, component_id = ? WHERE id = ?`,
        ...values,
        id
      )
      const version = this.core.bump('shipkeeperMeters', id)
      if (maxAge !== current.maxAgeSeconds) this.#changed(id, 'reading')
      return version
    })
  }

  /** A component has at most one meter of each quantity (D17). */
  #checkMeasured(id: string, componentId: string, quantity: Quantity) {
    if (!this.core.exists('shipkeeperComponents', componentId)) throw invalid('componentId', 'No component with this ID')
    const taken = this.core.db.get(
      `SELECT display_name FROM meters WHERE component_id = ? AND quantity_kind = ? AND unit = ?
       AND ifnull(quantity_name, '') = ifnull(?, '') AND id <> ?`,
      componentId,
      quantity.kind,
      quantity.unit,
      quantity.name,
      id
    )
    if (taken) {
      throw conflict('meterKindTaken', `This equipment already has a meter of this kind: ${taken.display_name as string}`)
    }
  }

  /**
   * The meter of this quantity that a component's schedules use: the
   * component's own, or else that of the closest unit it is part of (D84).
   */
  meterFor(componentId: string, quantity: Quantity): string | null {
    const row = this.core.db.get<{ id: string }>(
      `WITH RECURSIVE up(id, depth) AS (
         SELECT ?, 0
         UNION ALL SELECT c.parent_id, up.depth + 1 FROM components c JOIN up ON c.id = up.id
         WHERE c.parent_id IS NOT NULL AND up.depth < 100)
       SELECT m.id FROM up JOIN meters m ON m.component_id = up.id
       WHERE m.quantity_kind = ? AND m.unit = ? AND ifnull(m.quantity_name, '') = ifnull(?, '')
       ORDER BY up.depth LIMIT 1`,
      componentId,
      quantity.kind,
      quantity.unit,
      quantity.name ?? null
    )
    return row?.id ?? null
  }

  #references(id: string) {
    const count = (table: string) =>
      Number(this.core.db.get(`SELECT count(*) AS n FROM ${table} WHERE meter_id = ?`, id)!.n)
    const due = (table: string) =>
      Number(this.core.db.get(`SELECT count(*) AS n FROM ${table} WHERE due ->> '$.meterId' = ?`, id)!.n)
    const underReview = Number(
      this.core.db.get("SELECT count(*) AS n FROM definitions WHERE conflict ->> '$.proposedService.details.reading.meterId' = ?", id)!.n
    )
    const second = Number(
      this.core.db.get('SELECT count(*) AS n FROM completions c JOIN observations o ON o.id = c.second_observation_id WHERE o.meter_id = ?', id)!.n
    )
    const reminders = Number(this.core.db.get("SELECT count(*) AS n FROM definitions WHERE reading_meter_id = ? AND completed_by_reading = 1 AND status <> 'retired'", id)!.n)
    // A starting point the owner gave as a reading on this meter is evidence too.
    const startingPoints = Number(this.core.db.get("SELECT count(*) AS n FROM definitions WHERE initial ->> '$.meterId' = ?", id)!.n)
    return {
      schedules: count('definitions'),
      startingPoints,
      services: count('completions') + second + underReview,
      deadlines: due('tasks') + due('occurrences'),
      reminders,
      readings: count('observations')
    }
  }
  #used(id: string): boolean {
    return Object.values(this.#references(id)).some((n) => n > 0)
  }

  /**
   * Readings go with a meter that nothing recorded depends on. Service history,
   * due points and starting points never do. Schedules that only use it lose it,
   * and find another one by the usual rule (D84), so a meter added to the wrong
   * unit can be deleted and added again.
   */
  remove(id: string, expectedRevision: number): void {
    this.core.write(() => {
      this.core.expect('shipkeeperMeters', id, expectedRevision)
      const { startingPoints, services, deadlines, reminders } = this.#references(id)
      if (startingPoints || services || deadlines) {
        throw conflict(
          'inUse',
          `This meter is used by ${services} services, ${deadlines} due points and ${startingPoints} starting points`,
          { services, deadlines, startingPoints }
        )
      }
      if (reminders) throw conflict('inUse', 'Delete the reminder to read this meter first', { reminders })
      for (const { id: definitionId } of this.core.db.all<{ id: string }>('SELECT id FROM definitions WHERE reading_meter_id = ?', id)) {
        this.core.db.run('UPDATE definitions SET reading_meter_id = NULL, completed_by_reading = 0 WHERE id = ?', definitionId)
        this.core.bump('shipkeeperDefinitions', definitionId)
      }
      for (const { id: taskId } of this.core.db.all<{ id: string }>('SELECT id FROM tasks WHERE reading_meter_id = ?', id)) {
        this.core.db.run('UPDATE tasks SET reading_meter_id = NULL WHERE id = ?', taskId)
        this.core.bump('shipkeeperTasks', taskId)
      }
      for (const { id: definitionId } of this.core.db.all<{ id: string }>('SELECT id FROM definitions WHERE meter_id = ?', id)) {
        this.core.db.run('UPDATE definitions SET meter_id = NULL, meter_chosen = 0 WHERE id = ?', definitionId)
        this.core.bump('shipkeeperDefinitions', definitionId)
      }
      this.core.db.run('UPDATE meters SET current_observation_id = NULL WHERE id = ?', id)
      this.core.db.run('UPDATE observations SET offset_id = NULL WHERE meter_id = ?', id)
      this.core.db.run('DELETE FROM meter_offsets WHERE meter_id = ?', id)
      this.core.db.run('DELETE FROM observations WHERE meter_id = ?', id)
      this.core.db.run('DELETE FROM meters WHERE id = ?', id)
      this.core.touch('shipkeeperMeters', id)
    })
  }

  /** Records a reading entered by a person. Refused on a read-only feed (D19). */
  observeManually(
    caller: Caller,
    meterId: string,
    input: { physicalReading: number; observedAt: Instant; offsetId?: string | null }
  ): ObserveResult {
    return this.core.write(() => {
      const row = this.core.row('shipkeeperMeters', meterId)
      if (row.source_mode === 'signalk') {
        throw conflict('readOnlyMeter', 'This meter is read only from Signal K. Adjust its offset instead.')
      }
      const observedAt = requireInstant(input.observedAt, 'observedAt')
      if (Date.parse(observedAt) > this.core.clock.now().getTime() + CLOCK_SKEW_MS) {
        throw invalid('observedAt', 'A reading cannot be in the future')
      }
      const result = this.#observe(row, { ...input, observedAt, source: 'manual', path: null, recorder: caller.principal })!
      // One that waits for review was taken all the same. An older one says nothing about now.
      if (result.current || result.status === 'held') {
        const { observationId, status, offsetId } = result
        this.hooks.taken?.(caller, { meterId, physicalReading: input.physicalReading, observedAt, observationId, status, offsetId })
      }
      return result
    })
  }

  /** When the newest sample from the meter's path was taken, whatever became of it. */
  newestSample(meterId: string): Instant | null {
    return this.core.db.get<{ at: Instant | null }>(
      `SELECT max(ifnull(confirmed_at, observed_at)) AS at FROM observations
       WHERE meter_id = ?1 AND (source_path = (SELECT path FROM meters WHERE id = ?1)
         OR (source = 'manual' AND confirmed_at IS NOT NULL))`,
      meterId
    )!.at
  }

  /** Whether a sample was taken after every one known, discarded ones included. */
  isNewSample(meterId: string, at: number): boolean {
    const newest = this.newestSample(meterId)
    return newest === null || at > Date.parse(newest) + SAME_SAMPLE_MS
  }

  /**
   * Records a sample from the configured path if the counter has moved.
   * Otherwise it only notes when the same number was last seen (D21). Null means
   * it was known already, or older than the current reading.
   */
  observeSignalK(meterId: string, physicalReading: number, observedAt: Instant): ObserveResult | null {
    return this.core.write(() => {
      const row = this.core.row('shipkeeperMeters', meterId)
      if (row.source_mode === 'manual') return null
      const now = this.core.clock.now().getTime()
      const at = Math.min(Date.parse(observedAt) || now, now)
      // Compared with discarded readings too, or they would come back the next night.
      if (!this.isNewSample(meterId, at)) return null
      return this.#observe(row, {
        physicalReading,
        observedAt: new Date(at).toISOString(),
        source: 'signalk',
        path: row.path as string,
        recorder: null
      })
    })
  }

  /**
   * What to suggest as the reading now, given what Signal K shows (D88). Stores
   * nothing. A new sample gets the ID it is stored under once a service uses it.
   */
  currentReading(meterId: string, sample: SignalKSample | null): CurrentReading {
    const row = this.core.row('shipkeeperMeters', meterId)
    const { observation, reset, physical, cumulative, offset } = this.#state(row)
    const whole = row.quantity_kind === 'cycles'
    const seen = observation === undefined ? null : seenAt(observation)
    if (sample && row.path !== null && !(whole && !Number.isInteger(sample.value))) {
      const { source, value } = sample
      const observedAt = new Date(sample.at).toISOString()
      // One from before the latest reading or counter change says nothing about now.
      if (this.isNewSample(meterId, sample.at) && !(seen !== null && observedAt <= seen) && !(reset && observedAt < reset.effective_at)) {
        const total = tidy(value + offset)
        const needsReview = this.#held(meterId) !== undefined || (physical !== null && value < physical) || total < 0
        return {
          meterId, source, physicalReading: value, observedAt, needsReview,
          cumulativeReading: needsReview ? null : total,
          observationId: needsReview ? null : this.#suggest({ meterId, path: row.path as string, value, at: sample.at })
        }
      }
      // Signal K has nothing newer than the latest reading, which came from there.
      if (observation && !reset && !this.#held(meterId) && this.newestSample(meterId) === seen) {
        this.#suggest({ meterId, path: row.path as string, value: physical!, at: sample.at }, observation.id as string)
        return { meterId, source, physicalReading: physical, cumulativeReading: cumulative, observedAt: seen, observationId: observation.id as string, needsReview: false }
      }
    }
    return {
      meterId, source: physical === null ? null : 'stored', physicalReading: physical, cumulativeReading: cumulative,
      observedAt: seen, observationId: reset ? null : ((observation?.id as string | undefined) ?? null), needsReview: this.#held(meterId) !== undefined
    }
  }

  /** Notes that this was suggested as the reading of today, under a stored reading's ID or a new one. */
  #suggest(suggestion: Omit<Suggestion, 'day'>, storedId?: string): string {
    const same = ([, s]: [string, Suggestion]) => s.meterId === suggestion.meterId && s.path === suggestion.path && s.at === suggestion.at && s.value === suggestion.value
    const id = storedId ?? [...this.#suggestions].find(same)?.[0] ?? this.core.newId()
    this.#suggestions.delete(id)
    if (this.#suggestions.size >= MAX_SUGGESTIONS) this.#suggestions.delete(this.#suggestions.keys().next().value!)
    this.#suggestions.set(id, { ...suggestion, day: dateAt(this.core.instant(), this.core.clock.timeZone()) })
    return id
  }

  /**
   * Stores the sample that was suggested under this ID, unless the meter has the
   * number already. Null if the ID is that of a stored reading. A newer reading
   * may have arrived since. The sample is then kept as an earlier one, as long as
   * the counter still only goes up.
   */
  storeSuggested(observationId: string, serviceDate: LocalDate | null, field = 'observationId'): ObserveResult | null {
    if (this.core.db.get('SELECT 1 FROM observations WHERE id = ?', observationId)) return null
    const suggestion = this.#suggestions.get(observationId)
    const gone = 'This reading is not available any more. Read the meter again.'
    if (!suggestion) throw new ServiceError(404, 'notFound', gone, { [field]: gone })
    if (serviceDate === null || !this.wasSeenOn(observationId, serviceDate)) {
      throw invalid(field, 'Signal K did not show this reading on the service date')
    }
    return this.core.write(() => {
      const { meterId, path, value, at } = suggestion
      const row = this.core.row('shipkeeperMeters', meterId)
      if (row.path !== path) throw invalid(field, 'The Signal K path of this meter has changed. Read the meter again.')
      const observedAt = new Date(at).toISOString()
      const [from, until] = [new Date(at - SAME_SAMPLE_MS).toISOString(), new Date(at + SAME_SAMPLE_MS).toISOString()]
      const discarded = this.core.db.get(
        "SELECT 1 FROM observations WHERE meter_id = ? AND status = 'dismissed' AND source_path = ? AND physical_reading = ? AND observed_at BETWEEN ? AND ?",
        meterId, path, value, from, until
      )
      const contradicted = () => invalid(field, 'The meter has another reading now, or one that waits for review. Read the meter again.')
      if (discarded || this.#held(meterId)) throw contradicted()

      const offsets = this.#offsets(meterId)
      const { observation } = this.#state(row)
      const late = (observation !== undefined && observedAt < seenAt(observation)) || offsets.some((o) => o.kind !== 'adjustment' && o.effective_at > observedAt)
      /** The counter that an offset belongs to. Adjustments recalibrate the same one. */
      const counter = (index: number) => offsets.slice(0, index + 1).findLastIndex((o) => o.kind !== 'adjustment')
      const own = counter(offsets.findLastIndex((o) => o.effective_at <= observedAt))
      const near = (where: string) => {
        const o = this.core.db.get(`SELECT * FROM observations WHERE meter_id = ? AND status = 'accepted' AND ${where} LIMIT 1`, meterId, until)
        return o && counter(offsets.findIndex((f) => f.id === o.offset_id)) === own ? o : undefined
      }
      // A new one is judged by the current reading, as when it was suggested. An earlier one has to fit between those around it.
      const before = late ? near('observed_at <= ? ORDER BY observed_at DESC') : undefined
      const after = late ? near('observed_at > ? ORDER BY observed_at') : undefined
      const number = (o: Row) => o.physical_reading as number
      const isCurrent = observation !== undefined && number(observation) === value && (observation.observed_at as string) <= until && seenAt(observation) >= from
      const contradicts = (after && number(after) < value) || (before && (number(before) > value || (number(before) < value && seenAt(before) > until)))
      if (!isCurrent && contradicts) throw contradicted()
      const known = isCurrent ? observation : before && number(before) === value && (after || seenAt(before) >= from) ? before : after && number(after) === value ? after : undefined
      if (known) {
        return {
          observationId: known.id as string, status: 'accepted', current: known.id === row.current_observation_id,
          offsetId: known.offset_id as string | null, meter: this.#version(row)
        }
      }
      const result = this.#observe(row, { physicalReading: value, observedAt, source: 'signalk', path, recorder: null, suggestedId: observationId })!
      if (result.status === 'held') throw contradicted()
      return result
    })
  }

  #observe(
    row: Row,
    sample: {
      physicalReading: number
      observedAt: Instant
      source: 'manual' | 'signalk'
      path: string | null
      recorder: string | null
      offsetId?: string | null
      /** Someone was shown this Signal K sample and used it, so it is stored under this ID even if a newer one is known. */
      suggestedId?: string
    }
  ): ObserveResult | null {
    const meterId = row.id as string
    const cause = sample.source === 'signalk' && !sample.suggestedId ? 'feed' : 'reading'
    const value = requireAmount(sample.physicalReading, 'physicalReading', { whole: row.quantity_kind === 'cycles' })
    const { observation, physical, reset } = this.#state(row)
    const offsets = this.#offsets(meterId)
    const lastReset = offsets.findLast((o) => o.kind !== 'adjustment')
    const newest = [observation && seenAt(observation), lastReset?.effective_at].reduce(
      (a, b) => (b !== undefined && (a === undefined || b > a) ? b : a),
      undefined
    )
    const late = newest !== undefined && sample.observedAt < newest
    if (sample.source === 'signalk') {
      if (!sample.suggestedId && (late || (observation && seenAt(observation) === sample.observedAt))) return null
    } else if (observation?.source === 'manual' && observation.observed_at === sample.observedAt && observation.physical_reading === value) {
      const offsetId = this.currentPeriod(meterId)
      return { observationId: observation.id as string, status: 'accepted', current: true, offsetId, meter: this.#version(row) }
    }

    const held = !late && (this.#held(meterId, sample.source) !== undefined || (physical !== null && value < physical))
    if (sample.source === 'signalk') {
      // After a reset, the current reading is still one of the old counter.
      const last = held ? this.#heldReadings(meterId).findLast((o) => o.source === 'signalk') : reset ? undefined : observation
      if (!late && last?.physical_reading === value && sample.observedAt > seenAt(last)) return this.#confirm(row, last, sample.observedAt, cause)
    }
    const named = sample.offsetId === undefined ? undefined : this.periodOf(meterId, sample.observedAt, sample.offsetId)
    if (named && !late && sample.offsetId !== this.currentPeriod(meterId)) throw offsetChanged()
    // One that was suggested has the total that was shown, with the latest adjustment of its counter.
    let own = offsets.findLastIndex((o) => o.effective_at <= sample.observedAt)
    while (offsets[own + 1]?.kind === 'adjustment') own++
    const offset = named ? named.offset : late && sample.suggestedId ? offsets[own] : late ? this.#offsetAt(meterId, sample.observedAt) : offsets.at(-1)
    // A held reading waits for the owner to say which counter it came from.
    if (!held && value + (offset?.offset_value ?? 0) < 0) {
      throw invalid('physicalReading', 'With this offset, cumulative usage would be negative. Correct the offset first.')
    }
    const id = sample.suggestedId ?? this.core.newId()
    this.core.db.run(
      `INSERT INTO observations (id, meter_id, physical_reading, source, source_path, observed_at, recorded_at,
       recorder_id, status, offset_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      meterId,
      value,
      sample.source,
      sample.path,
      sample.observedAt,
      this.core.instant(),
      sample.recorder,
      held ? 'held' : 'accepted',
      held ? null : (offset?.id ?? null)
    )
    if (held) {
      // Keep the first and newest held samples, however long the review takes.
      if (sample.source === 'signalk') {
        const between = this.#heldReadings(meterId).filter((o) => o.source === 'signalk').slice(1, -1)
        // One from a new path can be older than those that wait. It is not lost either.
        for (const o of between) if (o.id !== id) this.core.db.run('DELETE FROM observations WHERE id = ?', o.id!)
      }
      this.core.touch('shipkeeperMeters', meterId)
      return { observationId: id, status: 'held', current: false, offsetId: null, meter: this.#version(row) }
    }
    if (!late) {
      this.#makeCurrent(meterId, id)
      this.#changed(meterId, cause)
    }
    return { observationId: id, status: 'accepted', current: !late, offsetId: offset?.id ?? null, meter: this.#version(row) }
  }

  #version = (row: Row): ResourceVersion => ({
    type: 'shipkeeperMeters',
    id: row.id as string,
    revision: this.core.revision('shipkeeperMeters', row.id as string)
  })

  /** Readings are data, not edits, so they leave the meter's revision alone. */
  #makeCurrent(meterId: string, observationId: string) {
    this.core.db.run('UPDATE meters SET current_observation_id = ? WHERE id = ?', observationId, meterId)
    this.core.touch('shipkeeperMeters', meterId)
  }

  /** Signal K still shows the number of this reading, so there is nothing to add to the history. */
  #confirm(row: Row, observation: Row, at: Instant, cause: 'reading' | 'feed'): ObserveResult {
    const meterId = row.id as string
    this.core.db.run('UPDATE observations SET confirmed_at = ? WHERE id = ?', at, observation.id!)
    this.core.touch('shipkeeperMeters', meterId)
    const current = observation.status === 'accepted'
    // A reading that was too old to judge by may count again.
    if (current) this.#changed(meterId, cause)
    return {
      observationId: observation.id as string,
      status: current ? 'accepted' : 'held',
      current,
      offsetId: observation.offset_id as string | null,
      meter: this.#version(row)
    }
  }

  #changed(meterId: string, cause: 'reading' | 'feed' | 'offset') {
    this.core.db.onCommit(() => this.hooks.changed(meterId, cause))
  }

  observations(meterId: string, limit = 100): MeterObservation[] {
    this.core.row('shipkeeperMeters', meterId)
    return this.#shown(meterId, this.core.db.all('SELECT * FROM observations WHERE meter_id = ? ORDER BY observed_at DESC, id LIMIT ?', meterId, limit))
  }

  observation(id: string): MeterObservation {
    const row = this.core.db.get('SELECT * FROM observations WHERE id = ?', id)
    if (!row) throw notFound('reading', id)
    return this.#shown(row.meter_id as string, [row])[0]!
  }

  #shown(meterId: string, rows: Row[]): MeterObservation[] {
    const offsets = new Map(this.#offsets(meterId).map((o) => [o.id, o.offset_value]))
    return rows.map((r) => ({
        id: r.id as string,
        meterId,
        physicalReading: r.physical_reading as number,
        source: r.source as 'manual' | 'signalk',
        sourcePath: r.source_path as string | null,
        observedAt: r.observed_at as string,
        confirmedAt: r.confirmed_at as string | null,
        recordedAt: r.recorded_at as string,
        recorderId: r.recorder_id as string | null,
        status: r.status as MeterObservation['status'],
        offsetId: r.offset_id as string | null,
        cumulativeReading:
          r.status === 'accepted' ? tidy((r.physical_reading as number) + (offsets.get(r.offset_id as string) ?? 0)) : null
      }))
  }

  offsets(meterId: string): MeterOffset[] {
    this.core.row('shipkeeperMeters', meterId)
    return this.#offsets(meterId).map((o) => ({
      id: o.id,
      meterId,
      kind: o.kind,
      effectiveAt: o.effective_at,
      reason: o.reason as string,
      recorderId: o.recorder_id as string | null,
      recordedAt: o.recorded_at as string,
      previousOffset: o.previous_offset,
      finalCumulative: o.final_cumulative,
      initialPhysical: o.initial_physical,
      offset: o.offset_value
    }))
  }

  /**
   * Discards readings that were wrong: the held ones, or the last accepted one
   * when that was the mistake. Held readings that fit what remains are accepted.
   */
  dismissReadings(
    meterId: string,
    expectedRevision: number,
    discard: 'held' | 'lastAccepted' = 'held',
    observationId?: string,
    reviewedIds?: string[]
  ): ResourceVersion {
    return this.core.write(() => {
      this.core.expect('shipkeeperMeters', meterId, expectedRevision)
      const row = this.core.row('shipkeeperMeters', meterId)
      const held = this.#heldReadings(meterId)
      this.#requireReviewed(held, reviewedIds)
      if (discard === 'held' && !held.length) {
        throw conflict('nothingToReview', 'This meter has no readings waiting for review')
      }
      const current = row.current_observation_id as string | null
      if (discard === 'lastAccepted') {
        const { observation, reset } = this.#state(row)
        if (!observation) throw conflict('nothingToReview', 'This meter has no accepted reading')
        // Readings don't change the revision, so the caller has to say which one it saw.
        if (!observationId) throw invalid('observationId', 'Say which reading to take back')
        if (observationId !== current) {
          throw conflict('newerReading', 'A newer reading has arrived. Look at it before taking one back.', { currentObservationId: current })
        }
        if (reset) {
          throw conflict('resetConfirmed', 'The counter was changed after that reading. Adjust the offset instead.')
        }
      }
      const affected = [...held.map((o) => o.id as string), ...(discard === 'lastAccepted' ? [current!] : [])]
      this.#settle(affected, () => {
        if (discard === 'lastAccepted') {
          this.#dismiss(current!)
          const previous = this.core.db.get<{ id: string }>(
            "SELECT id FROM observations WHERE meter_id = ? AND status = 'accepted' ORDER BY ifnull(confirmed_at, observed_at) DESC, recorded_at DESC LIMIT 1",
            meterId
          )
          this.core.db.run('UPDATE meters SET current_observation_id = ? WHERE id = ?', previous?.id ?? null, meterId)
        }
        const { physical } = this.#state(this.core.row('shipkeeperMeters', meterId))
        const offset = this.#offsets(meterId).at(-1)
        for (const o of this.#accept(meterId, held, physical ?? 0, offset)) {
          this.#dismiss(o.id as string)
        }
      })
      const { cumulative } = this.#state(this.core.row('shipkeeperMeters', meterId))
      if (cumulative !== null && cumulative < 0) {
        throw negativeUsage()
      }
      this.#changed(meterId, 'reading')
      return this.core.bump('shipkeeperMeters', meterId)
    })
  }

  #heldReadings(meterId: string): Row[] {
    return this.core.db.all("SELECT * FROM observations WHERE meter_id = ? AND status = 'held' ORDER BY observed_at, id", meterId)
  }

  /**
   * Readings don't change the revision, so a caller says which ones it showed.
   * A feed's own samples don't count, because it keeps sending new ones.
   */
  #requireReviewed(held: Row[], reviewedIds: string[] | undefined) {
    if (!reviewedIds) return
    const unseen = held.filter((o) => o.source === 'manual' && !reviewedIds.includes(o.id as string))
    if (unseen.length) {
      throw conflict('newerReading', 'Another reading was entered meanwhile. Look at it before you decide.', {
        observationIds: unseen.map((o) => o.id)
      })
    }
  }

  /** A service completed with this reading keeps the number, but it counts toward no total. */
  #dismiss(observationId: string) {
    this.core.db.run("UPDATE observations SET status = 'dismissed' WHERE id = ?", observationId)
    this.core.db.run('UPDATE completions SET offset_value = NULL, cumulative_reading = NULL WHERE observation_id = ?', observationId)
  }

  #settle(observationIds: string[], settle: () => void) {
    if (this.hooks.settling) this.hooks.settling(observationIds, settle)
    else settle()
  }

  /**
   * Accepts the readings that never go below the one before, and returns the rest.
   * Refuses to judge one that only the offset makes impossible, because it may be right.
   */
  #accept(meterId: string, readings: Row[], from: number, offset: OffsetRow | undefined): Row[] {
    const refused: Row[] = []
    const applied = offset?.offset_value ?? 0
    let last = from
    for (const o of readings) {
      const value = o.physical_reading as number
      if (value < last) {
        refused.push(o)
        continue
      }
      if (value + applied < 0) throw negativeUsage()
      this.core.db.run("UPDATE observations SET status = 'accepted', offset_id = ? WHERE id = ?", offset?.id ?? null, o.id!)
      // A service completed with this reading was waiting for the same answer.
      this.core.db.run(
        'UPDATE completions SET offset_value = ?, cumulative_reading = ? WHERE observation_id = ?',
        applied,
        tidy(value + applied),
        o.id!
      )
      this.#makeCurrent(meterId, o.id as string)
      last = value
    }
    return refused
  }

  /** Recalibrates the meter without touching its source, readings or services. */
  adjustOffset(
    caller: Caller,
    meterId: string,
    input: { expectedRevision: number; offset: number; reason: string; effectiveAt?: Instant }
  ): ResourceVersion {
    return this.core.write(() => {
      this.core.expect('shipkeeperMeters', meterId, input.expectedRevision)
      if (!Number.isFinite(input.offset)) throw invalid('offset', 'Enter a number')
      const row = this.core.row('shipkeeperMeters', meterId)
      if (row.quantity_kind === 'cycles' && !Number.isInteger(input.offset)) {
        throw invalid('offset', 'Must be a whole number')
      }
      const { physical, observation, reset } = this.#state(row)
      if (physical !== null && physical + input.offset < 0) throw invalid('offset', 'Cumulative usage cannot be negative')
      const id = this.#insertOffset(caller, meterId, 'adjustment', input, input.offset, null, null)
      if (observation && !reset) this.core.db.run('UPDATE meter_offsets SET observation_id = ? WHERE id = ?', observation.id!, id)
      return this.#afterOffset(meterId)
    })
  }

  /** Confirms that the counter was reset or replaced (D20). */
  confirmReset(
    caller: Caller,
    meterId: string,
    input: {
      expectedRevision: number
      kind: 'reset' | 'replacement'
      effectiveAt: Instant
      reason: string
      finalCumulative: number
      initialPhysical: number
      reviewedIds?: string[]
    }
  ): ResourceVersion {
    return this.core.write(() => {
      this.core.expect('shipkeeperMeters', meterId, input.expectedRevision)
      this.#requireReviewed(this.#heldReadings(meterId), input.reviewedIds)
      const row = this.core.row('shipkeeperMeters', meterId)
      const whole = row.quantity_kind === 'cycles'
      const final = requireAmount(input.finalCumulative, 'finalCumulative', { whole })
      const initial = requireAmount(input.initialPhysical, 'initialPhysical', { whole })
      const { observation, cumulative } = this.#state(row)
      if (cumulative !== null && final < cumulative) {
        throw invalid('finalCumulative', 'Cannot be less than the last accepted cumulative reading')
      }
      const effectiveAt = requireInstant(input.effectiveAt, 'effectiveAt')
      if (observation && effectiveAt < seenAt(observation)) {
        throw invalid('effectiveAt', 'The change must come after the last accepted reading')
      }
      const offset = this.#insertOffset(caller, meterId, input.kind, input, tidy(final - initial), final, initial)
      this.#releaseHeld(meterId, effectiveAt, offset, initial)
      return this.#afterOffset(meterId)
    })
  }

  #insertOffset(
    caller: Caller,
    meterId: string,
    kind: MeterOffset['kind'],
    input: { reason: string; effectiveAt?: Instant },
    offset: number,
    final: number | null,
    initial: number | null
  ): string {
    const now = this.core.instant()
    const effectiveAt = input.effectiveAt === undefined ? now : requireInstant(input.effectiveAt, 'effectiveAt')
    if (effectiveAt > now) throw invalid('effectiveAt', 'Cannot be in the future')
    const previous = this.#offsets(meterId).at(-1)
    if (previous && effectiveAt <= previous.effective_at) {
      throw invalid('effectiveAt', 'Must come after the previous offset change')
    }
    const id = this.core.newId()
    this.core.db.run(
      `INSERT INTO meter_offsets (id, meter_id, kind, effective_at, reason, recorder_id, recorded_at,
       previous_offset, final_cumulative, initial_physical, offset_value) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      meterId,
      kind,
      effectiveAt,
      requireText(input.reason, 'reason'),
      caller.principal,
      now,
      previous?.offset_value ?? 0,
      final,
      initial,
      offset
    )
    return id
  }

  /**
   * Reconsiders held readings against the new counter. Earlier ones were not from
   * it. Once one doesn't fit, it and the later ones stay for another review.
   */
  #releaseHeld(meterId: string, effectiveAt: Instant, offsetId: string, initialPhysical: number) {
    const held = this.#heldReadings(meterId)
    this.#settle(held.map((o) => o.id as string), () => {
      const offset = this.#offsets(meterId).find((o) => o.id === offsetId)
      const later: Row[] = []
      for (const o of held) {
        if (seenAt(o) >= effectiveAt) later.push(o)
        else this.#dismiss(o.id as string)
      }
      let last = initialPhysical
      const misfit = later.findIndex((o) => {
        const below = (o.physical_reading as number) < last
        last = o.physical_reading as number
        return below
      })
      this.#accept(meterId, misfit < 0 ? later : later.slice(0, misfit), initialPhysical, offset)
    })
  }

  #afterOffset(meterId: string): ResourceVersion {
    this.#changed(meterId, 'offset')
    return this.core.bump('shipkeeperMeters', meterId)
  }

  /**
   * The offset of an earlier reading. An adjustment recalibrates the reading that
   * was current then, so it still applies once a newer one has arrived.
   */
  #offsetOf(observation: Row, offsets = this.#offsets(observation.meter_id as string)): number {
    const adjusted = offsets.findLast((o) => o.observation_id === observation.id)
    return (adjusted ?? offsets.find((o) => o.id === observation.offset_id))?.offset_value ?? 0
  }

  /**
   * A counter period named for a reading taken at `observedAt`. Later adjustments
   * recalibrate the same counter. A counter fitted later can't have shown it.
   */
  periodOf(meterId: string, observedAt: Instant, offsetId: string | null): { offset: OffsetRow | undefined } {
    const offsets = this.#offsets(meterId)
    const named = offsets.findIndex((o) => o.id === offsetId)
    const own = offsets.findLastIndex((o) => o.effective_at <= observedAt)
    if (offsetId !== null && named < 0) throw notFound('meter period', offsetId)
    if (named < own || offsets.slice(own + 1, named + 1).some((o) => o.kind !== 'adjustment')) {
      throw invalid('reading.offsetId', 'That counter was not in use when the reading was taken')
    }
    return { offset: offsets[named] }
  }

  /** The counter period in use now. Null is the original one. */
  currentPeriod(meterId: string): string | null {
    return this.#offsets(meterId).at(-1)?.id ?? null
  }

  #offsetAt(meterId: string, instant: Instant): OffsetRow | undefined {
    return this.#offsets(meterId).findLast((o) => o.effective_at <= instant)
  }

  /**
   * Turns a service reading into a snapshot, applying the offset of the counter
   * in use at the time exactly once (D66). If the date can't identify that
   * counter, the caller must choose or record the reading as unknown. The same
   * reading may be waiting for review on the meter. It then has no total yet.
   */
  serviceReading(input: ReadingInput, serviceDate: LocalDate | null, observed?: Pick<ObserveResult, 'observationId' | 'status'> | null): ServiceReading {
    const row = this.core.row('shipkeeperMeters', input.meterId)
    const base = { meterId: input.meterId, quality: input.quality, unit: row.unit as string, observationId: observed?.observationId ?? null }
    if (input.quality === 'unknown') {
      if (input.physicalReading != null) throw invalid('reading.physicalReading', 'Leave empty when the reading is unknown')
      return { ...base, physicalReading: null, offset: null, cumulativeReading: null }
    }
    const physical = requireAmount(input.physicalReading, 'reading.physicalReading', {
      whole: row.quantity_kind === 'cycles'
    })
    if (observed?.status === 'held') return { ...base, physicalReading: physical, offset: null, cumulativeReading: null }
    const offset = this.#servicePeriod(input, serviceDate)
    const cumulative = tidy(physical + offset)
    if (cumulative < 0) throw invalid('reading.physicalReading', 'Cumulative usage cannot be negative')
    return { ...base, physicalReading: physical, offset, cumulativeReading: cumulative }
  }

  #servicePeriod(input: ReadingInput, serviceDate: LocalDate | null): number {
    const offsets = this.#offsets(input.meterId)
    if (input.offsetId === undefined && input.observedAt) {
      const at = requireInstant(input.observedAt, 'reading.observedAt')
      if (serviceDate !== null && dateAt(at, this.core.clock.timeZone()) !== serviceDate) {
        throw invalid('reading.observedAt', 'The reading was not taken on the service date')
      }
      return this.#offsetAt(input.meterId, at)?.offset_value ?? 0
    }
    const zone = this.core.clock.timeZone()
    // Dates are inclusive at both ends, so a change during the day leaves two candidates.
    const periods = [undefined, ...offsets].map((o, i) => ({
      id: o?.id ?? null,
      offset: o?.offset_value ?? 0,
      from: o ? dateAt(o.effective_at, zone) : null,
      through: offsets[i] ? dateAt(offsets[i].effective_at, zone) : null
    }))
    const possible = periods.filter(
      (p) =>
        serviceDate === null ||
        ((p.from === null || p.from <= serviceDate) && (p.through === null || serviceDate <= p.through))
    )
    if (input.offsetId !== undefined) {
      if (!periods.some((p) => p.id === input.offsetId)) throw notFound('meter period', String(input.offsetId))
      const chosen = possible.find((p) => p.id === input.offsetId)
      if (!chosen) throw invalid('reading.offsetId', 'That counter was not in use on the service date')
      return chosen.offset
    }
    if (possible.length === 1) return possible[0]!.offset
    throw new ServiceError(
      400,
      'ambiguousMeterPeriod',
      'The meter was changed, and the date does not settle which counter this reading came from',
      { 'reading.offsetId': 'Choose the counter in use, or record the reading as unknown' },
      { periods: possible }
    )
  }

  /**
   * The service's own copy of a reading just recorded on the meter. Its counter
   * was settled there. One taken before an adjustment has the adjusted total.
   */
  recordedReading(meterId: string, physicalReading: number, observed: Pick<ObserveResult, 'observationId' | 'status'>): ServiceReading {
    return observed.status === 'held'
      ? this.serviceReading({ meterId, physicalReading, quality: 'actual' }, null, observed)
      : this.readingFromObservation(observed.observationId, meterId)
  }

  /**
   * Whether the counter showed this reading on a day. Signal K can confirm the
   * same number for days, and it is the current one on any day it was suggested (D88).
   */
  wasSeenOn(observationId: string, day: LocalDate): boolean {
    const o = this.core.db.get('SELECT * FROM observations WHERE id = ?', observationId)
    const zone = this.core.clock.timeZone()
    const suggestion = this.#suggestions.get(observationId)
    if (!o && !suggestion) return true
    const first = dateAt(o ? (o.observed_at as Instant) : new Date(suggestion!.at).toISOString(), zone)
    const last = o ? dateAt(seenAt(o), zone) : first
    return first <= day && day <= (suggestion && suggestion.day > last ? suggestion.day : last)
  }

  /** Snapshots an existing observation for a service, without creating a new one (D64). */
  readingFromObservation(observationId: string, meterId: string): ServiceReading {
    const o = this.core.db.get('SELECT * FROM observations WHERE id = ?', observationId)
    if (!o) throw notFound('reading', observationId)
    if (o.meter_id !== meterId) throw invalid('observationId', 'That reading belongs to a different meter')
    if (o.status !== 'accepted') {
      throw invalid('observationId', o.status === 'held' ? 'That reading is waiting for review' : 'That reading was discarded')
    }
    const row = this.core.row('shipkeeperMeters', meterId)
    const physical = o.physical_reading as number
    const { offset: currentOffset, reset } = this.#state(row)
    const isCurrent = row.current_observation_id === o.id && !reset
    const offset = isCurrent ? currentOffset : this.#offsetOf(o)
    if (physical + offset < 0) throw invalid('observationId', 'With this offset, cumulative usage would be negative')
    return {
      meterId,
      quality: 'actual',
      unit: row.unit as string,
      physicalReading: physical,
      offset,
      cumulativeReading: tidy(physical + offset),
      observationId
    }
  }
}

export const offsetChanged = () =>
  invalid('reading.offsetId', 'The offset of this meter has changed since. Check the total before you save.')
const negativeUsage = () =>
  conflict('negativeUsage', 'With this offset, a reading that remains would bring cumulative usage below zero. Correct the offset first.')

/** When an observation's number was last seen on the counter. */
const seenAt = (observation: Row) => (observation.confirmed_at ?? observation.observed_at) as Instant

const quantityOf = (row: Row): Quantity => ({
  kind: row.quantity_kind as Quantity['kind'],
  unit: row.unit as string,
  name: row.quantity_name as string | null
})

export const sameQuantity = (a: Quantity, b: Quantity) => a.kind === b.kind && a.unit === b.unit && a.name === b.name

export function checkQuantity(
  input: { kind: Quantity['kind']; unit?: string; name?: string | null },
  field: string
): Quantity {
  if (input.kind === 'custom') {
    return {
      kind: 'custom',
      unit: requireText(input.unit, `${field}.unit`),
      name: requireText(input.name, `${field}.name`)
    }
  }
  const unit = STANDARD_UNITS[input.kind]
  if (input.unit !== undefined && input.unit !== unit) {
    throw invalid(`${field}.unit`, `This quantity is stored in ${unit}. Convert the value first.`, 'incompatibleUnit')
  }
  if (input.name) throw invalid(`${field}.name`, 'Only custom quantities are named')
  return { kind: input.kind, unit, name: null }
}
