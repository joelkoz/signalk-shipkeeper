// What the IDs in a record stand for, for an agent that reads it (D120). It goes
// beside the record and is no part of it, so it is never stored and a write
// ignores it. A webapp or a script has the other records at hand and needs none.
import { compact } from './briefs.js'
import type { ResourceType } from './core.js'
import type { Services } from './services.js'

type Row = Record<string, unknown>

/** The records that get a field `names` over MCP. */
const NAMED = new Set<ResourceType>(['shipkeeperComponents', 'shipkeeperDefinitions', 'shipkeeperIncidents', 'shipkeeperTasks'])
export const isNamed = (type: ResourceType) => NAMED.has(type)

/** Which collection the ID in a field is from, however deep in the record the field is. */
const FIELDS: Record<string, ResourceType> = {
  modelId: 'shipkeeperModels',
  parentComponentId: 'shipkeeperComponents',
  replacesId: 'shipkeeperComponents',
  locationId: 'shipkeeperLocations',
  systemIds: 'shipkeeperSystems',
  templateId: 'shipkeeperTemplates',
  definitionId: 'shipkeeperDefinitions',
  meterId: 'shipkeeperMeters',
  readingMeterId: 'shipkeeperMeters',
  assigneeId: 'shipkeeperParties',
  performerId: 'shipkeeperParties',
  parentTaskId: 'shipkeeperTasks',
  followUpOfTaskId: 'shipkeeperTasks',
  taskId: 'shipkeeperTasks',
  taskIds: 'shipkeeperTasks',
  serviceTaskId: 'shipkeeperTasks',
  calendarServiceId: 'shipkeeperTasks',
  usageServiceId: 'shipkeeperTasks',
  documentIds: 'shipkeeperDocuments',
  evidenceIds: 'shipkeeperDocuments'
}
/** What a task or an incident is about is given by its kind. */
const TARGETS: Record<string, ResourceType> = { component: 'shipkeeperComponents', system: 'shipkeeperSystems', location: 'shipkeeperLocations' }

/** Every ID in the record that has a name, with its collection. */
function* referencesIn(value: unknown): Generator<[ResourceType, string]> {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) yield* referencesIn(item)
    return
  }
  const { kind, id } = value as { kind?: unknown; id?: unknown }
  if (typeof kind === 'string' && typeof id === 'string' && Object.hasOwn(TARGETS, kind)) yield [TARGETS[kind]!, id]
  for (const [field, held] of Object.entries(value)) {
    const type = Object.hasOwn(FIELDS, field) ? FIELDS[field]! : null
    if (!type) yield* referencesIn(held)
    else for (const one of Array.isArray(held) ? held : [held]) if (typeof one === 'string') yield [type, one]
  }
}

/** What each kind of record is called, with its state where that matters. */
const NAMES: { [T in ResourceType]?: (services: Services, id: string) => Row } = {
  shipkeeperComponents({ catalog }, id) {
    const { displayName, parentComponentId, status, removedOn } = catalog.components.get(id)
    return { component: displayName, partOf: parentComponentId && catalog.components.get(parentComponentId).displayName, status: status === 'retired' ? status : null, removedOn }
  },
  shipkeeperSystems: ({ catalog }, id) => ({ system: catalog.systems.get(id).name }),
  shipkeeperLocations: ({ catalog }, id) => ({ location: catalog.locations.get(id).name }),
  shipkeeperModels({ catalog }, id) {
    const { manufacturer, modelNumber, variant } = catalog.models.get(id)
    return { model: [manufacturer, modelNumber, variant].filter(Boolean).join(' ') }
  },
  shipkeeperTemplates: ({ lifecycle }, id) => ({ recommendation: lifecycle.template(id).procedure.title }),
  shipkeeperMeters: ({ meters }, id) => ({ meter: meters.get(id).displayName }),
  shipkeeperParties: ({ catalog }, id) => ({ party: catalog.parties.get(id).displayName }),
  shipkeeperDocuments({ catalog }, id) {
    const { title, type, available } = catalog.documents.get(id)
    return { document: title, type, fileMissing: available === false }
  },
  shipkeeperDefinitions({ schedules }, id) {
    // Not the whole schedule, which would work out from past service when it is due.
    const row = schedules.row(id)
    return { schedule: schedules.procedure(row).title, status: row.status === 'active' ? null : row.status }
  },
  shipkeeperTasks({ queries }, id) {
    const { task, targetName, evaluation } = queries.workItem(id)
    const open = !task.completion && !task.cancellation
    return { task: task.title, target: targetName, state: task.state, ...(open ? { dueStatus: evaluation.status, dueDate: task.due?.date } : { serviceDate: task.completion?.serviceDate }) }
  }
}

/** The names by ID, or undefined for a record that refers to nothing. What is gone since has none. */
export function namesIn(services: Services, record: object): Record<string, Row> | undefined {
  const names: Record<string, Row> = {}
  for (const [type, id] of referencesIn(record)) {
    if (!(id in names) && services.core.exists(type, id)) names[id] = compact(NAMES[type]!(services, id))
  }
  return Object.keys(names).length ? names : undefined
}
