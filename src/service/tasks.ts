// The task lifecycle: one attempt at a job from pending to completed or
// canceled, past work entered directly, and the reviews that late evidence
// calls for (D07, D10, D11, D24 to D28, D41 to D43, D64, D65, D81).
import { addDays, additionalMissed, dateAt, isFixed, nextFixedAfter } from '../domain/dates.js'
import { type CreditedService, NO_DUE, applySkip, isDue } from '../domain/schedule.js'
import type {
  CalendarRule,
  CancellationDetails,
  Category,
  CompletionDetails,
  DuePoints,
  Instant,
  LocalDate,
  Priority,
  Procedure,
  Quality,
  ScheduleConflict,
  ServiceReading,
  Severity,
  TaskInstance,
  TaskState,
  TaskTarget
} from '../domain/types.js'
import type { Row } from '../storage/database.js'
import type { Catalog } from './catalog.js'
import type { Caller, Core, ResourceVersion } from './core.js'
import { type ServiceError, conflict, invalid, notFound } from './errors.js'
import { rejectManaged, requireAmount, requireDate, requireInstant, requireText } from './input.js'
import { type Meters, type ObserveResult, type ReadingInput, type TakenReading, offsetChanged, sameQuantity } from './meters.js'
import { type Schedules, samePoints, sameTarget, targetColumns, targetOf } from './schedules.js'

export interface CompletionInput {
  serviceDate?: LocalDate | null
  dateQuality: Quality
  observationId?: string | null
  /** The total shown with that observation, if the caller wants to be refused when it has changed. */
  observationTotal?: number
  reading?: ReadingInput | null
  performerId?: string | null
  notes?: string | null
  cost?: string | null
  currency?: string | null
  documentIds?: string[]
  updateCurrentMeter?: boolean
  secondReading?: SecondReadingInput | null
}
/** A reading of the task's meter to read, when the schedule's own meter gives the service reading (D86). */
export interface SecondReadingInput {
  observationId?: string | null
  physicalReading?: number | null
  observedAt?: Instant | null
  offsetId?: string | null
}
export interface TaskInput {
  revision?: number
  title?: string
  description?: string | null
  target?: TaskTarget
  parentTaskId?: string | null
  category?: Category | null
  severity?: Severity | null
  priority?: Priority
  assigneeId?: string | null
  notes?: string | null
  readingMeterId?: string | null
  due?: { date?: LocalDate | null; meterId?: string | null; usage?: number | null; physicalUsage?: number | null } | null
  /** What to link to a new task, such as a photo of the problem (D89). Later links have actions of their own. */
  documentIds?: string[]
}
export interface BackfillInput extends Omit<TaskInput, 'revision' | 'due' | 'documentIds'> {
  id?: string
  definitionId?: string | null
  /** The fixed occurrence this service satisfied, if it isn't the next one. */
  fixedDate?: LocalDate | null
  completion: CompletionInput
}
export interface CompletionResult {
  task: ResourceVersion
  /** Present when the meter was updated too. `held` means it awaits review. */
  observation: Observed | null
  /** The same for the second reading. */
  secondObservation: Observed | null
}
type Observed = Pick<ObserveResult, 'observationId' | 'status' | 'current'>
export type BackfillResult =
  | { outcome: 'recorded'; task: ResourceVersion }
  | { outcome: 'reviewRequired'; definitionId: string; taskId: string }
export type Resolution = 'reschedule' | 'cancelObsolete' | 'completeExisting'

interface ResolvedCompletion {
  serviceDate: LocalDate | null
  dateQuality: Quality
  reading: ServiceReading | null
  performerId: string | null
  notes: string | null
  cost: string | null
  currency: string | null
  secondObservationId: string | null
}
/** Kept exactly as reviewed, so a later change elsewhere can't alter the outcome. */
interface ProposedService {
  input: BackfillInput
  recorderId: string | null
  details: ResolvedCompletion
  fixedDate: LocalDate | null
}

// Child counts and evidence marks change without an edit, so what a client sends back is ignored.
const MANAGED = [
  'id',
  'definitionId',
  'occurrenceId',
  'followUpOfTaskId',
  'state',
  'priorityRaised',
  'backfilled',
  'completion',
  'cancellation'
] as const
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'))
const open = (state: unknown) => state === 'pending' || state === 'returned'
const text = (value: string | null | undefined) => value?.trim() || null

const shown = (o: ObserveResult | null): Observed | null => o && { observationId: o.observationId, status: o.status, current: o.current }

export class Tasks {
  /** The task being completed now, which its own reading must not complete first. */
  #completing: string | null = null

  /** `scheduleChanged` runs after commit when a definition should be reevaluated. */
  constructor(
    private readonly core: Core,
    private readonly schedules: Schedules,
    private readonly meters: Meters,
    private readonly catalog: Pick<Catalog, 'attach' | 'linksFor'>,
    private readonly hooks: { scheduleChanged(definitionId: string): void }
  ) {
    core.registerReader('shipkeeperTasks', (id) => (core.exists('shipkeeperTasks', id) ? this.get(id) : null))
  }

  get(id: string): TaskInstance {
    const row = this.#row(id)
    const children = this.core.db.get(
      `SELECT count(*) AS total, coalesce(sum(state = 'completed'), 0) AS completed,
       coalesce(sum(state = 'canceled'), 0) AS canceled FROM tasks WHERE parent_id = ?`,
      id
    )!
    const completion = this.core.db.get('SELECT * FROM completions WHERE task_id = ?', id)
    const cancellation = this.core.db.get('SELECT * FROM cancellations WHERE task_id = ?', id)
    return {
      id,
      revision: row.revision as number,
      title: row.title as string,
      description: row.description as string | null,
      target: targetOf(row),
      definitionId: row.definition_id as string | null,
      occurrenceId: row.occurrence_id as string | null,
      parentTaskId: row.parent_id as string | null,
      followUpOfTaskId: row.follow_up_of_id as string | null,
      state: row.state as TaskState,
      category: row.category as Category | null,
      severity: row.severity as Severity | null,
      priority: row.priority as Priority,
      priorityRaised: row.raised_after === null ? null : { at: row.raised_at as string, afterDays: row.raised_after as number },
      assigneeId: row.assignee_id as string | null,
      notes: row.notes as string | null,
      due: parse<DuePoints>(row.due),
      readingMeterId: row.reading_meter_id as string | null,
      backfilled: row.backfilled === 1,
      completion: completion ? this.#completion(completion) : null,
      cancellation: cancellation
        ? {
            reason: cancellation.reason as string | null,
            action: cancellation.action as CancellationDetails['action'],
            canceledAt: cancellation.canceled_at as string,
            before: parse<DuePoints>(cancellation.before_due),
            after: parse<DuePoints>(cancellation.after_due)
          }
        : null,
      documentIds: this.catalog.linksFor('task', id).map((l) => l.documentId),
      evidenceIds: this.core.db
        .all<{ document_id: string }>('SELECT document_id FROM document_links WHERE task_id = ? AND evidence = 1 ORDER BY document_id', id)
        .map((r) => r.document_id),
      childCount: children.total as number,
      completedChildCount: children.completed as number,
      canceledChildCount: children.canceled as number
    }
  }

  #completion(row: Row): CompletionDetails {
    const second = row.second_observation_id as string | null
    return { ...completionOf(row), secondReading: second === null ? null : this.meters.observation(second) }
  }

  list(filter: { state?: TaskState; definitionId?: string; parentTaskId?: string } = {}): TaskInstance[] {
    return this.core.db
      .all<{ id: string }>(
        `SELECT id FROM tasks WHERE (?1 IS NULL OR state = ?1) AND (?2 IS NULL OR definition_id = ?2)
         AND (?3 IS NULL OR parent_id = ?3) ORDER BY created_at, id`,
        filter.state ?? null,
        filter.definitionId ?? null,
        filter.parentTaskId ?? null
      )
      .map((r) => this.get(r.id))
  }

  #row = (id: string): Row => this.core.row('shipkeeperTasks', id)
  #version = (id: string): ResourceVersion => ({
    type: 'shipkeeperTasks',
    id,
    revision: this.core.revision('shipkeeperTasks', id)
  })
  #changed(definitionId: string) {
    this.core.touch('shipkeeperDefinitions', definitionId)
    this.core.db.onCommit(() => this.hooks.scheduleChanged(definitionId))
  }

  // Ordinary edits

  /** Creates one-off work, or edits the ordinary fields of any task. */
  put(id: string, input: TaskInput): ResourceVersion {
    return this.core.write(() => {
      const current = this.core.exists('shipkeeperTasks', id) ? this.get(id) : null
      if (current) {
        if (!input.revision) throw conflict('alreadyExists', 'A task with this ID already exists')
        this.core.expect('shipkeeperTasks', id, input.revision)
      } else if (input.revision) throw notFound('task', id)
      rejectManaged(input, current ?? { id }, MANAGED)
      if (!current) {
        this.#insert(id, { ...input, state: 'pending' })
        return this.#version(id)
      }
      return this.#edit(current, input)
    })
  }

  #edit(current: TaskInstance, input: TaskInput): ResourceVersion {
    const { id } = current
    if (input.documentIds) {
      const given = new Set(input.documentIds)
      if (given.size !== current.documentIds.length || current.documentIds.some((d) => !given.has(d))) {
        throw invalid('documentIds', 'Link or unlink documents one at a time once a task exists')
      }
    }
    const fixed = (field: 'target' | 'title' | 'due' | 'parentTaskId' | 'readingMeterId', reason: string) => {
      if (input[field] === undefined) return
      const same =
        field === 'target'
          ? sameTarget(input.target!, current.target)
          : field === 'due'
            ? JSON.stringify(input.due) === JSON.stringify(current.due)
            : input[field] === current[field]
      if (!same) throw invalid(field, reason)
    }
    if (!open(current.state)) {
      // One way to correct it, which also says what becomes of the reading (D122).
      const correctable = current.state === 'completed' && current.definitionId === null
      fixed('target', correctable ? 'The work is done. Correct the service to change what it was for.' : 'This cannot change once a task is closed')
      for (const field of ['due', 'parentTaskId', 'readingMeterId'] as const) fixed(field, 'This cannot change once a task is closed')
    } else if (current.definitionId !== null) {
      for (const field of ['target', 'title', 'due'] as const) fixed(field, 'This comes from the schedule')
      // Without its meter, a reminder to read one would be a task to do nothing.
      if (this.schedules.row(current.definitionId).completed_by_reading === 1) fixed('readingMeterId', 'This comes from the schedule')
    }
    const target = input.target ?? current.target
    if (!sameTarget(target, current.target)) this.schedules.checkTarget(target)
    const parent = input.parentTaskId === undefined ? current.parentTaskId : input.parentTaskId
    if (parent !== current.parentTaskId) {
      this.#checkParent(id, parent, true)
      if (current.parentTaskId) this.core.touch('shipkeeperTasks', current.parentTaskId)
    }
    const due = input.due === undefined || current.definitionId !== null ? current.due : this.#deadline(input.due)
    const keep = <K extends keyof TaskInput & keyof TaskInstance>(key: K) =>
      (input[key] === undefined ? current[key] : input[key]) as TaskInstance[K]
    this.#checkParty(keep('assigneeId'), 'assigneeId')
    if (open(current.state)) this.schedules.checkReadingMeter(keep('readingMeterId'))
    this.core.db.run(
      `UPDATE tasks SET title = ?, description = ?, target_kind = ?, target_component_id = ?, target_system_id = ?,
       target_location_id = ?, parent_id = ?, category = ?, severity = ?, priority = ?, assignee_id = ?, notes = ?, due = ?,
       reading_meter_id = ?, raised_after = CASE WHEN priority = ? THEN raised_after END WHERE id = ?`,
      requireText(keep('title'), 'title'),
      text(keep('description')),
      ...targetColumns(target),
      parent,
      keep('category'),
      keep('severity'),
      keep('priority'),
      keep('assigneeId'),
      text(keep('notes')),
      due && JSON.stringify(due),
      keep('readingMeterId'),
      // Someone's own choice is not shown as raised, and a run leaves it alone (D125).
      keep('priority'),
      id
    )
    if (parent) this.core.touch('shipkeeperTasks', parent)
    return this.core.bump('shipkeeperTasks', id)
  }

  #insert(
    id: string,
    input: Omit<TaskInput, 'revision'> & {
      state: TaskState
      definitionId?: string | null
      followUpOfTaskId?: string
      backfilled?: boolean
    }
  ) {
    if (this.core.exists('shipkeeperTasks', id)) throw conflict('alreadyExists', 'A task with this ID already exists')
    if (!input.target) throw invalid('target', 'Choose what this task is for')
    this.schedules.checkTarget(input.target, { allowRetired: input.state === 'completed' })
    this.#checkParent(id, input.parentTaskId ?? null, open(input.state))
    this.#checkParty(input.assigneeId ?? null, 'assigneeId')
    const due = this.#deadline(input.due ?? null)
    this.schedules.checkReadingMeter(input.readingMeterId ?? null)
    this.core.db.run(
      `INSERT INTO tasks (id, title, description, target_kind, target_component_id, target_system_id, target_location_id,
       definition_id, parent_id, follow_up_of_id, state, category, severity, priority, assignee_id, notes, due, backfilled,
       created_at, reading_meter_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      requireText(input.title, 'title'),
      text(input.description),
      ...targetColumns(input.target),
      input.definitionId ?? null,
      input.parentTaskId ?? null,
      input.followUpOfTaskId ?? null,
      input.state,
      input.category ?? null,
      input.severity ?? null,
      input.priority ?? 'normal',
      input.assigneeId ?? null,
      text(input.notes),
      due && JSON.stringify(due),
      input.backfilled ? 1 : 0,
      this.core.instant(),
      input.readingMeterId ?? null
    )
    for (const document of new Set(input.documentIds)) {
      if (!this.core.exists('shipkeeperDocuments', document)) throw invalid('documentIds', 'No document with this ID')
      this.catalog.attach('task', id, document)
    }
    this.core.touch('shipkeeperTasks', id)
    if (input.parentTaskId) this.core.touch('shipkeeperTasks', input.parentTaskId)
  }

  /** The optional deadline of one-off work. */
  #deadline(input: TaskInput['due']): DuePoints | null {
    if (!input || (input.date == null && input.usage == null && input.physicalUsage == null)) return null
    if (input.usage != null && input.physicalUsage != null) {
      throw invalid('due.physicalUsage', 'Give either cumulative usage or the number on the counter, not both')
    }
    const due: DuePoints = { ...NO_DUE }
    if (input.date != null) {
      due.date = requireDate(input.date, 'due.date')
      due.dateQuality = 'actual'
    }
    if (input.usage != null || input.physicalUsage != null) {
      if (!input.meterId || !this.core.exists('shipkeeperMeters', input.meterId)) {
        throw invalid('due.meterId', 'Choose the meter this deadline uses')
      }
      const whole = this.meters.quantity(input.meterId).kind === 'cycles'
      due.usage =
        input.physicalUsage != null
          ? this.meters.cumulativeOf(input.meterId, requireAmount(input.physicalUsage, 'due.physicalUsage', { whole }))
          : requireAmount(input.usage, 'due.usage', { whole })
      due.meterId = input.meterId
      due.usageQuality = 'actual'
    }
    return due
  }

  #checkParty(id: string | null, field: string) {
    if (id !== null && !this.core.exists('shipkeeperParties', id)) {
      throw invalid(field, 'No person or organization with this ID')
    }
  }

  #checkParent(id: string, parentId: string | null, childIsOpen: boolean) {
    if (parentId === null) return
    if (!this.core.exists('shipkeeperTasks', parentId)) throw invalid('parentTaskId', 'No task with this ID')
    const loops = this.core.db.get(
      `WITH RECURSIVE up(id) AS (SELECT ?1 UNION SELECT t.parent_id FROM tasks t JOIN up ON t.id = up.id
       WHERE t.parent_id IS NOT NULL) SELECT 1 AS found FROM up WHERE id = ?2`,
      parentId,
      id
    )
    if (loops) throw invalid('parentTaskId', 'A task cannot be part of itself', 'cycle')
    if (childIsOpen && !open(this.#row(parentId).state)) {
      throw conflict('parentClosed', 'That job is closed. Reopen it before adding tasks to it.')
    }
  }

  #openChildren = (id: string) =>
    Number(this.core.db.get("SELECT count(*) AS n FROM tasks WHERE parent_id = ? AND state IN ('pending','returned')", id)!.n)

  #requireClosedChildren(id: string) {
    const n = this.#openChildren(id)
    if (n) throw conflict('openChildren', `Finish or cancel the ${n} open steps of this job first`, { openChildren: n })
  }

  #requireNoConflict(definitionId: string | null) {
    if (definitionId !== null && this.schedules.row(definitionId).conflict !== null) {
      throw conflict('conflictUnresolved', 'Newer evidence affects this schedule. Review it first.', { definitionId })
    }
  }

  // Completion

  complete(caller: Caller, id: string, expectedRevision: number, input: CompletionInput): CompletionResult {
    return this.core.write(() => {
      this.core.expect('shipkeeperTasks', id, expectedRevision)
      const row = this.#row(id)
      if (!open(row.state)) throw conflict('notOpen', 'This task is already closed')
      this.#requireNoConflict(row.definition_id as string | null)
      const bound = this.#meterFor(row)
      const asked = row.reading_meter_id as string | null
      this.#requireReading(bound, asked, input)
      this.#completing = id
      try {
        const { details, observation } = this.#resolve(caller, bound ?? asked, input, false, asked)
        const second = input.secondReading ? this.#readSecond(caller, asked!, input.secondReading, details) : null
        this.#finish(id, details, caller.principal, input.documentIds)
        return { task: this.#version(id), observation: shown(observation), secondObservation: shown(second) }
      } finally {
        this.#completing = null
      }
    })
  }

  /**
   * A task with a meter to read is done once that meter is read, on an exact
   * date (D86). A meter read only from Signal K is not asked for a second
   * reading, because nobody can enter one on it.
   */
  #requireReading(bound: string | null, asked: string | null, input: CompletionInput) {
    const separate = asked !== null && bound !== null && asked !== bound
    if (input.secondReading && !separate) throw invalid('secondReading', 'This task has no second meter to read')
    if (asked === null) return
    const { displayName, sourceMode } = this.meters.get(asked)
    if (separate) {
      if (!input.secondReading && sourceMode !== 'signalk') {
        throw invalid('secondReading.physicalReading', `Enter the reading of ${displayName}`, 'readingRequired')
      }
    } else if (!input.observationId && (input.reading?.quality !== 'actual' || input.reading.physicalReading == null)) {
      throw invalid('reading.physicalReading', `Enter the reading of ${displayName}`, 'readingRequired')
    }
    // A second meter that only Signal K updates may have no reading, and then the date is free.
    if (separate && !input.secondReading) return
    if (input.dateQuality !== 'actual') throw invalid('dateQuality', `Give the exact date that ${displayName} was read`)
    const [existing, field] = separate ? [input.secondReading!.observationId, 'secondReading.observationId'] : [input.observationId, 'observationId']
    if (existing && input.serviceDate != null && !this.meters.wasSeenOn(existing, input.serviceDate)) {
      throw invalid(field, `${displayName} did not show that reading on the service date`)
    }
  }

  /** Records the reading that a task asked for. The same number as last time is a new reading, because someone looked (D86). */
  #readMeter(caller: Caller, meterId: string, input: { physicalReading: number; observedAt?: Instant | null; offsetId?: string | null }, field: string, serviceDate: LocalDate): ObserveResult {
    if (!input.observedAt) throw invalid(`${field}.observedAt`, 'Say when the reading was taken')
    const observedAt = requireInstant(input.observedAt, `${field}.observedAt`)
    if (dateAt(observedAt, this.core.clock.timeZone()) !== serviceDate) {
      throw invalid(`${field}.observedAt`, 'The reading was not taken on the service date')
    }
    return this.meters.observeManually(caller, meterId, { physicalReading: input.physicalReading, observedAt, offsetId: input.offsetId })
  }

  #readSecond(caller: Caller, meterId: string, input: SecondReadingInput, details: ResolvedCompletion): ObserveResult | null {
    if (input.observationId) {
      if (input.physicalReading != null) throw invalid('secondReading', 'Give either a reading or an existing observation, not both')
      const stored = this.meters.storeSuggested(input.observationId, details.dateQuality === 'actual' ? details.serviceDate : null, 'secondReading.observationId')
      details.secondObservationId = stored?.observationId ?? input.observationId
      this.meters.readingFromObservation(details.secondObservationId, meterId)
      return stored
    }
    if (details.serviceDate === null || details.dateQuality !== 'actual') throw invalid('secondReading', 'Give the exact service date to record this reading')
    const physicalReading = requireAmount(input.physicalReading, 'secondReading.physicalReading')
    const observation = this.#readMeter(caller, meterId, { ...input, physicalReading }, 'secondReading', details.serviceDate)
    details.secondObservationId = observation.observationId
    return observation
  }

  /**
   * A reading someone took completes the reminders to read that meter, if it was
   * taken after each was last done (D87). The date of the reading decides, not
   * the day it was entered. One taken before the reminder is due counts too, so
   * the next one is counted from it.
   */
  readingTaken(caller: Caller, taken: TakenReading) {
    const day = dateAt(taken.observedAt, this.core.clock.timeZone())
    const reminders = this.core.db.all<{ id: string }>(
      "SELECT id FROM definitions WHERE reading_meter_id = ? AND completed_by_reading = 1 AND status <> 'retired' AND conflict IS NULL ORDER BY id",
      taken.meterId
    )
    for (const { id: definitionId } of reminders) {
      const task = this.schedules.outstanding(definitionId)
      if (task && task.id === this.#completing) continue
      const { initial } = this.schedules.get(definitionId).schedule
      if (initial.choice === 'baseline' && initial.date != null && initial.date >= day) continue
      if (this.schedules.services(definitionId).some((s) => s.serviceDate !== null && s.serviceDate >= day)) continue
      // Its steps have to be closed first. The reading itself is recorded either way.
      if (task && this.#openChildren(task.id)) continue
      const reading = this.meters.recordedReading(taken.meterId, taken.physicalReading, taken)
      const details: ResolvedCompletion = {
        serviceDate: day, dateQuality: 'actual', reading, performerId: null, notes: null, cost: null, currency: null, secondObservationId: null
      }
      if (task) this.#finish(task.id, details, caller.principal)
      else {
        this.#record(this.core.newId(), { definitionId, completion: { dateQuality: 'actual' } }, details, caller.principal, null)
        this.#changed(definitionId)
      }
    }
  }

  /** The meter a service on this task is measured by, if its schedule has one. */
  #meterFor(row: Row): string | null {
    if (row.definition_id === null) return null
    const due = parse<DuePoints>(row.due)
    if (due?.meterId) return due.meterId
    const definition = this.schedules.row(row.definition_id as string)
    return definition.meter_id as string | null
  }

  /**
   * `past` work may have been measured by a meter the schedule no longer uses. Its
   * reading stays on that meter, and only the schedule's own meter sets due points.
   */
  #resolve(caller: Caller, boundMeter: string | null, input: CompletionInput, past = false, asked: string | null = null) {
    const { date: today } = this.schedules.now()
    const known = input.dateQuality !== 'unknown'
    if (!known && input.serviceDate != null) throw invalid('serviceDate', 'Leave the date empty when it is unknown')
    const serviceDate = known ? requireDate(input.serviceDate, 'serviceDate') : null
    if (serviceDate !== null && serviceDate > today) throw invalid('serviceDate', 'Service cannot be in the future')
    if (input.reading && input.observationId) {
      throw invalid('reading', 'Give either a reading or an existing observation, not both')
    }
    // What Signal K showed when the form was opened goes into the meter's history with the service (D88).
    let observation: ObserveResult | null = input.observationId ? this.meters.storeSuggested(input.observationId, input.dateQuality === 'actual' ? serviceDate : null) : null
    const observationId = observation?.observationId ?? input.observationId
    const measuredBy = input.reading?.meterId ?? (observationId ? this.#observationMeter(observationId) : boundMeter)
    if (boundMeter !== null && measuredBy !== null && measuredBy !== boundMeter) {
      const field = input.reading ? 'reading.meterId' : 'observationId'
      if (!past) throw invalid(field, 'This schedule uses a different meter')
      if (!this.core.exists('shipkeeperMeters', measuredBy)) throw invalid(field, 'No meter with this ID')
      if (!sameQuantity(this.meters.quantity(measuredBy), this.meters.quantity(boundMeter))) {
        throw invalid(field, 'That meter measures something else')
      }
    }

    let reading: ServiceReading | null = null
    // The meter the task asks for is always updated, where a person may enter readings (D86).
    const taken = input.reading?.meterId === asked && input.dateQuality === 'actual' && this.meters.get(asked!).sourceMode !== 'signalk'
    if (observationId) {
      reading = this.meters.readingFromObservation(observationId, measuredBy!)
      if (input.observationTotal !== undefined && input.observationTotal !== reading.cumulativeReading) {
        throw conflict('totalChanged', 'The offset of this meter has changed. Check the total before you save.', { cumulativeReading: reading.cumulativeReading })
      }
      if (input.updateCurrentMeter) throw invalid('updateCurrentMeter', 'This reading is already recorded on the meter')
    } else if (input.reading) {
      if (taken || input.updateCurrentMeter) {
        observation = taken
          ? this.#readMeter(caller, asked!, { ...input.reading, physicalReading: input.reading.physicalReading! }, 'reading', serviceDate!)
          : this.#updateMeter(caller, input.reading, input.dateQuality, serviceDate, today)
        // The service and the meter's own record of this reading have the same total.
        reading = observation
          ? this.meters.recordedReading(input.reading.meterId, input.reading.physicalReading!, observation)
          : this.meters.serviceReading({ ...input.reading, offsetId: this.meters.currentPeriod(input.reading.meterId) }, serviceDate)
      } else reading = this.meters.serviceReading(input.reading, serviceDate)
    } else {
      if (input.updateCurrentMeter) throw invalid('updateCurrentMeter', 'Enter a reading to update the meter')
      if (boundMeter !== null) reading = this.meters.serviceReading({ meterId: boundMeter, quality: 'unknown' }, serviceDate)
    }

    this.#checkParty(input.performerId ?? null, 'performerId')
    const details: ResolvedCompletion = {
      serviceDate,
      dateQuality: input.dateQuality,
      reading,
      performerId: input.performerId ?? null,
      notes: text(input.notes),
      secondObservationId: null,
      ...checkCost(input.cost ?? null, input.currency ?? null)
    }
    return { details, observation }
  }

  #observationMeter(id: string): string {
    const row = this.core.db.get('SELECT meter_id FROM observations WHERE id = ?', id)
    if (!row) throw notFound('reading', id)
    return row.meter_id as string
  }

  /** D65: only an actual reading taken today can also update the meter. */
  #updateMeter(
    caller: Caller,
    reading: ReadingInput,
    dateQuality: Quality,
    serviceDate: LocalDate | null,
    today: LocalDate
  ): ObserveResult | null {
    if (reading.quality !== 'actual' || dateQuality !== 'actual' || serviceDate !== today) {
      throw invalid('updateCurrentMeter', "Only an actual reading for today's service can update the meter")
    }
    if (!reading.observedAt) throw invalid('reading.observedAt', 'Say when the reading was taken')
    const meter = this.meters.get(reading.meterId)
    const unchanged = meter.physicalReading === reading.physicalReading && meter.currentObservationId !== null
    // Accepting the value already shown is not a new observation. A read-only
    // feed still refuses the request itself.
    if (unchanged && meter.sourceMode !== 'signalk') {
      const observedAt = requireInstant(reading.observedAt, 'reading.observedAt')
      // Refuses a number that was read before the counter in use now was fitted.
      const now = this.meters.currentPeriod(reading.meterId)
      this.meters.periodOf(reading.meterId, observedAt, now)
      if (reading.offsetId !== undefined && reading.offsetId !== now) throw offsetChanged()
      return null
    }
    return this.meters.observeManually(caller, reading.meterId, {
      physicalReading: reading.physicalReading!,
      observedAt: reading.observedAt,
      offsetId: reading.offsetId
    })
  }

  #finish(id: string, details: ResolvedCompletion, recorderId: string | null, documentIds: string[] = []) {
    this.#requireClosedChildren(id)
    const row = this.#row(id)
    const occurrence = row.occurrence_id === null ? null : this.schedules.occurrence(row.occurrence_id as string)
    const rule = occurrence?.procedure.calendar ?? null
    const fixedDate = isFixed(rule) ? occurrence!.due.date : null
    this.#insertCompletion(id, details, recorderId, fixedDate, isFixed(rule) ? missed(rule, fixedDate, details) : null)
    this.core.db.run(
      "UPDATE tasks SET state = 'completed', due = ? WHERE id = ?",
      occurrence ? JSON.stringify(occurrence.due) : row.due!,
      id
    )
    if (occurrence) {
      this.schedules.setOccurrence(occurrence.id, { state: 'satisfied' })
      this.#changed(occurrence.definitionId)
    }
    for (const document of new Set(documentIds)) this.catalog.attach('task', id, document)
    if (row.parent_id) this.core.touch('shipkeeperTasks', row.parent_id as string)
    this.core.bump('shipkeeperTasks', id)
  }

  #insertCompletion(
    id: string,
    d: ResolvedCompletion,
    recorderId: string | null,
    fixedDate: LocalDate | null,
    missedCount: number | null
  ) {
    this.core.db.run(
      `INSERT INTO completions (task_id, recorded_at, recorder_id, fixed_date, missed_count, service_date, date_quality,
       meter_id, reading_quality, reading_unit, physical_reading, offset_value, cumulative_reading, observation_id,
       performer_id, notes, cost, currency, second_observation_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      this.core.instant(),
      recorderId,
      fixedDate,
      missedCount,
      ...completionColumns(d),
      d.secondObservationId ?? null
    )
    this.#touchIncidents(id)
  }

  /** What was last done about an incident can be this work (D126). */
  #touchIncidents(taskId: string) {
    for (const { id } of this.core.db.all<{ id: string }>('SELECT incident_id AS id FROM incident_tasks WHERE task_id = ?', taskId)) this.core.touch('shipkeeperIncidents', id)
  }

  // Past work (D43)

  backfill(caller: Caller, input: BackfillInput): BackfillResult {
    return this.core.write(() => {
      const id = input.id ?? this.core.newId()
      if (input.completion.updateCurrentMeter) {
        throw invalid('completion.updateCurrentMeter', 'A past service never updates the current meter')
      }
      if (input.completion.secondReading) throw invalid('completion.secondReading', 'A past service has one reading')
      const definitionId = input.definitionId ?? null
      if (definitionId === null) {
        if (input.fixedDate) throw invalid('fixedDate', 'Only a scheduled task has a fixed date')
        const { details } = this.#resolve(caller, null, input.completion)
        this.#record(id, input, details, caller.principal, null)
        return { outcome: 'recorded', task: this.#version(id) }
      }
      if (input.target && !sameTarget(input.target, targetOf(this.schedules.row(definitionId)))) {
        throw invalid('target', 'This schedule is for something else')
      }
      this.#requireNoConflict(definitionId)
      const { details, fixedDate } = this.#proposed(caller, input)
      const before = this.#cycleDue(definitionId)
      const task = this.schedules.outstanding(definitionId)
      if (task) {
        const after = this.#cycleDue(definitionId, [
          ...this.schedules.services(definitionId),
          credited(id, details, fixedDate, this.core.instant())
        ])
        if (!samePoints(before, after)) {
          // Prove the entry is valid now, so a later decision can't fail on it.
          this.schedules.checkTarget(targetOf(this.schedules.row(definitionId)), { allowRetired: true })
          if (this.core.exists('shipkeeperTasks', id)) throw conflict('alreadyExists', 'A task with this ID already exists')
          this.#checkParent(id, input.parentTaskId ?? null, false)
          this.#checkParty(input.assigneeId ?? null, 'assigneeId')
          for (const d of input.completion.documentIds ?? []) this.core.row('shipkeeperDocuments', d)
          const proposed: ProposedService = { input: { ...input, id }, recorderId: caller.principal, details, fixedDate }
          this.#storeConflict(definitionId, task.id, 'backfill', null, proposed, after)
          return { outcome: 'reviewRequired', definitionId, taskId: task.id }
        }
      }
      this.#record(id, input, details, caller.principal, fixedDate)
      this.#changed(definitionId)
      return { outcome: 'recorded', task: this.#version(id) }
    })
  }

  #proposed(caller: Caller, input: BackfillInput) {
    const definition = this.schedules.row(input.definitionId!)
    const procedure = this.schedules.procedure(definition)
    const { details } = this.#resolve(caller, procedure.usage ? (definition.meter_id as string | null) : null, input.completion, true)
    const rule = procedure.calendar
    let fixedDate = input.fixedDate ?? null
    if (fixedDate !== null) {
      this.#checkFixedDate(rule, fixedDate)
    } else if (isFixed(rule) && details.serviceDate !== null) {
      // Work done on or after the next date satisfies it. Earlier work might be
      // for either side, so the owner has to say.
      const next = this.schedules.schedule(input.definitionId!).nextFixedDate!
      if (details.serviceDate >= next) fixedDate = next
    }
    return { details, fixedDate }
  }

  #record(id: string, input: BackfillInput, details: ResolvedCompletion, recorderId: string | null, fixedDate: LocalDate | null) {
    const definitionId = input.definitionId ?? null
    const definition = definitionId === null ? null : this.schedules.get(definitionId)
    this.#insert(id, {
      ...input,
      title: input.title ?? definition?.procedure.title,
      description: input.description === undefined ? definition?.procedure.description : input.description,
      target: definition?.target ?? input.target,
      category: input.category === undefined ? definition?.category : input.category,
      severity: input.severity === undefined ? definition?.severity : input.severity,
      priority: input.priority ?? definition?.priority,
      due: null,
      definitionId,
      state: 'completed',
      backfilled: true
    })
    const rule = definition?.procedure.calendar ?? null
    this.#insertCompletion(id, details, recorderId, fixedDate, isFixed(rule) ? missed(rule, fixedDate, details) : null)
    for (const document of new Set(input.completion.documentIds ?? [])) this.catalog.attach('task', id, document)
  }

  // Corrections (D26), undo (D27) and deletion (D81)

  /**
   * Overwrites service details in place. Omitted fields keep their values. One-off
   * work can also move to other equipment, with its cost, documents and reading
   * (D122). Its steps, its follow-ups and its incidents keep what they are for.
   */
  correct(
    caller: Caller,
    id: string,
    expectedRevision: number,
    input: Partial<CompletionInput> & { fixedDate?: LocalDate | null; target?: TaskTarget }
  ): ResourceVersion {
    return this.core.write(() => {
      const row = this.#completed(id, expectedRevision)
      if (input.target && !sameTarget(input.target, targetOf(row))) this.#retarget(row, input.target)
      if (input.updateCurrentMeter) throw invalid('updateCurrentMeter', 'A correction never updates the current meter')
      const current = this.core.db.get('SELECT * FROM completions WHERE task_id = ?', id)!
      const old = completionOf(current)
      const definitionId = row.definition_id as string | null
      const before = definitionId === null ? null : this.#cycleDue(definitionId)
      const merged: CompletionInput = {
        serviceDate: input.serviceDate === undefined ? (input.dateQuality === 'unknown' ? null : old.serviceDate) : input.serviceDate,
        dateQuality: input.dateQuality ?? old.dateQuality,
        performerId: input.performerId === undefined ? old.performerId : input.performerId,
        notes: input.notes === undefined ? old.notes : input.notes,
        cost: input.cost === undefined ? old.cost : input.cost,
        currency: input.currency === undefined ? (input.cost === null ? null : old.currency) : input.currency,
        reading: input.reading,
        observationId: input.observationId
      }
      // Null takes a reading away only as `reading`. Of an ID it says no more than leaving it out.
      const replaces = input.reading !== undefined || (input.observationId ?? null) !== null
      // Only a schedule needs readings of one quantity. Work without one can have any meter's, or none.
      const meterId = definitionId === null ? null : (old.reading?.meterId ?? this.#meterFor(row))
      const { details } = this.#resolve(caller, meterId, merged, true)
      if (!replaces) details.reading = this.#readingOn(details.serviceDate, old)
      const rule = definitionId === null ? null : this.#ruleFor(row)
      const fixedDate =
        input.fixedDate === undefined && details.serviceDate === old.serviceDate
          ? (current.fixed_date as string | null)
          : this.#correctedFixedDate(row, current.fixed_date as string | null, details.serviceDate, input.fixedDate)
      this.core.db.run(
        `UPDATE completions SET fixed_date = ?, service_date = ?, date_quality = ?, meter_id = ?, reading_quality = ?, reading_unit = ?,
         physical_reading = ?, offset_value = ?, cumulative_reading = ?, observation_id = ?, performer_id = ?, notes = ?,
         cost = ?, currency = ?, missed_count = ? WHERE task_id = ?`,
        fixedDate,
        ...completionColumns(details),
        isFixed(rule) ? missed(rule, fixedDate, details) : null,
        id
      )
      if (details.serviceDate !== old.serviceDate) this.#touchIncidents(id)
      if (input.documentIds) {
        // Links that stay keep their origin, so a later undo still knows which came first.
        this.core.db.run(
          'DELETE FROM document_links WHERE task_id = ? AND document_id NOT IN (SELECT value FROM json_each(?))',
          id,
          JSON.stringify(input.documentIds)
        )
        for (const document of new Set(input.documentIds)) this.catalog.attach('task', id, document)
      }
      if (definitionId !== null) this.#historyChanged(definitionId, before!, 'correction', id)
      return this.core.bump('shipkeeperTasks', id)
    })
  }

  /** The equipment may have been retired since, or before anyone entered the work. */
  #retarget(row: Row, target: TaskTarget) {
    if (row.definition_id !== null) {
      throw invalid(
        'target',
        'This service belongs to a schedule, so it stays with what the schedule is for. If the work was done on something else, undo or delete this one and record it there.',
        'scheduled'
      )
    }
    this.schedules.checkTarget(target, { allowRetired: true })
    this.core.db.run(
      'UPDATE tasks SET target_kind = ?, target_component_id = ?, target_system_id = ?, target_location_id = ? WHERE id = ?',
      ...targetColumns(target),
      row.id!
    )
  }

  /** The stored reading, seen through the counter in use on a corrected date (D66). */
  #readingOn(serviceDate: LocalDate | null, old: StoredCompletion): ServiceReading | null {
    const { reading } = old
    if (!reading || reading.physicalReading === null || reading.observationId !== null || serviceDate === old.serviceDate) {
      return reading
    }
    try {
      return this.meters.serviceReading(
        { meterId: reading.meterId, quality: reading.quality, physicalReading: reading.physicalReading },
        serviceDate
      )
    } catch (error) {
      // Still one of the possible counters, so the correction doesn't contradict it.
      const { periods = [] } = ((error as ServiceError).details ?? {}) as { periods?: Array<{ offset: number }> }
      if (periods.some((p) => p.offset === reading.offset)) return reading
      throw error
    }
  }

  /**
   * Which fixed date a corrected service satisfies. Completed occurrences keep
   * theirs. Past work follows its date as it would on entry, and an unknown date
   * satisfies none (D42).
   */
  #correctedFixedDate(
    row: Row,
    current: LocalDate | null,
    serviceDate: LocalDate | null,
    chosen: LocalDate | null | undefined
  ): LocalDate | null {
    const rule = row.definition_id === null ? null : this.#ruleFor(row)
    // It was one of the dates when the work was entered, whatever the terms are now.
    if (chosen != null && chosen === current) return current
    if (chosen != null) {
      if (row.occurrence_id !== null) throw invalid('fixedDate', 'This task completed a scheduled occurrence')
      return this.#checkFixedDate(rule, chosen)
    }
    if (row.occurrence_id !== null || !isFixed(rule)) return current
    if (serviceDate === null || chosen === null) return null
    const others = this.schedules.services(row.definition_id as string).filter((s) => s.taskId !== row.id)
    const next = this.schedules.schedule(row.definition_id as string, { services: others }).nextFixedDate!
    return serviceDate >= next ? next : current
  }

  #checkFixedDate(rule: CalendarRule | null, date: LocalDate): LocalDate {
    if (!isFixed(rule)) throw invalid('fixedDate', 'This schedule has no fixed dates')
    requireDate(date, 'fixedDate')
    if (date < rule.firstDate || nextFixedAfter(rule, addDays(date, -1)) !== date) {
      throw invalid('fixedDate', 'This is not one of the scheduled dates')
    }
    return date
  }

  #ruleFor(row: Row) {
    return row.occurrence_id === null
      ? this.schedules.procedure(this.schedules.row(row.definition_id as string)).calendar
      : this.schedules.occurrence(row.occurrence_id as string).procedure.calendar
  }

  #completed(id: string, expectedRevision: number): Row {
    this.core.expect('shipkeeperTasks', id, expectedRevision)
    const row = this.#row(id)
    if (row.state !== 'completed') throw conflict('notCompleted', 'This task is not completed')
    return row
  }

  /** Returns work recorded as done by mistake to pending, without its service credit. */
  undo(id: string, expectedRevision: number, input: { successor?: { taskId: string; revision: number } } = {}): ResourceVersion {
    return this.core.write(() => {
      const row = this.#completed(id, expectedRevision)
      const definitionId = row.definition_id as string | null
      if (row.backfilled) {
        throw conflict('useDeleteEntry', 'This was entered as a past service. Delete the entry instead.')
      }
      if (row.parent_id && !open(this.#row(row.parent_id as string).state)) {
        throw conflict('parentClosed', 'Reopen the job this belongs to first')
      }
      if (this.core.db.get('SELECT 1 AS found FROM tasks WHERE follow_up_of_id = ?', id)) {
        throw conflict('hasFollowUp', 'A follow-up refers to this task, so it did take place')
      }
      if (definitionId !== null) {
        if (this.schedules.row(definitionId).status === 'retired') {
          throw conflict('definitionRetired', 'This schedule is retired')
        }
        const successor = this.schedules.outstanding(definitionId)
        if (successor) {
          const { successor: reviewed } = input
          if (reviewed?.taskId !== successor.id || reviewed.revision !== successor.revision) {
            throw conflict('outstandingDuplicate', 'The next occurrence is already outstanding. Cancel it to undo this.', {
              taskId: successor.id,
              revision: successor.revision
            })
          }
          this.schedules.requireNoPendingEvidence(definitionId)
          this.cancelAs(successor.id, 'obsolete', 'The previous completion was undone')
          this.schedules.storeConflict(definitionId, null)
        }
        const other = this.schedules.openOccurrence(definitionId)
        if (other) this.schedules.setOccurrence(other.id, { state: 'superseded' })
        this.schedules.setOccurrence(row.occurrence_id as string, { state: 'open' })
        this.#changed(definitionId)
      }
      const later = this.#recordedAfter(id, definitionId)
      this.core.db.run('DELETE FROM completions WHERE task_id = ?', id)
      this.#touchIncidents(id)
      this.core.db.run('DELETE FROM document_links WHERE task_id = ? AND evidence = 1', id)
      this.core.db.run("UPDATE tasks SET state = 'pending', backfilled = 0 WHERE id = ?", id)
      if (row.parent_id) this.core.touch('shipkeeperTasks', row.parent_id as string)
      const version = this.core.bump('shipkeeperTasks', id)
      if (definitionId !== null) {
        // Service recorded since may already cover what this task was for.
        const { due } = this.schedules.occurrence(row.occurrence_id as string)
        const now = this.#cycleDue(definitionId)
        const without = this.#cycleDue(definitionId, this.schedules.services(definitionId).filter((s) => !later.has(s.taskId)))
        if (!samePoints(due, now) && !samePoints(now, without)) {
          this.#storeConflict(definitionId, id, 'undo', this.#covering(definitionId, later), null, now)
        } else if (samePoints(due, now)) this.#relabel(id, due, now)
      }
      return version
    })
  }

  /** Removes past work entered by mistake. Indexed documents stay (D81). */
  deleteEntry(id: string, expectedRevision: number): void {
    this.core.write(() => {
      const row = this.#completed(id, expectedRevision)
      if (!row.backfilled) {
        throw conflict('useUndo', 'This began as a pending task. Undo the completion instead.')
      }
      const { n } = this.core.db.get(
        `SELECT (SELECT count(*) FROM tasks WHERE parent_id = ?1 OR follow_up_of_id = ?1)
         + (SELECT count(*) FROM definitions WHERE conflict ->> '$.proposedService.input.parentTaskId' = ?1) AS n`,
        id
      )!
      if (n) throw conflict('inUse', `${n} other tasks refer to this entry`, { tasks: n })
      const definitionId = row.definition_id as string | null
      const before = definitionId === null ? null : this.#cycleDue(definitionId)
      // The link goes with the entry, so the incident no longer lists it (D115).
      for (const { id: incident } of this.core.db.all<{ id: string }>('SELECT incident_id AS id FROM incident_tasks WHERE task_id = ?', id)) this.core.bump('shipkeeperIncidents', incident)
      this.core.db.run('DELETE FROM tasks WHERE id = ?', id)
      this.core.touch('shipkeeperTasks', id)
      if (row.parent_id) this.core.touch('shipkeeperTasks', row.parent_id as string)
      if (definitionId !== null) this.#historyChanged(definitionId, before!, 'deletion', null)
    })
  }

  // Conflicts between history and outstanding work (D25)

  #storeConflict(
    definitionId: string,
    taskId: string,
    cause: ScheduleConflict['cause'],
    serviceTaskId: string | null,
    proposedService: ProposedService | null,
    proposedDue: DuePoints
  ) {
    const row = this.#row(taskId)
    this.schedules.storeConflict(definitionId, {
      taskId,
      taskRevision: row.revision as number,
      cause,
      serviceTaskId,
      proposedService,
      currentDue: this.schedules.occurrence(row.occurrence_id as string).due,
      proposedDue,
      detectedAt: this.core.instant()
    })
    this.core.touch('shipkeeperTasks', taskId)
  }

  /**
   * The due points of the current cycle. Outstanding work is measured by the terms
   * it was kept on (D34), so what a review shows is what it applies.
   */
  #cycleDue(definitionId: string, services?: CreditedService[]): DuePoints {
    const task = this.schedules.outstanding(definitionId)
    const occurrence = task && this.schedules.openOccurrence(definitionId)
    return this.schedules.schedule(definitionId, {
      ...(occurrence ? { procedure: occurrence.procedure } : {}),
      ...(services ? { services } : {})
    }).due
  }

  /** Settles held readings, then treats each service they belong to as corrected. */
  settleReadings(observationIds: string[], settle: () => void) {
    const services = observationIds.flatMap((id) =>
      this.core.db.all<{ id: string; definition_id: string | null }>(
        'SELECT t.id, t.definition_id FROM completions c JOIN tasks t ON t.id = c.task_id WHERE ?1 IN (c.observation_id, c.second_observation_id)',
        id
      )
    )
    const proposals = this.core.db.all<{ id: string }>(
      "SELECT id FROM definitions WHERE conflict ->> '$.proposedService.details.reading.observationId' IN (SELECT value FROM json_each(?))",
      JSON.stringify(observationIds)
    )
    const before = new Map(
      services.flatMap((s) => (s.definition_id === null ? [] : [[s.definition_id, { due: this.#cycleDue(s.definition_id), taskId: s.id }] as const]))
    )
    settle()
    for (const { id } of services) this.core.bump('shipkeeperTasks', id)
    for (const { id } of proposals) this.#withdrawTotal(id)
    for (const [definitionId, { due, taskId }] of before) this.#historyChanged(definitionId, due, 'correction', taskId)
  }

  /** Past work awaiting a decision keeps its number, but not the total of a reading that was discarded. */
  #withdrawTotal(definitionId: string) {
    const review = this.schedules.get(definitionId).schedule.conflict!
    const proposal = review.proposedService as ProposedService
    const reading = proposal.details.reading!
    const { status } = this.core.db.get<{ status: string }>('SELECT status FROM observations WHERE id = ?', reading.observationId!)!
    if (status === 'accepted') return
    const details = { ...proposal.details, reading: { ...reading, offset: null, cumulativeReading: null } }
    this.schedules.storeConflict(definitionId, { ...review, proposedService: { ...proposal, details } })
    this.#historyChanged(definitionId, this.#cycleDue(definitionId), 'correction', null)
  }

  /** After history changed: reevaluate, or ask about outstanding work it contradicts. */
  #historyChanged(definitionId: string, before: DuePoints, cause: 'correction' | 'deletion', serviceTaskId: string | null) {
    const task = this.schedules.outstanding(definitionId)
    if (!task) return this.#changed(definitionId)
    const existing = this.schedules.get(definitionId).schedule.conflict
    const after = this.#cycleDue(definitionId)
    if (existing?.proposedService) {
      const proposal = existing.proposedService as ProposedService
      const { details, fixedDate } = proposal
      const services = [...this.schedules.services(definitionId), credited(proposal.input.id!, details, fixedDate, this.core.instant())]
      const proposedDue = this.#cycleDue(definitionId, services)
      this.schedules.storeConflict(definitionId, { ...existing, proposedDue })
      return
    }
    if (existing) {
      const settled = samePoints(after, existing.currentDue)
      // A change that moves nothing is not what the review is about, unless it removed the service it names.
      const named = existing.serviceTaskId === null || this.core.exists('shipkeeperTasks', existing.serviceTaskId)
      const reason = samePoints(before, after) && named ? {} : { cause, serviceTaskId }
      this.schedules.storeConflict(definitionId, settled ? null : { ...existing, ...reason, proposedDue: after })
      if (settled) this.#changed(definitionId)
      return
    }
    if (!samePoints(before, after)) {
      this.#storeConflict(definitionId, task.id, cause, serviceTaskId, null, after)
    } else this.#relabel(task.id, before, after)
  }

  /** When the points stand, only their estimate labels follow a change in history. */
  #relabel(taskId: string, before: DuePoints, after: DuePoints) {
    if (before.dateQuality === after.dateQuality && before.usageQuality === after.usageQuality) return
    const { due } = this.schedules.occurrence(this.#row(taskId).occurrence_id as string)
    this.#reschedule(taskId, { ...due, dateQuality: after.dateQuality, usageQuality: after.usageQuality })
  }

  /** Services entered after this completion, which an undo has to take into account. */
  #recordedAfter(id: string, definitionId: string | null): Set<string> {
    return new Set(
      this.core.db
        .all<{ id: string }>(
          `SELECT t.id FROM completions c JOIN tasks t ON t.id = c.task_id
           WHERE t.definition_id = ? AND c.rowid > (SELECT rowid FROM completions WHERE task_id = ?)`,
          definitionId,
          id
        )
        .map((r) => r.id)
    )
  }

  /** The latest of these services, which the schedule now counts from. */
  #covering(definitionId: string, taskIds: Set<string>): string | null {
    const { usageServiceId, calendarServiceId } = this.schedules.schedule(definitionId)
    return [calendarServiceId, usageServiceId].find((id) => id !== null && taskIds.has(id)) ?? [...taskIds].at(-1) ?? null
  }

  #reschedule(taskId: string, due: DuePoints) {
    this.schedules.setOccurrence(this.#row(taskId).occurrence_id as string, { due })
    this.core.db.run('UPDATE tasks SET due = ? WHERE id = ?', JSON.stringify(due), taskId)
    this.core.bump('shipkeeperTasks', taskId)
  }

  resolveConflict(
    definitionId: string,
    expectedRevision: number,
    input: { resolution: Resolution; taskRevision: number; reason?: string }
  ): { task: ResourceVersion; serviceTaskId: string | null } {
    return this.core.write(() => {
      this.core.expect('shipkeeperDefinitions', definitionId, expectedRevision)
      const { conflict: review } = this.schedules.get(definitionId).schedule
      if (!review) throw conflict('noConflict', 'This schedule has nothing to review')
      this.core.expect('shipkeeperTasks', review.taskId, input.taskRevision)
      const proposal = review.proposedService as ProposedService | null
      let serviceTaskId = review.serviceTaskId
      // The recorder is whoever entered the evidence, not whoever settles the review.
      const recorder: Caller = { principal: proposal?.recorderId ?? null }

      if (input.resolution === 'completeExisting') {
        if (!proposal) throw invalid('resolution', 'That service is already in the history')
        const { completion, notes } = proposal.input
        const { details } = proposal
        this.#finish(review.taskId, { ...details, notes: details.notes ?? text(notes) }, recorder.principal, completion.documentIds)
        serviceTaskId = review.taskId
      } else {
        if (proposal) {
          const { details, fixedDate } = proposal
          serviceTaskId = proposal.input.id!
          this.#record(serviceTaskId, proposal.input, details, recorder.principal, fixedDate)
        }
        if (input.resolution === 'reschedule') {
          const due = this.#cycleDue(definitionId)
          if (due.date === null && due.usage === null && due.dueNowAt === null) {
            throw invalid('resolution', 'Without that service there is no new due point. Cancel the task, then choose a starting point.')
          }
          this.#reschedule(review.taskId, due)
        }
        if (input.resolution === 'cancelObsolete') this.cancelAs(review.taskId, 'obsolete', requireText(input.reason, 'reason'))
      }
      this.schedules.storeConflict(definitionId, null)
      this.#changed(definitionId)
      return { task: this.#version(review.taskId), serviceTaskId }
    })
  }

  // Cancellation (D11, D13) and forecasts (D23, D24)

  cancel(id: string, expectedRevision: number, input: { action?: 'skip' | 'suspend'; reason?: string | null }): ResourceVersion {
    return this.core.write(() => {
      this.core.expect('shipkeeperTasks', id, expectedRevision)
      const row = this.#row(id)
      if (row.state !== 'pending') throw conflict('notPending', 'Only a pending task can be canceled')
      const definitionId = row.definition_id as string | null
      // Undoing a completion can leave work on a schedule that has since been suspended.
      const recurring = definitionId !== null && this.schedules.row(definitionId).status !== 'retired'
      if (!recurring) {
        if (input.action) throw invalid('action', 'Only a scheduled task can be skipped or suspended')
        this.cancelAs(id, 'oneOff', text(input.reason))
        return this.#version(id)
      }
      this.#requireNoConflict(definitionId)
      const reason = requireText(input.reason, 'reason')
      if (input.action === 'suspend') {
        this.cancelAs(id, 'suspend', reason)
        this.schedules.setStatus(definitionId, 'suspended')
      } else if (input.action === 'skip') this.#skip(row, definitionId, reason)
      else throw invalid('action', 'Choose whether to skip this occurrence or suspend the schedule')
      return this.#version(id)
    })
  }

  #skip(row: Row, definitionId: string, reason: string) {
    const occurrence = this.schedules.occurrence(row.occurrence_id as string)
    const definition = this.schedules.get(definitionId)
    const { decidedAt } = definition.schedule.initial
    const skipped = applySkip(
      definition.procedure,
      this.schedules.schedule(definitionId),
      occurrence.due,
      this.schedules.compare(occurrence.due, occurrence.procedure),
      this.schedules.skipState(definitionId),
      decidedAt === null ? null : dateAt(decidedAt, this.core.clock.timeZone())
    )
    if (!skipped) {
      throw conflict('notDue', 'This is not due yet, so there is nothing to skip. Return it to the forecast instead.')
    }
    this.schedules.storeSkip(definitionId, skipped.skip)
    this.cancelAs(row.id as string, 'skip', reason, occurrence.due, this.schedules.schedule(definitionId).due)
    this.#changed(definitionId)
  }

  /** Closes work as canceled and settles its occurrence. Callers decide the schedule effect. */
  cancelAs(
    id: string,
    action: CancellationDetails['action'],
    reason: string | null,
    before: DuePoints | null = null,
    after: DuePoints | null = null
  ) {
    this.#requireClosedChildren(id)
    const row = this.#row(id)
    this.core.db.run(
      'INSERT INTO cancellations (task_id, reason, action, canceled_at, before_due, after_due) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      reason,
      action,
      this.core.instant(),
      before && JSON.stringify(before),
      after && JSON.stringify(after)
    )
    this.core.db.run("UPDATE tasks SET state = 'canceled' WHERE id = ?", id)
    if (row.occurrence_id) {
      const state = action === 'skip' ? 'skipped' : action === 'suspend' ? 'suspended' : 'superseded'
      this.schedules.setOccurrence(row.occurrence_id as string, { state })
    }
    if (row.parent_id) this.core.touch('shipkeeperTasks', row.parent_id as string)
    this.core.bump('shipkeeperTasks', id)
  }

  /** Puts revised terms on an existing task, keeping its identity, assignee and notes (D34). */
  applyTerms(id: string, procedure: Procedure, due: DuePoints) {
    this.schedules.setOccurrence(this.#row(id).occurrence_id as string, { procedure })
    this.core.db.run('UPDATE tasks SET title = ?, description = ? WHERE id = ?', procedure.title, procedure.description, id)
    this.#reschedule(id, due)
  }

  /**
   * Moves outstanding work to a replacement unit. It leaves the old unit's
   * schedule, so finishing it never counts as that schedule's service (D07).
   */
  transfer(id: string, componentId: string) {
    const occurrenceId = this.#row(id).occurrence_id as string | null
    this.core.db.run(
      `UPDATE tasks SET target_component_id = ?, definition_id = NULL, occurrence_id = NULL, state = 'pending' WHERE id = ?`,
      componentId,
      id
    )
    if (occurrenceId) this.schedules.setOccurrence(occurrenceId, { state: 'superseded' })
    this.core.bump('shipkeeperTasks', id)
  }

  /** Pauses a schedule that has no outstanding work. */
  suspend(definitionId: string, expectedRevision: number): ResourceVersion {
    return this.core.write(() => {
      this.core.expect('shipkeeperDefinitions', definitionId, expectedRevision)
      if (this.schedules.row(definitionId).status !== 'active') throw conflict('notActive', 'This schedule is not active')
      if (this.schedules.outstanding(definitionId)) {
        throw conflict('outstandingTask', 'Cancel the outstanding task and choose to suspend')
      }
      return this.schedules.setStatus(definitionId, 'suspended')
    })
  }

  /** Resumes a schedule, keeping the suspended cycle unless service has since closed it. */
  resume(definitionId: string, expectedRevision: number): ResourceVersion {
    return this.core.write(() => {
      this.core.expect('shipkeeperDefinitions', definitionId, expectedRevision)
      if (this.schedules.row(definitionId).status !== 'suspended') throw conflict('notSuspended', 'This schedule is not suspended')
      const occurrence = this.schedules.openOccurrence(definitionId)
      if (occurrence) {
        const same = samePoints(occurrence.due, this.schedules.schedule(definitionId).due)
        this.schedules.setOccurrence(occurrence.id, { state: same ? 'open' : 'superseded' })
      }
      const version = this.schedules.setStatus(definitionId, 'active')
      this.#changed(definitionId)
      return version
    })
  }

  returnToForecast(id: string, expectedRevision: number): ResourceVersion {
    return this.core.write(() => {
      this.core.expect('shipkeeperTasks', id, expectedRevision)
      const row = this.#row(id)
      if (row.state !== 'pending' || !row.occurrence_id) {
        throw conflict('notReturnable', 'Only a pending scheduled task can return to the forecast')
      }
      this.#requireNoConflict(row.definition_id as string)
      const { due, procedure } = this.schedules.occurrence(row.occurrence_id as string)
      if (isDue(this.schedules.compare(due, procedure))) {
        throw conflict('alreadyDue', 'This task is already due')
      }
      this.core.db.run("UPDATE tasks SET state = 'returned' WHERE id = ?", id)
      this.core.touch('shipkeeperDefinitions', row.definition_id as string)
      return this.core.bump('shipkeeperTasks', id)
    })
  }

  /** Creates the next occurrence now, or restores or returns the one that exists (D23). */
  createNext(
    definitionId: string,
    input: { assigneeId?: string | null; notes?: string | null; parentTaskId?: string | null } = {}
  ): { created: boolean; task: ResourceVersion } {
    return this.core.write(() => {
      const row = this.schedules.row(definitionId)
      if (row.status !== 'active') throw conflict('notActive', 'This schedule is not active')
      this.#requireNoConflict(definitionId)
      const existing = this.schedules.outstanding(definitionId)
      if (existing) {
        const task = existing.state === 'returned' ? this.schedules.restore(existing.id) : this.#version(existing.id)
        this.core.touch('shipkeeperDefinitions', definitionId)
        return { created: false, task }
      }
      const { due } = this.schedules.schedule(definitionId)
      if (due.date === null && due.usage === null && due.dueNowAt === null) {
        throw conflict('noBaseline', 'Choose a starting point for this schedule first')
      }
      this.#checkParty(input.assigneeId ?? null, 'assigneeId')
      this.#checkParent('', input.parentTaskId ?? null, true)
      const id = this.schedules.createTask(definitionId, due, { ...input, notes: text(input.notes) })
      if (input.parentTaskId) this.core.touch('shipkeeperTasks', input.parentTaskId)
      return { created: true, task: this.#version(id) }
    })
  }

  /** New one-off work for a problem that an earlier attempt did not solve (D27). */
  followUp(id: string, input: TaskInput & { id?: string }): ResourceVersion {
    return this.core.write(() => {
      const row = this.#row(id)
      if (row.state !== 'completed') throw conflict('notCompleted', 'A follow-up needs a completed attempt')
      const newId = input.id ?? this.core.newId()
      this.#insert(newId, {
        ...input,
        target: input.target ?? targetOf(row),
        state: 'pending',
        followUpOfTaskId: id
      })
      return this.#version(newId)
    })
  }

  /**
   * Removes an owner-authored schedule that has never produced work. A reminder
   * makes a task as soon as its meter is added, so one that was never done goes
   * with its tasks. Otherwise a meter on the wrong unit could not be corrected (D87).
   */
  removeDefinition(definitionId: string, expectedRevision: number): void {
    this.core.write(() => {
      this.core.expect('shipkeeperDefinitions', definitionId, expectedRevision)
      const definition = this.schedules.row(definitionId)
      if (definition.template_id !== null) {
        throw conflict('inherited', 'This schedule comes from the model. Suspend it, or change the model.')
      }
      const tasks = this.core.db.all<{ id: string; used: number }>(
        `SELECT t.id, t.state = 'completed' OR t.notes IS NOT NULL
           OR EXISTS (SELECT 1 FROM tasks o WHERE o.parent_id = t.id OR o.follow_up_of_id = t.id)
           OR EXISTS (SELECT 1 FROM document_links l WHERE l.task_id = t.id)
           OR EXISTS (SELECT 1 FROM incident_tasks i WHERE i.task_id = t.id)
           OR EXISTS (SELECT 1 FROM definitions d WHERE d.conflict ->> '$.proposedService.input.parentTaskId' = t.id) AS used
         FROM tasks t WHERE t.definition_id = ?`,
        definitionId
      )
      if (tasks.length && (definition.completed_by_reading !== 1 || definition.conflict !== null || tasks.some((t) => t.used))) {
        throw conflict('inUse', `This schedule has ${tasks.length} tasks. Suspend it instead.`, { tasks: tasks.length })
      }
      for (const { id } of tasks) {
        const { parent_id: parent } = this.#row(id)
        this.core.db.run('DELETE FROM tasks WHERE id = ?', id)
        this.core.touch('shipkeeperTasks', id)
        if (parent) this.core.touch('shipkeeperTasks', parent as string)
      }
      this.core.db.run('DELETE FROM occurrences WHERE definition_id = ?', definitionId)
      this.core.db.run('DELETE FROM definitions WHERE id = ?', definitionId)
      this.core.touch('shipkeeperDefinitions', definitionId)
    })
  }
}

const parse = <T>(value: unknown): T | null => (value === null ? null : (JSON.parse(value as string) as T))

const missed = (rule: Parameters<typeof additionalMissed>[0], fixedDate: LocalDate | null, d: ResolvedCompletion) =>
  fixedDate === null || d.serviceDate === null ? null : additionalMissed(rule, fixedDate, d.serviceDate)

const credited = (taskId: string, d: ResolvedCompletion, fixedDate: LocalDate | null, recordedAt: Instant): CreditedService => ({
  taskId,
  serviceDate: d.serviceDate,
  dateQuality: d.dateQuality,
  reading: d.reading,
  fixedDate,
  recordedAt
})

const completionColumns = (d: ResolvedCompletion) =>
  [
    d.serviceDate,
    d.dateQuality,
    d.reading?.meterId ?? null,
    d.reading?.quality ?? null,
    d.reading?.unit ?? null,
    d.reading?.physicalReading ?? null,
    d.reading?.offset ?? null,
    d.reading?.cumulativeReading ?? null,
    d.reading?.observationId ?? null,
    d.performerId,
    d.notes,
    d.cost,
    d.currency
  ] as const

/** What a row of its own holds. The second reading is kept on its meter. */
type StoredCompletion = Omit<CompletionDetails, 'secondReading'>
export const completionOf = (r: Row): StoredCompletion => ({
  serviceDate: r.service_date as string | null,
  dateQuality: r.date_quality as Quality,
  reading:
    r.meter_id === null
      ? null
      : {
          meterId: r.meter_id as string,
          quality: r.reading_quality as Quality,
          unit: r.reading_unit as string,
          physicalReading: r.physical_reading as number | null,
          offset: r.offset_value as number | null,
          cumulativeReading: r.cumulative_reading as number | null,
          observationId: r.observation_id as string | null
        },
  performerId: r.performer_id as string | null,
  recordedAt: r.recorded_at as string,
  recorderId: r.recorder_id as string | null,
  notes: r.notes as string | null,
  cost: r.cost as string | null,
  currency: r.currency as string | null,
  missedCount: r.missed_count as number | null,
  fixedDate: r.fixed_date as string | null
})

/** Amounts stay text, so they are never rounded (D28). */
function checkCost(cost: string | null, currency: string | null): { cost: string | null; currency: string | null } {
  if (cost === null) {
    if (currency !== null) throw invalid('cost', 'Enter an amount, or leave the currency empty')
    return { cost, currency }
  }
  if (!/^\d{1,12}(\.\d{1,4})?$/.test(cost)) throw invalid('cost', 'Enter an amount such as 250.00')
  if (currency === null || !CURRENCIES.has(currency)) throw invalid('currency', 'Enter a currency code such as USD')
  return { cost: cost.replace(/^0+(?=\d)/, ''), currency }
}
