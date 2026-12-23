// What the ordinary record lists can be narrowed by, for REST, Signal K and MCP
// alike (D102). Schedules, tasks and recommendations filter by ID themselves.
import type { Document, Location, Meter, Party, ComponentModel, ScheduleTemplate, System, TaskDefinition, TaskInstance } from '../domain/types.js'
import type { ResourceType } from './core.js'
import { fold, matcher } from './search.js'
import type { Services } from './services.js'

type Query = Record<string, string | undefined>
type Keep<T> = (record: T) => boolean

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
      matches(d.title, d.type, d.originalFilename, d.documentRevision, d.locator) &&
      (!kind || fold(d.type.trim()) === kind) &&
      (partyId === undefined || d.partyId === (partyId === 'none' ? null : partyId)) &&
      (!about || about.has(d.id))
  },
  shipkeeperMeters: ({ search, componentId }) => {
    const matches = matcher(search)
    return (m: Meter) => matches(m.displayName) && (componentId === undefined || m.componentId === componentId)
  },
  shipkeeperTemplates: ({ search }) => {
    const matches = matcher(search)
    return ({ procedure }: ScheduleTemplate) => matches(procedure.title, procedure.description)
  },
  shipkeeperDefinitions: ({ search }, { queries }) => {
    const matches = matcher(search)
    return ({ procedure, target }: TaskDefinition) => matches(procedure.title, procedure.description, queries.targetName(target))
  },
  shipkeeperTasks: ({ componentId }) => ({ target }: TaskInstance) => componentId === undefined || (target.kind === 'component' && target.id === componentId)
}
function named({ search }: Query): Keep<System | Location> {
  const matches = matcher(search)
  return ({ name }) => matches(name)
}

/** The records that fit the query, in the order given. */
export function narrow<T>(type: ResourceType, records: T[], query: Record<string, unknown>, services: Services): T[] {
  const given = Object.fromEntries(Object.entries(query).filter(([, value]) => typeof value === 'string' && value !== '')) as Query
  if (!Object.keys(given).length) return records
  return records.filter((FILTERS[type]?.(given, services) ?? (() => true)) as Keep<T>)
}
