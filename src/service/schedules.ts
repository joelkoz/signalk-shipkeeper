// Recurring definitions: their terms, owner decisions, forecasts, and turning a
// due occurrence into one task. Every trigger uses `evaluate` (D22).
import { dateAt, isFixed } from '../domain/dates.js'
import {
  type CreditedService,
  NO_DUE,
  NO_SKIP,
  type Schedule,
  type SkipState,
  UNRESOLVED,
  computeSchedule,
  evaluateDue,
  isDue,
  passedAt,
  sameDue,
  shouldCreate,
  shouldRaise
} from '../domain/schedule.js'
import type {
  CalendarRule,
  Category,
  DueEvaluation,
  DuePoints,
  Forecast,
  InitialBaseline,
  LocalDate,
  Priority,
  Procedure,
  Quality,
  Quantity,
  Reason,
  ScheduleConflict,
  Severity,
  TaskDefinition,
  TaskTarget
} from '../domain/types.js'
import type { Row } from '../storage/database.js'
import type { Core, ResourceVersion } from './core.js'
import { conflict, invalid, notFound } from './errors.js'
import { rejectManaged, requireAmount, requireDate, requireText } from './input.js'
import { type Meters, checkQuantity, sameQuantity } from './meters.js'

export interface ProcedureInput {
  title: string
  description?: string | null
  calendar?: {
    kind: CalendarRule['kind']
    interval?: number | null
    unit?: 'day' | 'week' | 'month' | 'year' | null
    firstDate?: LocalDate | null
  } | null
  usage?: { quantity: { kind: Quantity['kind']; unit?: string; name?: string | null }; interval: number } | null
}
export interface DefinitionInput {
  revision?: number
  target?: TaskTarget
  ownProcedure?: ProcedureInput | null
  meterId?: string | null
  readingMeterId?: string | null
  completedByReading?: boolean
  calendarLeadDays?: number
  usageLead?: number
  category?: Category | null
  severity?: Severity | null
  priority?: Priority
}
export interface BaselineInput {
  choice: InitialBaseline['choice']
  date?: LocalDate | null
  dateQuality?: Quality
  cumulativeReading?: number | null
  usageQuality?: Quality
}

export type Outcome = 'created' | 'reactivated' | 'raised' | 'reused' | 'forecast' | 'skipped' | 'failed'
export interface EvaluationResult {
  definitionId: string
  outcome: Outcome
  taskId: string | null
  due: DuePoints | null
  reasons: Reason[]
}
export interface Occurrence {
  id: string
  definitionId: string
  due: DuePoints
  procedure: Procedure
  state: 'open' | 'suspended' | 'satisfied' | 'skipped' | 'superseded'
}

/**
 * A schedule of equipment whose meter the provider may still choose (D84): the
 * owner did not choose it, and nothing is counted on it yet. Counted means a
 * service reading or starting reading on it, a skipped usage due point on it, or
 * open work due at a reading. A schedule waiting for a review stays as the
 * review shows it.
 */
const MOVABLE = `d.status <> 'retired' AND d.target_kind = 'component' AND d.meter_chosen = 0 AND (d.meter_id IS NULL OR NOT (
  d.initial ->> '$.meterId' IS d.meter_id
  OR d.conflict ->> '$.proposedService.details.reading.meterId' IS d.meter_id
  OR d.skip ->> '$.usage.meterId' IS d.meter_id
  OR EXISTS (SELECT 1 FROM tasks k JOIN completions c ON c.task_id = k.id WHERE k.definition_id = d.id AND c.meter_id = d.meter_id)
  OR EXISTS (SELECT 1 FROM tasks k WHERE k.definition_id = d.id AND k.state IN ('pending','returned') AND k.due ->> '$.usage' IS NOT NULL)
  OR EXISTS (SELECT 1 FROM occurrences o WHERE o.definition_id = d.id AND o.state IN ('open','suspended') AND o.due ->> '$.usage' IS NOT NULL)))
  AND d.conflict IS NULL`

// `schedule` follows history and readings, so what a client sends back is ignored.
const MANAGED = ['id', 'templateId', 'procedure', 'status'] as const

export const samePoints = (a: DuePoints, b: DuePoints) =>
  a.date === b.date && a.usage === b.usage && a.meterId === b.meterId && a.dueNowAt === b.dueNowAt

export const targetColumns = (t: TaskTarget): [string, string | null, string | null, string | null] => [
  t.kind,
  t.kind === 'component' ? t.id : null,
  t.kind === 'system' ? t.id : null,
  t.kind === 'location' ? t.id : null
]
export function targetOf(row: Row): TaskTarget {
  const kind = row.target_kind as TaskTarget['kind']
  return kind === 'vessel' ? { kind } : { kind, id: row[`target_${kind}_id`] as string }
}
export const sameTarget = (a: TaskTarget, b: TaskTarget) =>
  a.kind === b.kind && (a.kind === 'vessel' || a.id === (b as { id: string }).id)

/** Checks and normalizes a procedure's terms (D12, D18, D37). */
export function checkProcedure(input: ProcedureInput): Procedure {
  const title = requireText(input.title, 'procedure.title')
  let calendar: CalendarRule | null = null
  if (input.calendar) {
    const { kind, interval, unit, firstDate } = input.calendar
    if (kind === 'elapsed') {
      if (firstDate != null) throw invalid('procedure.calendar.firstDate', 'Only fixed schedules have a first date')
      if (!unit) throw invalid('procedure.calendar.unit', 'Choose days, weeks, months or years')
      calendar = {
        kind,
        interval: requireAmount(interval, 'procedure.calendar.interval', { whole: true, positive: true }),
        unit
      }
    } else {
      if (interval != null || unit != null) {
        throw invalid('procedure.calendar.interval', 'Only elapsed schedules have an interval')
      }
      calendar = { kind, firstDate: requireDate(firstDate, 'procedure.calendar.firstDate') }
    }
  }
  let usage: Procedure['usage'] = null
  if (input.usage) {
    const quantity = checkQuantity(input.usage.quantity, 'procedure.usage.quantity')
    usage = {
      quantity,
      interval: requireAmount(input.usage.interval, 'procedure.usage.interval', {
        whole: quantity.kind === 'cycles',
        positive: true
      })
    }
  }
  if (!calendar && !usage) throw invalid('procedure', 'Enter a calendar or a usage interval')
  return { title, description: input.description?.trim() || null, calendar, usage }
}

export const sameProcedure = (a: Procedure, b: Procedure) => JSON.stringify(a) === JSON.stringify(b)
/** Whether two procedures recur alike, whatever they are called. Only then can new wording skip a review (D34). */
export const sameTerms = (a: Procedure, b: Procedure) =>
  JSON.stringify([a.calendar ?? null, a.usage ?? null]) === JSON.stringify([b.calendar ?? null, b.usage ?? null])

/** A reminder to read a meter repeats a set time after each reading, and by nothing else (D87). */
export function checkReminder(procedure: Procedure) {
  if (procedure.usage || procedure.calendar?.kind !== 'elapsed') {
    throw invalid('ownProcedure', 'A reminder to read a meter repeats a set time after the last reading, and not by usage')
  }
}

export class Schedules {
  /** Results shared by the parts of one read. Null outside `reading`. */
  #memo: { services: Map<string, CreditedService[]> | null; schedules: Map<string, Schedule> } | null = null

  constructor(
    private readonly core: Core,
    private readonly meters: Meters,
    private readonly hooks: { scheduleChanged(definitionId: string): void } = { scheduleChanged() {} }
  ) {
    core.registerReader('shipkeeperDefinitions', (id) =>
      core.exists('shipkeeperDefinitions', id) ? this.get(id) : null
    )
    core.beforeCommit(() => this.#bindMeters())
  }

  /**
   * Gives each schedule of a component with a usage interval the closest meter
   * of its kind (D84), while the owner has not chosen one and nothing is counted
   * on the one it has. Runs at the end of every write, so a new meter, link, move,
   * model or recommendation takes effect in the same commit, and the result does
   * not depend on the order things were added in.
   */
  #bindMeters() {
    // Only schedules that count usage and could still move, so the closest meter is looked up for few.
    const movable = this.core.db.all(
      `SELECT d.* FROM definitions d LEFT JOIN templates t ON t.id = d.template_id
       WHERE ${MOVABLE} AND coalesce(d.own_procedure, t.procedure) ->> '$.usage' IS NOT NULL`
    )
    for (const row of movable) this.#bind(row)
  }

  /** Binds one schedule now, under terms that may not be stored yet (D84). */
  bind(id: string, procedure: Procedure) {
    const row = this.core.db.get(`SELECT d.* FROM definitions d WHERE d.id = ? AND ${MOVABLE}`, id)
    if (row) this.#bind(row, procedure)
  }

  #bind(row: Row, procedure = this.procedure(row)) {
    const id = row.id as string
    const from = row.meter_id as string | null
    const to = procedure.usage ? this.meters.meterFor(row.target_component_id as string, procedure.usage.quantity) : null
    if (to === from) return
    // With nothing above it any more, as for a part taken off its engine, it has none.
    this.core.db.run('UPDATE definitions SET meter_id = ? WHERE id = ?', to, id)
    if (from !== null) this.#moveOpen(id, from, to)
    this.core.bump('shipkeeperDefinitions', id)
    this.#changed(id)
  }

  /** Open work of a schedule whose meter moved is measured by the new one. Nothing was counted on the old. */
  #moveOpen(definitionId: string, from: string, to: string | null) {
    const open = this.core.db.all<{ id: string; occurrence_id: string | null; due: string }>(
      "SELECT id, occurrence_id, due FROM tasks WHERE definition_id = ? AND state IN ('pending','returned') AND due ->> '$.meterId' = ?",
      definitionId,
      from
    )
    for (const t of open) {
      const due = { ...(JSON.parse(t.due) as DuePoints), meterId: to }
      this.core.db.run('UPDATE tasks SET due = ? WHERE id = ?', JSON.stringify(due), t.id)
      this.core.bump('shipkeeperTasks', t.id)
      if (t.occurrence_id) this.setOccurrence(t.occurrence_id, { due })
    }
    // A suspended cycle has no open task, and resumes on the new meter.
    const cycles = this.core.db.all<{ id: string; due: string }>(
      "SELECT id, due FROM occurrences WHERE definition_id = ? AND state IN ('open','suspended') AND due ->> '$.meterId' = ?",
      definitionId,
      from
    )
    for (const o of cycles) this.setOccurrence(o.id, { due: { ...(JSON.parse(o.due) as DuePoints), meterId: to } })
  }

  /** The meter a component's unbound schedule would take under these terms (D84). */
  meterToBind(row: Row, procedure: Procedure): string | null {
    if (row.meter_id !== null || !procedure.usage || row.target_kind !== 'component') return null
    return this.meters.meterFor(row.target_component_id as string, procedure.usage.quantity)
  }

  /** Asks for an evaluation once the current write commits. */
  #changed(id: string) {
    this.core.db.onCommit(() => this.hooks.scheduleChanged(id))
  }

  /**
   * Runs a read over many schedules, loading all history once and computing each
   * schedule once. The read must not write.
   */
  reading<T>(read: () => T): T {
    if (this.#memo) return read()
    this.#memo = { services: null, schedules: new Map() }
    try {
      return read()
    } finally {
      this.#memo = null
    }
  }

  // Reading

  list(filter: { status?: TaskDefinition['status']; componentId?: string } = {}): TaskDefinition[] {
    return this.core.db
      .all<{ id: string }>(
        `SELECT id FROM definitions WHERE (?1 IS NULL OR status = ?1) AND (?2 IS NULL OR target_component_id = ?2)
         ORDER BY id`,
        filter.status ?? null,
        filter.componentId ?? null
      )
      .map((r) => this.get(r.id))
  }

  get(id: string): TaskDefinition {
    const row = this.row(id)
    const schedule = this.schedule(id)
    const skip = JSON.parse(row.skip as string) as SkipState
    return {
      id,
      revision: row.revision as number,
      target: targetOf(row),
      templateId: row.template_id as string | null,
      ownProcedure: row.own_procedure === null ? null : JSON.parse(row.own_procedure as string),
      procedure: this.procedure(row),
      meterId: row.meter_id as string | null,
      readingMeterId: row.reading_meter_id as string | null,
      completedByReading: row.completed_by_reading === 1,
      calendarLeadDays: row.calendar_lead_days as number,
      usageLead: row.usage_lead as number,
      category: row.category as Category | null,
      severity: row.severity as Severity | null,
      priority: row.priority as Priority,
      status: row.status as TaskDefinition['status'],
      schedule: {
        initial: JSON.parse(row.initial as string),
        calendarServiceId: schedule.calendarServiceId,
        usageServiceId: schedule.usageServiceId,
        nextFixedDate: schedule.nextFixedDate,
        calendarAfterSkip: skip.calendar?.basis === schedule.calendarBasis ? (skip.calendar?.date ?? null) : null,
        usageAfterSkip: skip.usage?.basis === schedule.usageBasis ? (skip.usage?.value ?? null) : null,
        openOccurrenceId: this.openOccurrence(id)?.id ?? null,
        conflict: row.conflict === null ? null : JSON.parse(row.conflict as string)
      }
    }
  }

  row(id: string): Row {
    return this.core.row('shipkeeperDefinitions', id)
  }

  procedure(row: Row): Procedure {
    if (row.own_procedure !== null) return JSON.parse(row.own_procedure as string)
    return JSON.parse(this.core.row('shipkeeperTemplates', row.template_id as string).procedure as string)
  }

  services(definitionId: string): CreditedService[] {
    if (this.#memo) return (this.#memo.services ??= this.#allServices()).get(definitionId) ?? []
    return this.#credited('t.definition_id = ?', definitionId).map(([, s]) => s)
  }

  #allServices(): Map<string, CreditedService[]> {
    const byDefinition = new Map<string, CreditedService[]>()
    for (const [id, service] of this.#credited('t.definition_id IS NOT NULL')) {
      const list = byDefinition.get(id)
      if (list) list.push(service)
      else byDefinition.set(id, [service])
    }
    return byDefinition
  }

  #credited(where: string, ...values: string[]): Array<[definitionId: string, service: CreditedService]> {
    return this.core.db
      .all(
        `SELECT c.*, t.definition_id, o.due AS occurrence_due, coalesce(b.status, 'accepted') AS observation_status
         FROM tasks t JOIN completions c ON c.task_id = t.id
         LEFT JOIN occurrences o ON o.id = t.occurrence_id
         LEFT JOIN observations b ON b.id = c.observation_id
         WHERE t.state = 'completed' AND ${where}`,
        ...values
      )
      .map((r) => [r.definition_id as string, {
        taskId: r.task_id as string,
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
                // Until a held reading is settled, nobody knows which counter it came from.
                cumulativeReading: r.observation_status === 'accepted' ? (r.cumulative_reading as number | null) : null,
                observationId: r.observation_id as string | null
              },
        fixedDate: r.fixed_date as string | null,
        satisfied: r.occurrence_due === null ? null : JSON.parse(r.occurrence_due as string),
        recordedAt: r.recorded_at as string,
        withheld: r.observation_status === 'accepted' ? null : (r.observation_status as 'held' | 'dismissed')
      }])
  }

  /** The schedule from current terms and history, or from a proposed change to either. */
  schedule(id: string, change: { procedure?: Procedure; services?: CreditedService[]; initial?: InitialBaseline; meterId?: string | null } = {}): Schedule {
    const plain = Object.keys(change).length === 0
    const known = plain ? this.#memo?.schedules.get(id) : undefined
    if (known) return known
    const row = this.row(id)
    const initial = change.initial ?? (JSON.parse(row.initial as string) as InitialBaseline)
    const schedule = computeSchedule({
      procedure: change.procedure ?? this.procedure(row),
      meterId: change.meterId === undefined ? (row.meter_id as string | null) : change.meterId,
      initial,
      services: change.services ?? this.services(id),
      skip: JSON.parse(row.skip as string),
      decidedDate: initial.decidedAt === null ? null : dateAt(initial.decidedAt, this.core.clock.timeZone())
    })
    if (plain) this.#memo?.schedules.set(id, schedule)
    return schedule
  }

  /** The schedule a recommendation would have, whether new or one that the unit had before. */
  proposed(procedure: Procedure, id: string | null, meterId: string | null, initial: InitialBaseline | null): Schedule {
    const row = id === null ? null : this.row(id)
    const start = initial ?? (row ? (JSON.parse(row.initial as string) as InitialBaseline) : UNRESOLVED)
    return computeSchedule({
      procedure,
      meterId,
      initial: start,
      services: id === null ? [] : this.services(id),
      skip: row ? JSON.parse(row.skip as string) : NO_SKIP,
      decidedDate: start.decidedAt === null ? null : dateAt(start.decidedAt, this.core.clock.timeZone())
    })
  }

  occurrence(id: string): Occurrence {
    const row = this.core.db.get('SELECT * FROM occurrences WHERE id = ?', id)
    if (!row) throw notFound('occurrence', id)
    return {
      id,
      definitionId: row.definition_id as string,
      due: JSON.parse(row.due as string),
      procedure: JSON.parse(row.procedure as string),
      state: row.state as Occurrence['state']
    }
  }

  openOccurrence(definitionId: string): Occurrence | null {
    const row = this.core.db.get(
      "SELECT id FROM occurrences WHERE definition_id = ? AND state IN ('open','suspended')",
      definitionId
    )
    return row ? this.occurrence(row.id as string) : null
  }

  /** The pending or returned task for the current cycle. */
  outstanding(definitionId: string): { id: string; state: 'pending' | 'returned'; revision: number } | null {
    return (
      this.core.db.get<{ id: string; state: 'pending' | 'returned'; revision: number }>(
        `SELECT t.id, t.state, t.revision FROM tasks t JOIN occurrences o ON o.id = t.occurrence_id
         WHERE o.definition_id = ? AND t.state IN ('pending','returned')`,
        definitionId
      ) ?? null
    )
  }

  now() {
    return { instant: this.core.instant(), date: this.core.vesselDate() }
  }

  compare(due: DuePoints | null, procedure: Procedure | null, now = this.now()): DueEvaluation {
    const meterId = due?.meterId ?? null
    const known = meterId !== null && this.core.exists('shipkeeperMeters', meterId)
    return evaluateDue(due, procedure, known ? this.meters.view(meterId) : null, now)
  }

  forecast(id: string, now = this.now()): Forecast {
    const row = this.row(id)
    const occurrence = this.openOccurrence(id)
    const task = this.outstanding(id)
    const schedule = this.schedule(id)
    // Outstanding work keeps the terms accepted for its own cycle (D34).
    // A suspended cycle keeps its terms until service recorded since replaces them.
    const paused = occurrence?.state === 'suspended' && samePoints(occurrence.due, schedule.due)
    const committed = occurrence && (task || paused) ? occurrence : null
    const due = committed?.due ?? schedule.due
    const procedure = committed?.procedure ?? this.procedure(row)
    const evaluation = this.compare(due, procedure, now)
    return {
      ...evaluation,
      definitionId: id,
      occurrenceId: occurrence?.id ?? null,
      taskId: task?.id ?? null,
      evaluatedAt: now.instant,
      due,
      reasons: this.#reasons(row, committed ? [] : schedule.reasons, due, procedure, evaluation)
    }
  }

  #reasons(row: Row, base: Reason[], due: DuePoints, procedure: Procedure, evaluation: DueEvaluation): Reason[] {
    const reasons = [...base]
    if (row.conflict !== null) reasons.push('conflictUnresolved')
    if (row.status === 'suspended') reasons.push('suspended')
    if (row.status === 'retired') reasons.push('retired')
    if (procedure.usage && due.meterId !== null) {
      const meter = this.meters.view(due.meterId)
      if (meter.cumulative === null) reasons.push('missingReading')
      else if (evaluation.stale) reasons.push('staleReading')
      if (this.meters.get(due.meterId).reviewPending) reasons.push('meterUnderReview')
    }
    return reasons
  }

  // Configuration

  put(id: string, input: DefinitionInput): ResourceVersion {
    return this.core.write(() => {
      const current = this.core.exists('shipkeeperDefinitions', id) ? this.get(id) : null
      if (current) {
        if (!input.revision) throw conflict('alreadyExists', 'A schedule with this ID already exists')
        this.core.expect('shipkeeperDefinitions', id, input.revision)
      } else if (input.revision) throw notFound('schedule', id)
      rejectManaged(input, current ?? { id }, MANAGED)
      return current ? this.#edit(current, input) : this.#create(id, input)
    })
  }

  #create(id: string, input: DefinitionInput): ResourceVersion {
    if (!input.target) throw invalid('target', 'Choose what this schedule is for')
    this.checkTarget(input.target)
    if (!input.ownProcedure) throw invalid('ownProcedure', 'Describe the task and how often it recurs')
    this.insert(id, { ...input, target: input.target, templateId: null, own: checkProcedure(input.ownProcedure) })
    return { type: 'shipkeeperDefinitions', id, revision: 1 }
  }

  checkTarget(target: TaskTarget, { allowRetired = false } = {}) {
    if (target.kind === 'vessel') {
      if ((target as { id?: string }).id !== undefined) throw invalid('target.id', 'The vessel needs no ID')
      return
    }
    const type = { component: 'shipkeeperComponents', system: 'shipkeeperSystems', location: 'shipkeeperLocations' } as const
    if (!target.id || !this.core.exists(type[target.kind], target.id)) {
      throw invalid('target.id', `No ${target.kind} with this ID`)
    }
    if (target.kind === 'component' && !allowRetired) {
      if (this.core.row('shipkeeperComponents', target.id).status === 'retired') {
        throw conflict('componentRetired', 'This component is retired')
      }
    }
  }

  /** Adds a definition with a fresh schedule. Inheritance calls this too. */
  insert(
    id: string,
    input: { target: TaskTarget; templateId: string | null; own: Procedure | null } & Omit<DefinitionInput, 'target' | 'ownProcedure'>
  ) {
    const procedure = input.own ?? JSON.parse(this.core.row('shipkeeperTemplates', input.templateId!).procedure as string)
    const settings = this.#settings(procedure, input, null)
    this.core.db.run(
      `INSERT INTO definitions (id, target_kind, target_component_id, target_system_id, target_location_id, template_id,
       own_procedure, meter_id, calendar_lead_days, usage_lead, category, severity, priority, meter_chosen, reading_meter_id,
       completed_by_reading, initial, skip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      ...targetColumns(input.target),
      input.templateId,
      input.own && JSON.stringify(input.own),
      ...settings,
      JSON.stringify(input.completedByReading ? this.#sinceReading(input.readingMeterId!) : UNRESOLVED),
      JSON.stringify(NO_SKIP)
    )
    this.core.touch('shipkeeperDefinitions', id)
    this.#changed(id)
  }

  /** A new reminder counts from the last reading there is. A meter never read is due now. */
  #sinceReading(meterId: string): InitialBaseline {
    const { observedAt } = this.meters.view(meterId)
    const decidedAt = this.core.instant()
    if (observedAt === null) return { ...UNRESOLVED, choice: 'dueNow', decidedAt }
    return { ...UNRESOLVED, choice: 'baseline', decidedAt, date: dateAt(observedAt, this.core.clock.timeZone()), dateQuality: 'actual' }
  }

  #settings(procedure: Procedure, input: DefinitionInput, current: TaskDefinition | null) {
    const pick = <K extends keyof DefinitionInput & keyof TaskDefinition>(key: K, fallback: TaskDefinition[K]) =>
      (input[key] === undefined ? (current?.[key] ?? fallback) : input[key]) as TaskDefinition[K]
    let meterId = pick('meterId', null)
    // Found here too, so the write that adds or edits a schedule returns its final revision.
    const target = input.target ?? current?.target
    const found = procedure.usage && target?.kind === 'component' ? this.meters.meterFor(target.id, procedure.usage.quantity) : null
    // The owner chose a meter other than the one the provider would find, so it stays (D84).
    // Sending the one it would find, or none, hands the choice back.
    let chosen = current !== null && this.row(current.id).meter_chosen === 1
    if (input.meterId !== undefined) {
      if (meterId === null || meterId === found) chosen = false
      else if (input.meterId !== current?.meterId) chosen = target?.kind === 'component'
    }
    if (meterId === null) meterId = found
    if (meterId !== null) {
      if (!procedure.usage) throw invalid('meterId', 'This schedule has no usage interval')
      if (!this.core.exists('shipkeeperMeters', meterId)) throw invalid('meterId', 'No meter with this ID')
      if (!sameQuantity(this.meters.quantity(meterId), procedure.usage.quantity)) {
        throw invalid('meterId', 'This meter measures something else')
      }
    }
    const leadDays = requireAmount(pick('calendarLeadDays', 0), 'calendarLeadDays', { whole: true })
    if (leadDays && !procedure.calendar) throw invalid('calendarLeadDays', 'This schedule has no calendar interval')
    const usageLead = requireAmount(pick('usageLead', 0), 'usageLead', { whole: procedure.usage?.quantity.kind === 'cycles' })
    if (usageLead && !procedure.usage) throw invalid('usageLead', 'This schedule has no usage interval')
    const readingMeterId = pick('readingMeterId', null)
    this.checkReadingMeter(readingMeterId)
    const completedByReading = pick('completedByReading', false)
    if (completedByReading) {
      if (readingMeterId === null) throw invalid('readingMeterId', 'Choose the meter to read')
      if (current?.templateId) throw invalid('completedByReading', 'A schedule from a model cannot be a reminder to read a meter')
      checkReminder(procedure)
    }
    return [
      meterId, leadDays, usageLead, pick('category', null), pick('severity', null), pick('priority', 'normal'), chosen ? 1 : 0,
      readingMeterId, completedByReading ? 1 : 0
    ] as const
  }

  checkReadingMeter(id: string | null) {
    if (id !== null && !this.core.exists('shipkeeperMeters', id)) throw invalid('readingMeterId', 'No meter with this ID')
  }

  /** Open work follows its schedule to another meter to read, unless its own was changed (D86). */
  #askOpen(definitionId: string, from: string | null, to: string | null) {
    const open = this.core.db.all<{ id: string }>(
      "SELECT id FROM tasks WHERE definition_id = ? AND state IN ('pending','returned') AND reading_meter_id IS ?",
      definitionId,
      from
    )
    for (const { id } of open) {
      this.core.db.run('UPDATE tasks SET reading_meter_id = ? WHERE id = ?', to, id)
      this.core.bump('shipkeeperTasks', id)
    }
  }

  #edit(current: TaskDefinition, input: DefinitionInput): ResourceVersion {
    const { id } = current
    if (current.status === 'retired') throw conflict('definitionRetired', 'A retired schedule cannot be changed')
    if (input.target && !sameTarget(input.target, current.target)) {
      throw invalid('target', 'Create a new schedule to change what it is for')
    }
    let { procedure } = current
    if (input.ownProcedure !== undefined) {
      if (current.templateId !== null) {
        if (input.ownProcedure !== null) {
          throw invalid('ownProcedure', 'These terms come from the model. Change them there.', 'inheritedProcedure')
        }
      } else {
        if (input.ownProcedure === null) throw invalid('ownProcedure', 'This is required')
        procedure = checkProcedure(input.ownProcedure)
        if (!sameTerms(procedure, current.procedure) && this.outstanding(id)) {
          throw conflict('needsImpactReview', 'This schedule has an outstanding task. Review how the change affects it.')
        }
      }
    }
    const settings = this.#settings(procedure, input, current)
    if (settings[0] !== current.meterId && current.meterId !== null && this.outstanding(id)) {
      throw conflict('outstandingTask', 'Finish or cancel the outstanding task before changing its meter')
    }
    if (current.templateId === null) {
      this.setOwnProcedure(id, procedure)
      this.rewordOpen(id, current.procedure, procedure)
    }
    this.core.db.run(
      `UPDATE definitions SET meter_id = ?, calendar_lead_days = ?, usage_lead = ?, category = ?, severity = ?,
       priority = ?, meter_chosen = ?, reading_meter_id = ?, completed_by_reading = ? WHERE id = ?`,
      ...settings,
      id
    )
    if (settings[7] !== current.readingMeterId) this.#askOpen(id, current.readingMeterId, settings[7])
    const version = this.core.bump('shipkeeperDefinitions', id)
    this.#changed(id)
    return version
  }

  setOwnProcedure(id: string, procedure: Procedure) {
    this.core.db.run('UPDATE definitions SET own_procedure = ? WHERE id = ?', JSON.stringify(procedure), id)
  }

  /** Records the owner's starting point when there is no history (D14). */
  setBaseline(id: string, expectedRevision: number, input: BaselineInput): ResourceVersion {
    return this.core.write(() => {
      this.core.expect('shipkeeperDefinitions', id, expectedRevision)
      const row = this.row(id)
      if (row.status === 'retired') throw conflict('definitionRetired', 'A retired schedule cannot be changed')
      const procedure = this.procedure(row)
      const initial = this.#baseline(procedure, row.meter_id as string | null, input)
      const before = this.schedule(id).due
      const after = this.schedule(id, { initial }).due
      if (initial.choice !== 'unresolved' && this.services(id).length && sameDue(before, after)) {
        throw conflict('historyExists', 'Service history already sets the starting point. Correct that service instead.')
      }
      if (this.outstanding(id) && !sameDue(before, after)) {
        throw conflict('outstandingTask', 'Finish or cancel the outstanding task before changing its starting point')
      }
      return this.storeInitial(id, initial)
    })
  }

  storeInitial(id: string, initial: InitialBaseline): ResourceVersion {
    this.core.db.run('UPDATE definitions SET initial = ? WHERE id = ?', JSON.stringify(initial), id)
    // A starting point that counts nothing on its meter may let it move (D84). Done
    // here, so the revision returned is the final one.
    this.bind(id, this.procedure(this.row(id)))
    const version = this.core.bump('shipkeeperDefinitions', id)
    this.#changed(id)
    return version
  }

  #baseline(procedure: Procedure, meterId: string | null, input: BaselineInput): InitialBaseline {
    if (input.choice !== 'baseline') {
      if (input.date != null || input.cumulativeReading != null) {
        throw invalid('choice', 'Choose an explicit baseline to enter a date or reading')
      }
      if (input.choice === 'unresolved') return UNRESOLVED
      return { ...UNRESOLVED, choice: 'dueNow', decidedAt: this.core.instant() }
    }
    const quality = (value: Quality | undefined, field: string): Quality => {
      if (value === 'unknown') throw invalid(field, 'Leave the value out if it is unknown')
      return value ?? 'actual'
    }
    const result: InitialBaseline = { ...UNRESOLVED, choice: 'baseline', decidedAt: this.core.instant() }
    if (input.date != null) {
      if (procedure.calendar?.kind !== 'elapsed') throw invalid('date', 'This schedule has no elapsed calendar interval')
      result.date = requireDate(input.date, 'date')
      if (result.date > this.core.vesselDate()) throw invalid('date', 'Cannot be in the future')
      result.dateQuality = quality(input.dateQuality, 'dateQuality')
    }
    if (input.cumulativeReading != null) {
      if (!procedure.usage || meterId === null) throw invalid('cumulativeReading', 'Choose a meter for this schedule first')
      result.cumulativeReading = requireAmount(input.cumulativeReading, 'cumulativeReading', {
        whole: procedure.usage.quantity.kind === 'cycles'
      })
      result.meterId = meterId
      result.usageQuality = quality(input.usageQuality, 'usageQuality')
    }
    if (result.date === null && result.cumulativeReading === null) {
      throw invalid('choice', 'Enter a starting date or reading')
    }
    return result
  }

  setStatus(id: string, status: TaskDefinition['status']) {
    this.core.db.run('UPDATE definitions SET status = ? WHERE id = ?', status, id)
    return this.core.bump('shipkeeperDefinitions', id)
  }
  storeSkip(id: string, skip: SkipState) {
    this.core.db.run('UPDATE definitions SET skip = ? WHERE id = ?', JSON.stringify(skip), id)
    this.core.touch('shipkeeperDefinitions', id)
  }
  skipState(id: string): SkipState {
    return JSON.parse(this.row(id).skip as string)
  }
  /** Refuses to drop past work that was entered but still waits for a decision. */
  requireNoPendingEvidence(id: string) {
    const review = this.row(id).conflict
    if (review !== null && (JSON.parse(review as string) as ScheduleConflict).proposedService) {
      throw conflict('conflictUnresolved', 'A past service entered for this schedule is waiting for review. Settle it first.', {
        definitionId: id
      })
    }
  }
  storeConflict(id: string, value: ScheduleConflict | null) {
    this.core.db.run('UPDATE definitions SET conflict = ? WHERE id = ?', value && JSON.stringify(value), id)
    return this.core.bump('shipkeeperDefinitions', id)
  }
  /**
   * New wording for terms that recur alike reaches the open tasks. A task whose
   * wording differs from the terms it replaces, because it was edited or kept
   * earlier terms (D34), keeps its own. Due points stay.
   */
  rewordOpen(definitionId: string, before: Procedure, after: Procedure) {
    if (!sameTerms(before, after)) return
    const open = this.core.db.all<{ id: string; occurrence_id: string | null; title: string; description: string | null }>(
      "SELECT id, occurrence_id, title, description FROM tasks WHERE definition_id = ? AND state IN ('pending','returned')",
      definitionId
    )
    for (const t of open) {
      if (t.title !== before.title || (t.description ?? null) !== (before.description ?? null)) continue
      if (t.title === after.title && (t.description ?? null) === (after.description ?? null)) continue
      this.core.db.run('UPDATE tasks SET title = ?, description = ? WHERE id = ?', after.title, after.description ?? null, t.id)
      this.core.bump('shipkeeperTasks', t.id)
      if (t.occurrence_id) {
        const { procedure } = this.occurrence(t.occurrence_id)
        this.setOccurrence(t.occurrence_id, { procedure: { ...procedure, title: after.title, description: after.description ?? null } })
      }
    }
  }

  setOccurrence(id: string, change: Partial<Pick<Occurrence, 'due' | 'procedure' | 'state'>>) {
    const next = { ...this.occurrence(id), ...change }
    this.core.db.run(
      'UPDATE occurrences SET due = ?, procedure = ?, state = ?, revision = revision + 1 WHERE id = ?',
      JSON.stringify(next.due),
      JSON.stringify(next.procedure),
      next.state,
      id
    )
    this.core.touch('shipkeeperDefinitions', next.definitionId)
  }

  // Creating work

  /**
   * Evaluates one definition as if generation were on, creating, reactivating,
   * raising or reusing at most one task. The caller decides whether automatic
   * work is allowed, and gives `raiseAfter` in a run over the whole vessel (D125).
   */
  evaluate(id: string, now = this.now(), raiseAfter: number | null = null): EvaluationResult {
    return this.core.write(() => {
      const row = this.row(id)
      const forecast = this.forecast(id, now)
      const result = (outcome: Outcome, taskId: string | null = null): EvaluationResult => ({
        definitionId: id,
        outcome,
        taskId,
        due: forecast.due,
        reasons: forecast.reasons
      })
      if (row.status !== 'active' || row.conflict !== null) return result('skipped', forecast.taskId)
      const task = this.outstanding(id)
      if (task?.state === 'pending') return result(this.#raise(task.id, forecast, now, raiseAfter) ? 'raised' : 'reused', task.id)
      if (task) {
        if (!isDue(forecast)) return result('forecast', task.id)
        this.restore(task.id)
        return result('reactivated', task.id)
      }
      const { due } = forecast
      if (due.date === null && due.usage === null && due.dueNowAt === null) return result('skipped')
      const lead = { calendarLeadDays: row.calendar_lead_days as number, usageLead: row.usage_lead as number }
      if (!shouldCreate(due, forecast, lead, now.date)) return result('forecast')
      return result('created', this.createTask(id, due))
    })
  }

  /** Raises the priority of serious work that has been overdue for more than `afterDays` (D125). Returns whether it did. */
  #raise(taskId: string, forecast: Forecast, now: { instant: string; date: LocalDate }, afterDays: number | null): boolean {
    if (afterDays === null || forecast.status !== 'overdue') return false
    const row = this.core.row('shipkeeperTasks', taskId)
    const dayOf = (instant: string) => dateAt(instant, this.core.clock.timeZone())
    const { due, dateStatus, usageStatus } = forecast
    const passed = usageStatus === 'overdue' ? passedAt(this.meters.totals(due.meterId!), due.usage!) : null
    const task = {
      priority: row.priority as Priority,
      severity: row.severity as Severity | null,
      wasRaised: row.raised_at !== null,
      createdOn: dayOf(row.created_at as string),
      overdueSince: { date: dateStatus === 'overdue' ? due.date : null, usage: passed && dayOf(passed) }
    }
    if (!shouldRaise(task, afterDays, now.date)) return false
    this.core.db.run("UPDATE tasks SET priority = 'high', raised_at = ?, raised_after = ? WHERE id = ?", now.instant, afterDays, taskId)
    this.core.bump('shipkeeperTasks', taskId)
    return true
  }

  restore(taskId: string): ResourceVersion {
    this.core.db.run("UPDATE tasks SET state = 'pending' WHERE id = ?", taskId)
    return this.core.bump('shipkeeperTasks', taskId)
  }

  /** Commits the current cycle and its task. A resumed cycle keeps its occurrence. */
  createTask(
    definitionId: string,
    due: DuePoints,
    extra: { assigneeId?: string | null; notes?: string | null; parentTaskId?: string | null } = {}
  ): string {
    const row = this.row(definitionId)
    const procedure = this.procedure(row)
    const open = this.openOccurrence(definitionId)
    const occurrenceId = open?.id ?? this.core.newId()
    if (open) this.setOccurrence(open.id, { due, procedure, state: 'open' })
    else {
      this.core.db.run(
        "INSERT INTO occurrences (id, definition_id, due, procedure, state) VALUES (?, ?, ?, ?, 'open')",
        occurrenceId,
        definitionId,
        JSON.stringify(due),
        JSON.stringify(procedure)
      )
    }
    const id = this.core.newId()
    this.core.db.run(
      `INSERT INTO tasks (id, title, description, target_kind, target_component_id, target_system_id, target_location_id,
       definition_id, occurrence_id, parent_id, state, category, severity, priority, assignee_id, notes, due, created_at,
       reading_meter_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      procedure.title,
      procedure.description,
      ...targetColumns(targetOf(row)),
      definitionId,
      occurrenceId,
      extra.parentTaskId ?? null,
      row.category!,
      row.severity!,
      row.priority!,
      extra.assigneeId ?? null,
      extra.notes ?? null,
      JSON.stringify(due),
      this.core.instant(),
      row.reading_meter_id!
    )
    this.core.touch('shipkeeperTasks', id)
    this.core.touch('shipkeeperDefinitions', definitionId)
    return id
  }

  /** The due points a definition has once no outstanding work is considered. */
  nextDue(id: string): DuePoints {
    const { due } = this.schedule(id)
    return due.date === null && due.usage === null && due.dueNowAt === null ? NO_DUE : due
  }

  hasFixedRule(id: string): boolean {
    return isFixed(this.procedure(this.row(id)).calendar)
  }
}
