// Automatic task generation: when definitions are evaluated, and what is kept
// about each run. Schedules decides what each evaluation creates.
import { addDays, dateAt } from '../domain/dates.js'
import type { Instant, LocalDate } from '../domain/types.js'
import type { Row } from '../storage/database.js'
import type { Core } from './core.js'
import { ServiceError, invalid, notFound } from './errors.js'
import { requireAmount } from './input.js'
import type { EvaluationResult, Schedules } from './schedules.js'

export interface Timers {
  set(callback: () => void, ms: number): unknown
  clear(handle: unknown): void
}
const globalTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms).unref(),
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout)
}

export interface GenerationSettings {
  revision: number
  installationId: string
  enabled: boolean
  retentionDays: number
  raisePriorityAfterDays: number | null
  serverTimeZone: string
  vesselDate: LocalDate
  nightlyTime: string
  mcpEnabled: boolean
}
export interface SettingsInput {
  expectedRevision: number
  enabled?: boolean
  retentionDays?: number
  raisePriorityAfterDays?: number | null
  mcpEnabled?: boolean
}

type VesselTrigger = 'enable' | 'startup' | 'nightly' | 'manual' | 'retry'
export type RunTrigger = VesselTrigger | 'meter' | 'change'
export interface OutcomeCounts {
  createdCount: number
  reactivatedCount: number
  raisedCount: number
  reusedCount: number
  forecastCount: number
  skippedCount: number
  failedCount: number
}
/** One definition's result. A failure's reason is its error text. */
export type RunDetail = Omit<EvaluationResult, 'reasons'> & { reasons: string[] }
export interface RunSummary extends OutcomeCounts {
  id: string
  trigger: RunTrigger
  startedAt: Instant
  finishedAt: Instant | null
  outcome: 'running' | 'succeeded' | 'partial' | 'failed'
  originRunId: string | null
  attempt: number
  error: string | null
}
export interface GenerationRun extends RunSummary {
  details: RunDetail[]
}
/**
 * What reading every meter came to. incomplete: a history failed or was too slow,
 * and Signal K had nothing new either. noHistory: the server has no history
 * provider, and Signal K has no value for some meter.
 */
export type ReadOutcome = 'complete' | 'incomplete' | 'noHistory'
/** Whether some connected meters could not be read, not in time, or have never had a reading. */
export interface MetersRead {
  metersPending: boolean
}
/** A run that someone asked for, by Run Now or by turning generation on. It reads the meters first. */
export type RequestedRun = GenerationRun & MetersRead
export interface RunPage {
  items: RunSummary[]
  total: number
  page: number
  pageSize: number
}
/** What a run would do now. `taskId` is null for work it would create. */
export interface GenerationPreview extends OutcomeCounts {
  evaluatedAt: Instant
  details: RunDetail[]
}

/** The one unresolved failure (D72). */
export interface GenerationWarning {
  failedAt: Instant
  runId: string
  /** Only a successful vessel-wide run clears it. */
  vesselWide: boolean
  /** Definitions still failing in narrower evaluations. */
  definitionIds: string[]
  message: string
}
interface RetryState {
  originRunId: string
  attemptsUsed: number
  nextRetryAt: Instant | null
}
export interface GenerationStatus {
  /** The last successful vessel-wide run. */
  lastSuccessAt: Instant | null
  failure: GenerationWarning | null
  /** `nextAttempt` is null once the retries are exhausted. */
  retry: (RetryState & { nextAttempt: number | null }) | null
}

type NewRun = Pick<RunSummary, 'id' | 'startedAt' | 'originRunId' | 'attempt'> & { trigger: RunTrigger }
interface Evaluated {
  details: RunDetail[]
  /** Generation was turned off before every definition was evaluated. */
  stopped: boolean
  /** Why the run as a whole broke. */
  error?: string
}

/** Whether the reading ran at all, and whether some meter could not be read. */
interface ReadResult {
  worked: boolean
  missing: boolean
}

const MINUTE = 60_000
const DAY = 86_400_000
const NIGHTLY_TIME = '00:05'
const MAX_RETRIES = 3
const RETRY_DELAY = 15 * MINUTE
/** Leaves history plugins time to start before a missed reading is made up for. */
const CATCH_UP_DELAY = 2 * MINUTE
/** How long someone waits for the meters. The webapp and many other clients give up on an answer after 30 seconds. */
const READING_WAIT = 20_000
// Waking hourly also notices a corrected clock, a changed time zone, or sleep.
const MAX_WAIT = 60 * MINUTE
const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 200
const WARNING =
  'ShipKeeper could not check every maintenance schedule, so some tasks may be missing. Open the run history in ShipKeeper for details.'

const later = (from: Instant, ms: number): Instant => new Date(Date.parse(from) + ms).toISOString()
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const parse = <T>(json: unknown): T | null => (json === null ? null : (JSON.parse(json as string) as T))

/** The zone's offset from UTC at an instant, in milliseconds. */
function offsetAt(time: number, timeZone: string): number {
  const fields = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric'
  }).formatToParts(time)
  const get = (type: string) => Number(fields.find((f) => f.type === type)!.value)
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return local - Math.floor(time / 1000) * 1000
}

/**
 * When the nightly run falls on a date. If the clock shows 00:05 twice this is
 * the first, and if it skips 00:05 this is five minutes into the new day.
 */
function nightlyTimeOn(date: LocalDate, timeZone: string): number {
  const local = Date.parse(`${date}T${NIGHTLY_TIME}:00Z`)
  const before = local - offsetAt(local - DAY, timeZone)
  const after = local - offsetAt(local + DAY, timeZone)
  const matches = (time: number) => time + offsetAt(time, timeZone) === local
  return !matches(before) && matches(after) ? after : before
}

function countOutcomes(details: Array<Pick<EvaluationResult, 'outcome'>>): OutcomeCounts {
  const count = (outcome: EvaluationResult['outcome']) => details.filter((d) => d.outcome === outcome).length
  return {
    createdCount: count('created'),
    reactivatedCount: count('reactivated'),
    raisedCount: count('raised'),
    reusedCount: count('reused'),
    forecastCount: count('forecast'),
    skippedCount: count('skipped'),
    failedCount: count('failed')
  }
}

export class Generation {
  readonly #core: Core
  readonly #schedules: Pick<Schedules, 'evaluate'>
  readonly #timers: Timers
  readonly #onWarning: (warning: GenerationWarning | null) => void
  /** Settings changed or a run finished, so clients should read the status again. */
  readonly #onChange: () => void
  readonly #readMeters: (() => Promise<ReadOutcome>) | undefined
  #timer: unknown
  /** Set from a failure that was reported until everything that was due is done. */
  #isTroubled = false
  /** After a failure, nothing is tried before this. It leaves storage time to recover. */
  #notBefore = 0
  /** When to make up for a startup run that failed. */
  #startupAt = Infinity
  #nextNightly = 0
  /** When to read the meters, if that was missed last night or one never had a reading. */
  #catchUpAt = Infinity
  /** Until then, history plugins may still be starting. */
  #historyReadyAt = 0
  /** The reading of the meters that is under way. */
  #reading: Promise<ReadResult> | null = null
  /** The Run Now that is under way. */
  #manual: Promise<RequestedRun> | null = null
  /** Set while Run Now waits for the meters. It checks every schedule after that. */
  #runFollows = false
  /**
   * Set after a Run Now that went on without some meters, until the reading that may still
   * bring them is over. That also checks their schedules while generation is off (D124).
   */
  #isOwed = false
  /** Ends the wait of everyone who waits for the meters. */
  readonly #waiting = new Set<() => void>()
  /** Set while started. */
  #unsubscribe: (() => void) | null = null

  constructor(
    core: Core,
    schedules: Pick<Schedules, 'evaluate'>,
    options: {
      timers?: Timers
      onWarning(warning: GenerationWarning | null): void
      onChange?(): void
      /** Reads the meters connected to Signal K. Each night starts with it, whether or not generation is on. So do a retry, Run Now and turning generation on. */
      readMeters?(): Promise<ReadOutcome>
    }
  ) {
    this.#core = core
    this.#schedules = schedules
    this.#timers = options.timers ?? globalTimers
    this.#onWarning = (warning) => options.onWarning(warning)
    this.#onChange = () => options.onChange?.()
    this.#readMeters = options.readMeters
  }

  // Settings

  settings(): GenerationSettings {
    const row = this.#settingsRow()
    return {
      revision: row.revision as number,
      installationId: row.installation_id as string,
      enabled: row.enabled === 1,
      retentionDays: row.retention_days as number,
      raisePriorityAfterDays: row.raise_after_days as number | null,
      serverTimeZone: this.#core.clock.timeZone(),
      vesselDate: this.#core.vesselDate(),
      nightlyTime: NIGHTLY_TIME,
      mcpEnabled: row.mcp_enabled === 1
    }
  }

  /**
   * `run` is the immediate evaluation when this turned generation on, otherwise
   * null. The meters are read before that, while generation is still off, so a
   * stop or another change meanwhile leaves it off.
   */
  async updateSettings(input: SettingsInput): Promise<{ settings: GenerationSettings; run: RequestedRun | null }> {
    this.#refuseTransaction()
    const check = () => {
      this.#core.expectAll([{ type: 'settings', revision: input.expectedRevision }])
      const current = this.settings()
      const retentionDays =
        input.retentionDays === undefined
          ? current.retentionDays
          : requireAmount(input.retentionDays, 'retentionDays', { whole: true, positive: true })
      const raiseAfter = input.raisePriorityAfterDays === undefined ? current.raisePriorityAfterDays : input.raisePriorityAfterDays
      if (raiseAfter !== null) requireAmount(raiseAfter, 'raisePriorityAfterDays', { whole: true, positive: true })
      return { current, retentionDays, raiseAfter, enabled: input.enabled ?? current.enabled }
    }
    const { current, enabled } = check()
    const read = enabled && !current.enabled && this.#readMeters ? await this.readMetersNow() : { metersPending: false }
    const turnedOn = this.#core.write(() => {
      const { current, retentionDays, raiseAfter, enabled } = check()
      this.#core.db.run(
        'UPDATE settings SET enabled = ?, retention_days = ?, raise_after_days = ?, mcp_enabled = ?, revision = revision + 1',
        Number(enabled),
        retentionDays,
        raiseAfter,
        Number(input.mcpEnabled ?? current.mcpEnabled)
      )
      if (!enabled) this.#setRetry(null)
      if (retentionDays !== current.retentionDays) this.#prune()
      this.#core.db.onCommit(this.#onChange)
      return enabled && !current.enabled
    })
    const run = turnedOn ? this.#runVessel('enable') : null
    return { settings: this.settings(), run: run && { ...run, ...read } }
  }

  #settingsRow(): Row {
    return this.#core.db.get('SELECT * FROM settings')!
  }
  #enabled(): boolean {
    return this.#settingsRow().enabled === 1
  }

  // Scheduling

  start() {
    if (this.#unsubscribe) return
    this.#core.write(() => {
      this.#prune()
      if (!this.#recoverCrashedRuns() && !this.#dropMissingDefinitions()) {
        const { failure } = this.#scheduler()
        if (failure) this.#core.db.onCommit(() => this.#onWarning(failure))
      }
    })
    this.#unsubscribe = this.#core.onChanges((changes) => {
      if (changes.some((change) => change.type === 'shipkeeperDefinitions')) {
        this.#core.write(() => this.#dropMissingDefinitions())
      }
    })
    this.#planNightly(this.#core.clock.now().getTime())
    // If that can't be told, reading once too often does no harm.
    let due = this.#readMeters !== undefined
    this.#notBefore = 0
    this.#startupAt = Infinity
    try {
      this.#startUp()
    } catch (error) {
      this.#report(error)
      this.#startupAt = this.#core.clock.now().getTime() + RETRY_DELAY
    }
    try {
      due &&= this.#scheduler().lastReadingDate !== this.#core.vesselDate() || this.#hasUnreadMeter()
    } catch (error) {
      this.#report(error)
    }
    this.#historyReadyAt = this.#core.clock.now().getTime() + CATCH_UP_DELAY
    this.#catchUpAt = due ? this.#historyReadyAt : Infinity
    this.#arm()
  }

  stop() {
    this.#unsubscribe?.()
    this.#unsubscribe = null
    this.#disarm()
    this.#reading = null
    this.#isOwed = false
    for (const stop of this.#waiting) stop()
  }

  #disarm() {
    if (this.#timer !== undefined) this.#timers.clear(this.#timer)
    this.#timer = undefined
  }

  /**
   * Waits for whichever comes first: the next nightly run, a reading to make up
   * for or the next retry. Everything the scheduler does ends here, and nothing
   * may keep it from setting a timer, or no night would ever run again.
   */
  #arm() {
    this.#disarm()
    if (!this.#unsubscribe) return
    const now = this.#core.clock.now().getTime()
    let next = Math.min(this.#nextNightly, this.#catchUpAt, this.#startupAt)
    let longest = MAX_WAIT
    try {
      const retryAt = this.#scheduler().retry?.nextRetryAt
      if (retryAt) next = Math.min(next, Date.parse(retryAt))
    } catch (error) {
      this.#report(error)
      // A retry may be due that can't be seen now.
      longest = RETRY_DELAY
    }
    const wait = Math.max(next, this.#notBefore) - now
    this.#timer = this.#timers.set(() => this.#wake(), Math.min(Math.max(wait, 0), longest))
  }

  /** What was due still is, so it is tried again after a while. */
  #armAfterFailure() {
    this.#notBefore = this.#core.clock.now().getTime() + RETRY_DELAY
    this.#arm()
  }

  /** Fails unless a change can be stored. One that alters nothing would not reach a full disk. */
  #checkStorage() {
    this.#core.write(() => this.#core.db.run('UPDATE scheduler SET revision = revision + 1'))
  }

  /** Reports a failure of the scheduler once, however often it tries again. */
  #report(error: unknown) {
    if (this.#isTroubled) return
    this.#isTroubled = true
    this.#log(
      new Error(`Something went wrong with the automatic checks. ShipKeeper keeps trying, and reports this only once: ${messageOf(error)}`, { cause: error })
    )
  }

  /** For use where a failure to log must not stop the rest. */
  #log(error: unknown) {
    try {
      this.#core.db.onCallbackError(error)
    } catch {
      // There is nowhere left to say so.
    }
  }

  #wake() {
    this.#timer = undefined
    // Served its purpose, and would mislead if the clock was set back meanwhile.
    this.#notBefore = 0
    // Timers can fire a millisecond early. One look at the clock decides everything, or 00:05 could come halfway through.
    const now = this.#core.clock.now().getTime()
    const isReadingOfDay = now >= Math.min(this.#nextNightly, this.#catchUpAt)
    try {
      if (!this.#readMeters || !(isReadingOfDay || this.#isRetryDue(now))) return this.#work(now)
      // Nothing is read while it could not be stored. The meters are then read when the run can follow.
      this.#checkStorage()
    } catch (error) {
      this.#report(error)
      return this.#armAfterFailure()
    }
    let failed = false
    const session = this.#unsubscribe
    const isRunning = () => session !== null && this.#unsubscribe === session
    const read = () => {
      // A retry can come right after a startup, before the history plugins have started. The late reading is then still to come.
      if (isReadingOfDay) this.#catchUpAt = Infinity
      return this.#read()
    }
    // Never one that somebody asked for, which may have given up on a history that had not started yet.
    const reading = this.#reading?.then(() => (isRunning() ? read() : { worked: false })) ?? read()
    void reading
      .then(({ worked }) => {
        if (!worked || !isReadingOfDay || !isRunning()) return
        this.#core.write(() =>
          this.#core.db.run('UPDATE scheduler SET last_reading_date = ?, revision = revision + 1', this.#core.vesselDate())
        )
      })
      .catch((error: unknown) => {
        if (!isRunning()) return
        this.#report(error)
        // The reading of the day is still due, as far as anyone can tell later.
        this.#catchUpAt = now
        failed = true
      })
      // Schedules are checked either way. Nothing may run once the plugin stopped or started again.
      .then(() => {
        if (isRunning()) this.#work(this.#core.clock.now().getTime(), failed)
      })
  }

  /** Reads the meters, or joins the reading that is under way. */
  #read(): Promise<ReadResult> {
    if (this.#reading) return this.#reading
    const session = this.#unsubscribe
    const isEarly = this.#core.clock.now().getTime() < this.#historyReadyAt
    const reading = (async () => this.#readMeters!())()
      .then(
        (outcome) => ({ worked: true, missing: outcome === 'incomplete' || (outcome === 'noHistory' && isEarly) }),
        (error: unknown) => {
          if (this.#unsubscribe === session) this.#log(error)
          return { worked: false, missing: true }
        }
      )
      .then((result) => {
        // Once the history plugins have started, there may be more to find.
        if (isEarly && result.missing && session !== null && this.#unsubscribe === session) {
          this.#catchUpAt = Math.min(this.#catchUpAt, this.#historyReadyAt)
          // Without a timer, the scheduler is at work and sets the next one itself.
          if (this.#timer !== undefined) this.#arm()
        }
        return result
      })
      .finally(() => {
        if (this.#reading === reading) this.#reading = null
        // Unless the meters are read once more, now that the history plugins have started.
        if (this.#catchUpAt === Infinity) this.#isOwed = false
      })
    this.#reading = reading
    return reading
  }

  /**
   * Reads the meters for someone who is about to see or start a run (D70), but
   * keeps them waiting for 20 seconds at most. Slower meters are read afterwards.
   * It is not the reading of the day (D69): shortly after a startup, the history
   * plugins may not have started yet. Rejects if ShipKeeper stops.
   */
  async readMetersNow(): Promise<MetersRead> {
    if (!this.#readMeters) return { metersPending: false }
    let timer: unknown
    let stop = () => {}
    const late = new Promise<false>((done) => (timer = this.#timers.set(() => done(false), READING_WAIT)))
    const stopped = new Promise<never>((_, refuse) => {
      stop = () => refuse(new ServiceError(503, 'stopped', 'ShipKeeper stopped before it had read the meters'))
    })
    this.#waiting.add(stop)
    try {
      const result = await Promise.race([this.#read(), late, stopped])
      return { metersPending: !result || result.missing || this.#hasUnreadMeter() }
    } finally {
      this.#timers.clear(timer)
      this.#waiting.delete(stop)
    }
  }

  /** Whether a meter is connected to Signal K and has never had a reading from anywhere. */
  #hasUnreadMeter(): boolean {
    return (
      this.#core.db.get(
        'SELECT 1 AS found FROM meters WHERE path IS NOT NULL AND NOT EXISTS (SELECT 1 FROM observations WHERE meter_id = meters.id)'
      ) !== undefined
    )
  }

  /** Does what was due at `now`, and plans the next night from the same moment, so none falls between the two. `failed` is whether something before it did. */
  #work(now: number, failed = false) {
    try {
      let isChecked = true
      if (now >= this.#nextNightly) this.#nightly(now)
      else if (now >= this.#startupAt) this.#startUp()
      else if (this.#isRetryDue(now)) this.#runVessel('retry')
      else isChecked = false
      this.#planNightly(now)
      // Each of these checks every schedule, so there is nothing left to make up for.
      if (isChecked) this.#startupAt = Infinity
      if (!failed) this.#isTroubled = false
    } catch (error) {
      // Nothing could be saved, so the work is still due.
      failed = true
      this.#report(error)
    }
    failed ? this.#armAfterFailure() : this.#arm()
  }

  #isRetryDue(now: number): boolean {
    return Date.parse(this.#scheduler().retry?.nextRetryAt ?? '') <= now
  }

  #planNightly(now: number) {
    const timeZone = this.#core.clock.timeZone()
    const today = dateAt(new Date(now), timeZone)
    const tonight = nightlyTimeOn(today, timeZone)
    this.#nextNightly = tonight > now ? tonight : nightlyTimeOn(addDays(today, 1), timeZone)
  }

  #nightly(now: number) {
    this.#core.write(() => this.#prune())
    const timeZone = this.#core.clock.timeZone()
    const today = dateAt(new Date(now), timeZone)
    // A late wake-up before 00:05 belongs to the previous night.
    this.#runVessel('nightly', nightlyTimeOn(today, timeZone) <= now ? today : addDays(today, -1))
  }

  #startUp() {
    this.#runVessel('startup')
    this.#postponeOverdueRetry()
  }

  /** The startup run stands in for a retry missed while the server was off. */
  #postponeOverdueRetry() {
    this.#core.write(() => {
      const { retry } = this.#scheduler()
      const now = this.#core.instant()
      if (retry?.nextRetryAt && retry.nextRetryAt <= now) {
        this.#setRetry({ ...retry, nextRetryAt: later(now, RETRY_DELAY) })
      }
    })
  }

  // Evaluating

  /** Evaluates every definition as if generation were on, and keeps nothing (D70). */
  preview(): GenerationPreview {
    const now = this.#now()
    const { raisePriorityAfterDays } = this.settings()
    const details = this.#definitionIds().map((id): RunDetail => {
      try {
        const result = this.#core.preview(() => this.#schedules.evaluate(id, now, raisePriorityAfterDays))
        return result.outcome === 'created' ? { ...result, taskId: null } : result
      } catch (error) {
        return failedDetail(id, error)
      }
    })
    return { evaluatedAt: now.instant, details, ...countOutcomes(details) }
  }

  /**
   * Reads the meters, then checks every schedule, whether or not generation is on
   * (D70, D124). It does all that the nightly run does, but answers after 20 seconds
   * and leaves slower meters for afterwards. Asking again meanwhile gives the same run.
   */
  async runNow(): Promise<RequestedRun> {
    this.#refuseTransaction()
    this.#manual ??= this.#runManually().finally(() => (this.#manual = null))
    return this.#manual
  }

  async #runManually(): Promise<RequestedRun> {
    this.#runFollows = true
    const read = await this.readMetersNow().finally(() => (this.#runFollows = false))
    this.#core.write(() => this.#prune())
    const run = this.#runVessel('manual')!
    this.#isOwed = read.metersPending && (this.#reading !== null || this.#catchUpAt !== Infinity)
    return { ...run, ...read }
  }

  /** Evaluates the work a reading or an offset change could affect. `feed` is a reading that came from Signal K by itself. */
  meterChanged(meterId: string, cause: 'reading' | 'feed' | 'offset' = 'reading'): GenerationRun | null {
    // Run Now is about to check every schedule, and then its result names the work it creates.
    if (cause === 'feed' && this.#runFollows) return null
    const bound = this.#core.db.all<{ id: string }>(
      "SELECT id FROM definitions WHERE meter_id = ? AND status = 'active' ORDER BY id",
      meterId
    )
    return this.evaluateDefinitions(
      bound.map((d) => d.id),
      cause === 'offset' ? 'change' : 'meter',
      cause === 'feed' && this.#isOwed
    )
  }

  /** Returns the run if one was recorded, which takes new work or a failure. `asked` is for work that a Run Now left. */
  evaluateDefinitions(ids: string[], trigger: 'meter' | 'change', asked = false): GenerationRun | null {
    this.#refuseTransaction()
    if (!ids.length || !(asked || this.#enabled())) return null
    const now = this.#now()
    const run: NewRun = { id: this.#core.newId(), trigger, startedAt: now.instant, originRunId: null, attempt: 0 }
    const result = this.#evaluate([...new Set(ids)], now, asked)
    const worthRecording = result.details.some((d) => ['created', 'reactivated', 'failed'].includes(d.outcome))
    this.#core.write(() => {
      if (!worthRecording) return this.#settle(run.id, false, result.details, false)
      this.#insert(run)
      this.#finish(run, result)
    })
    return worthRecording ? this.run(run.id) : null
  }

  /** Runs over the whole vessel, or returns null if there is nothing to claim. There always is for one that someone asked for. */
  #runVessel(trigger: VesselTrigger, nightlyDate: LocalDate | null = null): GenerationRun | null {
    this.#refuseTransaction()
    const now = this.#now()
    const run = this.#core.write(() => this.#claim(trigger, now.instant, nightlyDate))
    if (!run) return null
    let result: Evaluated
    try {
      result = this.#evaluate(this.#definitionIds(), now, trigger === 'manual', this.settings().raisePriorityAfterDays)
    } catch (error) {
      result = { details: [], stopped: false, error: messageOf(error) }
    }
    try {
      this.#core.write(() => this.#finish(run, result))
    } catch (error) {
      this.#core.write(() => this.#finish(run, { details: [], stopped: false, error: messageOf(error) }))
    }
    return this.run(run.id)
  }

  /**
   * Records the start of a run. A nightly run or retry also books the attempt
   * that follows if it fails, so a crash partway through cannot lose the rest.
   */
  #claim(trigger: VesselTrigger, startedAt: Instant, nightlyDate: LocalDate | null): NewRun | null {
    if (trigger !== 'manual' && !this.#enabled()) return null
    const run: NewRun = { id: this.#core.newId(), trigger, startedAt, originRunId: null, attempt: 0 }
    const { retry, lastNightlyDate } = this.#scheduler()
    if (trigger === 'nightly') {
      if (lastNightlyDate === nightlyDate) return null
      this.#core.db.run('UPDATE scheduler SET last_nightly_date = ?, revision = revision + 1', nightlyDate)
    }
    if (trigger === 'retry') {
      if (!retry?.nextRetryAt || retry.nextRetryAt > startedAt) return null
      run.originRunId = retry.originRunId
      run.attempt = retry.attemptsUsed + 1
    }
    if (trigger === 'nightly' || trigger === 'retry') this.#bookRetry(run, startedAt)
    this.#insert(run)
    return run
  }

  /**
   * Evaluates each definition in its own transaction, so one failure leaves the rest.
   * Turning generation off stops it, unless someone asked for this run (D124).
   * Only a run over the whole vessel gives `raiseAfter`, and raises priorities (D125).
   */
  #evaluate(ids: string[], now: { instant: Instant; date: LocalDate }, asked: boolean, raiseAfter: number | null = null): Evaluated {
    const details: RunDetail[] = []
    for (const id of ids) {
      try {
        const result = this.#core.write(() => {
          if (!asked && !this.#enabled()) return 'stopped'
          return this.#isCurrent(id) ? this.#schedules.evaluate(id, now, raiseAfter) : null
        })
        if (result === 'stopped') return { details, stopped: true }
        if (result) details.push(result)
      } catch (error) {
        details.push(failedDetail(id, error))
      }
    }
    return { details, stopped: false }
  }

  #now() {
    const now = this.#core.clock.now()
    return { instant: now.toISOString(), date: dateAt(now, this.#core.clock.timeZone()) }
  }
  #definitionIds(): string[] {
    return this.#core.db
      .all<{ id: string }>("SELECT id FROM definitions WHERE status <> 'retired' ORDER BY id")
      .map((d) => d.id)
  }
  #isCurrent(id: string): boolean {
    return this.#core.db.get("SELECT 1 AS found FROM definitions WHERE id = ? AND status <> 'retired'", id) !== undefined
  }
  /** Inside one, a failed definition could not roll back on its own. */
  #refuseTransaction() {
    if (this.#core.db.inTransaction) throw new Error('Task generation cannot run inside a transaction')
  }

  // Recording. Everything here runs inside the caller's transaction.

  #insert(run: NewRun) {
    this.#core.db.run(
      `INSERT INTO runs (id, trigger_kind, started_at, outcome, origin_run_id, attempt)
       VALUES (?, ?, ?, 'running', ?, ?)`,
      run.id,
      run.trigger,
      run.startedAt,
      run.originRunId,
      run.attempt
    )
  }

  #finish(run: NewRun, { details, stopped, error }: Evaluated) {
    this.#core.db.onCommit(this.#onChange)
    const { failedCount } = countOutcomes(details)
    const problem =
      error ??
      (failedCount
        ? `${failedCount} of ${details.length} schedules could not be evaluated`
        : stopped
          ? 'Automatic task generation was turned off before this run finished'
          : null)
    const outcome = problem === null ? 'succeeded' : details.length > failedCount ? 'partial' : 'failed'
    const finishedAt = this.#core.instant()
    this.#core.db.run(
      'UPDATE runs SET finished_at = ?, outcome = ?, error = ? WHERE id = ?',
      finishedAt,
      outcome,
      problem,
      run.id
    )
    for (const d of details) {
      this.#core.db.run(
        'INSERT INTO run_details (run_id, definition_id, outcome, task_id, due, reasons) VALUES (?, ?, ?, ?, ?, ?)',
        run.id,
        d.definitionId,
        d.outcome,
        d.taskId,
        d.due && JSON.stringify(d.due),
        JSON.stringify(d.reasons)
      )
    }

    const failed = failedCount > 0 || error !== undefined
    const vesselWide = run.trigger !== 'meter' && run.trigger !== 'change'
    if (vesselWide && outcome === 'succeeded') {
      this.#core.db.run('UPDATE scheduler SET last_success_at = ?, revision = revision + 1', finishedAt)
      this.#setRetry(null)
      this.#setFailure(null)
      return
    }
    this.#settle(run.id, vesselWide, details, failed)
    if (failed && (run.trigger === 'nightly' || run.trigger === 'retry') && this.#enabled()) {
      this.#bookRetry(run, finishedAt)
    }
  }

  #bookRetry(run: NewRun, from: Instant) {
    this.#setRetry({
      originRunId: run.originRunId ?? run.id,
      attemptsUsed: run.attempt,
      nextRetryAt: run.attempt < MAX_RETRIES ? later(from, RETRY_DELAY) : null
    })
  }

  /**
   * Updates the warning after anything short of a full success. Returns whether
   * it changed.
   */
  #settle(runId: string, vesselWide: boolean, details: RunDetail[], failed: boolean): boolean {
    const prior = this.#scheduler().failure
    const recovered = new Set(details.filter((d) => d.outcome !== 'failed').map((d) => d.definitionId))
    const definitionIds = new Set(
      (prior?.definitionIds ?? []).filter((id) => !recovered.has(id) && this.#isCurrent(id))
    )
    if (failed) {
      if (!vesselWide) {
        for (const d of details) if (d.outcome === 'failed') definitionIds.add(d.definitionId)
      }
      return this.#setFailure({
        failedAt: this.#core.instant(),
        runId,
        vesselWide: vesselWide || (prior?.vesselWide ?? false),
        definitionIds: [...definitionIds],
        message: WARNING
      })
    }
    if (!prior) return false
    return this.#setFailure(
      prior.vesselWide || definitionIds.size ? { ...prior, definitionIds: [...definitionIds] } : null
    )
  }

  #dropMissingDefinitions(): boolean {
    return this.#settle('', false, [], false)
  }

  /** Returns whether there were any. */
  #recoverCrashedRuns(): boolean {
    const crashed = this.#core.db.get<{ id: string }>(
      "SELECT id FROM runs WHERE outcome = 'running' ORDER BY started_at DESC, rowid DESC"
    )
    if (!crashed) return false
    this.#core.db.run(
      "UPDATE runs SET outcome = 'failed', finished_at = ?, error = ? WHERE outcome = 'running'",
      this.#core.instant(),
      'ShipKeeper stopped before this run finished'
    )
    return this.#settle(crashed.id, true, [], true)
  }

  #prune() {
    const { retentionDays } = this.settings()
    const cutoff = Math.max(0, this.#core.clock.now().getTime() - retentionDays * DAY)
    this.#core.db.run('DELETE FROM runs WHERE finished_at < ?', new Date(cutoff).toISOString())
  }

  #scheduler() {
    const row = this.#core.db.get('SELECT * FROM scheduler')!
    return {
      lastSuccessAt: row.last_success_at as Instant | null,
      lastNightlyDate: row.last_nightly_date as LocalDate | null,
      lastReadingDate: row.last_reading_date as LocalDate | null,
      failure: parse<GenerationWarning>(row.failure),
      retry: parse<RetryState>(row.retry)
    }
  }
  #setRetry(retry: RetryState | null) {
    this.#core.db.run(
      'UPDATE scheduler SET retry = ?1, revision = revision + 1 WHERE retry IS NOT ?1',
      retry && JSON.stringify(retry)
    )
  }
  #setFailure(warning: GenerationWarning | null): boolean {
    const changed = this.#core.db.run(
      'UPDATE scheduler SET failure = ?1, revision = revision + 1 WHERE failure IS NOT ?1',
      warning && JSON.stringify(warning)
    )
    if (changed) this.#core.db.onCommit(() => this.#onWarning(warning))
    return changed > 0
  }

  // Reading

  status(): GenerationStatus {
    const { lastSuccessAt, failure, retry } = this.#scheduler()
    return {
      lastSuccessAt,
      failure,
      retry: retry && { ...retry, nextAttempt: retry.nextRetryAt === null ? null : retry.attemptsUsed + 1 }
    }
  }

  /** Recorded runs, newest first. */
  runs({ page = 1, pageSize = DEFAULT_PAGE_SIZE }: { page?: number; pageSize?: number } = {}): RunPage {
    if (!Number.isInteger(page) || page < 1) throw invalid('page', 'page must be 1 or more')
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
      throw invalid('pageSize', `pageSize must be from 1 to ${MAX_PAGE_SIZE}`)
    }
    const { db } = this.#core
    const items = db
      .all(
        'SELECT * FROM runs ORDER BY started_at DESC, rowid DESC LIMIT ? OFFSET ?',
        pageSize,
        (page - 1) * pageSize
      )
      .map((row) => {
        const outcomes = db.all<Pick<EvaluationResult, 'outcome'>>(
          'SELECT outcome FROM run_details WHERE run_id = ?',
          row.id!
        )
        return { ...summaryOf(row), ...countOutcomes(outcomes) }
      })
    return { items, total: Number(db.get('SELECT count(*) AS n FROM runs')!.n), page, pageSize }
  }

  run(id: string): GenerationRun {
    const row = this.#core.db.get('SELECT * FROM runs WHERE id = ?', id)
    if (!row) throw notFound('run', id)
    const details = this.#core.db
      .all('SELECT * FROM run_details WHERE run_id = ? ORDER BY definition_id', id)
      .map((d) => ({
        definitionId: d.definition_id,
        outcome: d.outcome,
        taskId: d.task_id,
        due: parse(d.due),
        reasons: parse(d.reasons)
      })) as RunDetail[]
    return { ...summaryOf(row), ...countOutcomes(details), details }
  }
}

const summaryOf = (row: Row) => ({
  id: row.id as string,
  trigger: row.trigger_kind as RunTrigger,
  startedAt: row.started_at as Instant,
  finishedAt: row.finished_at as Instant | null,
  outcome: row.outcome as RunSummary['outcome'],
  originRunId: row.origin_run_id as string | null,
  attempt: row.attempt as number,
  error: row.error as string | null
})

/** Keeps the error text for run history. The owner's warning never includes it. */
const failedDetail = (definitionId: string, error: unknown): RunDetail => ({
  definitionId,
  outcome: 'failed',
  taskId: null,
  due: null,
  reasons: [messageOf(error)]
})
