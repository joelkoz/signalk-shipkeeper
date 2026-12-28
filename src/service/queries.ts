// Read models shared by the webapp, REST, MCP and exports, so all of them count
// the same records (D52, D56 to D63, D79). Filters apply before counting,
// summing and paging.
import {
  type Category,
  type CompletionDetails,
  type Document,
  type DueEvaluation,
  type Forecast,
  type Instant,
  type LocalDate,
  type Meter,
  PRIORITIES,
  type Priority,
  type Procedure,
  type Quality,
  SEVERITIES,
  type Severity,
  type TaskInstance,
  type TaskState,
  type TaskTarget,
  type WorkStatus
} from '../domain/types.js'
import type { Catalog } from './catalog.js'
import type { Core } from './core.js'
import { invalid } from './errors.js'
import { requireDate } from './input.js'
import type { Meters } from './meters.js'
import { type Schedules, sameTarget, targetOf } from './schedules.js'
import { type Excerpt, finder } from './search.js'
import type { Tasks } from './tasks.js'

export interface Page {
  page?: number
  pageSize?: number
}
/** Work on a system or location, on those beneath it and on every unit in them, retired ones too (D106). */
export interface Area {
  systemId?: string
  locationId?: string
}
/** What work has to be for. Everything given has to fit. */
interface Scope extends Area {
  target?: TaskTarget
  includeSubcomponents?: boolean
  /** One of these exactly, without what is part of it or beneath it. */
  targets?: TaskTarget[]
}
/** For nullable fields, null selects records without a value. Omitted means any. */
export interface WorkCriteria extends Scope {
  category?: Category | null
  severity?: Severity | null
  priority?: Priority
  assigneeId?: string | null
  status?: WorkStatus
  /** Every word has to occur in the title, the target's name, the description or the notes (D100). */
  search?: string
}
export const WORK_SORTS = ['priority', 'due', 'severity'] as const
export type WorkSort = (typeof WORK_SORTS)[number]
export interface TaskItem {
  task: TaskInstance
  targetName: string
  evaluation: DueEvaluation
  /** False for an ancestor shown only to give a match its context (D63). */
  matches: boolean
  foundIn?: Excerpt[]
}
export interface TaskPage {
  items: TaskItem[]
  total: number
  page: number
  pageSize: number
  evaluatedAt: Instant
  /** Only if asked for. Together they are the total (D123). */
  origins?: { scheduled: number; oneOff: number }
}
/** The search looks at the reason too. */
export type CanceledCriteria = Omit<WorkCriteria, 'status'>
export interface CanceledItem {
  task: TaskInstance
  targetName: string
  foundIn?: Excerpt[]
}
export interface CanceledPage {
  items: CanceledItem[]
  total: number
  page: number
  pageSize: number
}
export interface HistoryCriteria extends Area {
  componentId?: string
  includeSubcomponents?: boolean
  category?: Category | null
  assigneeId?: string | null
  performerId?: string | null
  /** Every word has to occur in the title, the target's name, the description, the task's notes or those of the service (D100). */
  search?: string
  from?: LocalDate
  through?: LocalDate
  includeUndated?: boolean
}
export interface HistoryItem {
  task: TaskInstance
  targetName: string
  /** False for a job shown only to give a step its context (D63, D97). It can be open or canceled. */
  matches: boolean
  foundIn?: Excerpt[]
}
/** A completed task in the history. */
export interface Service extends HistoryItem {
  task: TaskInstance & { completion: CompletionDetails }
}
export type HistorySort = 'service' | 'recorded'
export interface HistoryPage {
  items: HistoryItem[]
  total: number
  undated: number
  /** Exact decimal totals by currency. */
  costs: Record<string, string>
  missingCosts: number
  missingInJobs: number
  sharedJobs: SharedJobs
  page: number
  pageSize: number
}
/** Jobs with a cost that did not match, although some of their steps did (D121). They are in no other total. */
export interface SharedJobs {
  total: number
  /** Matching services that are part of one. */
  services: number
  costs: Record<string, string>
  /** The first of them, each with the matching services that are part of it. */
  items: Array<{ taskId: string; title: string; targetName: string; serviceDate: LocalDate | null; cost: string; currency: string; services: number }>
}
/** A document with every use that ties it to the equipment or place asked about (D89, D128). */
export interface RelatedDocument {
  document: Document
  /** The models it is a manual for, of the units in scope. */
  manualFor: Array<{ modelId: string; componentIds: string[] }>
  /** The units in scope that it is linked to themselves (D128). */
  componentIds: string[]
  /** The work it is linked to, open work first and then the latest. */
  tasks: Array<{ taskId: string; title: string; state: TaskState; serviceDate: LocalDate | null; dateQuality: Quality | null; target: TaskTarget; targetName: string }>
}
export interface UpcomingCriteria extends Area {
  componentId?: string
  includeSubcomponents?: boolean
  status?: WorkStatus
}
export interface UpcomingItem {
  forecast: Forecast
  procedure: Procedure
  target: TaskTarget
  targetName: string
  taskState: 'pending' | 'returned' | null
  /** That of its open task, or else what its next task gets. */
  severity: Severity | null
}
export interface MaintenanceSummary {
  componentId: string
  overdue: number
  due: number
  critical: number
  unassessed: number
  uncertain: number
}

/** What a completed task cost, if that is known. */
interface Priced {
  id: string
  service_date: LocalDate | null
  cost: string | null
  currency: string | null
}
export type CostedJob = Priced & { cost: string; currency: string }
const hasCost = (service: Priced): service is CostedJob => service.cost !== null

/** What orders a service. */
interface ServicePlace {
  serviceDate: LocalDate | null
  recordedAt: Instant
}
/** A row of a list that can show jobs with their steps beneath them. */
interface Branch {
  id: string
  parentId: string | null
  /** False for a job shown only for context. */
  matches: boolean
}
/** Shared jobs that are listed beside their totals. */
const SHARED_ROWS = 5
const STATUS_ORDER: WorkStatus[] = ['overdue', 'due', 'uncertain', 'upcoming', 'undated']
/** Where the words of a search were found, on an item whose title and target do not show all of them (D100). */
const foundIn = (excerpts: Excerpt[]) => (excerpts.length ? { foundIn: excerpts } : {})
const TARGET_COLUMNS = `t.target_kind AS kind,
  coalesce(t.target_component_id, t.target_system_id, t.target_location_id) AS target_id,
  coalesce(co.display_name, sy.name, lo.name, 'Vessel') AS target_name`
const TARGET_JOINS = `
  LEFT JOIN components co ON co.id = t.target_component_id
  LEFT JOIN systems sy ON sy.id = t.target_system_id
  LEFT JOIN locations lo ON lo.id = t.target_location_id`

/** Adds decimal text exactly. Stored amounts have at most four decimals. */
export function addMoney(amounts: string[]): string {
  let sum = 0n
  let places = 2
  for (const amount of amounts) {
    const [whole, fraction = ''] = amount.split('.')
    places = Math.max(places, fraction.length)
    sum += BigInt(whole! + fraction.padEnd(4, '0'))
  }
  const digits = sum.toString().padStart(5, '0')
  return `${digits.slice(0, -4)}.${digits.slice(-4).slice(0, places)}`
}

/** Totals by currency, which are never added to each other (D28). */
function sumByCurrency(rows: Iterable<{ cost: string; currency: string }>): Record<string, string> {
  const amounts: Record<string, string[]> = {}
  for (const { cost, currency } of rows) (amounts[currency] ??= []).push(cost)
  return Object.fromEntries(
    Object.entries(amounts)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, list]) => [currency, addMoney(list)])
  )
}

const isDue = ({ forecast }: UpcomingItem) => forecast.status === 'due' || forecast.status === 'overdue'
/** What a total of schedules does not tell: how many are late, and how serious those are that are due (D121). */
export function pressing(items: UpcomingItem[]) {
  const due = items.filter(isDue)
  return {
    overdue: due.filter((i) => i.forecast.status === 'overdue').length,
    due: due.filter((i) => i.forecast.status === 'due').length,
    critical: due.filter((i) => i.severity === 'critical').length,
    unassessed: due.filter((i) => i.severity === null).length
  }
}

export class Queries {
  constructor(
    private readonly core: Core,
    private readonly catalog: Catalog,
    private readonly meters: Meters,
    private readonly schedules: Schedules,
    private readonly tasks: Tasks
  ) {}

  targetName(target: TaskTarget): string {
    switch (target.kind) {
      case 'vessel':
        return 'Vessel'
      case 'component':
        return this.core.row('shipkeeperComponents', target.id).display_name as string
      case 'system':
        return this.core.row('shipkeeperSystems', target.id).name as string
      case 'location':
        return this.core.row('shipkeeperLocations', target.id).name as string
    }
  }

  #page({ page = 1, pageSize = 50 }: Page) {
    if (!Number.isInteger(page) || page < 1) throw invalid('page', 'Must be 1 or more')
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 500) throw invalid('pageSize', 'Must be from 1 to 500')
    return { page, pageSize, skip: (page - 1) * pageSize }
  }

  // Outstanding work

  workItem(id: string, now = this.schedules.now(), matches = true): TaskItem {
    const task = this.tasks.get(id)
    const procedure = task.occurrenceId === null ? null : this.schedules.occurrence(task.occurrenceId).procedure
    return {
      task,
      targetName: this.targetName(task.target),
      evaluation: this.schedules.compare(task.due, procedure, now),
      matches
    }
  }

  /** Whether something recorded about these is among what was asked for. Nothing in particular is the vessel as a whole. */
  scoped(scope: Scope): (targets: TaskTarget[]) => boolean {
    const inScope = this.#inScope(scope)
    return (targets) => (targets.length ? targets.some(inScope) : inScope({ kind: 'vessel' }))
  }

  #inScope({ target, includeSubcomponents = true, targets, systemId, locationId }: Scope): (target: TaskTarget) => boolean {
    const conditions: Array<(target: TaskTarget) => boolean> = []
    if (target?.kind === 'component' && includeSubcomponents) {
      const units = new Set(this.catalog.descendants(target.id))
      conditions.push((t) => t.kind === 'component' && units.has(t.id))
    } else if (target) conditions.push((t) => sameTarget(t, target))
    if (targets) conditions.push((t) => targets.some((one) => sameTarget(t, one)))
    if (systemId !== undefined) conditions.push(this.#inArea('system', this.catalog.beneath('shipkeeperSystems', systemId), { systemId }))
    if (locationId !== undefined) conditions.push(this.#inArea('location', this.catalog.beneath('shipkeeperLocations', locationId), { locationId }))
    return (t) => conditions.every((fits) => fits(t))
  }

  /** Which units belong to an area is for the catalog to say, so that work and equipment agree on it (D56). */
  #inArea(kind: 'system' | 'location', places: string[], area: Area): (target: TaskTarget) => boolean {
    const [within, units] = [new Set(places), new Set(this.catalog.units(area).map((unit) => unit.id))]
    return (t) => (t.kind === kind && within.has(t.id)) || (t.kind === 'component' && units.has(t.id))
  }

  /** Pending tasks that match, in order. */
  #work(criteria: WorkCriteria, sort: WorkSort, now = this.schedules.now()): TaskItem[] {
    const inScope = this.#inScope(criteria)
    const find = finder(criteria.search)
    return this.core.db
      .all<{ id: string }>("SELECT id FROM tasks WHERE state = 'pending'")
      .map((r) => this.workItem(r.id, now))
      .filter(
        ({ task, evaluation }) =>
          (criteria.category === undefined || task.category === criteria.category) &&
          (criteria.severity === undefined || task.severity === criteria.severity) &&
          (criteria.priority === undefined || task.priority === criteria.priority) &&
          (criteria.assigneeId === undefined || task.assigneeId === criteria.assigneeId) &&
          (criteria.status === undefined || evaluation.status === criteria.status) &&
          inScope(task.target)
      )
      .flatMap((item) => {
        const excerpts = find([item.task.title, item.targetName], { description: item.task.description, notes: item.task.notes })
        return excerpts ? [{ ...item, ...foundIn(excerpts) }] : []
      })
      .sort(compareWork(sort))
  }

  /**
   * One page of matches. In the hierarchy, matches follow their jobs, siblings
   * are sorted together, and each page adds the ancestors its rows need. With
   * `origins`, the jobs that come from a schedule go before the others (D123).
   */
  work(criteria: WorkCriteria = {}, options: Page & { sort?: WorkSort; view?: 'hierarchy' | 'flat'; origins?: boolean } = {}): TaskPage {
    const { page, pageSize, skip } = this.#page(options)
    const sort = options.sort ?? 'priority'
    if (options.origins && options.view === 'flat') throw invalid('origins', 'Only in the hierarchy')
    const now = this.schedules.now()
    const matches = this.#work(criteria, sort, now)
    const result = { total: matches.length, page, pageSize, evaluatedAt: now.instant }
    if (options.view === 'flat') return { ...result, items: matches.slice(skip, skip + pageSize) }

    const branch = (item: TaskItem) => ({ id: item.task.id, parentId: item.task.parentTaskId, matches: item.matches, item })
    const byOrigin = options.origins === true
    const compare = compareWork(sort)
    const items = hierarchyPage(
      matches.map(branch),
      (id) => branch(this.workItem(id, now, false)),
      // Only the top of a job decides. Its steps stay with it, wherever they come from.
      (a, b) => (byOrigin && a.parentId === null ? Number(isOneOff(a.item.task)) - Number(isOneOff(b.item.task)) : 0) || compare(a.item, b.item),
      skip,
      pageSize
    )
    return { ...result, ...(byOrigin ? { origins: this.#origins(matches) } : {}), items: items.map(({ item, matches }) => ({ ...item, matches })) }
  }

  /** How many of these belong to a job that comes from a schedule, and how many do not (D123). */
  #origins(items: TaskItem[]): { scheduled: number; oneOff: number } {
    const known = new Map(items.map(({ task }) => [task.id, task]))
    const top = (task: TaskInstance): TaskInstance => {
      if (task.parentTaskId === null) return task
      const job = known.get(task.parentTaskId) ?? this.tasks.get(task.parentTaskId)
      known.set(job.id, job)
      return top(job)
    }
    const oneOff = items.filter(({ task }) => isOneOff(top(task))).length
    return { scheduled: items.length - oneOff, oneOff }
  }

  /** How many matching tasks are critical, and how many nobody has assessed (D121). */
  severities(criteria: WorkCriteria): { critical: number; unassessed: number } {
    return countSeverities(this.#work(criteria, 'priority'))
  }

  // Forecasts

  /** One row per cycle of every schedule in scope that is not already due work. */
  upcoming(criteria: UpcomingCriteria = {}): UpcomingItem[] {
    return this.schedules.reading(() => this.#upcoming(criteria))
  }

  #upcoming(
    criteria: UpcomingCriteria = {},
    now = this.schedules.now()
  ): UpcomingItem[] {
    const inScope = this.#inScope({
      ...criteria,
      target: criteria.componentId === undefined ? undefined : { kind: 'component', id: criteria.componentId }
    })
    // A suspended schedule asks for nothing until it is resumed.
    const items = this.core.db
      .all("SELECT * FROM definitions WHERE status = 'active'")
      .filter((row) => inScope(targetOf(row)))
      .map((row): UpcomingItem => {
        const id = row.id as string
        const target = targetOf(row)
        const task = this.schedules.outstanding(id)
        return {
          forecast: this.schedules.forecast(id, now),
          procedure: this.schedules.procedure(row),
          target,
          targetName: this.targetName(target),
          taskState: task?.state ?? null,
          severity: task ? this.tasks.get(task.id).severity : (row.severity as Severity | null)
        }
      })
      // Due pending work belongs to the work list. A due forecast without work stays visible.
      .filter((item) => !(item.taskState === 'pending' && isDue(item)))
      .filter(({ forecast }) => criteria.status === undefined || forecast.status === criteria.status)
    return items.sort(compareUpcoming)
  }

  /** Canceled tasks, the latest first. They count toward nothing else (D07, D11). */
  canceledWork(criteria: CanceledCriteria = {}, options: Page = {}): CanceledPage {
    const { page, pageSize, skip } = this.#page(options)
    const inScope = this.#inScope(criteria)
    const find = finder(criteria.search)
    const is = (value: unknown, wanted: string | null | undefined) => wanted === undefined || value === wanted
    const matches = this.core.db
      .all<Record<string, string | null> & { id: string }>(
        `SELECT t.id, t.title, t.description, t.notes, t.category, t.severity, t.priority, t.assignee_id, ${TARGET_COLUMNS}, c.reason
         FROM cancellations c JOIN tasks t ON t.id = c.task_id ${TARGET_JOINS}
         ORDER BY c.canceled_at DESC, t.id`
      )
      .filter(
        (r) =>
          is(r.category, criteria.category) &&
          is(r.severity, criteria.severity) &&
          is(r.priority, criteria.priority) &&
          is(r.assignee_id, criteria.assigneeId) &&
          inScope({ kind: r.kind, id: r.target_id } as TaskTarget)
      )
      .flatMap((r) => {
        const excerpts = find([r.title, r.target_name], { 'cancellation.reason': r.reason, description: r.description, notes: r.notes })
        return excerpts ? [{ row: r, excerpts }] : []
      })
    const items = matches
      .slice(skip, skip + pageSize)
      .map(({ row, excerpts }) => ({ task: this.tasks.get(row.id), targetName: row.target_name!, ...foundIn(excerpts) }))
    return { items, total: matches.length, page, pageSize }
  }

  // Service history

  /** IDs of matching services, in the order of the flat view by service date, which exports and the dashboard follow. */
  historyIds(criteria: HistoryCriteria = {}): string[] {
    return this.#services(criteria, 'service').matching.map((r) => r.id)
  }

  /** Every service, those that match in the order of the flat view, and what explains a match that is not in sight. */
  #services(criteria: HistoryCriteria, sort: HistorySort) {
    const { from, through } = criteria
    if (from !== undefined) requireDate(from, 'from')
    if (through !== undefined) requireDate(through, 'through')
    if (from !== undefined && through !== undefined && from > through) {
      throw invalid('through', 'Must not be before the start date')
    }
    const dated = from !== undefined || through !== undefined
    const inScope = this.#inScope({
      ...criteria,
      target: criteria.componentId === undefined ? undefined : { kind: 'component', id: criteria.componentId }
    })
    const find = finder(criteria.search)
    const excerpts = new Map<string, Excerpt[]>()
    const searched = (r: Record<string, string | null> & { id: string }) => {
      const found = find([r.title, r.target_name], { description: r.description, notes: r.notes, 'completion.notes': r.service_notes })
      if (found?.length) excerpts.set(r.id, found)
      return found !== null
    }
    const is = (value: unknown, wanted: string | null | undefined) => wanted === undefined || value === wanted
    const rows = this.core.db
      .all<Record<string, string | null> & { id: string; recorded_at: string }>(
        `SELECT t.id, t.title, t.description, t.notes, t.category, t.assignee_id, ${TARGET_COLUMNS}, c.service_date, c.recorded_at, c.performer_id,
           c.notes AS service_notes
         FROM completions c JOIN tasks t ON t.id = c.task_id ${TARGET_JOINS}`
      )
      .map((r) => ({ id: r.id, place: { serviceDate: r.service_date ?? null, recordedAt: r.recorded_at } as ServicePlace, r }))
    const all = new Map(rows.map((row) => [row.id, row]))
    const parents = new Map(this.core.db.all<{ id: string; parent_id: string | null }>('SELECT id, parent_id FROM tasks').map((t) => [t.id, t.parent_id]))
    // A step follows the nearest job above it that ties with it. A different date is never put out of order for it (D97).
    const compare = comparePlaces(sort)
    const jobOf = (id: string, place: ServicePlace) => {
      let up = parents.get(id) ?? null
      while (up !== null && !(all.has(up) && compare(all.get(up)!.place, place) === 0)) up = parents.get(up) ?? null
      return up
    }
    // Ordered before it is filtered, so that the steps of a job stay together when the job does not match.
    const matching = arrange(rows.map((row) => ({ ...row, parentId: jobOf(row.id, row.place) })), byPlace(sort)).filter(
      ({ r }) =>
        inScope({ kind: r.kind, id: r.target_id } as TaskTarget) &&
        is(r.category, criteria.category) &&
        is(r.assignee_id, criteria.assigneeId) &&
        is(r.performer_id, criteria.performerId) &&
        (!dated ||
          (r.service_date === null
            ? criteria.includeUndated === true
            : (from === undefined || r.service_date! >= from) && (through === undefined || r.service_date! <= through))) &&
        searched(r)
    )
    return { all, parents, matching, excerpts }
  }

  historyItem(id: string): Service {
    const task = this.tasks.get(id)
    if (!task.completion) throw invalid('taskIds', 'Only completed tasks are in the history')
    return { task: task as Service['task'], targetName: this.targetName(task.target), matches: true }
  }

  /**
   * Totals for a set of services, each counted once (D28). A job outside the set
   * is reported apart when some of its steps are in it, because its cost can also
   * cover work that is not (D121).
   */
  totals(ids: string[]) {
    const wanted = new Set(ids)
    const jobsAbove = this.costedJobs()
    const completed = new Map(
      this.core.db.all<Priced>('SELECT task_id AS id, service_date, cost, currency FROM completions').map((r) => [r.id, r])
    )
    const services = ids.map((id) => completed.get(id)!)
    const shared = new Map<string, { job: CostedJob; services: number }>()
    let missingInJobs = 0
    let partOfShared = 0
    for (const { id, cost } of services) {
      const jobs = jobsAbove(id)
      if (cost === null && jobs.length) missingInJobs++
      // A job that was free leaves nothing out.
      const outside = jobs.filter((job) => !wanted.has(job.id) && Number(job.cost) > 0)
      if (outside.length) partOfShared++
      for (const job of outside) {
        const entry = shared.get(job.id) ?? { job, services: 0 }
        entry.services++
        shared.set(job.id, entry)
      }
    }
    const jobs = [...shared.values()]
    const sharedJobs: SharedJobs = {
      total: jobs.length,
      services: partOfShared,
      costs: sumByCurrency(jobs.map(({ job }) => job)),
      items: jobs.slice(0, SHARED_ROWS).map(({ job, services }) => {
        const { title, target } = this.tasks.get(job.id)
        return { taskId: job.id, title, targetName: this.targetName(target), serviceDate: job.service_date, cost: job.cost, currency: job.currency, services }
      })
    }
    return {
      undated: services.filter((r) => r.service_date === null).length,
      costs: sumByCurrency(services.filter(hasCost)),
      missingCosts: services.filter((r) => !hasCost(r)).length,
      missingInJobs,
      sharedJobs
    }
  }

  /** Finds the completed jobs above a task that have a cost of their own, the nearest first. */
  costedJobs(): (id: string) => CostedJob[] {
    const parents = new Map(this.core.db.all<{ id: string; parent_id: string }>('SELECT id, parent_id FROM tasks WHERE parent_id IS NOT NULL').map((t) => [t.id, t.parent_id]))
    const costed = new Map(
      this.core.db.all<CostedJob>('SELECT task_id AS id, service_date, cost, currency FROM completions WHERE cost IS NOT NULL').map((r) => [r.id, r])
    )
    return (id) => {
      const jobs: CostedJob[] = []
      for (let up = parents.get(id); up !== undefined; up = parents.get(up)) {
        const job = costed.get(up)
        if (job) jobs.push(job)
      }
      return jobs
    }
  }

  /**
   * One page of matching services, with the totals of all of them. In the
   * hierarchy they follow their jobs, siblings are sorted together, and each page
   * adds the jobs its rows need. A job is where its own service puts it. One that
   * has none, because it is open or canceled, is where its first step puts it.
   */
  history(criteria: HistoryCriteria = {}, options: Page & { sort?: HistorySort; view?: 'hierarchy' | 'flat' } = {}): HistoryPage {
    const { page, pageSize, skip } = this.#page(options)
    const sort = options.sort ?? 'service'
    const { all, parents, matching, excerpts } = this.#services(criteria, sort)
    const found = (id: string) => foundIn(excerpts.get(id) ?? [])
    const result = { total: matching.length, ...this.totals(matching.map((r) => r.id)), page, pageSize }
    if (options.view !== 'hierarchy') return { ...result, items: matching.slice(skip, skip + pageSize).map((r) => ({ ...this.historyItem(r.id), ...found(r.id) })) }

    const branch = (id: string, matches: boolean) => ({ id, parentId: parents.get(id) ?? null, matches, place: all.get(id)?.place })
    const items = hierarchyPage(
      matching.map((r) => branch(r.id, true)), (id) => branch(id, false), byPlace(sort), skip, pageSize,
      (job, first) => void (job.place ??= first?.place)
    )
    return {
      ...result,
      items: items.map(({ id, matches }) => {
        const task = this.tasks.get(id)
        return { task, targetName: this.targetName(task.target), matches, ...(matches ? found(id) : {}) }
      })
    }
  }

  // Documents

  /**
   * What there is to read about a unit or place: the manuals of its model, the
   * documents about the unit itself (D128), and those of the work on it, open or
   * closed (D89). They come in that order, so that a manual is never below the
   * papers of twenty services. Open work is before the latest service. What
   * belongs to the parts of a unit is last.
   */
  relatedDocuments(target: TaskTarget, includeSubcomponents = true): RelatedDocument[] {
    if (target.kind !== 'vessel' && target.id === undefined) throw invalid('targetId', 'Say which one')
    // Refuses a target that doesn't exist.
    this.targetName(target)
    const inScope = this.#inScope({ target, includeSubcomponents })
    // Kept in the order they are first met.
    const found = new Map<string, RelatedDocument>()
    const use = (documentId: string) => {
      const entry = found.get(documentId) ?? { document: this.catalog.documents.get(documentId), manualFor: [], componentIds: [], tasks: [] }
      found.set(documentId, entry)
      return entry
    }
    const units = target.kind !== 'component' ? [] : includeSubcomponents ? this.catalog.descendants(target.id) : [target.id]
    const manuals = this.core.db.all<{ document_id: string; model_id: string; component_id: string }>(
      `SELECT l.document_id, l.model_id, c.id AS component_id FROM document_links l JOIN components c ON c.model_id = l.model_id
       JOIN documents d ON d.id = l.document_id
       WHERE c.id IN (SELECT value FROM json_each(?)) ORDER BY d.title COLLATE NOCASE, d.id, c.display_name, c.id`,
      JSON.stringify(units)
    )
    const direct = this.core.db.all<{ document_id: string; component_id: string }>(
      `SELECT l.document_id, l.component_id FROM document_links l JOIN components c ON c.id = l.component_id
       JOIN documents d ON d.id = l.document_id
       WHERE l.component_id IN (SELECT value FROM json_each(?)) ORDER BY d.title COLLATE NOCASE, d.id, c.display_name, c.id`,
      JSON.stringify(units)
    )
    const listed = (rows: typeof manuals, about: typeof direct) => {
      for (const { document_id, model_id, component_id } of rows) {
        const { manualFor } = use(document_id)
        const model = manualFor.find((m) => m.modelId === model_id)
        if (model) model.componentIds.push(component_id)
        else manualFor.push({ modelId: model_id, componentIds: [component_id] })
      }
      for (const { document_id, component_id } of about) use(document_id).componentIds.push(component_id)
    }
    const own = (r: { component_id: string }) => target.kind === 'component' && r.component_id === target.id
    listed(manuals.filter(own), direct.filter(own))
    const work = this.core.db.all<Record<string, string | null> & { document_id: string; id: string; title: string; state: TaskState }>(
      `SELECT l.document_id, t.id, t.title, t.state, ${TARGET_COLUMNS}, c.service_date, c.date_quality
       FROM document_links l JOIN tasks t ON t.id = l.task_id JOIN documents d ON d.id = l.document_id
       LEFT JOIN completions c ON c.task_id = t.id ${TARGET_JOINS}
       ORDER BY CASE t.state WHEN 'pending' THEN 0 WHEN 'returned' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END,
         c.service_date IS NULL, c.service_date DESC, t.created_at DESC, t.id, d.title COLLATE NOCASE, d.id`
    )
    for (const r of work) {
      const about = (r.kind === 'vessel' ? { kind: 'vessel' } : { kind: r.kind, id: r.target_id }) as TaskTarget
      if (!inScope(about)) continue
      use(r.document_id).tasks.push({
        taskId: r.id,
        title: r.title,
        state: r.state,
        serviceDate: r.service_date ?? null,
        dateQuality: (r.date_quality as Quality | null) ?? null,
        target: about,
        targetName: r.target_name!
      })
    }
    listed(manuals.filter((r) => !own(r)), direct.filter((r) => !own(r)))
    return [...found.values()]
  }

  // Summaries

  /** Maintenance indicators for equipment rows, for each unit on its own. Covers every unit when none is named. */
  componentSummaries(componentIds?: string[]): MaintenanceSummary[] {
    const ids = componentIds ?? this.core.db.all<{ id: string }>('SELECT id FROM components ORDER BY id').map((c) => c.id)
    return this.schedules.reading(() => this.#componentSummaries(ids))
  }

  #componentSummaries(componentIds: string[]): MaintenanceSummary[] {
    const summary = new Map(
      componentIds.map((id) => [id, { componentId: id, overdue: 0, due: 0, critical: 0, unassessed: 0, uncertain: 0 }])
    )
    for (const { task, evaluation } of this.#work({}, 'priority')) {
      const entry = task.target.kind === 'component' ? summary.get(task.target.id) : undefined
      if (!entry) continue
      if (evaluation.status === 'overdue') entry.overdue++
      if (evaluation.status === 'due') entry.due++
      if (task.severity === 'critical') entry.critical++
      if (task.severity === null) entry.unassessed++
    }
    // All of the counts cover schedules that are due without a task, not only the first two (D121).
    for (const item of this.#upcoming()) {
      const { target, forecast, severity } = item
      const entry = target.kind === 'component' ? summary.get(target.id) : undefined
      if (!entry) continue
      if (forecast.status === 'uncertain' || forecast.status === 'undated') entry.uncertain++
      else if (forecast.status !== 'upcoming') entry[forecast.status]++
      if (!isDue(item)) continue
      if (severity === 'critical') entry.critical++
      if (severity === null) entry.unassessed++
    }
    return [...summary.values()]
  }

  dashboard(limit = 5) {
    return this.schedules.reading(() => this.#dashboard(limit))
  }

  #dashboard(limit: number) {
    const now = this.schedules.now()
    const work = this.#work({}, 'priority', now)
    const section = (items: TaskItem[]) => ({ total: items.length, items: items.slice(0, limit) })
    const forecasts = this.#upcoming({}, now)
    const future = forecasts.filter((i) => i.forecast.status === 'upcoming')
    const forecastList = (items: UpcomingItem[]) => ({ total: items.length, items: items.slice(0, limit) })
    const withoutTask = forecasts.filter(isDue)
    const recent = this.historyIds()
    const meters: Meter[] = this.meters.list()
    return {
      evaluatedAt: now.instant,
      vesselDate: now.date,
      outstanding: work.length,
      overdue: section(work.filter((i) => i.evaluation.status === 'overdue')),
      due: section(work.filter((i) => i.evaluation.status === 'due')),
      critical: section(work.filter((i) => i.task.severity === 'critical')),
      /** Beside the critical ones, so that none of those can't pass for a boat without a serious problem (D90, D121). */
      unassessed: countSeverities(work).unassessed,
      upcoming: forecastList(future),
      /** Due by forecast, but not on the work list. Usually generation is off. */
      dueWithoutTask: { ...forecastList(withoutTask), ...pressing(withoutTask) },
      uncertain: forecastList(forecasts.filter((i) => ['uncertain', 'undated'].includes(i.forecast.status))),
      conflicts: this.core.db.all<{ id: string }>('SELECT id FROM definitions WHERE conflict IS NOT NULL ORDER BY id').map((d) => d.id),
      recent: { total: recent.length, items: recent.slice(0, limit).map((id) => this.historyItem(id)) },
      meters,
      empty: ['tasks', 'definitions', 'meters', 'components', 'models'].every(
        (table) => !this.core.db.get(`SELECT 1 AS found FROM ${table} LIMIT 1`)
      )
    }
  }
}

/**
 * Each job right before its steps, with siblings in the order of `compare`. A step
 * whose job is not among them stands by itself. `settle` gets each job with the
 * first of its steps before the job is compared with its siblings.
 */
function arrange<B extends Omit<Branch, 'matches'>>(branches: B[], compare: (a: B, b: B) => number, settle?: (job: B, first: B | undefined) => void): B[] {
  const ids = new Set(branches.map((b) => b.id))
  const steps = new Map<string | null, B[]>()
  for (const b of branches) {
    const job = b.parentId !== null && ids.has(b.parentId) ? b.parentId : null
    const siblings = steps.get(job)
    if (siblings) siblings.push(b)
    else steps.set(job, [b])
  }
  const under = (job: string | null): B[] => {
    const own = (steps.get(job) ?? []).map((b) => ({ b, below: under(b.id) }))
    if (settle) for (const { b, below } of own) settle(b, below[0])
    return own.sort((x, y) => compare(x.b, y.b)).flatMap(({ b, below }) => [b, ...below])
  }
  return under(null)
}

/** One page of matches in the hierarchy, with every job above them. `find` gives a job that does not match itself (D63). */
function hierarchyPage<B extends Branch>(
  matching: B[], find: (id: string) => B, compare: (a: B, b: B) => number, skip: number, pageSize: number, settle?: (job: B, first: B | undefined) => void
): B[] {
  const nodes = new Map(matching.map((b) => [b.id, b]))
  for (const { parentId } of matching) {
    for (let id = parentId; id !== null && !nodes.has(id); id = nodes.get(id)!.parentId) nodes.set(id, find(id))
  }
  const ordered = arrange([...nodes.values()], compare, settle)
  const shown = new Set(ordered.filter((b) => b.matches).slice(skip, skip + pageSize).map((b) => b.id))
  const needed = new Set(shown)
  for (const id of shown) {
    for (let up = nodes.get(id)!.parentId; up !== null; up = nodes.get(up)!.parentId) needed.add(up)
  }
  // A matching job from another page is context here, so it isn't counted twice.
  return ordered.filter((b) => needed.has(b.id)).map((b) => ({ ...b, matches: shown.has(b.id) }))
}

/** The latest first, and undated services last unless they are ordered by entry (D42). Zero when they tie. */
const comparePlaces = (sort: HistorySort) => (a: ServicePlace, b: ServicePlace): number => {
  const [x, y] = sort === 'recorded' ? [a.recordedAt, b.recordedAt] : [a.serviceDate ?? '', b.serviceDate ?? '']
  return x === y ? 0 : x > y ? -1 : 1
}
/** Ties go by entry, the latest first, and then by ID. */
const byPlace = (sort: HistorySort) => (a: { id: string; place?: ServicePlace }, b: { id: string; place?: ServicePlace }) =>
  comparePlaces(sort)(a.place!, b.place!) || comparePlaces('recorded')(a.place!, b.place!) || (a.id < b.id ? -1 : 1)

const countSeverities = (items: TaskItem[]) => ({
  critical: items.filter((i) => i.task.severity === 'critical').length,
  unassessed: items.filter((i) => i.task.severity === null).length
})

const isOneOff = (task: TaskInstance) => task.definitionId === null

function compareWork(sort: WorkSort) {
  const priority = (i: TaskItem) => -PRIORITIES.indexOf(i.task.priority)
  const due = (i: TaskItem) => STATUS_ORDER.indexOf(i.evaluation.status)
  const severity = (i: TaskItem) => (i.task.severity === null ? 1 : -SEVERITIES.indexOf(i.task.severity))
  const keys = {
    priority: [priority, due],
    due: [due, priority],
    severity: [severity, priority, due]
  }[sort]
  return (a: TaskItem, b: TaskItem) => {
    for (const key of keys) {
      const difference = key(a) - key(b)
      if (difference) return difference
    }
    return a.task.id < b.task.id ? -1 : 1
  }
}

/** Dated work by date, then usage by quantity. Hours are never compared with dates. */
function compareUpcoming(a: UpcomingItem, b: UpcomingItem): number {
  const key = ({ forecast: f, procedure, targetName }: UpcomingItem) =>
    [
      STATUS_ORDER.indexOf(f.status),
      f.due.date ?? '9999',
      procedure.usage ? `${procedure.usage.quantity.kind}${procedure.usage.quantity.unit}` : '',
      f.remainingUsage ?? Infinity,
      targetName,
      f.definitionId
    ] as const
  const [x, y] = [key(a), key(b)]
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1
  return 0
}
