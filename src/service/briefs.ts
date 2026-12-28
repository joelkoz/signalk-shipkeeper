// Short rows for lists (D102): enough to tell records apart and to choose which
// one to read next, with names in place of IDs where a name says more. They leave
// out the revision on purpose. Nobody can write a record from its short row, and
// so clear a field that the row does not show.
import type {
  CalendarRule,
  ComponentInstance,
  Document,
  DocumentLink,
  DueEvaluation,
  DuePoints,
  Forecast,
  Incident,
  Meter,
  Procedure,
  Quantity,
  ScheduleTemplate,
  TaskDefinition,
  TaskInstance
} from '../domain/types.js'
import type { ResourceType } from './core.js'
import type { RunDetail } from './generation.js'
import type { MaintenanceSummary, RelatedDocument, UpcomingItem } from './queries.js'
import type { Excerpt } from './search.js'
import type { Services } from './services.js'

type Row = Record<string, unknown>
/** Uses of one document that a short row names, and units that it is about. It says how many there are. */
const USES = 3

/** Without the fields that have no value, which say so by being absent. */
export function compact(row: Row): Row {
  return Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== null && value !== undefined && value !== false && !(Array.isArray(value) && !value.length))
  )
}

/** An amount of usage with its unit. Running time is stored in seconds, which nobody thinks in. */
export function amountText(amount: number, { kind, unit, name }: Quantity): string {
  if (kind === 'runtime') return `${amount} s (${Number((amount / 3600).toFixed(2))} h)`
  if (kind === 'cycles') return `${amount} cycles`
  return [amount, unit, name && `of ${name}`].filter(Boolean).join(' ')
}
function calendarText(rule: CalendarRule): string {
  if (rule.kind === 'elapsed') return rule.interval === 1 ? `1 ${rule.unit}` : `${rule.interval} ${rule.unit}s`
  return `${rule.kind === 'fixedMonthly' ? '1 month' : '1 year'}, on set dates from ${rule.firstDate}`
}
/** How often, in words. Whichever comes first applies. */
export const everyText = ({ calendar, usage }: Procedure) =>
  [calendar && calendarText(calendar), usage && amountText(usage.interval, usage.quantity as Quantity)].filter(Boolean).join(' or ')

/** Enough of a longer text to recognize it. The record itself has all of it. */
const SHORT = 200
const shortened = (text: string) => (text.length > SHORT ? `${text.slice(0, SHORT).replace(/\s+\S*$/, '')} …` : text)

/** Builds the short rows of one answer. It remembers the names it looked up. */
export class Briefs {
  readonly #names = new Map<string, string | null>()
  constructor(private readonly services: Services) {}

  #name(type: ResourceType, id: string | null | undefined, column: string): string | null {
    if (!id) return null
    const key = `${type}/${id}`
    if (!this.#names.has(key)) {
      const { core } = this.services
      this.#names.set(key, core.exists(type, id) ? (core.row(type, id)[column] as string) : null)
    }
    return this.#names.get(key)!
  }
  #party = (id: string | null | undefined) => this.#name('shipkeeperParties', id, 'display_name')
  #unit = (id: string | null | undefined) => this.#name('shipkeeperComponents', id, 'display_name')
  #model(id: string): string {
    const { manufacturer, modelNumber, variant } = this.services.catalog.models.get(id)
    return [manufacturer, modelNumber, variant].filter(Boolean).join(' ')
  }

  /** A task in any state, alone or as a list holds it. */
  task = (item: TaskInstance | { task: TaskInstance; targetName?: string; evaluation?: DueEvaluation; matches?: boolean; foundIn?: Excerpt[] }): Row => {
    const { task, targetName, evaluation, matches, foundIn } = 'task' in item ? item : { task: item, targetName: undefined, evaluation: undefined, matches: undefined, foundIn: undefined }
    const { completion: done, cancellation, due } = task
    const open = !done && !cancellation
    const status = open ? (evaluation ?? this.services.queries.workItem(task.id).evaluation) : null
    return compact({
      id: task.id,
      title: task.title,
      state: task.state,
      targetKind: task.target.kind,
      targetId: 'id' in task.target ? task.target.id : null,
      targetName: targetName ?? this.services.queries.targetName(task.target),
      category: task.category,
      severity: task.severity,
      priority: task.priority === 'normal' ? null : task.priority,
      dueStatus: status?.status,
      ...(open ? this.#due(due, status) : {}),
      serviceDate: done?.serviceDate,
      dateQuality: done && done.dateQuality !== 'actual' ? done.dateQuality : null,
      reading: done?.reading?.cumulativeReading ?? done?.reading?.physicalReading,
      doneBy: this.#party(done?.performerId),
      cost: done?.cost && `${done.cost} ${done.currency}`,
      canceledAt: cancellation?.canceledAt,
      reason: cancellation?.reason,
      assignedTo: this.#party(task.assigneeId),
      hasNotes: Boolean(task.description || task.notes || done?.notes),
      documents: task.documentIds.length || null,
      steps: task.childCount || null,
      openSteps: task.childCount - task.completedChildCount - task.canceledChildCount || null,
      partOf: task.parentTaskId,
      context: matches === false,
      foundIn
    })
  }
  #due(due: DuePoints | null, evaluation: DueEvaluation | null | undefined): Row {
    return { dueDate: due?.date, dueUsage: due?.usage, remainingUsage: evaluation?.remainingUsage }
  }

  /** A schedule, or its line in the list of what is coming up. */
  schedule = (item: TaskDefinition | UpcomingItem): Row => {
    const { schedules, queries } = this.services
    const id = 'forecast' in item ? item.forecast.definitionId : item.id
    const row = this.services.core.row('shipkeeperDefinitions', id)
    // A retired schedule is due for nothing.
    const forecast: Forecast | null = 'forecast' in item ? item.forecast : item.status === 'retired' ? null : schedules.forecast(id)
    return compact({
      id,
      title: item.procedure.title,
      status: row.status === 'active' ? null : row.status,
      targetKind: item.target.kind,
      targetId: 'id' in item.target ? item.target.id : null,
      targetName: queries.targetName(item.target),
      every: everyText(item.procedure),
      // Of its open task if it has one, as the counts of due schedules have it (D121).
      severity: 'forecast' in item ? item.severity : row.severity,
      dueStatus: forecast?.status,
      ...(forecast ? this.#due(forecast.due, forecast) : {}),
      missing: forecast?.reasons,
      taskId: forecast?.taskId,
      meterId: row.meter_id,
      readingMeterId: row.reading_meter_id,
      fromModel: row.template_id !== null,
      needsReview: row.conflict !== null
    })
  }

  component = (unit: ComponentInstance & { foundIn?: Excerpt[] }): Row =>
    compact({
      id: unit.id,
      displayName: unit.displayName,
      status: unit.status,
      manufacturer: unit.manufacturer,
      modelNumber: unit.modelNumber,
      variant: unit.variant,
      serialNumber: unit.serialNumber,
      location: this.#name('shipkeeperLocations', unit.locationId, 'name'),
      systems: unit.systemIds.map((id) => this.#name('shipkeeperSystems', id, 'name')),
      partOf: this.#unit(unit.parentComponentId),
      removedOn: unit.removedOn,
      hasNotes: Boolean(unit.notes),
      links: unit.links.length || null,
      documents: unit.documentIds.length || null,
      foundIn: unit.foundIn
    })

  /** The units that a document is linked to themselves, so that someone who finds a note knows which one it is about (D128). `first` are named first. */
  #unitsOf(documentId: string, first: string[]): Row {
    const units = this.services.core.db.all<{ id: string; name: string }>(
      `SELECT c.id, c.display_name AS name FROM document_links l JOIN components c ON c.id = l.component_id
       WHERE l.document_id = ? ORDER BY c.status = 'retired', c.display_name COLLATE NOCASE, c.id`,
      documentId
    )
    units.sort((a, b) => Number(first.includes(b.id)) - Number(first.includes(a.id)))
    return { units: units.slice(0, USES).map(({ id, name }) => ({ componentId: id, displayName: name })), unitCount: units.length > USES ? units.length : null }
  }

  document = (d: Document, first: string[] = []): Row =>
    compact({
      id: d.id,
      title: d.title,
      type: d.type,
      documentRevision: d.documentRevision,
      from: this.#party(d.partyId),
      originalFilename: d.originalFilename,
      mediaType: d.mediaType,
      byteLength: d.byteLength,
      locator: d.locator,
      fileMissing: d.available === false,
      editable: d.readOnly === false,
      ...this.#unitsOf(d.id, first)
    })
  relatedDocument = ({ document, manualFor, componentIds, tasks }: RelatedDocument): Row =>
    compact({
      ...this.document(document, componentIds),
      manualFor: manualFor.map(({ modelId }) => this.#model(modelId)),
      uses: tasks.length || null,
      tasks: tasks.slice(0, USES).map((t) => compact({ taskId: t.taskId, title: t.title, state: t.state, serviceDate: t.serviceDate, targetName: t.targetName }))
    })
  documentLink = ({ documentId, section }: DocumentLink): Row => compact({ ...this.document(this.services.catalog.documents.get(documentId)), section })

  incident = (i: Incident & { foundIn?: Excerpt[] }): Row => {
    const { core } = this.services
    const open = i.taskIds.filter((id) => ['pending', 'returned'].includes(String(core.row('shipkeeperTasks', id).state)))
    return compact({
      id: i.id,
      title: i.title,
      status: i.status,
      startedOn: i.startedOn,
      startedAt: i.startedAt,
      causeCertainty: i.causeCertainty,
      cause: i.cause && shortened(i.cause),
      involved: i.targets.map((t) => this.services.queries.targetName(t)),
      openTasks: open.length || null,
      tasks: i.taskIds.length || null,
      notes: i.notes.length || null,
      documents: i.documentIds.length || null,
      foundIn: i.foundIn
    })
  }

  meter = (m: Meter): Row =>
    compact({
      id: m.id,
      displayName: m.displayName,
      componentId: m.componentId,
      componentName: this.#unit(m.componentId),
      quantity: m.quantity.kind,
      unit: m.quantity.unit,
      physicalReading: m.physicalReading,
      cumulativeReading: m.cumulativeReading,
      reads: m.cumulativeReading === null ? null : amountText(m.cumulativeReading, m.quantity as Quantity),
      observedAt: m.observedAt,
      freshness: m.freshness,
      sourceMode: m.sourceMode,
      path: m.path,
      reviewPending: m.reviewPending
    })

  recommendation = ({ id, modelId, procedure, sourceDocumentIds }: ScheduleTemplate): Row =>
    compact({ id, title: procedure.title, modelId, modelName: this.#model(modelId), every: everyText(procedure), sources: sourceDocumentIds.length || null })

  summary = (row: MaintenanceSummary): Row => ({ componentId: row.componentId, displayName: this.#unit(row.componentId), overdue: row.overdue, due: row.due, critical: row.critical, unassessed: row.unassessed, uncertain: row.uncertain })

  runDetail = ({ definitionId, outcome, taskId, due, reasons }: RunDetail): Row => {
    const { core, schedules, queries } = this.services
    // The run can name a schedule that was removed since.
    const known = core.exists('shipkeeperDefinitions', definitionId) ? schedules.get(definitionId) : null
    return compact({
      definitionId,
      title: known?.procedure.title,
      targetName: known && queries.targetName(known.target),
      outcome,
      taskId,
      dueDate: due?.date,
      dueUsage: due?.usage,
      reasons
    })
  }
}
export type BriefName = keyof Briefs
