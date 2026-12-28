// Workflows that change several records together: model recommendations and the
// schedules they supply, model changes, retirement and replacement (D06, D07,
// D32 to D35, D80). Each has a review, and applies in one transaction.
import { isDue, latestDated } from '../domain/schedule.js'
import type {
  ComponentInstance,
  ComponentLink,
  DuePoints,
  InitialBaseline,
  LocalDate,
  Meter,
  Procedure,
  Quantity,
  ScheduleTemplate,
  TaskTarget
} from '../domain/types.js'
import type { Catalog } from './catalog.js'
import type { Core, ResourceVersion } from './core.js'
import { ServiceError, conflict, invalid, notFound } from './errors.js'
import { rejectManaged, requireDate, requireText } from './input.js'
import { sameQuantity } from './meters.js'
import { type ProcedureInput, type Schedules, checkProcedure, checkReminder, sameProcedure, sameTerms, targetOf } from './schedules.js'
import type { Tasks } from './tasks.js'

export interface TemplateInput {
  revision?: number
  modelId?: string
  procedure?: ProcedureInput
}
/** Terms are owned by a recommendation or by an owner-authored schedule. */
export type ProcedureOwner = { templateId: string } | { definitionId: string }

export interface OutstandingTask {
  taskId: string
  revision: number
  title: string
  state: 'pending' | 'returned'
  target: TaskTarget
  definitionId: string | null
  assigneeId: string | null
  notes: string | null
  due: DuePoints | null
}
export interface ProcedureImpact {
  definitionId: string
  target: TaskTarget
  currentProcedure: Procedure
  currentDue: DuePoints
  proposedDue: DuePoints
  /** The schedule is due now, under its current terms. */
  isDue: boolean
  /** The new terms would make it due immediately. */
  wouldBeDue: boolean
  /** The bound meter no longer fits and the equipment has none of the new kind, so the binding would be cleared. */
  losesMeter: boolean
  task: OutstandingTask | null
}
export interface TaskDisposition<Action extends string> {
  taskId: string
  revision: number
  action: Action
}
export interface ModelChangeReview {
  componentId: string
  revision: number
  retiring: Array<{
    definitionId: string
    procedure: Procedure
    serviceDate: LocalDate | null
    cumulativeReading: number | null
    /** The meter that reading is from. */
    meterId: string | null
    task: OutstandingTask | null
    /** What a match with each incoming recommendation would carry over. */
    matches: Array<{ templateId: string } & Pick<StartingPoint, 'date' | 'dateQuality' | 'cumulativeReading' | 'usageQuality'> & { due: DuePoints }>
  }>
  /** `due` applies without a match. */
  incoming: Array<{
    templateId: string
    procedure: Procedure
    reactivates: string | null
    status: 'active' | 'suspended'
    due: DuePoints
  }>
}
const missingFrom = (links: ComponentLink[], wanted: ComponentLink[]) => wanted.filter((w) => !links.some((l) => l.kind === w.kind && l.target === w.target))

const NOT_TAKEN =
  'The old unit keeps the links in linksNotTaken, and the new one was not given them. Ask the owner which of them hold for it too. Send those as replacement.links with the replacement. After it, write the links of the new unit with these added to those it has, because a write replaces the list.'

type StartingPoint = Omit<InitialBaseline, 'choice' | 'decidedAt'>
export interface ReplacementUnit {
  id?: string
  displayName?: string
  modelId?: string | null
  serialNumber?: string | null
  installedOn?: LocalDate | null
  locationId?: string
  systemIds?: string[]
  notes?: string | null
  links?: ComponentLink[]
}
export interface RetirementInput {
  expectedRevision: number
  removedOn?: LocalDate | null
  /** One entry for each installed child of every unit being retired. */
  children?: Array<{ componentId: string; revision: number; action: 'transfer' | 'retire' | 'detach' }>
  /** One entry for each outstanding task on every unit being retired. */
  tasks?: TaskDisposition<'cancel' | 'transfer'>[]
  replacement?: ReplacementUnit
}
export interface RetirementReview {
  component: ComponentInstance
  descendants: ComponentInstance[]
  tasks: OutstandingTask[]
  schedules: Array<{ definitionId: string; componentId: string; title: string }>
  /** Offered for a replacement. The notes and documents are about the old unit and stay with it (D110, D128). */
  links: ComponentLink[]
}
export interface RetirementResult {
  retired: string[]
  replacementId: string | null
  units: ResourceVersion[]
  /** What the old unit links to and its replacement does not. Only with a replacement. */
  linksNotTaken?: ComponentLink[]
  /** Only when there are some, for a client that did not read the review (D119). */
  aboutLinks?: string
}

export class Lifecycle {
  constructor(
    private readonly core: Core,
    private readonly catalog: Catalog,
    private readonly schedules: Schedules,
    private readonly tasks: Tasks,
    private readonly hooks: { scheduleChanged(definitionId: string): void }
  ) {
    core.registerReader('shipkeeperTemplates', (id) =>
      core.db.get('SELECT 1 AS found FROM templates WHERE id = ? AND removed = 0', id) ? this.template(id) : null
    )
  }

  #reevaluate(definitionId: string) {
    this.core.touch('shipkeeperDefinitions', definitionId)
    this.core.db.onCommit(() => this.hooks.scheduleChanged(definitionId))
  }

  // Recommendations and inheritance

  template(id: string): ScheduleTemplate {
    const row = this.core.row('shipkeeperTemplates', id)
    return {
      id,
      revision: row.revision as number,
      modelId: row.model_id as string,
      procedure: JSON.parse(row.procedure as string),
      sourceDocumentIds: [...new Set(this.catalog.linksFor('template', id).map((l) => l.documentId))]
    }
  }

  templates(modelId?: string): ScheduleTemplate[] {
    return this.core.db
      .all<{ id: string }>('SELECT id FROM templates WHERE removed = 0 AND (?1 IS NULL OR model_id = ?1) ORDER BY id', modelId ?? null)
      .map((r) => this.template(r.id))
  }

  #current(id: string): ScheduleTemplate {
    if (this.core.row('shipkeeperTemplates', id).removed) throw notFound('recommendation', id)
    return this.template(id)
  }

  putTemplate(id: string, input: TemplateInput): ResourceVersion {
    return this.core.write(() => {
      const current = this.core.exists('shipkeeperTemplates', id) ? this.#current(id) : null
      if (current) {
        if (!input.revision) throw conflict('alreadyExists', 'A recommendation with this ID already exists')
        this.core.expect('shipkeeperTemplates', id, input.revision)
      } else if (input.revision) throw notFound('recommendation', id)
      rejectManaged(input, current ?? { id }, ['id', 'sourceDocumentIds'])
      if (current) {
        if (input.modelId !== undefined && input.modelId !== current.modelId) {
          throw invalid('modelId', 'A recommendation cannot move to another model')
        }
        if (input.procedure) {
          const procedure = checkProcedure(input.procedure)
          if (!sameProcedure(procedure, current.procedure) && this.reviewProcedure({ templateId: id }, procedure).some((i) => i.task)) {
            throw conflict('needsImpactReview', 'Outstanding tasks use these terms. Review how the change affects them.')
          }
          if (!sameProcedure(procedure, current.procedure)) this.#applyProcedure({ templateId: id }, procedure)
        }
        return this.core.bump('shipkeeperTemplates', id)
      }
      if (!input.modelId || !this.core.exists('shipkeeperModels', input.modelId)) throw invalid('modelId', 'Choose a model')
      if (!input.procedure) throw invalid('procedure', 'Describe the task and how often it recurs')
      this.core.db.run(
        'INSERT INTO templates (id, model_id, procedure) VALUES (?, ?, ?)',
        id,
        input.modelId,
        JSON.stringify(checkProcedure(input.procedure))
      )
      this.core.touch('shipkeeperTemplates', id)
      this.core.touch('shipkeeperModels', input.modelId)
      const units = this.core.db.all<{ id: string }>(
        "SELECT id FROM components WHERE model_id = ? AND status = 'installed'",
        input.modelId
      )
      for (const unit of units) this.inherit(unit.id)
      return { type: 'shipkeeperTemplates', id, revision: 1 }
    })
  }

  /** Gives an installed unit one schedule per recommendation of its model. Safe to repeat. */
  inherit(componentId: string) {
    const { status, model_id } = this.core.row('shipkeeperComponents', componentId)
    if (status !== 'installed' || model_id === null) return
    for (const { id: templateId } of this.templates(model_id as string)) {
      const existing = this.#inherited(componentId, templateId)
      if (!existing) {
        this.schedules.insert(this.core.newId(), { target: { kind: 'component', id: componentId }, templateId, own: null })
      } else if (existing.status === 'retired') {
        this.schedules.setStatus(existing.id, this.#returningStatus(existing.id))
        this.#reevaluate(existing.id)
      }
    }
  }

  /** A schedule that comes back keeps its settings, so a suspended one stays suspended (D80). */
  #returningStatus(definitionId: string): 'active' | 'suspended' {
    const { status, status_before_retirement: before } = this.schedules.row(definitionId)
    return (status === 'retired' ? before : status) === 'suspended' ? 'suspended' : 'active'
  }

  #inherited(componentId: string, templateId: string) {
    return this.core.db.get<{ id: string; status: string }>(
      'SELECT id, status FROM definitions WHERE target_component_id = ? AND template_id = ?',
      componentId,
      templateId
    )
  }

  #linked(owner: ProcedureOwner): string[] {
    if ('definitionId' in owner) return [owner.definitionId]
    return this.core.db
      .all<{ id: string }>("SELECT id FROM definitions WHERE template_id = ? AND status <> 'retired' ORDER BY id", owner.templateId)
      .map((r) => r.id)
  }

  #outstandingOf(definitionId: string): OutstandingTask | null {
    const task = this.schedules.outstanding(definitionId)
    return task && this.#describe(task.id)
  }

  #describe(taskId: string): OutstandingTask {
    const t = this.tasks.get(taskId)
    return {
      taskId,
      revision: t.revision,
      title: t.title,
      state: t.state as 'pending' | 'returned',
      target: t.target,
      definitionId: t.definitionId,
      assigneeId: t.assigneeId,
      notes: t.notes,
      due: t.due
    }
  }

  /** What new terms would do to every schedule that uses them (D34). */
  reviewProcedure(owner: ProcedureOwner, input: ProcedureInput | Procedure): ProcedureImpact[] {
    const procedure = checkProcedure(input as ProcedureInput)
    return this.#linked(owner).map((definitionId) => {
      const row = this.schedules.row(definitionId)
      const currentProcedure = this.schedules.procedure(row)
      // A meter that no longer fits is cleared, and the save binds the equipment's meter of the new kind (D84).
      const kept = row.meter_id === null || this.#keepsMeter(currentProcedure, procedure) ? row : { ...row, meter_id: null }
      const binds = this.schedules.meterToBind(kept, procedure)
      const losesMeter = row.meter_id !== null && kept.meter_id === null && binds === null
      const computed = this.schedules.schedule(definitionId, { procedure, meterId: binds ?? (kept.meter_id as string | null) }).due
      const currentDue = this.schedules.forecast(definitionId).due
      const proposedDue: DuePoints = losesMeter
        ? { ...computed, meterId: null, usage: null, usageQuality: 'unknown' }
        : computed
      return {
        definitionId,
        target: targetOf(row),
        currentProcedure,
        currentDue,
        isDue: row.status === 'active' && isDue(this.schedules.compare(currentDue, currentProcedure)),
        proposedDue,
        wouldBeDue: row.status === 'active' && isDue(this.schedules.compare(proposedDue, procedure)),
        losesMeter,
        // New wording alone moves no due point, so its open work needs no decision. It takes the new wording.
        task: sameTerms(currentProcedure, procedure) ? null : this.#outstandingOf(definitionId)
      }
    })
  }

  #keepsMeter(before: Procedure, after: Procedure): boolean {
    return after.usage !== null && before.usage !== null && sameQuantity(before.usage.quantity, after.usage.quantity)
  }

  /** Saves reviewed terms with a decision for each outstanding task (D34). */
  changeProcedure(
    owner: ProcedureOwner,
    input: { expectedRevision: number; procedure: ProcedureInput; tasks?: TaskDisposition<'apply' | 'keep'>[] }
  ): ResourceVersion {
    return this.core.write(() => {
      const [type, id] =
        'templateId' in owner
          ? (['shipkeeperTemplates', owner.templateId] as const)
          : (['shipkeeperDefinitions', owner.definitionId] as const)
      if ('templateId' in owner) this.#current(id)
      else {
        const row = this.schedules.row(id)
        if (row.template_id !== null) throw conflict('inheritedProcedure', 'These terms come from the model. Change them there.')
        if (row.status === 'retired') throw conflict('definitionRetired', 'A retired schedule cannot be changed')
      }
      this.core.expect(type, id, input.expectedRevision)
      const procedure = checkProcedure(input.procedure)
      const impacts = this.reviewProcedure(owner, procedure)
      const outstanding = impacts.flatMap((i) => (i.task ? [i.task] : []))
      const choices = this.#decisions(outstanding, input.tasks ?? [])
      for (const impact of impacts) {
        if (impact.task && this.schedules.row(impact.definitionId).conflict !== null) {
          throw conflict('conflictUnresolved', 'Newer evidence affects one of these schedules. Review it first.', {
            definitionId: impact.definitionId
          })
        }
      }
      this.#applyProcedure(owner, procedure)
      for (const { definitionId, task } of impacts) {
        if (task && choices.get(task.taskId) === 'apply') {
          this.tasks.applyTerms(task.taskId, procedure, this.schedules.schedule(definitionId).due)
        }
      }
      return this.core.bump(type, id)
    })
  }

  #applyProcedure(owner: ProcedureOwner, procedure: Procedure) {
    for (const id of this.#linked(owner)) {
      const before = this.schedules.procedure(this.schedules.row(id))
      const keeps = this.#keepsMeter(before, procedure)
      this.schedules.rewordOpen(id, before, procedure)
      this.core.db.run(
        `UPDATE definitions SET meter_id = iif(?1, meter_id, NULL), meter_chosen = iif(?1, meter_chosen, 0), usage_lead = iif(?1, usage_lead, 0),
         calendar_lead_days = iif(?2, calendar_lead_days, 0) WHERE id = ?3`,
        keeps ? 1 : 0,
        procedure.calendar ? 1 : 0,
        id
      )
      this.core.bump('shipkeeperDefinitions', id)
      // Bound now, so the due points of tasks given these terms count its usage too.
      this.schedules.bind(id, procedure)
      this.#reevaluate(id)
    }
    if ('definitionId' in owner && this.schedules.row(owner.definitionId).completed_by_reading === 1) checkReminder(procedure)
    if ('definitionId' in owner) this.schedules.setOwnProcedure(owner.definitionId, procedure)
    else this.core.db.run('UPDATE templates SET procedure = ? WHERE id = ?', JSON.stringify(procedure), owner.templateId)
  }

  /** Matches decisions to the work that is outstanding right now, or asks for a new review. */
  #decisions<A extends string>(outstanding: OutstandingTask[], given: TaskDisposition<A>[]): Map<string, A> {
    const choices = new Map(given.map((d) => [d.taskId, d]))
    const current = outstanding.every((t) => choices.get(t.taskId)?.revision === t.revision)
    if (!current || choices.size !== outstanding.length || given.length !== choices.size) {
      throw conflict('reviewOutdated', 'The outstanding tasks need review before this change', { tasks: outstanding })
    }
    return new Map(given.map((d) => [d.taskId, d.action]))
  }

  reviewRemoval(templateId: string): { revision: number; definitions: string[]; tasks: OutstandingTask[] } {
    const { revision } = this.#current(templateId)
    const definitions = this.#linked({ templateId })
    return { revision, definitions, tasks: definitions.flatMap((id) => this.#outstandingOf(id) ?? []) }
  }

  /** Removes a recommendation, retiring the schedules it supplied (D80). */
  removeTemplate(templateId: string, input: { expectedRevision: number; tasks?: TaskDisposition<'cancel'>[] }): void {
    this.core.write(() => {
      this.core.expect('shipkeeperTemplates', templateId, input.expectedRevision)
      const { definitions, tasks } = this.reviewRemoval(templateId)
      this.#decisions(tasks, input.tasks ?? [])
      this.#cancelAll(tasks.map((t) => t.taskId), 'Recommendation removed')
      for (const id of definitions) this.#retireDefinition(id)
      const { modelId } = this.template(templateId)
      if (this.core.db.get('SELECT 1 AS found FROM definitions WHERE template_id = ?', templateId)) {
        this.core.db.run('UPDATE templates SET removed = 1 WHERE id = ?', templateId)
      } else {
        this.core.db.run('DELETE FROM document_links WHERE template_id = ?', templateId)
        this.core.db.run('DELETE FROM templates WHERE id = ?', templateId)
      }
      this.core.touch('shipkeeperTemplates', templateId)
      this.core.touch('shipkeeperModels', modelId)
    })
  }

  /** A job can only close after its steps, so cancel steps first. */
  #cancelAll(taskIds: string[], reason: string) {
    const left = new Set(taskIds)
    while (left.size) {
      const ready = [...left].filter(
        (id) =>
          !this.core.db
            .all<{ id: string }>("SELECT id FROM tasks WHERE parent_id = ? AND state IN ('pending','returned')", id)
            .some((child) => left.has(child.id))
      )
      for (const id of ready) {
        this.tasks.cancelAs(id, 'retirement', reason)
        left.delete(id)
      }
    }
  }

  #retireDefinition(id: string) {
    this.schedules.requireNoPendingEvidence(id)
    const occurrence = this.schedules.openOccurrence(id)
    if (occurrence) this.schedules.setOccurrence(occurrence.id, { state: 'superseded' })
    this.core.db.run('UPDATE definitions SET conflict = NULL, status_before_retirement = status WHERE id = ?', id)
    this.schedules.setStatus(id, 'retired')
  }

  // Changing a component's model (D80)

  reviewModelChange(componentId: string, modelId: string | null): ModelChangeReview {
    const unit = this.catalog.components.get(componentId)
    if (unit.status !== 'installed') throw conflict('componentRetired', 'This component is retired')
    if (modelId !== null && !this.core.exists('shipkeeperModels', modelId)) throw invalid('modelId', 'No model with this ID')
    const supplied = modelId === null ? [] : this.templates(modelId)
    const retiring = this.core.db
      .all<{ id: string }>(
        "SELECT id FROM definitions WHERE target_component_id = ? AND template_id IS NOT NULL AND status <> 'retired' ORDER BY id",
        componentId
      )
      .map(({ id }) => {
        const start = this.#startingPoint(id)
        const row = this.schedules.row(id)
        return {
          definitionId: id,
          procedure: this.schedules.procedure(row),
          serviceDate: start.date,
          cumulativeReading: start.cumulativeReading,
          meterId: start.meterId,
          task: this.#outstandingOf(id),
          matches: supplied.map((t) => {
            const existing = this.#inherited(componentId, t.id)?.id ?? null
            const { meterId, initial } = this.#carried(t.procedure, existing, start, row.meter_id as string | null)
            return {
              templateId: t.id,
              date: initial?.date ?? null,
              dateQuality: initial?.dateQuality ?? 'unknown',
              cumulativeReading: initial?.cumulativeReading ?? null,
              usageQuality: initial?.usageQuality ?? 'unknown',
              due: this.#dueAfter(t.procedure, existing, meterId, initial)
            }
          })
        }
      })
    const incoming = supplied.map((t) => {
      const existing = this.#inherited(componentId, t.id)?.id ?? null
      const meterId = existing && (this.schedules.row(existing).meter_id as string | null)
      return {
        templateId: t.id,
        procedure: t.procedure,
        reactivates: existing,
        status: existing ? this.#returningStatus(existing) : ('active' as const),
        due: this.#dueAfter(t.procedure, existing, meterId, null)
      }
    })
    return { componentId, revision: unit.revision, retiring, incoming }
  }

  /**
   * The latest usable service date and reading, with their quality. The date
   * counts even if the old terms had no calendar interval. An older reading
   * never stands in for a missing one (D15).
   */
  #startingPoint(definitionId: string): StartingPoint {
    const { usageServiceId, usageBasis } = this.schedules.schedule(definitionId)
    const services = this.schedules.services(definitionId)
    const { initial } = this.schedules.get(definitionId).schedule
    const dated = latestDated(services)
    const newer = dated !== null && (initial.date === null || dated.serviceDate! >= initial.date)
    const used = services.find((s) => s.taskId === usageServiceId)?.reading
    const start = usageBasis?.startsWith('initial') ? initial : null
    return {
      date: newer ? dated.serviceDate : initial.date,
      dateQuality: newer ? dated.dateQuality : initial.dateQuality,
      meterId: used?.meterId ?? start?.meterId ?? null,
      cumulativeReading: used?.cumulativeReading ?? start?.cumulativeReading ?? null,
      usageQuality: used?.quality ?? start?.usageQuality ?? 'unknown'
    }
  }

  changeModel(
    componentId: string,
    input: {
      expectedRevision: number
      modelId: string | null
      matches?: Array<{ definitionId: string; templateId: string }>
      tasks?: TaskDisposition<'cancel'>[]
    }
  ): ResourceVersion {
    return this.core.write(() => {
      this.core.expect('shipkeeperComponents', componentId, input.expectedRevision)
      const review = this.reviewModelChange(componentId, input.modelId)
      if (this.catalog.components.get(componentId).modelId === input.modelId) {
        throw invalid('modelId', 'This component already has that model')
      }
      const matches = input.matches ?? []
      for (const [key, known] of [
        ['definitionId', review.retiring.map((r) => r.definitionId)],
        ['templateId', review.incoming.map((i) => i.templateId)]
      ] as const) {
        const used = matches.map((m) => m[key])
        if (used.some((id) => !known.includes(id))) throw invalid('matches', 'A match refers to a schedule not in this change')
        if (new Set(used).size !== used.length) throw invalid('matches', 'Match each schedule at most once')
      }
      const tasks = review.retiring.flatMap((r) => (r.task ? [r.task] : []))
      this.#decisions(tasks, input.tasks ?? [])
      const starts = matches.map((m) => ({
        ...m,
        start: this.#startingPoint(m.definitionId),
        meterId: this.schedules.row(m.definitionId).meter_id as string | null,
        chosen: this.schedules.row(m.definitionId).meter_chosen === 1,
        // Taken before inheriting, as the review was, so a schedule inheriting adds
        // has no meter of its own yet and takes the old one, as the review showed.
        existed: this.#inherited(componentId, m.templateId)?.id ?? null
      }))

      this.#cancelAll(tasks.map((t) => t.taskId), 'Component model changed')
      for (const { definitionId } of review.retiring) this.#retireDefinition(definitionId)
      this.core.db.run('UPDATE components SET model_id = ? WHERE id = ?', input.modelId, componentId)
      this.inherit(componentId)
      for (const { templateId, start, meterId, chosen, existed } of starts) {
        this.#carryOver(this.#inherited(componentId, templateId)!.id, existed, start, meterId, chosen)
      }
      return this.core.bump('shipkeeperComponents', componentId)
    })
  }

  /**
   * What a matched schedule takes over: the old meter if it has none and the
   * quantity fits, the date for an elapsed rule, and the reading for the same
   * meter. The review shows exactly this.
   */
  #carried(
    { calendar, usage }: Procedure,
    definitionId: string | null,
    start: StartingPoint,
    oldMeterId: string | null
  ): { meterId: string | null; initial: InitialBaseline | null } {
    const own = definitionId && (this.schedules.row(definitionId).meter_id as string | null)
    const fits = oldMeterId !== null && usage !== null && sameQuantity(this.#quantity(oldMeterId), usage.quantity)
    const bound = own ?? (fits ? oldMeterId : null)
    const date = calendar?.kind === 'elapsed' ? start.date : null
    const reading = usage && bound !== null && start.meterId === bound ? start.cumulativeReading : null
    if (date === null && reading === null) return { meterId: bound, initial: null }
    return {
      meterId: bound,
      initial: {
        choice: 'baseline',
        decidedAt: this.core.instant(),
        date,
        dateQuality: date === null ? 'unknown' : start.dateQuality,
        meterId: reading === null ? null : bound,
        cumulativeReading: reading,
        usageQuality: reading === null ? 'unknown' : start.usageQuality
      }
    }
  }

  #carryOver(definitionId: string, existed: string | null, start: StartingPoint, oldMeterId: string | null, oldChosen: boolean) {
    const row = this.schedules.row(definitionId)
    const { meterId, initial } = this.#carried(this.schedules.procedure(row), existed, start, oldMeterId)
    if (meterId !== row.meter_id) {
      // A meter the owner chose stays chosen when it carries over (D84).
      const chosen = meterId !== null && meterId === oldMeterId && oldChosen
      this.core.db.run('UPDATE definitions SET meter_id = ?, meter_chosen = ? WHERE id = ?', meterId, chosen ? 1 : 0, definitionId)
      this.core.bump('shipkeeperDefinitions', definitionId)
    }
    if (initial) this.schedules.storeInitial(definitionId, initial)
    this.#reevaluate(definitionId)
  }

  /** When a schedule would next be due. One the unit had before keeps its own history. */
  #dueAfter(procedure: Procedure, definitionId: string | null, meterId: string | null, initial: InitialBaseline | null): DuePoints {
    return this.schedules.proposed(procedure, definitionId, meterId, initial).due
  }

  #quantity(meterId: string): Quantity {
    return (this.core.read('shipkeeperMeters', meterId) as Meter).quantity
  }

  // Retirement and replacement (D06, D07)

  reviewRetirement(componentId: string): RetirementReview {
    const units = this.#installed(componentId)
    return {
      component: this.catalog.components.get(componentId),
      descendants: units.slice(1).map((id) => this.catalog.components.get(id)),
      tasks: units.flatMap((id) => this.#tasksOn(id)),
      schedules: units.flatMap((id) =>
        this.schedules
          .list({ componentId: id })
          .filter((d) => d.status !== 'retired')
          .map((d) => ({ definitionId: d.id, componentId: id, title: d.procedure.title }))
      ),
      links: this.catalog.components.get(componentId).links
    }
  }

  #installed(componentId: string): string[] {
    const unit = this.catalog.components.get(componentId)
    if (unit.status !== 'installed') throw conflict('componentRetired', 'This component is already retired')
    const below = this.catalog
      .descendants(componentId)
      .filter((id) => id !== componentId && this.core.row('shipkeeperComponents', id).status === 'installed')
    return [componentId, ...below]
  }

  #tasksOn(componentId: string): OutstandingTask[] {
    return this.core.db
      .all<{ id: string }>(
        "SELECT id FROM tasks WHERE target_component_id = ? AND state IN ('pending','returned') ORDER BY created_at, id",
        componentId
      )
      .map((r) => this.#describe(r.id))
  }

  /** The outcome of a retirement or replacement, without saving it. */
  previewRetirement(componentId: string, input: RetirementInput) {
    return this.core.preview(() => {
      const result = this.retire(componentId, input)
      const roots = [componentId, ...(result.replacementId ? [result.replacementId] : [])]
      const detached = (input.children ?? []).filter((c) => c.action === 'detach').map((c) => c.componentId)
      const ids = new Set([...roots, ...detached].flatMap((id) => this.catalog.descendants(id)))
      return { ...result, components: [...ids].map((id) => this.catalog.components.get(id)) }
    })
  }

  retire(componentId: string, input: RetirementInput): RetirementResult {
    return this.core.write(() => {
      this.core.expect('shipkeeperComponents', componentId, input.expectedRevision)
      const original = this.catalog.components.get(componentId)
      if (original.status !== 'installed') throw conflict('componentRetired', 'This component is already retired')
      const removedOn = input.removedOn == null ? null : requireDate(input.removedOn, 'removedOn')
      if (removedOn !== null && removedOn > this.core.vesselDate()) throw invalid('removedOn', 'Cannot be in the future')
      const { retiring, moving } = this.#disposeChildren(componentId, input)

      const outstanding = retiring.flatMap((id) => this.#tasksOn(id))
      const actions = this.#decisions(outstanding, input.tasks ?? [])
      const transfers = outstanding.filter((t) => actions.get(t.taskId) === 'transfer')
      if (transfers.length && !input.replacement) {
        throw invalid('tasks', 'Tasks can only be transferred to a replacement')
      }

      const replacementId = input.replacement ? this.#register(original, input.replacement) : null
      // A reminder to read one of its meters follows that meter, with its open task (D87).
      const followed = replacementId === null ? new Set<string>() : this.#moveReminders(componentId, replacementId, transfers.map((t) => t.taskId))
      for (const task of transfers) if (!followed.has(task.taskId)) this.tasks.transfer(task.taskId, replacementId!)
      // Its meters go with it to the replacement: the logical meter carries on, and a
      // new counter is a counter replacement (D17, D20). The new unit's schedules, which
      // count nothing yet, move to them when the write commits (D84).
      if (replacementId !== null) {
        for (const { id } of this.core.db.all<{ id: string }>('SELECT id FROM meters WHERE component_id = ?', componentId)) {
          this.core.db.run('UPDATE meters SET component_id = ? WHERE id = ?', replacementId, id)
          this.core.bump('shipkeeperMeters', id)
        }
      }
      this.#cancelAll(
        outstanding.filter((t) => actions.get(t.taskId) === 'cancel').map((t) => t.taskId),
        'Component retired'
      )
      for (const { componentId: id, action } of moving) {
        const parent = action === 'transfer' ? replacementId : null
        this.core.db.run('UPDATE components SET parent_id = ? WHERE id = ?', parent, id)
        this.core.bump('shipkeeperComponents', id)
      }
      for (const id of retiring) {
        for (const definition of this.schedules.list({ componentId: id })) {
          if (definition.status !== 'retired') this.#retireDefinition(definition.id)
        }
        const { installedOn } = this.catalog.components.get(id)
        if (removedOn !== null && installedOn !== null && removedOn < installedOn) {
          throw invalid('removedOn', `Must not be before ${this.catalog.components.get(id).displayName} was installed`)
        }
        // The last parent and location stay, as a record of where it served.
        this.core.db.run("UPDATE components SET status = 'retired', removed_on = ? WHERE id = ?", removedOn, id)
        this.core.bump('shipkeeperComponents', id)
      }
      const linksNotTaken = replacementId ? missingFrom(this.catalog.components.get(replacementId).links, original.links) : null
      const ids = [...(replacementId ? [replacementId] : []), ...retiring, ...moving.map((m) => m.componentId)]
      return {
        retired: retiring,
        replacementId,
        units: ids.map((id) => ({
          type: 'shipkeeperComponents' as const,
          id,
          revision: this.core.revision('shipkeeperComponents', id)
        })),
        ...(linksNotTaken && { linksNotTaken }),
        ...(linksNotTaken?.length && { aboutLinks: NOT_TAKEN })
      }
    })
  }

  /** Returns the open tasks that moved with their schedule. One the owner chose to cancel does not. */
  #moveReminders(componentId: string, replacementId: string, transfers: string[]): Set<string> {
    const moved = new Set<string>()
    const reminders = this.core.db.all<{ id: string }>(
      `SELECT d.id FROM definitions d JOIN meters m ON m.id = d.reading_meter_id
       WHERE d.completed_by_reading = 1 AND d.status <> 'retired' AND d.target_component_id = ?1 AND m.component_id = ?1`,
      componentId
    )
    for (const { id } of reminders) {
      this.core.db.run('UPDATE definitions SET target_component_id = ? WHERE id = ?', replacementId, id)
      this.core.bump('shipkeeperDefinitions', id)
      this.#reevaluate(id)
      const task = this.schedules.outstanding(id)
      if (!task || !transfers.includes(task.id)) {
        // A review of work that is canceled now has nothing left to decide.
        if (this.schedules.row(id).conflict !== null) {
          this.schedules.requireNoPendingEvidence(id)
          this.schedules.storeConflict(id, null)
        }
        continue
      }
      this.core.db.run('UPDATE tasks SET target_component_id = ? WHERE id = ?', replacementId, task.id)
      this.core.bump('shipkeeperTasks', task.id)
      moved.add(task.id)
    }
    return moved
  }

  /** A child that moves keeps its own subtree. One that retires needs decisions for its children too. */
  #disposeChildren(componentId: string, input: RetirementInput) {
    const given = new Map((input.children ?? []).map((c) => [c.componentId, c]))
    const retiring = [componentId]
    const moving: NonNullable<RetirementInput['children']> = []
    const undecided: string[] = []
    for (let i = 0; i < retiring.length; i++) {
      const children = this.core.db.all<{ id: string; revision: number }>(
        "SELECT id, revision FROM components WHERE parent_id = ? AND status = 'installed' ORDER BY display_name, id",
        retiring[i]!
      )
      for (const child of children) {
        const choice = given.get(child.id)
        given.delete(child.id)
        if (!choice || choice.revision !== child.revision) undecided.push(child.id)
        else if (choice.action === 'retire') retiring.push(child.id)
        else if (choice.action === 'transfer' && !input.replacement) {
          throw invalid('children', 'Subcomponents can only be transferred to a replacement')
        } else moving.push(choice)
      }
    }
    if (undecided.length || given.size) {
      throw new ServiceError(
        409,
        'reviewOutdated',
        'Decide what happens to each subcomponent of the units being retired',
        { children: 'Review the subcomponents again' },
        { undecided, unexpected: [...given.keys()] }
      )
    }
    return { retiring, moving }
  }

  /** Registers the new unit in the old one's place, with its own identity and schedules. */
  #register(original: ComponentInstance, unit: ReplacementUnit): string {
    const id = unit.id ?? this.core.newId()
    this.catalog.components.put(id, {
      displayName: requireText(unit.displayName ?? original.displayName, 'replacement.displayName'),
      modelId: unit.modelId === undefined ? original.modelId : unit.modelId,
      serialNumber: unit.serialNumber ?? null,
      installedOn: unit.installedOn ?? null,
      locationId: unit.locationId ?? original.locationId,
      systemIds: unit.systemIds ?? original.systemIds,
      parentComponentId: original.parentComponentId,
      notes: unit.notes ?? null,
      links: unit.links ?? []
    })
    this.core.db.run('UPDATE components SET replaces_id = ? WHERE id = ?', original.id, id)
    return id
  }
}
