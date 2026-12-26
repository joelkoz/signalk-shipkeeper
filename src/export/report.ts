// Resolves an export request to one set of services and documents. Every format
// renders this same report (D74 to D78).
import { createHash } from 'node:crypto'
import type { Quantity } from '../domain/types.js'
import type { HistoryCriteria, Service, SharedJobs } from '../service/queries.js'
import { ServiceError, invalid } from '../service/errors.js'
import type { Services } from '../service/services.js'

export const EXCLUSIONS = ['costs', 'notes', 'assignees', 'performers'] as const
export type Exclusion = (typeof EXCLUSIONS)[number]
export interface ExportRequest {
  format: 'csv' | 'pdf'
  scope: 'all' | 'filtered' | 'selected'
  filters?: HistoryCriteria
  taskIds?: string[]
  archive?: boolean
  documentIds?: string[]
  /** From a preview, so the file covers exactly what was counted. */
  servicesVersion?: string
  exclude?: Exclusion[]
}
export interface ReportDocument {
  documentId: string
  title: string
  type: string
  /** Who it is from or with (D98). Absent when the names of people are excluded. */
  party?: string | null
  sourceKind: 'upload' | 'external' | 'memo'
  locator: string | null
  originalFilename: string | null
  byteLength: number | null
  /** False for an upload whose file is gone. External references are never opened. */
  available: boolean
  serviceIds: string[]
}
export interface ReportRow {
  taskId: string
  title: string
  description: string | null
  target: string
  targetKind: string
  serviceDate: string | null
  dateQuality: string
  recordedAt: string
  category: string | null
  meter: string | null
  physicalReading: number | null
  cumulativeReading: number | null
  readingUnit: string | null
  readingQuality: string | null
  /** The other meter that the task asked to have read (D86). Its total is null while the reading is under review, or once discarded. */
  secondMeter: string | null
  secondPhysicalReading: number | null
  secondCumulativeReading: number | null
  secondReadingUnit: string | null
  assignee?: string | null
  performer?: string | null
  cost?: string | null
  currency?: string | null
  /** It is a step of a job that cost something, and whether every such job is in the export too (D121). */
  costedJob?: 'included' | 'notIncluded' | null
  notes?: string | null
  serviceNotes?: string | null
  documents: ReportDocument[]
}
export interface Report {
  /** Identifies the services covered, and their details. */
  servicesVersion: string
  rows: ReportRow[]
  documents: ReportDocument[]
  /** Absent when costs are excluded. */
  costs?: { totals: Record<string, string>; missing: number; sharedJobs: Omit<SharedJobs, 'items'> }
  has(field: Exclusion): boolean
}
/** Who sent a bill often tells who did the work, or was to do it, so it is left out with either of them (D77, D98). */
export const namesParties = ({ has }: Pick<Report, 'has'>) => has('assignees') && has('performers')

/** Units people read a logbook in. Stored values stay in storage units. */
const PRINTED: Record<string, { unit: string; factor: number }> = {
  runtime: { unit: 'h', factor: 1 / 3600 },
  distance: { unit: 'nmi', factor: 1 / 1852 },
  volume: { unit: 'L', factor: 1000 },
  cycles: { unit: 'cycles', factor: 1 }
}
const unitOf = (quantity: Quantity) => PRINTED[quantity.kind]?.unit ?? quantity.unit
function printed(value: number | null, quantity: Quantity): number | null {
  return value === null ? null : Number((value * (PRINTED[quantity.kind]?.factor ?? 1)).toFixed(2))
}

/** The distinct services an export covers, before any document is considered (D78). */
function resolveScope(services: Services, request: ExportRequest): string[] {
  const { scope, filters, taskIds } = request
  if (filters !== undefined && scope !== 'filtered') throw invalid('filters', 'Filters only apply to filtered results')
  if (taskIds !== undefined && scope !== 'selected') throw invalid('taskIds', 'A selection only applies to selected records')
  if (scope === 'all') return services.queries.historyIds()
  if (scope === 'filtered') {
    if (!filters) throw invalid('filters', 'Send the filters to export')
    return services.queries.historyIds(filters)
  }
  if (!taskIds?.length) throw invalid('taskIds', 'Select at least one service')
  const wanted = new Set(taskIds)
  const ids = services.queries.historyIds().filter((id) => wanted.has(id))
  if (ids.length !== wanted.size) {
    throw new ServiceError(409, 'selectionOutdated', 'Some selected services are no longer in the history. Review the selection.', undefined, {
      missing: [...wanted].filter((id) => !ids.includes(id))
    })
  }
  return ids
}

export function buildReport(services: Services, request: ExportRequest): Report {
  const excluded = new Set(request.exclude ?? [])
  const has = (field: Exclusion) => !excluded.has(field)
  const items = resolveScope(services, request).map((id) => services.queries.historyItem(id))
  const costedJobs = services.queries.costedJobs()
  const servicesVersion = versionOf(items, costedJobs)
  if (request.servicesVersion !== undefined && request.servicesVersion !== servicesVersion) {
    throw new ServiceError(409, 'servicesOutdated', 'The services to export changed since they were counted. Check the new count, then download again.')
  }

  const party = (id: string | null) => (id === null ? null : services.catalog.parties.get(id).displayName)
  const eligible = new Map<string, ReportDocument>()
  for (const { task } of items) {
    for (const id of task.documentIds) {
      let document = eligible.get(id)
      if (!document) eligible.set(id, (document = describe(services, id, namesParties({ has }) ? party : null)))
      document.serviceIds.push(task.id)
    }
  }
  if (request.documentIds) {
    const unknown = request.documentIds.filter((id) => !eligible.has(id))
    if (unknown.length) {
      throw new ServiceError(409, 'documentsOutdated', 'Some chosen documents no longer belong to these services', undefined, { unknown })
    }
    const chosen = new Set(request.documentIds)
    for (const id of eligible.keys()) if (!chosen.has(id)) eligible.delete(id)
  }

  const included = new Set(items.map(({ task }) => task.id))
  const costedJob = (id: string) => {
    const jobs = costedJobs(id).filter(({ cost }) => Number(cost) > 0)
    return jobs.length === 0 ? null : jobs.every((job) => included.has(job.id)) ? 'included' : 'notIncluded'
  }
  const rows = items.map(({ task, targetName }: Service): ReportRow => {
    const { completion: c } = task
    const meter = c.reading && services.meters.get(c.reading.meterId)
    const second = c.secondReading && services.meters.get(c.secondReading.meterId)
    return {
      taskId: task.id,
      title: task.title,
      description: task.description,
      target: targetName,
      targetKind: task.target.kind,
      serviceDate: c.serviceDate,
      dateQuality: c.dateQuality,
      recordedAt: c.recordedAt,
      category: task.category,
      meter: meter?.displayName ?? null,
      physicalReading: meter ? printed(c.reading!.physicalReading, meter.quantity) : null,
      cumulativeReading: meter ? printed(c.reading!.cumulativeReading, meter.quantity) : null,
      readingUnit: meter ? unitOf(meter.quantity) : null,
      readingQuality: c.reading?.quality ?? null,
      secondMeter: second?.displayName ?? null,
      secondPhysicalReading: second ? printed(c.secondReading!.physicalReading, second.quantity) : null,
      secondCumulativeReading: second ? printed(c.secondReading!.cumulativeReading, second.quantity) : null,
      secondReadingUnit: second ? unitOf(second.quantity) : null,
      ...(has('assignees') ? { assignee: party(task.assigneeId) } : {}),
      ...(has('performers') ? { performer: party(c.performerId) } : {}),
      ...(has('costs') ? { cost: c.cost, currency: c.currency, costedJob: costedJob(task.id) } : {}),
      ...(has('notes') ? { notes: task.notes, serviceNotes: c.notes } : {}),
      documents: task.documentIds.flatMap((id) => eligible.get(id) ?? [])
    }
  })
  return {
    servicesVersion,
    rows,
    documents: [...eligible.values()],
    ...(has('costs') ? { costs: costsOf(services, items) } : {}),
    has
  }
}

/** Changes when a service joins, leaves or is corrected, or when the cost of a job above one does, whatever order they are in. */
function versionOf(items: Service[], costedJobs: ReturnType<Services['queries']['costedJobs']>) {
  const jobs = new Set(items.flatMap(({ task }) => costedJobs(task.id).map((job) => `${job.id}:${job.cost}:${job.currency}`)))
  return createHash('sha256').update([...items.map(({ task }) => `${task.id}:${task.revision}`), ...jobs].sort().join()).digest('hex')
}

/** Without the names of the shared jobs, because the owner did not choose to export those (D121). */
function costsOf({ queries }: Services, items: Service[]): Report['costs'] {
  const { costs, missingCosts, sharedJobs: { items: _named, ...sharedJobs } } = queries.totals(items.map(({ task }) => task.id))
  return { totals: costs, missing: missingCosts, sharedJobs }
}

function describe(services: Services, id: string, party: ((id: string | null) => string | null) | null): ReportDocument {
  const d = services.catalog.documents.get(id)
  return {
    documentId: id,
    title: d.title,
    type: d.type,
    ...(party ? { party: party(d.partyId) } : {}),
    sourceKind: d.sourceKind,
    locator: d.locator,
    originalFilename: d.originalFilename,
    byteLength: d.byteLength,
    available: d.available === true,
    serviceIds: []
  }
}
