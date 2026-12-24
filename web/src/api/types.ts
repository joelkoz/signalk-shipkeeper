// Short names for the shapes in the generated contract.
import type { components, operations } from './contract'
import type { ROUTES } from './routes'

type Schemas = components['schemas']
export type Task = Schemas['TaskInstance']
export type TaskTarget = Schemas['TaskTarget']
export type TaskDeadline = Schemas['TaskDeadline']
export type Schedule = Schemas['TaskDefinition']
export type ScheduleConflict = Schemas['ScheduleConflict']
export type Recommendation = Schemas['ScheduleTemplate']
export type Procedure = Schemas['Procedure']
export type DuePoints = Schemas['DuePoints']
export type DueEvaluation = Schemas['DueEvaluation']
export type Forecast = Schemas['Forecast']
export type TaskItem = Schemas['TaskItem']
export type UpcomingItem = Schemas['UpcomingItem']
export type HistoryItem = Schemas['HistoryItem']
export type Excerpt = Schemas['Excerpt']
export type Completion = Schemas['CompletionDetails']
export type CompletionInput = Schemas['CompletionInput']
export type Dashboard = Schemas['Dashboard']
export type Meter = Schemas['Meter']
export type Quantity = Schemas['Quantity']
export type Component = Schemas['ComponentInstance']
export type Model = Schemas['ComponentModel']
export type System = Schemas['System']
export type Location = Schemas['Location']
export type Party = Schemas['Party']
export type Document = Schemas['Document']
export type Incident = Schemas['Incident']
export type IncidentNote = Incident['notes'][number]
export type MemoRevision = Schemas['MemoRevision']
export type RelatedDocument = Schemas['RelatedDocument']
export type GenerationStatus = Schemas['GenerationStatus']
export type GenerationRun = Schemas['GenerationRun']
export type RunDetail = Schemas['RunDetail']
export type ExportRequest = Schemas['ExportRequest']
export type ExportPreview = Schemas['ExportPreview']
export type ErrorBody = Schemas['Error']

export type Quality = DuePoints['dateQuality']
export type WorkStatus = DueEvaluation['status']
export type Severity = NonNullable<Task['severity']>
export type Priority = Task['priority']
export type Category = NonNullable<Task['category']>

// Operations

export type OperationId = keyof typeof ROUTES & keyof operations
export type WriteId = { [K in OperationId]: (typeof ROUTES)[K]['access'] extends 'write' ? K : never }[OperationId]
export type ReadId = Exclude<OperationId, WriteId>

type Json<T> = T extends { content: { 'application/json': infer B } } ? B : never
/** An absent group of parameters must not turn the whole type into `never`. */
type Given<T> = [NonNullable<T>] extends [never] ? unknown : NonNullable<T>
type Path<K extends OperationId> = Given<operations[K]['parameters']['path']>
type Query<K extends OperationId> = Given<operations[K]['parameters']['query']>
type Body<K extends OperationId> = operations[K] extends { requestBody: infer B } ? Omit<Json<B>, 'requestId'> : unknown
/** Path, query and body values together, without the request ID that the client adds. */
export type Args<K extends OperationId> = Path<K> & Query<K> & Body<K>
export type Result<K extends OperationId> = Json<operations[K]['responses'][200]>

// Records in the Signal K resources API

export interface Records {
  shipkeeperSystems: System
  shipkeeperLocations: Location
  shipkeeperParties: Party
  shipkeeperModels: Model
  shipkeeperComponents: Component
  shipkeeperTemplates: Recommendation
  shipkeeperDocuments: Document
  shipkeeperMeters: Meter
  shipkeeperDefinitions: Schedule
  shipkeeperTasks: Task
  shipkeeperIncidents: Incident
}
export type Collection = keyof Records
export interface ListQuery {
  shipkeeperTemplates: { modelId?: string }
  shipkeeperDefinitions: { componentId?: string; status?: Schedule['status'] }
  shipkeeperIncidents: { status?: Incident['status']; componentId?: string; assemblyId?: string; systemId?: string; locationId?: string; taskId?: string; search?: string }
  shipkeeperTasks: { state?: Task['state']; definitionId?: string; parentTaskId?: string }
}
export type QueryFor<C extends Collection> = C extends keyof ListQuery ? ListQuery[C] : Record<string, never>
/** The editable part of a record. `revision` 0 creates it, and fields left out keep their values. */
export type RecordInput<C extends Collection> = Partial<Records[C]> & { revision: number }
