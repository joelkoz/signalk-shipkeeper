// Public record shapes. Field meanings and constraints are in
// docs/data-dictionary.md. Derived fields are computed on read.

export const QUALITIES = ['actual', 'estimated', 'unknown'] as const
export const CATEGORIES = ['maintenance', 'repair', 'inspection', 'upgrade', 'administrative'] as const
export const SEVERITIES = ['cosmetic', 'minor', 'major', 'critical'] as const
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const

export type Quality = (typeof QUALITIES)[number]
export type Category = (typeof CATEGORIES)[number]
export type Severity = (typeof SEVERITIES)[number]
export type Priority = (typeof PRIORITIES)[number]

/** YYYY-MM-DD in the server's calendar. */
export type LocalDate = string
/** UTC ISO 8601 timestamp. */
export type Instant = string

export type QuantityKind = 'runtime' | 'distance' | 'cycles' | 'volume' | 'custom'
export interface Quantity {
  kind: QuantityKind
  unit: string
  name: string | null
}

export type TaskTarget =
  | { kind: 'component' | 'system' | 'location'; id: string }
  | { kind: 'vessel' }

export type CalendarUnit = 'day' | 'week' | 'month' | 'year'
export type CalendarRule =
  | { kind: 'elapsed'; interval: number; unit: CalendarUnit }
  | { kind: 'fixedMonthly' | 'fixedAnnual'; firstDate: LocalDate }

export interface UsageInterval {
  quantity: Quantity
  interval: number
}
export interface Procedure {
  title: string
  description: string | null
  calendar: CalendarRule | null
  usage: UsageInterval | null
}

export interface DuePoints {
  date: LocalDate | null
  dateQuality: Quality
  meterId: string | null
  /** Cumulative threshold in the meter's storage unit. */
  usage: number | null
  usageQuality: Quality
  dueNowAt: Instant | null
}

export interface InitialBaseline {
  choice: 'unresolved' | 'dueNow' | 'baseline'
  decidedAt: Instant | null
  date: LocalDate | null
  dateQuality: Quality
  meterId: string | null
  cumulativeReading: number | null
  usageQuality: Quality
}

export interface ServiceReading {
  meterId: string
  quality: Quality
  unit: string
  physicalReading: number | null
  /** Missing, like the total, while the observation awaits review or after it is discarded. */
  offset: number | null
  cumulativeReading: number | null
  observationId: string | null
}

export interface System {
  id: string
  revision: number
  name: string
  parentSystemId: string | null
}
export interface Location {
  id: string
  revision: number
  name: string
  parentLocationId: string | null
}
export interface Party {
  id: string
  revision: number
  kind: 'person' | 'organization'
  displayName: string
}
export interface ComponentModel {
  id: string
  revision: number
  manufacturer: string
  modelNumber: string
  variant: string | null
  manualIds: string[]
  templateIds: string[]
}
export interface ComponentInstance {
  id: string
  revision: number
  displayName: string
  modelId: string | null
  parentComponentId: string | null
  locationId: string | null
  systemIds: string[]
  serialNumber: string | null
  installedOn: LocalDate | null
  removedOn: LocalDate | null
  status: 'installed' | 'retired'
  replacesId: string | null
  manufacturer: string | null
  modelNumber: string | null
  variant: string | null
}
export interface Document {
  id: string
  revision: number
  title: string
  type: string
  documentRevision: string | null
  sourceKind: 'upload' | 'external'
  locator: string | null
  originalFilename: string | null
  mediaType: string | null
  byteLength: number | null
  /** SHA-256 of the stored bytes, lowercase hex. */
  contentDigest: string | null
  /** False when an upload's file is gone from the server. Null for external documents. */
  available: boolean | null
}
export type LinkOwnerKind = 'model' | 'template' | 'task'
export interface DocumentLink {
  ownerKind: LinkOwnerKind
  ownerId: string
  documentId: string
  section: string | null
}

export type SourceMode = 'manual' | 'signalk' | 'signalkWithFallback'
export interface Meter {
  id: string
  revision: number
  displayName: string
  /** The component it measures (D17). */
  componentId: string
  quantity: Quantity
  sourceMode: SourceMode
  path: string | null
  maxAgeSeconds: number | null
  currentObservationId: string | null
  currentOffset: number
  physicalReading: number | null
  cumulativeReading: number | null
  observedAt: Instant | null
  source: 'manual' | 'signalk' | null
  freshness: 'missing' | 'stale' | 'current'
  reviewPending: boolean
}
export interface MeterObservation {
  id: string
  meterId: string
  physicalReading: number
  source: 'manual' | 'signalk'
  sourcePath: string | null
  observedAt: Instant
  recordedAt: Instant
  recorderId: string | null
  status: 'accepted' | 'held' | 'dismissed'
  offsetId: string | null
  cumulativeReading: number | null
}
export interface MeterOffset {
  id: string
  meterId: string
  kind: 'adjustment' | 'reset' | 'replacement'
  effectiveAt: Instant
  reason: string
  recorderId: string | null
  recordedAt: Instant
  previousOffset: number
  finalCumulative: number | null
  initialPhysical: number | null
  offset: number
}

export interface ScheduleTemplate {
  id: string
  revision: number
  modelId: string
  procedure: Procedure
  sourceDocumentIds: string[]
}
export interface TaskDefinition {
  id: string
  revision: number
  target: TaskTarget
  templateId: string | null
  ownProcedure: Procedure | null
  procedure: Procedure
  meterId: string | null
  calendarLeadDays: number
  usageLead: number
  category: Category | null
  severity: Severity | null
  priority: Priority
  status: 'active' | 'suspended' | 'retired'
  schedule: ScheduleState
}
export interface ScheduleConflict {
  taskId: string
  taskRevision: number
  cause: 'backfill' | 'correction' | 'deletion' | 'undo'
  /** The corrected service, or after an undo the later one that already covers the task. Null for a deleted entry. */
  serviceTaskId: string | null
  /** The past work waiting for a decision, exactly as submitted. */
  proposedService: unknown
  currentDue: DuePoints
  proposedDue: DuePoints
  detectedAt: Instant
}
export interface ScheduleState {
  initial: InitialBaseline
  calendarServiceId: string | null
  usageServiceId: string | null
  nextFixedDate: LocalDate | null
  calendarAfterSkip: LocalDate | null
  usageAfterSkip: number | null
  openOccurrenceId: string | null
  conflict: ScheduleConflict | null
}

export type TaskState = 'pending' | 'returned' | 'completed' | 'canceled'
export interface CompletionDetails {
  serviceDate: LocalDate | null
  dateQuality: Quality
  reading: ServiceReading | null
  performerId: string | null
  recordedAt: Instant
  recorderId: string | null
  notes: string | null
  /** Exact decimal text, such as "250.00". */
  cost: string | null
  currency: string | null
  missedCount: number | null
  /** The fixed occurrence this service satisfied. */
  fixedDate: LocalDate | null
}
export interface CancellationDetails {
  reason: string | null
  action: 'skip' | 'suspend' | 'retirement' | 'obsolete' | 'oneOff'
  canceledAt: Instant
  before: DuePoints | null
  after: DuePoints | null
}
export interface TaskInstance {
  id: string
  revision: number
  title: string
  description: string | null
  target: TaskTarget
  definitionId: string | null
  occurrenceId: string | null
  parentTaskId: string | null
  followUpOfTaskId: string | null
  state: TaskState
  category: Category | null
  severity: Severity | null
  priority: Priority
  assigneeId: string | null
  notes: string | null
  due: DuePoints | null
  /** Created directly as past work, so Delete entry applies (D81). */
  backfilled: boolean
  completion: CompletionDetails | null
  cancellation: CancellationDetails | null
  documentIds: string[]
  /** Those linked as evidence of the completion, which an undo unlinks (D27). */
  evidenceIds: string[]
  childCount: number
  completedChildCount: number
  canceledChildCount: number
}

export type DateStatus = 'notApplicable' | 'unknown' | 'upcoming' | 'due' | 'overdue'
export type UsageStatus = DateStatus | 'stale'
export type WorkStatus = 'overdue' | 'due' | 'uncertain' | 'upcoming' | 'undated'

/** How a set of due points compares with the clock and a meter. */
export interface DueEvaluation {
  dateStatus: DateStatus
  usageStatus: UsageStatus
  status: WorkStatus
  remainingUsage: number | null
  physicalDue: number | null
  observedAt: Instant | null
  stale: boolean
  missedCount: number
}
export interface Forecast extends DueEvaluation {
  definitionId: string
  occurrenceId: string | null
  taskId: string | null
  evaluatedAt: Instant
  due: DuePoints
  reasons: Reason[]
}

export const REASONS = [
  'missingCalendarBaseline',
  'missingUsageBaseline',
  'latestServiceHasNoReading',
  'serviceReadingUnderReview',
  'serviceReadingDismissed',
  'ambiguousServiceOrder',
  'missingMeterBinding',
  'missingReading',
  'staleReading',
  'meterUnderReview',
  'conflictUnresolved',
  'suspended',
  'retired',
  'generationDisabled'
] as const
export type Reason = (typeof REASONS)[number]
