// Public record shapes, as the service layer returns them. Each field is
// described in the API contract, under the same name in SCHEMAS in
// src/api/schema.ts. Here each record names the decisions in
// docs/decisions.md that govern it. Derived fields are computed on read and are
// never written back as facts of their own.

/** How a date or reading is known. A known or estimated value is present. Unknown has none. A date and a reading each have their own (D15, D42). */
export const QUALITIES = ['actual', 'estimated', 'unknown'] as const
/** Kind of work. Null is unclassified (D39, D40). */
export const CATEGORIES = ['maintenance', 'repair', 'inspection', 'upgrade', 'administrative'] as const
/** Consequence of leaving it unresolved, in ascending order. Null is unassessed (D39, D40). */
export const SEVERITIES = ['cosmetic', 'minor', 'major', 'critical'] as const
/** How urgently to act, in ascending order. The owner's choice, except that a run can raise overdue work once (D39, D40, D125). */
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
/** What a meter counts and its storage unit. A usage interval and its meter must match (D18). */
export interface Quantity {
  kind: QuantityKind
  unit: string
  name: string | null
}

/** Exactly one target per schedule and task. The vessel is always this one (D02, D09). */
export type TaskTarget =
  | { kind: 'component' | 'system' | 'location'; id: string }
  | { kind: 'vessel' }

export type CalendarUnit = 'day' | 'week' | 'month' | 'year'
/** Elapsed or fixed calendar recurrence, in server-local dates (D12, D37, D38, D68). */
export type CalendarRule =
  | { kind: 'elapsed'; interval: number; unit: CalendarUnit }
  | { kind: 'fixedMonthly' | 'fixedAnnual'; firstDate: LocalDate }

/** A usage recurrence. A model can give it before any unit has a meter (D12, D17, D18). */
export interface UsageInterval {
  quantity: Quantity
  interval: number
}
/** The work and how often. With two intervals, the first reached applies (D12, D32, D33, D37). */
export interface Procedure {
  title: string
  description: string | null
  calendar: CalendarRule | null
  usage: UsageInterval | null
}

/** Committed, previewed or skipped-to due points. A usage threshold is cumulative (D12–D16, D21, D37, D38, D42). */
export interface DuePoints {
  date: LocalDate | null
  dateQuality: Quality
  meterId: string | null
  /** Cumulative threshold in the meter's storage unit. */
  usage: number | null
  usageQuality: Quality
  dueNowAt: Instant | null
}

/** A starting point without service credit (D14, D36, D37). */
export interface InitialBaseline {
  choice: 'unresolved' | 'dueNow' | 'baseline'
  decidedAt: Instant | null
  date: LocalDate | null
  dateQuality: Quality
  meterId: string | null
  cumulativeReading: number | null
  usageQuality: Quality
}

/** The reading kept with a service. Later meter changes never alter it (D15–D17, D19, D20, D42, D65, D66). */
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

/** A functional group. Its own tree, apart from location and containment (D08, D09, D56). */
export interface System {
  id: string
  revision: number
  name: string
  parentSystemId: string | null
}
/** A place aboard (D08, D09, D56). */
export interface Location {
  id: string
  revision: number
  name: string
  parentLocationId: string | null
}
/** A person or organization. Naming one grants no access (D03, D41). */
export interface Party {
  id: string
  revision: number
  kind: 'person' | 'organization'
  displayName: string
}
/** A make and model. Each variant has its own recommendations and manuals (D32, D33, D35). */
export interface ComponentModel {
  id: string
  revision: number
  manufacturer: string
  modelNumber: string
  variant: string | null
  manualIds: string[]
  templateIds: string[]
}
/** What a link of a unit can lead to (D110). The target of a path is the path, and that of a resource its type and ID with a slash between. */
export const LINK_KINDS = ['signalkPath', 'signalkResource'] as const
export interface ComponentLink {
  kind: (typeof LINK_KINDS)[number]
  /** Never looked up. What it leads to can be missing. */
  target: string
  label: string | null
}
/** One physical unit. A move keeps its ID. A replacement gets a new one (D05–D08, D32, D56–D58, D110, D128). */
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
  notes: string | null
  links: ComponentLink[]
  /** Those about this unit itself (D128). */
  documentIds: string[]
}
/** An uploaded file or an external reference. Only one source applies (D28, D29, D31, D43, D75, D76, D98). */
export interface Document {
  id: string
  revision: number
  title: string
  type: string
  documentRevision: string | null
  /** Who it is from, or who a conversation is with. Never derived from the work it is linked to. */
  partyId: string | null
  /** `memo` for a Markdown text that is kept in the database (D112). */
  sourceKind: 'upload' | 'external' | 'memo'
  locator: string | null
  originalFilename: string | null
  mediaType: string | null
  byteLength: number | null
  /** SHA-256 of the stored bytes, lowercase hex. */
  contentDigest: string | null
  /** False when an upload's file is gone from the server. Null for external documents. */
  available: boolean | null
  /** Its text, if that can be read and changed as a memo (D112). */
  memoId: string | null
  /** Whether its text is protected from changes. Null if it has no memo, since it can't be edited then (D113). */
  readOnly: boolean | null
}
/** One version of a memo, without its text (D112). Those of texts from before memos have no time. */
export interface MemoRevision {
  revision: number
  savedAt: Instant | null
  savedBy: string | null
  byAgent: boolean
  formattingOnly: boolean
  comment: string | null
  byteLength: number
  contentDigest: string
}
/** Where an incident stands (D115). `watching` is after a fix that has not proven itself yet. */
export const INCIDENT_STATUSES = ['open', 'watching', 'closed'] as const
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number]
/** How sure anyone is of the cause. It is independent of the status. */
export const CERTAINTIES = ['unknown', 'suspected', 'confirmed'] as const
export type Certainty = (typeof CERTAINTIES)[number]
/** One note of an incident. Its text is a memo (D112). */
export interface IncidentNote {
  id: string
  title: string
  notedOn: LocalDate | null
  memoId: string
  /** The latest version of its text, with when that was saved and its size. */
  revision: number
  savedAt: Instant | null
  byteLength: number
}
/** What was last done about an incident (D126). `at` is null if only the day is known. */
export interface IncidentActivity {
  kind: 'started' | 'status' | 'note' | 'task'
  on: LocalDate
  at: Instant | null
}
/** Something that went wrong, with everything about it (D115). */
export interface Incident {
  id: string
  revision: number
  title: string
  status: IncidentStatus
  startedOn: LocalDate | null
  startedAt: Instant | null
  summary: string | null
  causeCertainty: Certainty
  cause: string | null
  /** Everything involved. Empty for the vessel as a whole. */
  targets: Exclude<TaskTarget, { kind: 'vessel' }>[]
  taskIds: string[]
  documentIds: string[]
  notes: IncidentNote[]
  /** Null while nothing about it has a date. */
  lastActivity: IncidentActivity | null
}

/** What a document can be linked to. */
export const LINK_OWNER_KINDS = ['model', 'component', 'template', 'task', 'incident'] as const
export type LinkOwnerKind = (typeof LINK_OWNER_KINDS)[number]
/** One link from a document to a model, unit, recommendation, task or incident (D115, D128, D29, D33, D43, D75, D76, D89). */
export interface DocumentLink {
  ownerKind: LinkOwnerKind
  ownerId: string
  documentId: string
  section: string | null
}

export type SourceMode = 'manual' | 'signalk' | 'signalkWithFallback'
/** A value of a meter's Signal K path, and which of the two sources had it. */
export interface SignalKSample {
  value: number
  /** Milliseconds since 1970. */
  at: number
  source: 'history' | 'live'
}
/** What to suggest as the reading of a meter now (D88). */
export interface CurrentReading {
  meterId: string
  source: 'history' | 'live' | 'stored' | null
  physicalReading: number | null
  cumulativeReading: number | null
  observedAt: Instant | null
  observationId: string | null
  needsReview: boolean
}

/** A counter on one piece of equipment, shared by its schedules (D17–D21, D65–D67, D84). */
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
/** One reading. A decrease is held for review (D18–D21, D65). */
export interface MeterObservation {
  id: string
  meterId: string
  physicalReading: number
  source: 'manual' | 'signalk'
  sourcePath: string | null
  observedAt: Instant
  /** When Signal K last showed the same number, if later (D21). */
  confirmedAt: Instant | null
  recordedAt: Instant
  recorderId: string | null
  status: 'accepted' | 'held' | 'dismissed'
  offsetId: string | null
  cumulativeReading: number | null
}
/** A change of offset, effective until the next. A reset or replacement never applies to earlier readings. An adjustment also recalibrates the reading that was current (D19, D20, D66). */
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

/** A recommendation of one model, inherited by each installed unit (D32–D35). */
export interface ScheduleTemplate {
  id: string
  revision: number
  modelId: string
  procedure: Procedure
  sourceDocumentIds: string[]
}
/** A schedule. One per unit and template when inherited (D09, D14, D17, D23, D32–D36, D39, D40, D84). */
export interface TaskDefinition {
  id: string
  revision: number
  target: TaskTarget
  templateId: string | null
  ownProcedure: Procedure | null
  procedure: Procedure
  meterId: string | null
  /** The meter to read when the work is done (D86). */
  readingMeterId: string | null
  /** A reminder to read that meter, which any newer reading of it completes (D87). */
  completedByReading: boolean
  calendarLeadDays: number
  usageLead: number
  category: Category | null
  severity: Severity | null
  priority: Priority
  status: 'active' | 'suspended' | 'retired'
  schedule: ScheduleState
}
/** A change to past service waiting for a decision. Automatic changes to the schedule wait (D25–D27, D81). */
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
/** Where a schedule stands. Service sources are read from the corrected history (D11, D13–D15, D24, D25, D36, D38, D42). */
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
/** The service record of a completed task. Undo removes it (D03, D15, D26–D28, D41–D43, D64, D65). */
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
  /** The meter to read, when the schedule's own meter gives `reading` (D86). Read from the meter, so a review shows here. */
  secondReading: MeterObservation | null
}
/** That ShipKeeper raised a task from normal to high priority, as long as nobody changed that since (D125). */
export interface PriorityRaised {
  at: Instant
  afterDays: number
}
/** Why a task was canceled. Never counts as service (D07, D11, D13, D25). */
export interface CancellationDetails {
  reason: string | null
  action: 'skip' | 'suspend' | 'retirement' | 'obsolete' | 'oneOff'
  canceledAt: Instant
  before: DuePoints | null
  after: DuePoints | null
}
/** One piece of work, with one ID from pending to done (D07, D09–D11, D23–D27, D38–D41, D43, D62, D63, D125). */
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
  priorityRaised: PriorityRaised | null
  assigneeId: string | null
  notes: string | null
  due: DuePoints | null
  /** The meter to read when it is done, first copied from its schedule (D86). */
  readingMeterId: string | null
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
/** The evaluation of a schedule's next cycle, shared by the dashboard, scheduler and previews (D12, D15, D16, D21, D23, D24, D36, D38, D52, D59, D67). */
export interface Forecast extends DueEvaluation {
  definitionId: string
  occurrenceId: string | null
  taskId: string | null
  evaluatedAt: Instant
  due: DuePoints
  reasons: Reason[]
}

/** Why a forecast is incomplete (D15, D21, D36, D38). */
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
  'retired'
] as const
export type Reason = (typeof REASONS)[number]
