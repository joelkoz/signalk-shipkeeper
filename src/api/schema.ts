// JSON schemas for every public shape, in the OpenAPI 3.0.3 dialect. Request
// validation, client types and the references are all derived from these.
import { CATEGORIES, PRIORITIES, QUALITIES, REASONS, SEVERITIES } from '../domain/types.js'

export interface Schema {
  type?: string
  $ref?: string
  description?: string
  nullable?: boolean
  enum?: readonly unknown[]
  format?: string
  pattern?: string
  minimum?: number
  exclusiveMinimum?: boolean
  maximum?: number
  minLength?: number
  maxLength?: number
  minItems?: number
  maxItems?: number
  uniqueItems?: boolean
  default?: unknown
  example?: unknown
  items?: Schema
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: boolean | Schema
  allOf?: Schema[]
  oneOf?: Schema[]
}

const described = (description?: string) => (description ? { description } : {})
/** Long enough for any note. Without a limit, one record could stall the server. */
export const MAX_TEXT = 20_000
/** The most items a request may list. */
export const MAX_ITEMS = 10_000
export const str = (description?: string, more: Schema = {}): Schema => ({
  type: 'string',
  ...described(description),
  ...(more.enum || more.format || more.pattern ? {} : { maxLength: MAX_TEXT }),
  ...more
})
export const num = (description?: string, more: Schema = {}): Schema => ({ type: 'number', ...described(description), ...more })
export const int = (description?: string, more: Schema = {}): Schema => ({ type: 'integer', ...described(description), ...more })
export const bool = (description?: string, more: Schema = {}): Schema => ({ type: 'boolean', ...described(description), ...more })
export const uuid = (description?: string): Schema => str(description, { format: 'uuid' })
export const date = (description?: string): Schema => str(description, { format: 'date' })
export const instant = (description?: string): Schema => str(description, { format: 'date-time' })
export const oneOf = (values: readonly string[], description?: string): Schema => str(description, { enum: values })
export const list = (items: Schema, description?: string): Schema => ({ type: 'array', items, ...described(description) })
export const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` })
/** A list in a request. */
export const inputList = (items: Schema, description?: string): Schema => ({ ...list(items, description), maxItems: MAX_ITEMS })
/** A property marked optional may be left out. */
export type Property = Schema & { optional?: true }
export const opt = (schema: Schema): Property => ({ ...schema, optional: true })
export function nullable(schema: Schema): Schema {
  // OpenAPI 3.0 ignores siblings of $ref, so wrap it.
  if (schema.$ref) return { type: 'object', allOf: [schema], nullable: true }
  return schema.enum ? { ...schema, enum: [...schema.enum, null], nullable: true } : { ...schema, nullable: true }
}
export function obj(properties: Record<string, Property>, description?: string): Schema {
  const required: string[] = []
  const clean: Record<string, Schema> = {}
  for (const [name, { optional, ...schema }] of Object.entries(properties)) {
    clean[name] = schema
    if (!optional) required.push(name)
  }
  return {
    type: 'object',
    ...described(description),
    properties: clean,
    ...(required.length ? { required } : {}),
    additionalProperties: false
  }
}
/** The same shape with every property optional, as a write accepts it. */
export const partial = (schema: Schema): Schema => {
  const { required: _required, ...rest } = schema
  return rest
}

const id = uuid('Stable ID.')
const revision = int('Increases on each edit. Send the value you read when editing.', { minimum: 1 })
const quality = oneOf(QUALITIES)
const category = nullable(oneOf(CATEGORIES, 'Kind of task. Null is unclassified.'))
const severity = nullable(oneOf(SEVERITIES, 'Consequence of leaving it unresolved. Null is unassessed.'))
const priority = oneOf(PRIORITIES, 'How urgently to act.')
const nUuid = (description?: string) => nullable(uuid(description))
const nStr = (description?: string) => nullable(str(description))
const nDate = (description?: string) => nullable(date(description))
const nNum = (description?: string) => nullable(num(description))
const nInstant = (description?: string) => nullable(instant(description))

const evaluation = {
  dateStatus: oneOf(['notApplicable', 'unknown', 'upcoming', 'due', 'overdue']),
  usageStatus: oneOf(['notApplicable', 'unknown', 'stale', 'upcoming', 'due', 'overdue']),
  status: oneOf(['overdue', 'due', 'uncertain', 'upcoming', 'undated']),
  remainingUsage: nNum('Usage left in the meter unit. Negative is overdue.'),
  physicalDue: nNum('Reading on the physical counter when due. Null outside its range.'),
  observedAt: nInstant('When the meter was last read.'),
  stale: bool('The reading is older than the meter allows.'),
  missedCount: int('Further fixed dates that have passed.', { minimum: 0 })
}
const pageFields = {
  total: int('Matching records on all pages.', { minimum: 0 }),
  page: int(undefined, { minimum: 1 }),
  pageSize: int(undefined, { minimum: 1 })
}
const section = (item: string) => obj({ total: int(undefined, { minimum: 0 }), items: list(ref(item)) })
const outcomeCounts = {
  createdCount: int(),
  reactivatedCount: int(),
  reusedCount: int(),
  forecastCount: int(),
  skippedCount: int(),
  failedCount: int()
}

export const SCHEMAS: Record<string, Schema> = {
  Error: {
    type: 'object',
    required: ['code', 'message'],
    properties: {
      code: str('Stable identifier for the problem.'),
      message: str('Explanation for a person.'),
      fields: { type: 'object', additionalProperties: str(), description: 'Problems by input field.' },
      details: { type: 'object', additionalProperties: true, description: 'Values needed to recover, by code.' }
    }
  },
  ResourceVersion: obj({ type: str('Collection of the record.'), id: opt(uuid()), revision }),
  Quantity: obj({
    kind: oneOf(['runtime', 'distance', 'cycles', 'volume', 'custom']),
    unit: str('Storage unit: s, m, count or m3, or your own for custom.'),
    name: nStr('Custom quantities only.')
  }),
  QuantityInput: obj({
    kind: oneOf(['runtime', 'distance', 'cycles', 'volume', 'custom']),
    unit: opt(str('Required for custom. Otherwise the standard unit.')),
    name: opt(nStr('Required for custom.'))
  }),
  TaskTarget: obj(
    {
      kind: oneOf(['component', 'system', 'location', 'vessel']),
      id: opt(uuid('Required unless the target is the vessel.'))
    },
    'What the task or schedule is for. Exactly one.'
  ),
  CalendarRule: obj({
    kind: oneOf(['elapsed', 'fixedMonthly', 'fixedAnnual']),
    interval: opt(nullable(int('Elapsed rules only.', { minimum: 1 }))),
    unit: opt(nullable(oneOf(['day', 'week', 'month', 'year'], 'Elapsed rules only.'))),
    firstDate: opt(nDate('Fixed rules only. The first occurrence.'))
  }),
  UsageInterval: obj({
    quantity: ref('QuantityInput'),
    interval: num('In storage units. 100 hours is 360000 seconds.', { minimum: 0, exclusiveMinimum: true })
  }),
  Procedure: obj(
    {
      title: str(undefined, { minLength: 1 }),
      description: opt(nStr()),
      calendar: opt(nullable(ref('CalendarRule'))),
      usage: opt(nullable(ref('UsageInterval')))
    },
    'Task instructions and how often it recurs. Give at least one interval. Whichever is reached first applies.'
  ),
  DuePoints: obj({
    date: nDate(),
    dateQuality: quality,
    meterId: nUuid(),
    usage: nNum('Cumulative threshold in the meter unit.'),
    usageQuality: quality,
    dueNowAt: nInstant('When the owner chose due now.')
  }),
  ServiceReading: obj({
    meterId: uuid(),
    quality,
    unit: str(),
    physicalReading: nNum('The number on the counter.'),
    offset: nNum('Offset in effect at the time. Null while the reading awaits review on the meter, or once it is discarded.'),
    cumulativeReading: nNum('Physical reading plus offset. Null whenever the offset is.'),
    observationId: nUuid()
  }),
  ReadingInput: obj({
    meterId: uuid(),
    quality,
    physicalReading: opt(nullable(num('The number on the counter, in the meter unit.', { minimum: 0 }))),
    observedAt: opt(nInstant('When it was read. Required to update the meter.')),
    offsetId: opt(nUuid('Which counter it came from, if the meter was changed. Null is the original counter.'))
  }),
  System: obj({ id, revision, name: str(), parentSystemId: nUuid('Parent system.') }),
  Location: obj({ id, revision, name: str(), parentLocationId: nUuid('Parent location.') }),
  Party: obj({ id, revision, kind: oneOf(['person', 'organization']), displayName: str() }),
  ComponentModel: obj({
    id,
    revision,
    manufacturer: str(),
    modelNumber: str(),
    variant: nStr('Your label for a variant. Each variant is its own model.'),
    manualIds: list(uuid(), 'Derived. Linked manuals.'),
    templateIds: list(uuid(), 'Derived. Its recommendations.')
  }),
  ComponentInstance: obj({
    id,
    revision,
    displayName: str(),
    modelId: nUuid('Can be set while empty. Use the model change operation after that.'),
    parentComponentId: nUuid('The unit this is physically part of.'),
    locationId: nUuid('Required while installed.'),
    systemIds: list(uuid(), 'Direct memberships. At least one while installed.'),
    serialNumber: nStr(),
    installedOn: nDate(),
    removedOn: nDate('Set by retirement. Can be corrected on a retired unit.'),
    status: oneOf(['installed', 'retired'], 'Managed by retirement.'),
    replacesId: nUuid('Managed. The unit this one replaced.'),
    manufacturer: nStr('Derived from the model.'),
    modelNumber: nStr('Derived from the model.'),
    variant: nStr('Derived from the model.')
  }),
  ScheduleTemplate: obj(
    { id, revision, modelId: uuid(), procedure: ref('Procedure'), sourceDocumentIds: list(uuid(), 'Derived.') },
    'A maintenance recommendation of one model. Every installed unit of it gets a schedule.'
  ),
  Document: obj({
    id,
    revision,
    title: str(),
    type: str('For example manual, invoice or report.'),
    documentRevision: nStr('Edition printed on the document.'),
    sourceKind: oneOf(['upload', 'external']),
    locator: nStr('Where an external document is. ShipKeeper never opens it.'),
    originalFilename: nStr(),
    mediaType: nStr(),
    byteLength: nullable(int()),
    contentDigest: nStr('SHA-256 of an upload.'),
    available: nullable(bool('Derived. False when the stored file is missing. Null for external documents.'))
  }),
  DocumentLink: obj({
    ownerKind: oneOf(['model', 'template', 'task']),
    ownerId: uuid(),
    documentId: uuid(),
    section: nStr('Page or section, for a recommendation.')
  }),
  Meter: obj({
    id,
    revision,
    displayName: str(),
    componentId: uuid('The equipment it measures. A component has at most one meter of each quantity, and its schedules and those of its parts use it.'),
    quantity: ref('QuantityInput'),
    sourceMode: oneOf(['manual', 'signalk', 'signalkWithFallback'], 'signalk is read only.'),
    path: nStr('Signal K path on this vessel, for connected modes.'),
    maxAgeSeconds: nullable(int('Readings older than this are stale. Null means no limit.', { minimum: 1 })),
    currentObservationId: nUuid('Derived.'),
    currentOffset: num('Derived. Change it with the offset operations.'),
    physicalReading: nNum('Derived.'),
    cumulativeReading: nNum('Derived. Physical reading plus offset.'),
    observedAt: nInstant('Derived.'),
    source: nullable(oneOf(['manual', 'signalk'], 'Derived.')),
    freshness: oneOf(['missing', 'stale', 'current'], 'Derived.'),
    reviewPending: bool('Derived. A lower reading is waiting for review.')
  }),
  MeterObservation: obj({
    id,
    meterId: uuid(),
    physicalReading: num(),
    source: oneOf(['manual', 'signalk']),
    sourcePath: nStr(),
    observedAt: instant(),
    recordedAt: instant(),
    recorderId: nStr(),
    status: oneOf(['accepted', 'held', 'dismissed']),
    offsetId: nUuid(),
    cumulativeReading: nNum()
  }),
  MeterOffset: obj({
    id,
    meterId: uuid(),
    kind: oneOf(['adjustment', 'reset', 'replacement']),
    effectiveAt: instant(),
    reason: str(),
    recorderId: nStr(),
    recordedAt: instant(),
    previousOffset: num(),
    finalCumulative: nNum(),
    initialPhysical: nNum(),
    offset: num()
  }),
  MeterResetInput: obj({
    kind: oneOf(['reset', 'replacement']),
    effectiveAt: instant(),
    finalCumulative: num('Cumulative usage just before the change.', { minimum: 0 }),
    initialPhysical: num('What the counter showed just after it.', { minimum: 0 })
  }),
  MeterReviewPreview: obj({
    physicalReading: nNum('On the counter afterwards.'),
    cumulativeReading: nNum('Physical reading plus offset.'),
    currentOffset: num(),
    readings: list(
      obj({
        observationId: uuid(),
        physicalReading: num(),
        observedAt: instant(),
        outcome: oneOf(['accepted', 'dismissed', 'held'], 'held means it still needs review.'),
        cumulativeReading: nNum('Only once accepted.')
      }),
      'The readings waiting now, oldest first.'
    )
  }),
  InitialBaseline: obj({
    choice: oneOf(['unresolved', 'dueNow', 'baseline']),
    decidedAt: nInstant(),
    date: nDate(),
    dateQuality: quality,
    meterId: nUuid(),
    cumulativeReading: nNum(),
    usageQuality: quality
  }),
  ProposedService: obj(
    {
      input: obj({
        id: uuid('The ID it will have in the history.'),
        definitionId: opt(nUuid()),
        title: opt(str()),
        description: opt(nStr()),
        target: opt(ref('TaskTarget')),
        parentTaskId: opt(nUuid()),
        category: opt(category),
        severity: opt(severity),
        priority: opt(priority),
        assigneeId: opt(nUuid()),
        notes: opt(nStr()),
        fixedDate: opt(nDate()),
        completion: ref('CompletionInput')
      }, 'As it was entered.'),
      recorderId: nStr('Who entered it.'),
      details: obj({
        serviceDate: nDate(),
        dateQuality: quality,
        reading: nullable(ref('ServiceReading')),
        performerId: nUuid(),
        notes: nStr(),
        cost: nStr(),
        currency: nStr()
      }, 'What will be recorded.'),
      fixedDate: nDate('The fixed occurrence it satisfies.')
    },
    'A past service waiting for a decision. It has no service credit yet.'
  ),
  ScheduleConflict: obj({
    taskId: uuid('The outstanding task affected.'),
    taskRevision: int(),
    cause: oneOf(['backfill', 'correction', 'deletion', 'undo']),
    serviceTaskId: nUuid('The corrected service, or after an undo the later one that already covers this task.'),
    proposedService: nullable(ref('ProposedService')),
    currentDue: ref('DuePoints'),
    proposedDue: ref('DuePoints'),
    detectedAt: instant()
  }),
  ScheduleState: obj({
    initial: ref('InitialBaseline'),
    calendarServiceId: nUuid(),
    usageServiceId: nUuid(),
    nextFixedDate: nDate(),
    calendarAfterSkip: nDate(),
    usageAfterSkip: nNum(),
    openOccurrenceId: nUuid(),
    conflict: nullable(ref('ScheduleConflict'))
  }),
  TaskDefinition: obj(
    {
      id,
      revision,
      target: ref('TaskTarget'),
      templateId: nUuid('Managed. Set when the schedule comes from a model.'),
      ownProcedure: nullable(ref('Procedure')),
      procedure: ref('Procedure'),
      meterId: nUuid('The meter for a usage interval.'),
      calendarLeadDays: int('Create the task this many days early.', { minimum: 0 }),
      usageLead: num('Create the task this much usage early.', { minimum: 0 }),
      category,
      severity,
      priority,
      status: oneOf(['active', 'suspended', 'retired'], 'Managed.'),
      schedule: ref('ScheduleState')
    },
    'A schedule: a recurring task for one target. Schedules from a model keep its procedure.'
  ),
  CompletionDetails: obj({
    serviceDate: nDate(),
    dateQuality: quality,
    reading: nullable(ref('ServiceReading')),
    performerId: nUuid('Who did the task.'),
    recordedAt: instant(),
    recorderId: nStr('Signed-in user who entered it.'),
    notes: nStr(),
    cost: nStr('Exact decimal text.'),
    currency: nStr(),
    missedCount: nullable(int()),
    fixedDate: nDate('The fixed occurrence this satisfied.')
  }),
  CancellationDetails: obj({
    reason: nStr(),
    action: oneOf(['skip', 'suspend', 'retirement', 'obsolete', 'oneOff']),
    canceledAt: instant(),
    before: nullable(ref('DuePoints')),
    after: nullable(ref('DuePoints'))
  }),
  TaskDeadline: obj({
    date: opt(nDate()),
    meterId: opt(nUuid()),
    usage: opt(nullable(num('Cumulative usage in the meter unit.', { minimum: 0 }))),
    physicalUsage: opt(nullable(num('Input only. The number on the counter in use now, instead of usage.', { minimum: 0 }))),
    dateQuality: opt(quality),
    usageQuality: opt(quality),
    dueNowAt: opt(nInstant())
  }),
  TaskInstance: obj({
    id,
    revision,
    title: str(),
    description: nStr(),
    target: ref('TaskTarget'),
    definitionId: nUuid('Managed. The schedule this task belongs to.'),
    occurrenceId: nUuid('Managed.'),
    parentTaskId: nUuid('The job this is a step of.'),
    followUpOfTaskId: nUuid('Managed. The earlier attempt.'),
    state: oneOf(['pending', 'returned', 'completed', 'canceled'], 'Managed. Use the task operations.'),
    category,
    severity,
    priority,
    assigneeId: nUuid('Who is responsible.'),
    notes: nStr(),
    due: nullable(ref('TaskDeadline')),
    backfilled: bool('Managed. Entered directly as a past service.'),
    completion: nullable(ref('CompletionDetails')),
    cancellation: nullable(ref('CancellationDetails')),
    documentIds: list(uuid(), 'Derived. Every linked document.'),
    evidenceIds: list(uuid(), 'Derived. Those linked as evidence of the completion. Undoing it removes these links and keeps the others.'),
    childCount: int('Derived.'),
    completedChildCount: int('Derived.'),
    canceledChildCount: int('Derived.')
  }),
  CompletionInput: obj({
    serviceDate: opt(nDate('Required unless the date is unknown.')),
    dateQuality: oneOf(QUALITIES, 'Never guess. Use unknown if the evidence gives no date.'),
    observationId: opt(nUuid('An existing accepted reading, instead of reading.')),
    observationTotal: opt(num('The cumulative usage you showed with that reading. Refused if the offset has changed since.', { minimum: 0 })),
    reading: opt(nullable(ref('ReadingInput'))),
    performerId: opt(nUuid()),
    notes: opt(nStr()),
    cost: opt(nullable(str('Decimal text such as 250.00. Zero means free. Omit if unknown.', { pattern: '^\\d{1,12}(\\.\\d{1,4})?$' }))),
    currency: opt(nullable(str('ISO 4217 code. Required with a cost.', { pattern: '^[A-Z]{3}$' }))),
    documentIds: opt(inputList(uuid(), 'Evidence to link.')),
    updateCurrentMeter: opt(bool("Also record the reading on the meter. Only for today's actual reading."))
  }),
  DueEvaluation: obj(evaluation),
  Forecast: obj({
    ...evaluation,
    definitionId: uuid(),
    occurrenceId: nUuid(),
    taskId: nUuid(),
    evaluatedAt: instant(),
    due: ref('DuePoints'),
    reasons: list(oneOf(REASONS), 'Why the forecast is incomplete.')
  }),
  UpcomingItem: obj({
    forecast: ref('Forecast'),
    procedure: ref('Procedure'),
    target: ref('TaskTarget'),
    targetName: str(),
    taskState: nullable(oneOf(['pending', 'returned']))
  }),
  TaskItem: obj({
    task: ref('TaskInstance'),
    targetName: str(),
    evaluation: ref('DueEvaluation'),
    matches: bool('False for a job shown only to give a match its context.')
  }),
  TaskPage: obj({ items: list(ref('TaskItem')), ...pageFields, evaluatedAt: instant() }),
  CanceledItem: obj({ task: ref('TaskInstance'), targetName: str() }),
  CanceledPage: obj({ items: list(ref('CanceledItem')), ...pageFields }),
  HistoryItem: obj({ task: ref('TaskInstance'), targetName: str() }),
  HistoryPage: obj({
    items: list(ref('HistoryItem')),
    ...pageFields,
    undated: int('Matching services without a date.'),
    costs: { type: 'object', additionalProperties: str(), description: 'Totals by currency for all matches.' },
    missingCosts: int('Matches with no recorded cost.')
  }),
  ComponentPage: obj({ items: list(ref('ComponentInstance')), ...pageFields }),
  MaintenanceSummary: obj({ componentId: uuid(), overdue: int(), due: int(), critical: int(), uncertain: int() }),
  Dashboard: obj({
    evaluatedAt: instant(),
    vesselDate: date(),
    outstanding: int(),
    overdue: section('TaskItem'),
    due: section('TaskItem'),
    critical: section('TaskItem'),
    upcoming: section('UpcomingItem'),
    dueWithoutTask: section('UpcomingItem'),
    uncertain: section('UpcomingItem'),
    conflicts: list(uuid(), 'Schedules waiting for review.'),
    recent: section('HistoryItem'),
    meters: list(ref('Meter')),
    empty: bool('Nothing has been set up yet.')
  }),
  OutstandingTask: obj({
    taskId: uuid(),
    revision: int(),
    title: str(),
    state: oneOf(['pending', 'returned']),
    target: ref('TaskTarget'),
    definitionId: nUuid(),
    assigneeId: nUuid(),
    notes: nStr(),
    due: nullable(ref('DuePoints'))
  }),
  ProcedureImpact: obj({
    definitionId: uuid(),
    target: ref('TaskTarget'),
    currentProcedure: ref('Procedure'),
    currentDue: ref('DuePoints'),
    proposedDue: ref('DuePoints'),
    isDue: bool('Whether it is due now, under the current terms.'),
    wouldBeDue: bool('Whether it would be due now, under the new terms.'),
    losesMeter: bool(),
    task: nullable(ref('OutstandingTask'))
  }),
  ModelChangeReview: obj({
    componentId: uuid(),
    revision: int(),
    retiring: list(
      obj({
        definitionId: uuid(),
        procedure: ref('Procedure'),
        serviceDate: nDate(),
        cumulativeReading: nNum(),
        meterId: nUuid('The meter that reading is from.'),
        task: nullable(ref('OutstandingTask')),
        matches: list(
          obj({
            templateId: uuid(),
            date: nDate('Starting date it would carry over.'),
            dateQuality: quality,
            cumulativeReading: nNum('Starting usage it would carry over.'),
            usageQuality: quality,
            due: ref('DuePoints')
          }),
          'What a match with each incoming recommendation would carry over, and when that would next be due.'
        )
      })
    ),
    incoming: list(
      obj({
        templateId: uuid(),
        procedure: ref('Procedure'),
        reactivates: nUuid('The schedule this unit had for it before, which resumes with its history.'),
        status: oneOf(['active', 'suspended'], 'A schedule that resumes stays suspended if it was, and creates no tasks until it is resumed.'),
        due: ref('DuePoints')
      }),
      'due applies without a match.'
    )
  }),
  TemplateRemovalReview: obj({ revision: int(), definitions: list(uuid()), tasks: list(ref('OutstandingTask')) }),
  RetirementReview: obj({
    component: ref('ComponentInstance'),
    descendants: list(ref('ComponentInstance')),
    tasks: list(ref('OutstandingTask')),
    schedules: list(obj({ definitionId: uuid(), componentId: uuid(), title: str() }))
  }),
  RetirementResult: obj({
    retired: list(uuid()),
    replacementId: nUuid(),
    units: list(ref('ResourceVersion')),
    components: opt(list(ref('ComponentInstance'), 'The resulting assemblies, in a preview.'))
  }),
  ReplacementUnit: obj({
    id: opt(uuid()),
    displayName: opt(str()),
    modelId: opt(nUuid()),
    serialNumber: opt(nStr()),
    installedOn: opt(nDate()),
    locationId: opt(uuid()),
    systemIds: opt(inputList(uuid()))
  }),
  ExportRequest: obj({
    format: oneOf(['csv', 'pdf']),
    scope: oneOf(['all', 'filtered', 'selected'], 'All history, everything matching filters, or the listed services.'),
    filters: opt(ref('HistoryFilters')),
    taskIds: opt(inputList(uuid(), 'Required for selected, and only then.')),
    archive: opt(bool('Package the report with supporting documents in a ZIP.')),
    documentIds: opt(inputList(uuid(), 'Documents to name in the report, and to include in an archive. Omit for all, or send an empty list for none.')),
    servicesVersion: opt(str('From the preview. Refused with servicesOutdated if the services have changed since.')),
    exclude: opt({ ...list(oneOf(['costs', 'notes', 'assignees', 'performers'])), uniqueItems: true })
  }),
  HistoryFilters: obj({
    componentId: opt(uuid()),
    includeSubcomponents: opt(bool()),
    category: opt(category),
    assigneeId: opt(nUuid()),
    performerId: opt(nUuid()),
    search: opt(str()),
    from: opt(date()),
    through: opt(date()),
    includeUndated: opt(bool())
  }, 'The same filters as the history. Null selects records without a value. Required for filtered, and only then.'),
  ExportPreview: obj({
    total: int('Services in the export.'),
    servicesVersion: str('Send it with the export, so the file covers exactly these services.'),
    costs: opt({ type: 'object', additionalProperties: str() }),
    missingCosts: opt(int()),
    documents: list(
      obj({
        documentId: uuid(),
        title: str(),
        type: str(),
        sourceKind: oneOf(['upload', 'external']),
        locator: nStr(),
        originalFilename: nStr(),
        byteLength: nullable(int()),
        available: bool('The file can be included.'),
        serviceIds: list(uuid())
      })
    )
  }),
  GenerationSettings: obj({
    revision: int(),
    installationId: uuid(),
    enabled: bool('Automatic task generation.'),
    retentionDays: int('Days to keep run summaries.', { minimum: 1 }),
    serverTimeZone: str(),
    vesselDate: date(),
    nightlyTime: str(),
    mcpEnabled: bool()
  }),
  RunDetail: obj({
    definitionId: uuid(),
    outcome: oneOf(['created', 'reactivated', 'reused', 'forecast', 'skipped', 'failed']),
    taskId: nUuid(),
    due: nullable(ref('DuePoints')),
    reasons: list(str())
  }),
  GenerationRun: obj({
    id: uuid(),
    trigger: oneOf(['enable', 'startup', 'nightly', 'meter', 'manual', 'retry', 'change']),
    startedAt: instant(),
    finishedAt: nInstant(),
    outcome: oneOf(['running', 'succeeded', 'partial', 'failed']),
    originRunId: nUuid(),
    attempt: int(),
    error: nStr(),
    ...outcomeCounts,
    details: opt(list(ref('RunDetail')))
  }),
  GenerationPreview: obj({ evaluatedAt: instant(), ...outcomeCounts, details: list(ref('RunDetail')) }),
  GenerationRunPage: obj({ items: list(ref('GenerationRun')), ...pageFields }),
  GenerationStatus: obj({
    settings: ref('GenerationSettings'),
    lastSuccessAt: nInstant(),
    failure: nullable(
      obj({
        failedAt: instant(),
        runId: uuid(),
        vesselWide: bool(),
        definitionIds: list(uuid()),
        message: str()
      })
    ),
    retry: nullable(
      obj({
        originRunId: uuid(),
        attemptsUsed: int(),
        nextRetryAt: nInstant('Null once automatic retries are used up.'),
        nextAttempt: nullable(int('From 1 to 3.'))
      })
    )
  })
}
