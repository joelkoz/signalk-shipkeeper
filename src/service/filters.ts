// What the ordinary record lists can be narrowed by, for REST, Signal K and MCP
// alike (D102). Schedules, tasks and recommendations filter by ID themselves.
import type { Document, Incident, Location, Meter, Party, ComponentModel, ScheduleTemplate, System, TaskDefinition, TaskInstance } from '../domain/types.js'
import type { ResourceType } from './core.js'
import { fold, matcher } from './search.js'
import type { Services } from './services.js'

type Query = Record<string, string | undefined>
type Keep<T> = (record: T) => boolean

/** What a row of a document shows, and a search looks at. */
export const documentFields = (d: Document) => [d.title, d.type, d.originalFilename, d.documentRevision, d.locator]

const FILTERS: { [T in ResourceType]?: (query: Query, services: Services) => Keep<never> } = {
  shipkeeperSystems: named,
  shipkeeperLocations: named,
  shipkeeperParties: ({ search }) => {
    const matches = matcher(search)
    return (p: Party) => matches(p.displayName)
  },
  shipkeeperModels: ({ search }) => {
    const matches = matcher(search)
    return (m: ComponentModel) => matches(m.manufacturer, m.modelNumber, m.variant)
  },
  shipkeeperDocuments: ({ search, type, partyId, componentId }, { queries }) => {
    const matches = matcher(search)
    const about = componentId === undefined ? null : new Set(queries.relatedDocuments({ kind: 'component', id: componentId }).map((r) => r.document.id))
    const kind = type && fold(type.trim())
    return (d: Document) =>
      matches(...documentFields(d)) &&
      (!kind || fold(d.type.trim()) === kind) &&
      (partyId === undefined || d.partyId === (partyId === 'none' ? null : partyId)) &&
      (!about || about.has(d.id))
  },
  shipkeeperMeters: ({ search, componentId }) => {
    const matches = matcher(search)
    return (m: Meter) => matches(m.displayName) && (componentId === undefined || m.componentId === componentId)
  },
  // These look only where a short row shows it. A match in the instructions would need an excerpt, as searchEverything gives.
  shipkeeperTemplates: ({ search }, { catalog }) => {
    const matches = matcher(search)
    return ({ procedure, modelId }: ScheduleTemplate) => {
      const { manufacturer, modelNumber, variant } = catalog.models.get(modelId)
      return matches(procedure.title, manufacturer, modelNumber, variant)
    }
  },
  shipkeeperDefinitions: ({ search, severity }, { queries }) => {
    const matches = matcher(search)
    return (s: TaskDefinition) =>
      matches(s.procedure.title, queries.targetName(s.target)) && (severity === undefined || s.severity === (severity === 'none' ? null : severity))
  },
  shipkeeperIncidents: ({ status, componentId, assemblyId, systemId, locationId, taskId, search }, { memos, queries }) => {
    const matches = matcher(search)
    const unit = assemblyId ?? componentId
    const about = queries.scoped({ target: unit === undefined ? undefined : { kind: 'component', id: unit }, includeSubcomponents: assemblyId !== undefined, systemId, locationId })
    return (i: Incident) =>
      (status === undefined || i.status === status) &&
      (taskId === undefined || i.taskIds.includes(taskId)) &&
      about(i.targets) &&
      (!search || matches(i.title, i.summary, i.cause, ...i.targets.map((t) => queries.targetName(t)), ...i.notes.flatMap((n) => [n.title, memos.read(n.memoId).content])))
  },
  shipkeeperTasks: ({ componentId }) => ({ target }: TaskInstance) => componentId === undefined || (target.kind === 'component' && target.id === componentId)
}
function named({ search }: Query): Keep<System | Location> {
  const matches = matcher(search)
  return ({ name }) => matches(name)
}

/** The records that fit the query, in the order of `all`. The callers have checked it against the contract. */
export function narrow(type: ResourceType, all: () => Array<{ id: string }>, query: Record<string, unknown>, services: Services): Array<{ id: string }> {
  const given = query as Query
  if (!Object.keys(given).length) return all()
  if (type === 'shipkeeperComponents') {
    const { status, search, systemId, locationId } = given
    return services.catalog.units({ search, systemId, locationId }).filter((unit) => status === undefined || unit.status === status)
  }
  return all().filter((FILTERS[type]?.(given, services) ?? (() => true)) as Keep<{ id: string }>)
}
