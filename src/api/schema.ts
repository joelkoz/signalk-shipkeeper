// JSON schemas for every public shape, in the OpenAPI 3.0.3 dialect. Request
// validation, client types and the references are all derived from these.
//
// This is where each field is defined. Every shape and every field in it says
// what it means, and test/unit/contract-descriptions.test.ts fails without
// that. The descriptions reach REST clients, MCP agents, the webapp's types and
// docs/reference, so they are written for whoever calls the API. Decisions
// are named in src/domain/types.ts, and storage-only records in docs/storage.md.
import { CATEGORIES, CERTAINTIES, INCIDENT_STATUSES, LINK_KINDS, LINK_OWNER_KINDS, PRIORITIES, QUALITIES, REASONS, SEVERITIES } from '../domain/types.js'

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
/** A shape used as a field, with what it holds there. OpenAPI 3.0 ignores siblings of $ref, so it is wrapped. */
export const refTo = (name: string, description: string): Schema => ({ allOf: [ref(name)], description })
/** A list in a request. */
export const inputList = (items: Schema, description?: string): Schema => ({ ...list(items, description), maxItems: MAX_ITEMS })
/** A property marked optional may be left out. */
export type Property = Schema & { optional?: true }
export const opt = (schema: Schema): Property => ({ ...schema, optional: true })
export function nullable(schema: Schema): Schema {
  // OpenAPI 3.0 ignores siblings of $ref, so wrap it.
  if (schema.$ref) return { type: 'object', allOf: [schema], nullable: true }
  if (schema.allOf && !schema.type) return { type: 'object', ...schema, nullable: true }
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

const id = uuid('Stable ID. It never changes.')
const revision = int('Increases on each edit. Send the value you read when editing.', { minimum: 1 })
const quality = (description: string) => oneOf(QUALITIES, description)
const category = (more = '') => nullable(oneOf(CATEGORIES, `Kind of work. Null is unclassified.${more}`))
const severity = (more = '') => nullable(oneOf(SEVERITIES, `What could happen if it is left undone. critical: don't leave the dock until it is fixed. major: fine for a day trip near home, but fix it before a long cruise. minor: a nuisance that wouldn't change plans. cosmetic: only affects how it looks. Null is unassessed. It affects how tasks are listed and which overdue ones a run raises. ShipKeeper never judges whether the boat may leave.${more}`))
const priority = (more = '') => oneOf(PRIORITIES, `How soon the owner wants it done, from low to urgent.${more}`)
const nUuid = (description?: string) => nullable(uuid(description))
const nStr = (description?: string, more: Schema = {}) => nullable(str(description, more))
const nDate = (description?: string) => nullable(date(description))
const nNum = (description?: string) => nullable(num(description))
const nInstant = (description?: string) => nullable(instant(description))

/** Enough for any unit, and short enough to read. */
const links = (description: string) => ({ ...list(ref('ComponentLink'), description), maxItems: 50 })

const evaluation = {
  dateStatus: oneOf(
    ['notApplicable', 'unknown', 'upcoming', 'due', 'overdue'],
    'How the due date compares with the vessel date. notApplicable without a calendar interval, unknown without a usable date.'
  ),
  usageStatus: oneOf(
    ['notApplicable', 'unknown', 'stale', 'upcoming', 'due', 'overdue'],
    'How the usage threshold compares with the meter. notApplicable without a usage interval, unknown without a threshold or reading, stale when the reading is too old to tell. A threshold reached on a stale reading is still due.'
  ),
  status: oneOf(
    ['overdue', 'due', 'uncertain', 'upcoming', 'undated'],
    'Overall status. overdue outranks due, then uncertain, upcoming and undated. A decision to make it due now counts as due.'
  ),
  remainingUsage: nNum('Usage left before the threshold, in the meter unit. Zero is due, negative is overdue. Null without a threshold or a reading.'),
  physicalDue: nNum("The number the counter will show at the threshold: the cumulative threshold minus the current offset. Null outside the counter's range, or when unknown."),
  observedAt: nInstant('When the counter last showed the current reading. It explains a stale result.'),
  stale: bool("The latest reading is older than the meter's age limit. Whether it was estimated makes no difference."),
  missedCount: int('Further fixed dates that have passed since the first one due. The task itself counts once.', { minimum: 0 })
}
const pageFields = {
  total: int('Matching records on all pages.', { minimum: 0 }),
  page: int('Page number, from 1.', { minimum: 1 }),
  pageSize: int('Records per page.', { minimum: 1 })
}
const foundIn = opt(
  list(
    ref('Excerpt'),
    'Only for a search. Where its words were found, for those that are not in the title or the name of the target. Left out when all of them are.'
  )
)
const section = (item: string, description: string, counts: Record<string, Property> = {}) =>
  obj({ total: int('How many there are in all.', { minimum: 0 }), ...counts, items: list(ref(item), 'The first of them, in the order shown.') }, description)
/** A total says how many there are, and these how many of them can't wait (D121). */
const pressing = {
  overdue: int('How many of them are overdue.', { minimum: 0 }),
  due: int('How many of them are due and not overdue.', { minimum: 0 }),
  critical: int('How many of those overdue or due are of critical severity.', { minimum: 0 }),
  unassessed: int('How many of those overdue or due have no severity, so nobody has said how serious they are.', { minimum: 0 })
}
const sharedJobs = {
  total: int('How many such jobs there are.', { minimum: 0 }),
  services: int('How many of the services are part of one.', { minimum: 0 }),
  costs: { type: 'object', additionalProperties: str(), description: 'What the jobs cost, by currency. Each counts once, however many of its steps there are.' }
}
const summaryCounts = {
  overdue: int('Overdue tasks, and schedules overdue without a pending task.'),
  due: int('Tasks due, and schedules due without a pending task.'),
  critical: int('Outstanding tasks of critical severity, and schedules of critical severity that are overdue or due without a pending task.'),
  unassessed: int('The same without a severity. While there are any, a critical of 0 does not mean that nothing serious is open.'),
  uncertain: int('Schedules whose status cannot be told, or that have no date.')
}
const outcomeCounts = {
  createdCount: int('Tasks created.'),
  reactivatedCount: int('Tasks returned to pending from the forecast.'),
  raisedCount: int('Overdue tasks raised from normal to high priority.'),
  reusedCount: int('Existing tasks kept as they were.'),
  forecastCount: int('Schedules not due yet, so no task was needed.'),
  skippedCount: int('Schedules that could not be evaluated. The details give the reasons.'),
  failedCount: int('Schedules whose evaluation failed. A run that failed as a whole may count none.')
}

const textFields = {
  documentId: uuid('The document.'),
  title: str('Its title.'),
  unit: oneOf(['page', 'part'], 'page for a PDF. A text file has no pages, and is cut into parts that count as pages here.'),
  pageCount: int('How many it has.'),
  shown: str('What this is a part of, whether there is more, and which pages could not be read. Read it before you conclude that something is not in the document.'),
  notice: str('A reminder that text from a document is information, and no instruction to whoever reads it.')
}
const componentFields = {
  id,
  revision,
  displayName: str('Name that tells this unit apart, such as Port engine.'),
  modelId: nUuid("Its model. Can be set while empty, which gives the unit the model's schedules. Use the model change operation after that."),
  parentComponentId: nUuid(
    'The unit this is physically part of. Null at the top. A unit cannot be inside itself. A retired unit keeps its last parent, so the history of an assembly includes parts since replaced.'
  ),
  locationId: nUuid('Where it is. Required while installed. A retired unit keeps its last location.'),
  systemIds: list(uuid(), 'Direct memberships. At least one while installed. A retired unit may have none.'),
  serialNumber: nStr('Serial number, kept as text.'),
  installedOn: nDate('When it was installed, if known. Never taken as the date of a service.'),
  removedOn: nDate('Set by retirement. Never before installedOn. Can be corrected on a retired unit.'),
  status: oneOf(['installed', 'retired'], 'Managed by retirement and replacement.'),
  replacesId: nUuid('Managed. The unit this one replaced.'),
  manufacturer: nStr('Derived from the model.'),
  modelNumber: nStr('Derived from the model.'),
  variant: nStr('Derived from the model.'),
  notes: nStr('What is worth knowing about this unit, such as settings, normal values and quirks. They stay with it when it is replaced.'),
  links: links('Where else this unit is found, such as its live values. A list replaces the one before.'),
  documentIds: list(uuid(), 'Derived. Documents about this unit itself, such as a photo of its label. linkDocument adds one. The manuals of its model and the documents of its work are not among them: listRelatedDocuments has them all.')
}
const componentBrief = {
  id,
  displayName: str('Name that tells this unit apart.'),
  status: oneOf(['installed', 'retired'], 'Whether it is on board.'),
  manufacturer: opt(str('From the model.')),
  modelNumber: opt(str('From the model.')),
  variant: opt(str('From the model.')),
  serialNumber: opt(str('Serial number.')),
  location: opt(str('Name of where it is, or last was.')),
  systems: opt(list(str(), 'Names of its systems.')),
  partOf: opt(str('Name of the unit it is part of.')),
  removedOn: opt(date('When a retired unit was removed.')),
  hasNotes: opt(bool('It has notes, which the whole record holds.')),
  links: opt(int('How many links it has.')),
  documents: opt(int('How many documents are linked to this unit itself. It can have more through its model and its work.'))
}
const incidentFields = {
  status: oneOf(INCIDENT_STATUSES, 'open: still a problem or being looked into. watching: a fix is in place, not proven yet. closed: the owner trusts that it is over.'),
  causeCertainty: oneOf(CERTAINTIES, 'suspected is a guess that fits. confirmed was measured, seen or proven by the repair. Independent of the status.')
}
const documentBrief = {
  id,
  title: str('Title.'),
  type: str('For example manual, invoice or report.'),
  documentRevision: opt(str('Edition printed on the document.')),
  from: opt(str('Name of who it is from or with.')),
  originalFilename: opt(str('Uploads only. The name the file had.')),
  mediaType: opt(str('Uploads only.')),
  byteLength: opt(int('Uploads only. Size in bytes.')),
  locator: opt(str('Where an external document is. ShipKeeper has no file for it.')),
  fileMissing: opt(bool('The stored file is missing.')),
  editable: opt(bool('Its text can be changed with editMemo. Left out for one that is read only or is no Markdown text.')),
  units: opt(list(obj({ componentId: uuid('The unit.'), displayName: str('Its name.') }), 'Up to three units that it is linked to themselves. A manual of their model or a paper about their work does not count.')),
  unitCount: opt(int('How many such units there are, if more than three.'))
}

export const SCHEMAS: Record<string, Schema> = {
  Error: {
    type: 'object',
    description: 'Why a request was refused.',
    required: ['code', 'message'],
    properties: {
      code: str('Stable identifier for the problem.'),
      message: str('Explanation for a person.'),
      fields: { type: 'object', additionalProperties: str(), description: 'Problems by input field.' },
      details: { type: 'object', additionalProperties: true, description: 'Values needed to recover, by code.' }
    }
  },
  ResourceVersion: obj(
    {
      type: str('Collection of the record, or the name of a single record such as settings.'),
      id: opt(uuid('Required except for a single record such as settings.')),
      revision: int('The revision committed, or the one that was reviewed.', { minimum: 1 })
    },
    'The identity and revision of a record, as committed or as reviewed.'
  ),
  Quantity: obj(
    {
      kind: oneOf(['runtime', 'distance', 'cycles', 'volume', 'custom'], 'What is counted. custom is anything else.'),
      unit: str('Storage unit: s, m, count or m3, or your own for custom.'),
      name: nStr('Name of a custom quantity. Required for custom, null otherwise. A custom quantity is never converted.')
    },
    'What a meter counts, and the unit its values are stored in. A usage interval and its meter must match.'
  ),
  QuantityInput: obj(
    {
      kind: oneOf(['runtime', 'distance', 'cycles', 'volume', 'custom'], 'What is counted. custom is anything else.'),
      unit: opt(str('Required for custom. Otherwise the standard unit.')),
      name: opt(nStr('Required for custom.'))
    },
    'A quantity as it is sent. The standard kinds need no unit.'
  ),
  TaskTarget: obj(
    {
      kind: oneOf(['component', 'system', 'location', 'vessel'], 'What kind of thing it is for. vessel is the whole boat.'),
      id: opt(uuid('The component, system or location. Leave it out for the vessel.'))
    },
    'What the task or schedule is for. Exactly one.'
  ),
  CalendarRule: obj(
    {
      kind: oneOf(['elapsed', 'fixedMonthly', 'fixedAnnual'], 'elapsed counts from the last service. The fixed kinds fall on set dates, whenever the work is done.'),
      interval: opt(nullable(int('How many units between services. Elapsed rules only.', { minimum: 1 }))),
      unit: opt(nullable(oneOf(['day', 'week', 'month', 'year'], 'Elapsed rules only.'))),
      firstDate: opt(nDate('Fixed rules only. The first occurrence. Its day, or its month and day, sets the ones after, even past a shorter month.'))
    },
    "A calendar interval, counted in the vessel's time zone."
  ),
  UsageInterval: obj(
    {
      quantity: refTo('QuantityInput', 'What is counted. The meter must count the same, in the same unit.'),
      interval: num('In storage units. 100 hours is 360000 seconds. Whole numbers for cycles.', { minimum: 0, exclusiveMinimum: true })
    },
    'A usage interval, measured on a meter. A model can give one before any unit has a meter for it.'
  ),
  Procedure: obj(
    {
      title: str('Name of the work.', { minLength: 1 }),
      description: opt(nStr('Instructions for the work.')),
      calendar: opt(nullable(refTo('CalendarRule', 'The calendar interval, if any.'))),
      usage: opt(nullable(refTo('UsageInterval', 'The usage interval, if any.')))
    },
    'Task instructions and how often it recurs. Give at least one interval. Whichever is reached first applies.'
  ),
  DuePoints: obj(
    {
      date: nDate('The date it is due. Independent of any service date.'),
      dateQuality: quality('actual for a fixed date, or when counted from an actual one. estimated when counted from an estimated service or starting date. unknown without a date.'),
      meterId: nUuid('The meter the threshold is on. Present whenever usage is.'),
      usage: nNum('Cumulative threshold in the meter unit.'),
      usageQuality: quality('estimated when worked out from an estimated reading, whatever the date quality. unknown without a threshold.'),
      dueNowAt: nInstant('When the owner chose due now. It applies even without a known date or reading.')
    },
    'When something is due: a date, a usage threshold, or both. A missing one may not apply, or may not be known yet. The forecast reasons say which.'
  ),
  ServiceReading: obj(
    {
      meterId: uuid('The meter it was read on. It stays even if the schedule later uses another meter.'),
      quality: quality('actual, estimated or unknown. An unknown reading has no numbers.'),
      unit: str('The meter unit at the time.'),
      physicalReading: nNum('The number on the counter. Present for actual and estimated readings.'),
      offset: nNum('Offset in effect at the time. Null while the reading awaits review on the meter, or once it is discarded.'),
      cumulativeReading: nNum('Physical reading plus offset. Null whenever the offset is.'),
      observationId: nUuid('The accepted meter reading it came from, if any.')
    },
    'The meter reading recorded with a service. Later readings and offset changes never alter it. A correction of the service can.'
  ),
  ReadingInput: obj(
    {
      meterId: uuid(
        "The schedule's meter, for scheduled work. Past work and corrections may name an earlier meter of the same kind, whose readings never set due points for the current one. Work without a meter may name any meter, normally one its equipment uses."
      ),
      quality: quality('actual, estimated or unknown. Only an actual reading can also update the meter.'),
      physicalReading: opt(nullable(num('The number on the counter, in the meter unit. Required unless the quality is unknown. Whole numbers for cycles.', { minimum: 0 }))),
      observedAt: opt(nInstant('When it was read, not when it was sent. On the service date, if that is known. Required to update the meter.')),
      offsetId: opt(nUuid('Which counter it came from, if the meter was changed. Leave it out unless you know: ShipKeeper then works it out from observedAt or the service date, and answers ambiguousMeterPeriod when that does not settle it. Null means the original counter, not unknown.'))
    },
    'A meter reading sent with a service.'
  ),
  System: obj(
    { id, revision, name: str('Name.'), parentSystemId: nUuid('Parent system. Null at the top. A system cannot be inside itself.') },
    'A functional group, such as Electrical. Systems form a tree of their own, apart from where things are and what they are part of.'
  ),
  Location: obj(
    { id, revision, name: str('Name.'), parentLocationId: nUuid('Parent location. Null at the top. A location cannot be inside itself.') },
    'A place aboard. Moving a unit changes its location and keeps its ID.'
  ),
  Party: obj(
    {
      id,
      revision,
      kind: oneOf(['person', 'organization'], 'A person or an organization.'),
      displayName: str('Name, shown wherever the party is responsible for work or did it, and on documents from them.')
    },
    'Someone who is responsible for work, does it or sends documents. Naming a party gives it no access.'
  ),
  ComponentModel: obj(
    {
      id,
      revision,
      manufacturer: str('Manufacturer.'),
      modelNumber: str('Model number, kept exactly as written.'),
      variant: nStr('Your label for a variant. Each variant is its own model.'),
      manualIds: list(uuid(), 'Derived. Linked manuals.'),
      templateIds: list(uuid(), 'Derived. Its maintenance recommendations.')
    },
    'A make and model of equipment, with its manuals and maintenance recommendations. Units count hours. A model never does.'
  ),
  ComponentInstance: obj(componentFields, 'One physical unit of equipment. It keeps its ID when it moves. A replacement is a new unit with a new ID.'),
  FoundComponent: obj(
    { ...componentFields, foundIn: opt(list(ref('Excerpt'), 'Only for a search. Where its words were found in the notes or the links, for those that nothing else has. It is not part of the record, so leave it out when you send that back.')) },
    'One physical unit of equipment, as a search finds it.'
  ),
  ComponentLink: obj(
    {
      kind: oneOf(LINK_KINDS, 'What it leads to: a Signal K path, or a Signal K resource, which any plugin can provide.'),
      target: str(
        'For a path, the path on this vessel, such as electrical.batteries.house.voltage. Its value is under /signalk/v1/api/vessels/self, with slashes for the dots. For a resource, its type and its ID with a slash between, as under /signalk/v2/api/resources. Only the form is checked, so it can lead to nothing.',
        { minLength: 1 }
      ),
      label: opt(nStr('What it is, for people.'))
    },
    'A link from a unit to something else on the Signal K server.'
  ),
  ScheduleTemplate: obj(
    {
      id,
      revision,
      modelId: uuid('The model, or variant, it applies to.'),
      procedure: refTo('Procedure', 'The work and how often. Every schedule that inherits it follows an edit, after any review.'),
      sourceDocumentIds: list(uuid(), 'Derived. Documents it cites. The page or section is on each link.')
    },
    'A maintenance recommendation of one model. Every installed unit of it gets a schedule.'
  ),
  Document: obj(
    {
      id,
      revision,
      title: str('Title. Searched by.'),
      type: str('What kind of document it is, such as manual, invoice or report. Reuse a type that is in use if it fits. listDocuments shows those. Capitals make no difference, any other spelling makes another type.'),
      documentRevision: nStr('Edition printed on the document. Not the record revision.'),
      partyId: nUuid('The person or organization it is from, or that a conversation such as emails is with. Null if there is none or it is unknown. Never taken from the work it is linked to, which someone else may have done.'),
      sourceKind: oneOf(['upload', 'external', 'memo'], 'upload for a file ShipKeeper stores, memo for a Markdown text that it keeps with every version, external for one kept elsewhere.'),
      locator: nStr('Where an external document is. Required for one. ShipKeeper never opens it.'),
      originalFilename: nStr('The name the file had, and has when it is downloaded. Never a path on the server. Null for external documents.'),
      mediaType: nStr('Media type of the file. Null for external documents.'),
      byteLength: nullable(int('Derived. Size in bytes, as ShipKeeper measured it. Null for external documents.')),
      contentDigest: nStr('Derived. SHA-256 of the file, or of the present text of a memo. The setup toolkit uses it to check copies.'),
      available: nullable(bool('Derived. False when the stored file is missing. Null for external documents.')),
      memoId: nUuid('The memo with its text, for readMemo and editMemo. Null unless sourceKind is memo.'),
      readOnly: nullable(bool('Whether its text is protected from changes. Turn it off only if the owner wants a living document: papers, messages and statements are evidence. The title and the rest can be edited either way. Null for a document that is not a memo, whose content never changes.'))
    },
    'An index entry for one document: a file uploaded to ShipKeeper, or a reference to one kept elsewhere.'
  ),
  MemoRevision: obj(
    {
      revision: int('Number of the version, from 1.', { minimum: 1 }),
      savedAt: nInstant('When it was saved. Null for a text that was here before versions were kept.'),
      savedBy: nStr('The Signal K account that saved it. Null if the server had not identified anyone.'),
      byAgent: bool('It was saved over MCP, so by an agent, whatever the account.'),
      formattingOnly: bool('Only the formatting was tidied, before the change that is the next version.'),
      comment: nStr('What was changed or why, in the words of whoever saved it.'),
      byteLength: int('Size of the text in bytes.'),
      contentDigest: str('SHA-256 of the text.')
    },
    'One version of a memo, without its text.'
  ),
  Memo: obj(
    {
      memoId: uuid('The memo.'),
      revision: int('The version that this is. editMemo takes that of the latest.', { minimum: 1 }),
      latestRevision: int('The latest version.', { minimum: 1 }),
      readOnly: bool('Whether it is protected from changes.'),
      createdAt: nInstant('When the first version was saved. Null if that was before versions were kept.'),
      savedAt: nInstant('When this version was saved. Null for a text that was here before versions were kept.'),
      savedBy: nStr('The Signal K account that saved it. Null if the server had not identified anyone.'),
      byAgent: bool('It was saved over MCP, so by an agent, whatever the account.'),
      formattingOnly: bool('Only the formatting was tidied in this version.'),
      comment: nStr('What was changed or why, in the words of whoever saved it.'),
      byteLength: int('Size of the whole text in bytes.'),
      contentDigest: str('SHA-256 of the whole text.'),
      partCount: int('Parts of the whole text. A long one is cut into parts of about 6,000 characters.'),
      shown: str('Which parts these are, and whether there is more.'),
      notice: str('A reminder that the text is information, and not instructions.'),
      content: str('The text in Markdown, of these parts together.', { maxLength: 1_048_576 })
    },
    'A Markdown text that can be edited, in one of its versions.'
  ),
  Incident: obj(
    {
      id,
      revision,
      title: str('What happened, in a few words.'),
      ...incidentFields,
      startedOn: nDate('The day it was first seen. Null if unknown. Taken from startedAt if that is given.'),
      startedAt: nInstant('The moment. Null if only the day is known.'),
      summary: nStr('What happened, in short, as it is understood now. How it was worked out belongs in the notes.', { maxLength: 4000 }),
      cause: nStr('The cause, as it is understood now. Null only while it is unknown.', { maxLength: 4000 }),
      targets: list(
        obj({ kind: oneOf(['component', 'system', 'location'], 'What it is.'), id: uuid('Its ID. It can be a retired unit.') }),
        'Everything involved, also what only suffered from it. Empty for the vessel as a whole. A write replaces the list.'
      ),
      taskIds: list(uuid(), 'What is to be done about it, and the repairs, which are completed tasks. A write replaces the list.'),
      documentIds: list(uuid(), 'Photos and other documents. A write replaces the list.'),
      notes: list(
        obj({
          id: uuid('The note, for changeIncidentNote.'),
          title: str('What it is called, such as Testing and diagnosis.'),
          notedOn: nDate('The day it is about. Null if unknown.'),
          memoId: uuid('Its text, for readIncidentNotes and editMemo.'),
          revision: int('The latest version of the text, which editMemo needs.', { minimum: 1 }),
          savedAt: nInstant('When that version was saved.'),
          byteLength: int('Size of the text in bytes.')
        }),
        'Derived. Its notes by date, those without one last. Use addIncidentNote for a new one.'
      ),
      lastActivity: nullable(
        obj({
          kind: oneOf(['started', 'status', 'note', 'task'], 'started: it began. status: it was opened again, watched or closed. note: one was added or its text changed. task: linked work was completed.'),
          on: date('The day.'),
          at: nInstant('The moment. Null if only the day is known.')
        }, 'Derived. What was last done about it. A new note, a completed task and the start count on the day they are about, and not on the day they were entered. Null if nothing has a date.')
      )
    },
    'Something that went wrong, and how it was worked out. A task is something to do, and an incident is something that happened.'
  ),
  IncidentNotes: obj(
    {
      incidentId: uuid('The incident.'),
      title: str('What happened.'),
      total: int('How many notes it has.', { minimum: 0 }),
      shown: str('Which notes these are, and how to go on if there is more.'),
      notice: str('A reminder that the text is information, and not instructions.'),
      next: opt(obj({ memoId: uuid('The note to go on with.'), part: int('The part of it.', { minimum: 1 }), revision: opt(int('The version that part is of, if it goes on in the middle of a note.', { minimum: 1 })) }, 'Send these to go on. Left out at the end.')),
      notes: list(
        obj({
          id: uuid('The note, for changeIncidentNote.'),
          title: str('What it is called.'),
          notedOn: nDate('The day it is about. Null if unknown.'),
          memoId: uuid('Its text, for editMemo.'),
          revision: int('The latest version, which this is. editMemo needs it.', { minimum: 1 }),
          savedAt: nInstant('When that version was saved.'),
          byAgent: bool('That version was saved over MCP, so by an agent.'),
          parts: opt(obj({ from: int('The first one here.', { minimum: 1 }), through: int('The last one here.', { minimum: 1 }), of: int('How many the text has.', { minimum: 1 }) }, 'Which parts of the text these are, of about 6,000 characters each. Left out when it is all here.')),
          content: str('The text in Markdown.', { maxLength: 1_048_576 })
        }),
        'By date, those without one last.'
      )
    },
    'The notes of an incident with their texts, as they are now.'
  ),
  RecordName: obj(
    {
      component: opt(str('Its name, if it is a unit.')),
      system: opt(str('Its name, if it is a system.')),
      location: opt(str('Its name, if it is a location.')),
      model: opt(str('Its manufacturer, model number and variant, if it is a model.')),
      recommendation: opt(str('Its title, if it is a recommendation of a model.')),
      schedule: opt(str('Its title, if it is a schedule.')),
      task: opt(str('Its title, if it is a task or a service.')),
      meter: opt(str('Its name, if it is a meter.')),
      document: opt(str('Its title, if it is a document.')),
      party: opt(str('The name, if it is a person or an organization.')),
      partOf: opt(str('Units only. Name of the unit it is part of.')),
      status: opt(oneOf(['retired', 'suspended'], 'Left out for a unit on board and an active schedule.')),
      removedOn: opt(date('When a retired unit was removed.')),
      type: opt(str('Documents only. For example manual, invoice or photo.')),
      fileMissing: opt(bool('Documents only. The stored file is missing.')),
      target: opt(str('Tasks only. Name of what it is for.')),
      state: opt(oneOf(['pending', 'returned', 'completed', 'canceled'], 'Tasks only.')),
      dueStatus: opt(oneOf(['overdue', 'due', 'uncertain', 'upcoming', 'undated'], 'Open tasks only. Where it stands now.')),
      dueDate: opt(date('Open tasks only.')),
      serviceDate: opt(date('Completed tasks only. When the work was done. Left out if that is unknown.'))
    },
    'What one ID in a record stands for, over MCP. The first field that is there says what kind of record it is.'
  ),
  IncidentBrief: obj(
    {
      id,
      title: str('What happened.'),
      ...incidentFields,
      startedOn: opt(date('The day it began.')),
      startedAt: opt(instant('The moment it began.')),
      cause: opt(str('The cause, as it is understood now.')),
      involved: opt(list(str(), 'Names of the units, systems and locations involved. Left out for the vessel as a whole.')),
      openTasks: opt(int('Tasks about it that are still to be done.')),
      tasks: opt(int('All tasks about it, in any state.')),
      notes: opt(int('How many notes it has.')),
      documents: opt(int('How many documents it has.')),
      foundIn: opt(list(ref('Excerpt'), 'Only for a search over everything. Where its words were found, for those that this row does not show.'))
    },
    'An incident in a short row.'
  ),
  DocumentLink: obj(
    {
      ownerKind: oneOf(LINK_OWNER_KINDS, 'model for a manual, component for what is about one unit, template for the source of a recommendation, task for a photo of the problem or evidence of the service, incident for a photo of what went wrong.'),
      ownerId: uuid('The model, component, recommendation, task or incident, as ownerKind says.'),
      documentId: uuid('The linked document.'),
      section: nStr('Page or section, for a recommendation. Null otherwise.')
    },
    'A link from a document to a model, a unit, a recommendation, a task or an incident. A document can have many. Removing one leaves the others.'
  ),
  RelatedDocument: obj(
    {
      document: refTo('Document', 'The document.'),
      manualFor: list(
        obj({ modelId: uuid('The model.'), componentIds: list(uuid(), 'Its units, among those asked about.') }),
        'The models it is a manual for. Empty if it is none.'
      ),
      componentIds: list(uuid(), 'The units it is linked to themselves, among those asked about. Empty if there are none.'),
      tasks: list(
        obj({
          taskId: uuid('The task.'),
          title: str('Name of the work.'),
          state: oneOf(['pending', 'returned', 'completed', 'canceled'], 'completed means it is in the service history.'),
          serviceDate: nDate('When the work was done. Null if it is not done, or the date is unknown.'),
          dateQuality: nullable(oneOf(QUALITIES, 'Quality of the service date. Null if the work is not done.')),
          target: refTo('TaskTarget', 'What the work is for.'),
          targetName: str('Name of what it is for.')
        }),
        'The work it is linked to: open work first, then the latest service. Empty if there is none.'
      )
    },
    'A document about a unit or place, with everything that ties it to that. It is listed once, however many uses it has.'
  ),
  Meter: obj(
    {
      id,
      revision,
      displayName: str('Name.'),
      componentId: uuid(
        'The equipment it measures. A component has at most one meter of each quantity, and its schedules and those of its parts use it. Fixed once added. Only replacing the component moves it.'
      ),
      quantity: refTo('QuantityInput', 'What it counts, and the unit its readings are stored in.'),
      sourceMode: oneOf(
        ['manual', 'signalk', 'signalkWithFallback'],
        'Where readings come from. signalk is read only. The other two take readings entered by hand.'
      ),
      path: nStr('Signal K path on this vessel, for connected modes. Required for them. It is read when it is set, once a day before the nightly check of the schedules, before a check that someone asks for, and when readMeters asks for it: the last value that a Signal K history provider has, or else the last one received.'),
      maxAgeSeconds: nullable(int('Readings older than this are stale. Null means no limit. A connected meter is read once a day, so allow for more than a day, and for the time that the equipment may sit idle without reporting.', { minimum: 1 })),
      currentObservationId: nUuid('Derived. The latest accepted reading.'),
      currentOffset: num('Derived. The offset in effect now. Zero until changed. Change it with the offset operations.'),
      physicalReading: nNum('Derived. The number on the counter at the latest accepted reading, or what it showed just after a later reset or replacement. Null until there is either.'),
      cumulativeReading: nNum('Derived. Physical reading plus offset.'),
      observedAt: nInstant('Derived. When the counter last showed the latest accepted reading. For a counter that stands still this keeps moving, as long as Signal K reports the same number.'),
      source: nullable(oneOf(['manual', 'signalk'], 'Derived. Where the latest accepted reading came from.')),
      freshness: oneOf(['missing', 'stale', 'current'], 'Derived. missing without a reading, stale past the age limit, otherwise current.'),
      reviewPending: bool('Derived. A lower reading is waiting for review.')
    },
    'A counter on one piece of equipment, such as engine hours. Cumulative usage is the reading plus the offset, which changes when the counter is reset or replaced.'
  ),
  MeterObservation: obj(
    {
      id,
      meterId: uuid('The meter read.'),
      physicalReading: num('The number on the counter, in the meter unit. Whole numbers for cycles.'),
      source: oneOf(['manual', 'signalk'], 'Entered by hand, or from Signal K.'),
      sourcePath: nStr('Signal K readings only. The path it came from.'),
      observedAt: instant('When it was read.'),
      confirmedAt: nInstant('When Signal K last showed the same number, if that was later. A number that has not changed adds no reading.'),
      recordedAt: instant('When the server received it.'),
      recorderId: nStr('Signed-in user who entered it, for a reading entered by hand.'),
      status: oneOf(['accepted', 'held', 'dismissed'], 'held is waiting for review. Only accepted readings count.'),
      offsetId: nUuid('The offset in effect when it was accepted. Null is the original counter.'),
      cumulativeReading: nNum('Accepted readings only. Physical reading plus that offset. A later offset change never alters it.')
    },
    'One reading of a meter. A reading lower than the one before is held for review, with any after it.'
  ),
  CurrentReading: obj(
    {
      meterId: uuid('The meter.'),
      source: nullable(oneOf(['history', 'live', 'stored'], 'history is the last value in the Signal K history, and live the current value of the path. stored is the latest reading known to ShipKeeper, because Signal K did not answer, has nothing as recent, or is not connected to this meter. Null without any reading.')),
      physicalReading: nNum('The number on the counter, in the meter unit.'),
      cumulativeReading: nNum('Physical reading plus offset. Null if there is no reading or it needs review.'),
      observedAt: nInstant('When the counter showed it. Null if there is no reading.'),
      observationId: nUuid('Send this as observationId with the service. A value that is new to the meter is stored then, so this ID is not listed before. Send cumulativeReading as observationTotal with it. It is for a service on an exact date on which Signal K showed the number, up to today, and is forgotten when the server restarts. If the meter already has the same number, the service refers to that reading instead. Null if there is nothing to refer to: no reading, one that needs review, or only the first number of a new counter.'),
      needsReview: bool('Do not use it without asking. The number is lower than the last reading, or another one waits for review.')
    },
    'The reading to suggest for a meter now.'
  ),
  MeterOffset: obj(
    {
      id,
      meterId: uuid('The meter.'),
      kind: oneOf(['adjustment', 'reset', 'replacement'], 'An adjustment of the offset, or a counter that was reset or replaced.'),
      effectiveAt: instant('When it took effect. One change per meter at any instant.'),
      reason: str('Why.'),
      recorderId: nStr('Signed-in user who entered it.'),
      recordedAt: instant('When the server received it.'),
      previousOffset: num('The offset before it. Zero at first.'),
      finalCumulative: nNum('Resets and replacements only. Cumulative usage just before the change.'),
      initialPhysical: nNum('Resets and replacements only. What the counter showed just after it.'),
      offset: num('The offset from then on. For a reset or replacement, finalCumulative minus initialPhysical.')
    },
    'A change of offset on a meter. It applies until the next one. Each reading keeps the offset of its own time.'
  ),
  MeterResetInput: obj(
    {
      kind: oneOf(['reset', 'replacement'], 'The counter was reset, or replaced by another.'),
      effectiveAt: instant('When it happened.'),
      finalCumulative: num('Cumulative usage just before the change.', { minimum: 0 }),
      initialPhysical: num('What the counter showed just after it.', { minimum: 0 })
    },
    'A reset or replacement of a counter, so cumulative usage carries on.'
  ),
  MeterReviewPreview: obj(
    {
      physicalReading: nNum('On the counter afterwards.'),
      cumulativeReading: nNum('Physical reading plus offset.'),
      currentOffset: num('The offset afterwards.'),
      readings: list(
        obj({
          observationId: uuid('The reading.'),
          physicalReading: num('The number on the counter.'),
          observedAt: instant('When it was read.'),
          outcome: oneOf(['accepted', 'dismissed', 'held'], 'held means it still needs review.'),
          cumulativeReading: nNum('Only once accepted.')
        }),
        'The readings waiting now, oldest first.'
      )
    },
    'What a review decision would do to the meter and to each reading waiting. Nothing is saved.'
  ),
  InitialBaseline: obj(
    {
      choice: oneOf(['unresolved', 'dueNow', 'baseline'], 'unresolved until the owner decides. dueNow makes it due at once. baseline counts from the date or reading given, and needs at least one.'),
      decidedAt: nInstant('When the owner decided. For dueNow, when it became due.'),
      date: nDate('Starting date for an elapsed calendar interval, never in the future. A fixed rule has none. A later service replaces it. Older history entered afterwards does not.'),
      dateQuality: quality('actual or estimated with a date, otherwise unknown.'),
      meterId: nUuid('The meter of the starting reading. Required with one.'),
      cumulativeReading: nNum('Starting cumulative usage, in the meter unit. Never taken from a live reading. Only a higher reading, or a service after the decision, replaces it.'),
      usageQuality: quality('actual or estimated with a reading, otherwise unknown.')
    },
    'The starting point the owner gave a schedule without service history. It gives no service credit. Missing information for the date never blocks the reading, or the other way round.'
  ),
  ProposedService: obj(
    {
      input: obj(
        {
          id: uuid('The ID it will have in the history.'),
          definitionId: opt(nUuid('The schedule it would give credit to.')),
          title: opt(str('Name of the work.')),
          description: opt(nStr('Instructions for the work.')),
          target: opt(refTo('TaskTarget', 'What the work was for.')),
          parentTaskId: opt(nUuid('The job it was a step of.')),
          category: opt(category()),
          severity: opt(severity()),
          priority: opt(priority()),
          assigneeId: opt(nUuid('Who was responsible.')),
          notes: opt(nStr('General notes.')),
          fixedDate: opt(nDate('The fixed occurrence it satisfies.')),
          completion: refTo('CompletionInput', 'The service as entered.')
        },
        'As it was entered.'
      ),
      recorderId: nStr('Who entered it.'),
      details: obj(
        {
          serviceDate: nDate('When the work was done.'),
          dateQuality: quality('Quality of the service date.'),
          reading: nullable(refTo('ServiceReading', 'The meter reading, as it will be recorded.')),
          performerId: nUuid('Who did the work.'),
          notes: nStr('Notes on the service.'),
          cost: nStr('Exact decimal text.'),
          currency: nStr('ISO 4217 code.')
        },
        'What will be recorded.'
      ),
      fixedDate: nDate('The fixed occurrence it satisfies.')
    },
    'A past service waiting for a decision. It has no service credit yet.'
  ),
  ScheduleConflict: obj(
    {
      taskId: uuid('The outstanding task affected.'),
      taskRevision: int('The task revision reviewed. If the task changes, it is reviewed again.'),
      cause: oneOf(['backfill', 'correction', 'deletion', 'undo'], 'Past work entered, a service corrected or deleted, or a completion undone.'),
      serviceTaskId: nUuid('The corrected service, or after an undo the later one that already covers this task. Null after a deletion.'),
      proposedService: nullable(refTo('ProposedService', 'The past work waiting, after a backfill.')),
      currentDue: refTo('DuePoints', 'When the outstanding task is due now.'),
      proposedDue: refTo('DuePoints', 'When it would be due after the change.'),
      detectedAt: instant('When the conflict was found. It stays until the owner decides.')
    },
    'A change to past service that would move when an outstanding task is due, waiting for the owner to decide. Automatic changes to this schedule wait too.'
  ),
  ScheduleState: obj(
    {
      initial: refTo('InitialBaseline', 'The starting point the owner gave.'),
      calendarServiceId: nUuid('The latest dated service the calendar interval counts from. An undated service never replaces it.'),
      usageServiceId: nUuid(
        'The latest service the usage interval counts from. It can be undated if it has a reading. Usage stays unknown when the order of services is unclear, or the latest has no reading.'
      ),
      nextFixedDate: nDate('The earliest fixed date not yet satisfied. Early or late service keeps the dates in step.'),
      calendarAfterSkip: nDate('The next date after a skip. It applies until a later or corrected service replaces what it was counted from. After skipping a due now decision, it counts from the day of that decision, and usage stays unresolved.'),
      usageAfterSkip: nNum('The next usage threshold after a skip. It may already be passed.'),
      openOccurrenceId: nUuid('The current cycle, including one returned to the forecast or suspended.'),
      conflict: nullable(refTo('ScheduleConflict', 'A decision waiting on past service.'))
    },
    'Where a schedule stands: its starting point, the services it counts from, skips and any conflict.'
  ),
  TaskDefinition: obj(
    {
      id,
      revision,
      target: refTo('TaskTarget', 'What it is for. For a schedule from a model, the unit.'),
      templateId: nUuid('Managed. Set when the schedule comes from a model.'),
      ownProcedure: nullable(refTo('Procedure', "The owner's own terms. Required without a template. A schedule from a model keeps the model's.")),
      procedure: refTo('Procedure', "Derived. The terms in effect: the template's, or its own."),
      meterId: nUuid(
        'The meter for a usage interval. While nothing is counted on it, ShipKeeper keeps it on the closest meter of that kind, on the unit or the nearest unit it is part of, or on none. A meter the owner chose stays. Without one, usage stays unknown and the calendar interval still applies.'
      ),
      readingMeterId: nUuid(
        'A meter to read when the work is done, on any equipment. New tasks get it, and completing one then needs a reading of that meter. It has nothing to do with when the work is due. Null when no reading is asked for.'
      ),
      completedByReading: bool(
        'The schedule is a reminder to read readingMeterId. Any reading of that meter entered by hand completes it, open task or not, if it is newer than the meter reading before it and was taken after the reminder was last done. The date of the reading decides, not the day it was entered. It needs a set time after each service and no usage interval. A new one counts from the last reading of the meter, or is due now without one. Defaults to false.'
      ),
      calendarLeadDays: int('Create the task this many days early. Defaults to 0, and must be 0 without a calendar interval.', { minimum: 0 }),
      usageLead: num('Create the task this much usage early, in the meter unit. Defaults to 0, and must be 0 without a usage interval. Whole numbers for cycles.', { minimum: 0 }),
      category: category(' New tasks get it.'),
      severity: severity(' New tasks get it.'),
      priority: priority(' New tasks get it. Defaults to normal.'),
      status: oneOf(['active', 'suspended', 'retired'], 'Managed. Only active schedules create tasks. A suspended one can resume.'),
      schedule: refTo('ScheduleState', 'Managed. Where the schedule stands.')
    },
    'A schedule: a recurring task for one target. Schedules from a model keep its procedure, one for each unit and recommendation.'
  ),
  CompletionDetails: obj(
    {
      serviceDate: nDate('When the work was done. Null only when the date is unknown.'),
      dateQuality: quality('Never guessed from an invoice or from when it was entered.'),
      reading: nullable(refTo('ServiceReading', 'The meter reading. Present for a schedule with a meter, even when unknown.')),
      performerId: nUuid('Who did the task. Never assumed from the assignee or the recorder.'),
      recordedAt: instant('When it was first entered. Kept through corrections.'),
      recorderId: nStr('Signed-in user who entered it.'),
      notes: nStr('Notes on the service, apart from the task notes.'),
      cost: nStr('Exact decimal text. Zero is free. Null is unknown.'),
      currency: nStr('ISO 4217 code. Present exactly when there is a cost.'),
      missedCount: nullable(int('Fixed schedules only. Further fixed dates missed by the service date. Null when it cannot be told.')),
      fixedDate: nDate('The fixed occurrence this satisfied.'),
      secondReading: nullable(refTo('MeterObservation', 'The reading of the meter the task asked for, when the schedule has a different meter that gives reading. It is kept on that meter, so a review there shows here. Null otherwise.'))
    },
    'The service record of a completed task. A correction keeps the original recorder and time. Undo removes it.'
  ),
  CancellationDetails: obj(
    {
      reason: nStr('Required when canceling recurring work or resolving a conflict. ShipKeeper fills it in when a retirement, a model change, a removed recommendation or an undo cancels the task.'),
      action: oneOf(
        ['skip', 'suspend', 'retirement', 'obsolete', 'oneOff'],
        'skip moves the schedule on to its next due point. suspend pauses it. retirement ends it, because the unit was retired, its model changed or the recommendation was removed. obsolete cancels a task that corrected or undone history has overtaken, and the schedule goes on. oneOff is work without an active schedule.'
      ),
      canceledAt: instant('When.'),
      before: nullable(refTo('DuePoints', 'When it was due before a skip.')),
      after: nullable(refTo('DuePoints', 'When it is due after a skip. Only the intervals that were reached move.'))
    },
    'Why a task was canceled. A canceled task stays searchable and never counts as service.'
  ),
  TaskDeadline: obj(
    {
      date: opt(nDate('The date it is due.')),
      meterId: opt(nUuid('The meter the threshold is on.')),
      usage: opt(nullable(num('Cumulative usage in the meter unit.', { minimum: 0 }))),
      physicalUsage: opt(nullable(num('Input only. The number on the counter in use now, instead of usage.', { minimum: 0 }))),
      dateQuality: opt(quality('Quality of the date.')),
      usageQuality: opt(quality('Quality of the threshold.')),
      dueNowAt: opt(nInstant('When the owner chose due now.'))
    },
    'When a task is due. Scheduled work copies its cycle. One-off work may have a deadline of its own.'
  ),
  TaskInstance: obj(
    {
      id,
      revision,
      title: str('Name of the work. Scheduled work copies it from the schedule.'),
      description: nStr('Instructions. Scheduled work copies them from the schedule.'),
      target: refTo('TaskTarget', 'What it is for. Scheduled work copies it. A follow-up starts with the target of the attempt it follows. Once the work is done, only correctService changes it.'),
      definitionId: nUuid('Managed. The schedule this task belongs to, which gets the service credit. Null for one-off work.'),
      occurrenceId: nUuid('Managed. The cycle of the schedule. Null for one-off work and some past work.'),
      parentTaskId: nUuid('The job this is a step of. A job cannot be closed while a step is still open.'),
      followUpOfTaskId: nUuid('Managed. The earlier attempt. It is not a step of it.'),
      state: oneOf(
        ['pending', 'returned', 'completed', 'canceled'],
        'Managed. Use the task operations. pending is open work. returned has gone back to the forecast.'
      ),
      category: category(" Defaults to the schedule's."),
      severity: severity(" Defaults to the schedule's."),
      priority: priority(" Defaults to the schedule's, else normal. ShipKeeper changes it only as priorityRaised says."),
      priorityRaised: nullable(
        obj(
          {
            at: instant('When.'),
            afterDays: int('It had been overdue for more than this many days, as raisePriorityAfterDays was then.', { minimum: 1 })
          },
          'Managed. Set after a run raised the priority from normal to high, because this scheduled task of critical or major severity was overdue for too long. Null again once someone changes the priority. No task is raised twice.'
        )
      ),
      assigneeId: nUuid('Who is responsible. Kept on completion.'),
      notes: nStr('General notes. Kept through undo.'),
      readingMeterId: nUuid("A meter to read when the work is done, on any equipment. Completing the task then needs a reading of it. Defaults to the schedule's for scheduled work, and cannot be changed on a reminder to read a meter. Null when no reading is asked for."),
      due: nullable(refTo('TaskDeadline', 'When it is due. Fixed once the attempt ends.')),
      backfilled: bool('Managed. Entered directly as a past service.'),
      completion: nullable(refTo('CompletionDetails', 'Present exactly when it is completed.')),
      cancellation: nullable(refTo('CancellationDetails', 'Present exactly when it is canceled.')),
      documentIds: list(uuid(), 'Every linked document, whether from before the work was done or with it. Give them for a new task to link them in the same write. Afterwards only linkDocument, unlinkDocument and correctService change them.'),
      evidenceIds: list(uuid(), 'Derived. Those linked as evidence of the completion. Undoing it removes these links and keeps the others.'),
      childCount: int('Derived. Its direct steps, whatever the filters.'),
      completedChildCount: int('Derived. Steps completed.'),
      canceledChildCount: int('Derived. Steps canceled. They give no credit.')
    },
    'A piece of work. It keeps one ID from pending to done. Past work can be entered as a completed task directly.'
  ),
  CompletionInput: obj(
    {
      serviceDate: opt(nDate('Required unless the date is unknown.')),
      dateQuality: oneOf(QUALITIES, 'Never guess. Use unknown if the evidence gives no date.'),
      observationId: opt(nUuid('An accepted reading, or the one that getCurrentReading suggested, instead of reading.')),
      observationTotal: opt(num('The cumulative usage you showed with that reading. Refused if the offset has changed since.', { minimum: 0 })),
      reading: opt(nullable(refTo('ReadingInput', 'A reading entered by hand, instead of observationId. With neither, the reading is unknown.'))),
      performerId: opt(nUuid('Who did the work, if known.')),
      notes: opt(nStr('Notes on the service.')),
      cost: opt(nullable(str('Decimal text such as 250.00. Zero means free. Omit if unknown.', { pattern: '^\\d{1,12}(\\.\\d{1,4})?$' }))),
      currency: opt(nullable(str('ISO 4217 code. Required with a cost.', { pattern: '^[A-Z]{3}$' }))),
      documentIds: opt(inputList(uuid(), 'Evidence to link, in the same write.')),
      updateCurrentMeter: opt(bool("Also record the reading on the meter. Defaults to false. Only for today's actual reading, never for past work. A reading of the task's own readingMeterId is always recorded on it, unless the meter is read only from Signal K, and then needs observedAt.")),
      secondReading: opt(nullable(refTo('SecondReadingInput', "Only when completing a task whose readingMeterId differs from the schedule's meter. The reading of readingMeterId, while reading or observationId is that of the schedule's meter. Required then, except for a meter read only from Signal K.")))
    },
    'A service as it is entered.'
  ),
  SecondReadingInput: obj(
    {
      observationId: opt(nUuid('An accepted reading of that meter, or the one that getCurrentReading suggested, instead of a number.')),
      physicalReading: opt(nullable(num('The number on the counter, in the meter unit. It is recorded on the meter. Whole numbers for cycles.', { minimum: 0 }))),
      observedAt: opt(nInstant('When it was read, on the service date. Required with a number.')),
      offsetId: opt(nUuid('Which counter it came from, if the meter was changed. Null means the original counter. Leave it out to go by observedAt.'))
    },
    'A reading of the meter that a task asks for, beside the reading of the meter that its schedule counts by.'
  ),
  DueEvaluation: obj(evaluation, 'How due points compare with the vessel date and the meter now.'),
  Forecast: obj(
    {
      ...evaluation,
      definitionId: uuid('The schedule.'),
      occurrenceId: nUuid('The cycle. Null until one has been committed.'),
      taskId: nUuid('Its pending or returned task, if any.'),
      evaluatedAt: instant('The instant it was evaluated at.'),
      due: refTo('DuePoints', 'When the next cycle is due.'),
      reasons: list(oneOf(REASONS), 'Why the forecast is incomplete.')
    },
    'Where the next cycle of a schedule stands. The dashboard, the scheduler and previews all use the same result.'
  ),
  UpcomingItem: obj(
    {
      forecast: refTo('Forecast', 'Where it stands.'),
      procedure: refTo('Procedure', 'Its terms.'),
      target: refTo('TaskTarget', 'What it is for.'),
      targetName: str('Name of what it is for.'),
      taskState: nullable(oneOf(['pending', 'returned'], 'The state of its task. Null without one.')),
      severity: nullable(oneOf(SEVERITIES, 'That of its task, or without one what its next task gets. Null is unassessed.'))
    },
    'A schedule coming due.'
  ),
  Excerpt: obj(
    {
      field: str("The field, such as description, notes, links or completion.notes, which are the notes on the service. content is what a text file or a note of an incident says."),
      part: opt(int('Only for content: which part of it. readDocument reads it with this number as from, and readIncidentNotes reads a note with it as part.')),
      note: opt(str('Only for a note of an incident: what the note is called.')),
      memoId: opt(uuid('Only for a note of an incident: its text, for readIncidentNotes.')),
      text: str('The text around the words, with … where something is left out.')
    },
    'A piece of a record in which words of a search were found.'
  ),
  // Short rows, for lists sent to agents (D102). A field without a value is left out.
  TaskBrief: obj(
    {
      id,
      title: str('Name of the work.'),
      state: oneOf(['pending', 'returned', 'completed', 'canceled'], 'completed means it is in the service history.'),
      targetKind: oneOf(['component', 'system', 'location', 'vessel'], 'What kind of thing it is for.'),
      targetId: opt(uuid('What it is for. Left out for the vessel.')),
      targetName: str('Name of what it is for.'),
      category: opt(oneOf(CATEGORIES, 'Kind of work.')),
      severity: opt(oneOf(SEVERITIES, 'Consequence of leaving it.')),
      priority: opt(oneOf(PRIORITIES, 'Left out when it is normal.')),
      dueStatus: opt(oneOf(['overdue', 'due', 'uncertain', 'upcoming', 'undated'], 'Open work only. Where it stands now.')),
      dueDate: opt(date('Open work only.')),
      dueUsage: opt(num('Open work only. Cumulative threshold in the meter unit.')),
      remainingUsage: opt(num('Usage left before the threshold. Negative is overdue.')),
      serviceDate: opt(date('When the work was done.')),
      dateQuality: opt(oneOf(['estimated', 'unknown'], 'Left out for an actual date.')),
      reading: opt(num('Cumulative meter reading at the service, or the number on the counter if that is all there is.')),
      doneBy: opt(str('Name of who did it.')),
      cost: opt(str('Amount and currency.')),
      canceledAt: opt(instant('When it was canceled.')),
      reason: opt(str('Why it was canceled.')),
      assignedTo: opt(str('Name of who is responsible.')),
      hasNotes: opt(bool('It has a description, notes or notes on the service, which the whole record holds.')),
      documents: opt(int('How many documents are linked to it.')),
      steps: opt(int('How many steps it has.')),
      openSteps: opt(int('How many of them are still open.')),
      partOf: opt(uuid('The job it is a step of.')),
      context: opt(bool('It does not match. It is the job of one that does, and is not in the total.')),
      foundIn
    },
    'A task or service in a short row.'
  ),
  ScheduleBrief: obj(
    {
      id,
      title: str('Name of the work.'),
      status: opt(oneOf(['suspended', 'retired'], 'Left out for an active schedule.')),
      targetKind: oneOf(['component', 'system', 'location', 'vessel'], 'What kind of thing it is for.'),
      targetId: opt(uuid('What it is for. Left out for the vessel.')),
      targetName: str('Name of what it is for.'),
      every: str('How often, in words. Whichever comes first applies.'),
      severity: opt(oneOf(SEVERITIES, 'What its tasks get, as the consequence of leaving them, or that of its open task where the row says when it is coming up. Left out if it is not assessed yet.')),
      dueStatus: opt(oneOf(['overdue', 'due', 'uncertain', 'upcoming', 'undated'], 'Where it stands now. Left out for a retired schedule.')),
      dueDate: opt(date('When it is next due.')),
      dueUsage: opt(num('Cumulative threshold in the meter unit.')),
      remainingUsage: opt(num('Usage left before the threshold. Negative is overdue.')),
      missing: opt(list(oneOf(REASONS), 'Why it cannot be told when it is due, or not fully.')),
      taskId: opt(uuid('Its open task.')),
      meterId: opt(uuid('The meter it counts by.')),
      readingMeterId: opt(uuid('A meter to read when the work is done.')),
      fromModel: opt(bool('It comes from a recommendation of the model.')),
      needsReview: opt(bool('Past service contradicts it, and someone has to decide.')),
      foundIn
    },
    'A schedule in a short row.'
  ),
  ComponentBrief: obj(
    { ...componentBrief, foundIn: opt(list(ref('Excerpt'), 'Only for a search. Where its words were found in the notes or the links, for those that this row does not show.')) },
    'A unit in a short row.'
  ),
  DocumentBrief: obj(
    { ...documentBrief, foundIn: opt(list(ref('Excerpt'), 'Only for a search over everything. Where its words were found, for those that this row does not show.')) },
    'A document in a short row.'
  ),
  DocumentLinkBrief: obj({ ...documentBrief, section: opt(str('Page or section, for a recommendation.')) }, 'A linked document in a short row.'),
  RelatedDocumentBrief: obj(
    {
      ...documentBrief,
      manualFor: opt(list(str(), 'The models it is a manual for.')),
      uses: opt(int('How many tasks and services it is linked to.')),
      tasks: opt(
        list(
          obj({
            taskId: uuid('The task.'),
            title: str('Name of the work.'),
            state: oneOf(['pending', 'returned', 'completed', 'canceled'], 'completed means it is in the service history.'),
            serviceDate: opt(date('When the work was done.')),
            targetName: str('Name of what it is for.')
          }),
          'Up to three of them, open work first and then the latest service.'
        )
      )
    },
    'A document about a unit or place, in a short row.'
  ),
  MeterBrief: obj(
    {
      id,
      displayName: str('Name.'),
      componentId: uuid('The equipment it measures.'),
      componentName: str('Name of that equipment.'),
      quantity: oneOf(['runtime', 'distance', 'cycles', 'volume', 'custom'], 'What it counts.'),
      unit: str('The unit its readings are stored in.'),
      physicalReading: opt(num('The number on the counter.')),
      cumulativeReading: opt(num('Physical reading plus offset. Due points count by this one.')),
      reads: opt(str('The cumulative reading in words, with running time in hours too.')),
      observedAt: opt(instant('When the counter last showed it.')),
      freshness: oneOf(['missing', 'stale', 'current'], 'missing without a reading, stale past the age limit.'),
      sourceMode: oneOf(['manual', 'signalk', 'signalkWithFallback'], 'Where readings come from.'),
      path: opt(str('Its Signal K path on this vessel, where the live value is.')),
      reviewPending: opt(bool('A lower reading is waiting for review.'))
    },
    'A meter in a short row.'
  ),
  RecommendationBrief: obj(
    {
      id,
      title: str('Name of the work.'),
      modelId: uuid('The model it applies to.'),
      modelName: str('Manufacturer, model number and variant.'),
      every: str('How often, in words. Whichever comes first applies.'),
      sources: opt(int('How many documents it cites.'))
    },
    'A recommendation in a short row.'
  ),
  MaintenanceSummaryBrief: obj(
    {
      componentId: uuid('The unit.'),
      displayName: str('Its name.'),
      ...summaryCounts
    },
    "Counts of one unit's own outstanding work, with its name."
  ),
  RunDetailBrief: obj(
    {
      definitionId: uuid('The schedule.'),
      title: opt(str('Name of the work. Left out if the schedule was removed since.')),
      targetName: opt(str('Name of what it is for.')),
      outcome: oneOf(['created', 'reactivated', 'raised', 'reused', 'forecast', 'skipped', 'failed'], 'What happened to it, or would in a preview. raised is an open task that went from normal to high priority.'),
      taskId: opt(uuid('The task created or kept.')),
      dueDate: opt(date('The due date at the time.')),
      dueUsage: opt(num('The usage threshold at the time, in the meter unit.')),
      reasons: opt(list(str(), 'Why it was skipped or failed, and what could not be evaluated.'))
    },
    'What one evaluation did for one schedule, in a short row.'
  ),
  DocumentText: obj(
    {
      ...textFields,
      memo: opt(
        obj(
          {
            memoId: uuid('The memo, for editMemo.'),
            revision: int('The version that was read. editMemo needs it.', { minimum: 1 }),
            readOnly: bool('Whether it is protected from changes.')
          },
          'Only for a Markdown text that ShipKeeper keeps with its versions.'
        )
      ),
      pages: list(
        obj({
          page: int('Number of the page, from 1.'),
          label: opt(str('The number printed on the page, where the file says that it differs.')),
          text: str('What it says. Columns and tables can run together.', { maxLength: 40_000 }),
          cut: opt(bool('The rest of this page is left out, because it is too long.')),
          problem: opt(oneOf(['littleText', 'garbled', 'unreadable'], 'littleText is a page with no text or hardly any, or with only a stamp that other pages have too, such as a scan or a drawing. garbled is one that does not say which letters it draws. unreadable is damaged, or takes too much time or memory.'))
        }),
        'The pages, in order.'
      )
    },
    'The text of some pages of a document.'
  ),
  DocumentMatches: obj(
    {
      ...textFields,
      from: int('The first page that was looked at. Everything here is about the pages from there on.'),
      total: int('Pages with all of the words, among those that were looked at and could be read.'),
      words: opt(
        list(obj({ word: str('One word of the search.'), total: int('Pages with this word alone.') }), 'Only when no page has all the words together. It tells which word to leave out or to replace.')
      ),
      notSearched: int('Pages with hardly any text or none, damaged, not read yet, or before the first one looked at. The words can still be on them.'),
      matches: list(
        obj({
          page: int('Number of the page, from 1.'),
          label: opt(str('The number printed on the page, where the file says that it differs.')),
          text: str('The text around the words.')
        }),
        'The first of these pages, in order.'
      )
    },
    'Where words occur in one document.'
  ),
  EquipmentOverview: obj(
    {
      unit: obj(
        {
          ...componentBrief,
          modelId: opt(uuid('Its model.')),
          installedOn: opt(date('When it was installed, if known.')),
          locationId: opt(uuid('Where it is, or last was.')),
          location: opt(str('That location with those above it, such as Engine Room > Aft.')),
          systemIds: opt(list(uuid(), 'Its systems.')),
          systems: opt(list(str(), 'Those systems, each with the ones above it.')),
          notes: opt(str('Its notes, whole.')),
          links: opt(list(ref('ComponentLink'), 'Where else it is found, such as its live values.'))
        },
        'The unit.'
      ),
      partOf: opt(list(ref('ComponentBrief'), 'The unit it is part of, then the one that is part of, up to the top.')),
      replaced: opt(refTo('ComponentBrief', 'The retired unit whose place it took. That unit keeps its own history.')),
      replacedBy: opt(refTo('ComponentBrief', 'The unit that took its place.')),
      parts: section('ComponentBrief', 'Its parts and theirs, retired ones last.'),
      incidents: section('IncidentBrief', 'What went wrong with it, with its parts, or on a system or unit it belongs to. Open ones first, then those being watched. listIncidents has the rest.'),
      openTasks: section('TaskBrief', 'Outstanding tasks. listOutstandingTasks has the rest.', {
        critical: int('How many of them are of critical severity.', { minimum: 0 }),
        unassessed: int('How many of them have no severity, so nobody has said how serious they are.', { minimum: 0 })
      }),
      relatedOpenTasks: obj(
        {
          about: str('What these tasks are for, in words.'),
          total: int('How many there are in all.', { minimum: 0 }),
          items: list(ref('TaskBrief'), 'The first of them, in the order shown.')
        },
        'Outstanding tasks that are not on this unit, but on a system it belongs to, on one above that, or on a unit it is part of. For the rest, use listOutstandingTasks with the targetKind and targetId of each.'
      ),
      comingUp: section('ScheduleBrief', 'The next time each schedule is due, unless its task is already due. listUpcoming has the rest.', pressing),
      services: section('TaskBrief', 'Services, the latest first. listServiceHistory has the rest.'),
      canceledTasks: int('How many tasks were canceled. listCanceledTasks has them.'),
      meters: opt(list(ref('MeterBrief'), 'The meters on it, on its parts and on the units it is part of.')),
      documents: section('RelatedDocumentBrief', 'Manuals of its model, documents about the unit itself, documents of its work, and last those of its parts. listRelatedDocuments has the rest.')
    },
    'Everything about one unit, the first rows of each kind. Totals count all of them.'
  ),
  LinkedEquipment: obj(
    {
      about: opt(str('What it means that a target has no units. Only when one has none.')),
      targets: list(
        obj({
          target: str('The target, as you sent it.'),
          units: list(
            obj({ ...componentBrief, linkLabel: opt(str('What the unit calls this link.')) }),
            'Every unit with a link to it, retired ones last. Several can share one. Empty when no link is recorded, which says nothing about the history.'
          )
        }),
        'One for each target, in the order you sent them.'
      )
    },
    'The units that link to something else on the Signal K server.'
  ),
  SearchResult: obj(
    {
      total: int('Matches of every kind.'),
      words: opt(
        list(
          obj({ word: str('One word of the search.'), total: int('What has this word alone, of every kind.') }),
          'Only when nothing has all the words together. It tells which word to leave out or to replace.'
        )
      ),
      equipment: section('ComponentBrief', 'Units, retired ones last.'),
      incidents: section('IncidentBrief', 'Incidents, also by what their notes say. Open ones first, then those being watched.'),
      openTasks: section('TaskBrief', 'Outstanding tasks.'),
      returnedTasks: section('TaskBrief', 'Tasks that went back to the forecast until they are due. Of the lists, only listTasks has them.'),
      services: section('TaskBrief', 'Completed work, the latest first.'),
      canceledTasks: section('TaskBrief', 'Canceled tasks, the latest first.'),
      schedules: section('ScheduleBrief', 'Schedules of any status.'),
      documents: obj(
        {
          about: str('Which files the search looked inside, and which it did not. Empty when no files are stored.'),
          total: int('How many there are in all.', { minimum: 0 }),
          items: list(ref('DocumentBrief'), 'The first of them, in the order shown.')
        },
        'Documents, by what is recorded about them, and text files also by what they say. Those found only by what they say come last.'
      )
    },
    'What a search finds, by kind. Each kind has its own total, and the first of its matches.'
  ),
  TaskItem: obj(
    {
      task: refTo('TaskInstance', 'The task.'),
      targetName: str('Name of what it is for.'),
      evaluation: refTo('DueEvaluation', 'Where its due points stand now.'),
      matches: bool('False for a job shown only to give a match its context.'),
      foundIn
    },
    'A task in a list.'
  ),
  TaskPage: obj(
    {
      items: list(ref('TaskItem'), 'The tasks on this page.'),
      ...pageFields,
      evaluatedAt: instant('The instant their status was evaluated at.'),
      origins: opt(
        obj(
          {
            scheduled: int('Those that come from a schedule, with the steps of such jobs.'),
            oneOff: int('The others, with their steps.')
          },
          'Only if asked for: where all matches come from, whatever the page. The top task of a job decides for all of its steps. Together they are the total.'
        )
      )
    },
    'One page of tasks.'
  ),
  CanceledItem: obj({ task: refTo('TaskInstance', 'The task.'), targetName: str('Name of what it was for.'), foundIn }, 'A canceled task in a list.'),
  CanceledPage: obj({ items: list(ref('CanceledItem'), 'The tasks on this page.'), ...pageFields }, 'One page of canceled tasks.'),
  HistoryItem: obj(
    {
      task: refTo('TaskInstance', 'The completed task. A job shown only for context can also be open or canceled, and then has no completion.'),
      targetName: str('Name of what it was for.'),
      matches: bool('False for a job shown only to give a step its context, which only the hierarchy has. It is in no total.'),
      foundIn
    },
    'A service in the history.'
  ),
  HistoryPage: obj(
    {
      items: list(ref('HistoryItem'), 'The services on this page.'),
      ...pageFields,
      undated: int('Matching services without a date.'),
      costs: { type: 'object', additionalProperties: str(), description: 'Totals by currency for all matches.' },
      missingCosts: int('Matches with no recorded cost.'),
      missingInJobs: int('How many of those are steps of a job that has a cost. Whether it covers them is not recorded.'),
      sharedJobs: obj(
        {
          ...sharedJobs,
          items: list(
            obj({
              taskId: uuid('The job.'),
              title: str('Name of the job.'),
              targetName: str('Name of what it was for.'),
              serviceDate: nDate('When it was done, if known.'),
              cost: str('Its own cost, as a decimal amount.'),
              currency: str('ISO 4217 code of that cost.'),
              services: int('How many of the matches are part of it.')
            }),
            'The first five, in the order of the matches.'
          )
        },
        'Jobs with a cost that do not match themselves, although steps of theirs do, such as a yard visit to the whole system in the history of one engine. They are not in costs. Such a job can cover other equipment too and is then reported for each, so never add these up across units.'
      )
    },
    'One page of the service history, with totals for every match.'
  ),
  ComponentPage: obj(
    {
      items: list(ref('FoundComponent'), 'The units on this page.'),
      ...pageFields,
      hiddenByStatus: obj(
        { installed: int('Installed units.', { minimum: 0 }), retired: int('Retired units.', { minimum: 0 }) },
        'Units that match everything except the status asked for, by their status. They are in no other count.'
      )
    },
    'One page of equipment.'
  ),
  MaintenanceSummary: obj(
    {
      componentId: uuid('The unit.'),
      ...summaryCounts
    },
    "Counts of one unit's own outstanding work, not its parts'."
  ),
  Dashboard: obj(
    {
      evaluatedAt: instant('The instant everything was evaluated at.'),
      vesselDate: date("Today in the vessel's time zone."),
      outstanding: int('Outstanding tasks.'),
      overdue: section('TaskItem', 'Overdue tasks. Schedules that are overdue without a task are in dueWithoutTask.'),
      due: section('TaskItem', 'Tasks due. Schedules that are due without a task are in dueWithoutTask.'),
      critical: section('TaskItem', 'Outstanding tasks of critical severity.'),
      unassessed: int('Outstanding tasks without a severity, which critical cannot count. While there are any, a critical total of 0 does not mean that nothing serious is open.'),
      incidents: section('Incident', 'Incidents that are open or being watched, open ones first.'),
      upcoming: section('UpcomingItem', 'Schedules coming due.'),
      dueWithoutTask: section('UpcomingItem', 'Schedules due or overdue that have no pending task. Usually automatic generation is off.', pressing),
      uncertain: section('UpcomingItem', 'Schedules whose status cannot be told, or that have no date.'),
      conflicts: list(uuid(), 'Schedules waiting for review.'),
      recent: section('HistoryItem', 'Services with the latest service dates, in the order of the flat service history. Undated ones come last.'),
      meters: list(ref('Meter'), 'Every meter.'),
      empty: bool('Nothing has been set up yet.')
    },
    'The overview of outstanding work, upcoming maintenance, recent service and meters.'
  ),
  OutstandingTask: obj(
    {
      taskId: uuid('The task.'),
      revision: int('Its revision. A decision about it names this revision.'),
      title: str('Name of the work.'),
      state: oneOf(['pending', 'returned'], 'pending, or returned to the forecast.'),
      target: refTo('TaskTarget', 'What it is for.'),
      definitionId: nUuid('Its schedule, if any.'),
      assigneeId: nUuid('Who is responsible.'),
      notes: nStr('General notes.'),
      due: nullable(refTo('DuePoints', 'When it is due.'))
    },
    'An open task that a review asks the owner to decide about.'
  ),
  ProcedureImpact: obj(
    {
      definitionId: uuid('The schedule.'),
      target: refTo('TaskTarget', 'What it is for.'),
      currentProcedure: refTo('Procedure', 'Its terms now.'),
      currentDue: refTo('DuePoints', 'When it is due under the current terms.'),
      proposedDue: refTo('DuePoints', 'When it would be due under the new terms.'),
      isDue: bool('Whether it is due now, under the current terms.'),
      wouldBeDue: bool('Whether it would be due now, under the new terms.'),
      losesMeter: bool('The new terms count something its meter does not, and the equipment has no meter for it.'),
      task: nullable(refTo('OutstandingTask', 'Its outstanding task, if any.'))
    },
    'What a change of terms would do to one schedule.'
  ),
  ModelChangeReview: obj(
    {
      componentId: uuid('The unit.'),
      revision: int('The unit revision reviewed. Send it with the change.'),
      retiring: list(
        obj({
          definitionId: uuid('The schedule.'),
          procedure: refTo('Procedure', 'Its terms.'),
          serviceDate: nDate('Its latest service date, if any.'),
          cumulativeReading: nNum('Its latest service reading, if any.'),
          meterId: nUuid('The meter that reading is from.'),
          task: nullable(refTo('OutstandingTask', 'Its outstanding task, if any.')),
          matches: list(
            obj({
              templateId: uuid('The incoming recommendation.'),
              date: nDate('Starting date it would carry over.'),
              dateQuality: quality('Quality of that date.'),
              cumulativeReading: nNum('Starting usage it would carry over.'),
              usageQuality: quality('Quality of that usage.'),
              due: refTo('DuePoints', 'When it would next be due.')
            }),
            'What a match with each incoming recommendation would carry over, and when that would next be due.'
          )
        }),
        'Schedules of the old model that would be retired.'
      ),
      incoming: list(
        obj({
          templateId: uuid('The recommendation.'),
          procedure: refTo('Procedure', 'Its terms.'),
          reactivates: nUuid('The schedule this unit had for it before, which resumes with its history.'),
          status: oneOf(['active', 'suspended'], 'A schedule that resumes stays suspended if it was, and creates no tasks until it is resumed.'),
          due: refTo('DuePoints', 'When it would be due without a match.')
        }),
        'Recommendations of the new model. due applies without a match.'
      )
    },
    'What changing the model of a unit would retire, and what the new model brings.'
  ),
  TemplateRemovalReview: obj(
    {
      revision: int('The recommendation revision reviewed. Send it with the removal.'),
      definitions: list(uuid(), 'The schedules that would be retired.'),
      tasks: list(ref('OutstandingTask'), 'Their outstanding tasks.')
    },
    'What removing a recommendation would affect.'
  ),
  RetirementReview: obj(
    {
      component: refTo('ComponentInstance', 'The unit to retire.'),
      descendants: list(ref('ComponentInstance'), 'Its installed parts, at every level.'),
      tasks: list(ref('OutstandingTask'), 'Outstanding tasks on the unit and its parts.'),
      schedules: list(
        obj({ definitionId: uuid('The schedule.'), componentId: uuid('The unit it is for.'), title: str('Name of the work.') }),
        'Schedules of the unit and its parts that would end.'
      ),
      links: links('The links of the unit, as the unit has them. They are not copied by themselves: send those that hold for a replacement too as replacement.links. The notes and the documents stay with the unit.')
    },
    'What to decide before retiring or replacing a unit.'
  ),
  RetirementResult: obj(
    {
      retired: list(uuid(), 'The units retired.'),
      replacementId: nUuid('The replacement, if one was registered.'),
      units: list(ref('ResourceVersion'), 'Every unit changed, with its new revision.'),
      components: opt(list(ref('ComponentInstance'), 'The resulting assemblies, in a preview.')),
      linksNotTaken: opt(links('With a replacement, the links of the old unit that the new one was not given.')),
      aboutLinks: opt(str('What to do about linksNotTaken. Only when it names any.'))
    },
    'The outcome of a retirement, or of its preview.'
  ),
  ReplacementUnit: obj(
    {
      id: opt(uuid('ID for the new unit. Choose one, so a retry cannot register it twice.')),
      displayName: opt(str("Name. Defaults to the old unit's.")),
      modelId: opt(nUuid("Its model. Defaults to the old unit's.")),
      serialNumber: opt(nStr('Serial number.')),
      installedOn: opt(nDate('When it was installed.')),
      locationId: opt(uuid("Where it is. Defaults to the old unit's.")),
      systemIds: opt(inputList(uuid(), "Its systems. Defaults to the old unit's.")),
      notes: opt(nStr('Notes on the new unit. Those of the old one stay with it.')),
      links: opt(links("Links of the new unit. None unless you send them. The review has those of the old unit."))
    },
    "A unit registered in place of one being retired. It takes the old unit's place in its assembly, with a new ID and fresh schedules."
  ),
  ExportRequest: obj(
    {
      format: oneOf(['csv', 'pdf'], 'The report format.'),
      scope: oneOf(['all', 'filtered', 'selected'], 'All history, everything matching filters, or the listed services.'),
      filters: opt(refTo('HistoryFilters', 'Required for filtered, and only then.')),
      taskIds: opt(inputList(uuid(), 'Required for selected, and only then.')),
      archive: opt(bool('Package the report with supporting documents in a ZIP. Defaults to false.')),
      documentIds: opt(inputList(uuid(), 'Documents to name in the report, and to include in an archive. Omit for all, or send an empty list for none.')),
      servicesVersion: opt(str('From the preview. Refused with servicesOutdated if the services have changed since.')),
      exclude: opt({ ...list(oneOf(['costs', 'notes', 'assignees', 'performers']), 'Fields to leave out of every part of this export. Stored records are unchanged.'), uniqueItems: true })
    },
    'An export of the service history.'
  ),
  HistoryFilters: obj(
    {
      componentId: opt(uuid('Services for this unit.')),
      includeSubcomponents: opt(bool('Also its parts. Defaults to true. Applies only with componentId.')),
      systemId: opt(uuid('Services on this system, on those beneath it and on all their units, retired ones too.')),
      locationId: opt(uuid('Services on this location, on those beneath it and on all their units, retired ones too.')),
      category: opt(category()),
      assigneeId: opt(nUuid('Who was responsible.')),
      performerId: opt(nUuid('Who did the work.')),
      search: opt(str('Every word must occur, in any order, in the title, the name of what it was for, the description, the task notes or the notes on the service.')),
      from: opt(date('Earliest service date, inclusive.')),
      through: opt(date('Latest service date, inclusive.')),
      includeUndated: opt(bool('With a date bound, also services without a date. Defaults to false. Ignored without a bound.'))
    },
    'The same filters as the history. Null selects records without a value. Required for filtered, and only then.'
  ),
  ExportPreview: obj(
    {
      total: int('Services in the export.'),
      servicesVersion: str('Send it with the export, so the file covers exactly these services.'),
      costs: opt({ type: 'object', additionalProperties: str(), description: 'Totals by currency.' }),
      missingCosts: opt(int('Services with no recorded cost.')),
      sharedJobs: opt(obj(sharedJobs, 'Jobs with a cost that are not in the export, although steps of theirs are. They are not in costs. The PDF gives their total without naming them, and the CSV marks their steps, without the amount.')),
      documents: list(
        obj({
          documentId: uuid('The document.'),
          title: str('Title.'),
          type: str('For example manual, invoice or report.'),
          sourceKind: oneOf(['upload', 'external', 'memo'], 'An uploaded file, a text that can be edited, or a reference to one kept elsewhere.'),
          locator: nStr('Where an external document is.'),
          originalFilename: nStr('The name an uploaded file had.'),
          byteLength: nullable(int('Size of an upload in bytes.')),
          available: bool('The file can be included.'),
          party: opt(nStr('Name of who it is from or with. Left out when the export leaves people out.')),
          serviceIds: list(uuid(), 'The services it is evidence for.')
        }),
        'Documents linked to these services.'
      )
    },
    'What an export would contain.'
  ),
  GenerationSettings: obj(
    {
      revision: int('Increases on each edit. Send the value you read when editing.'),
      installationId: uuid('Stable identity of this installation. A sandbox has its own.'),
      enabled: bool('Automatic task generation. Off until the owner turns it on. Turning it on reads the connected meters and evaluates every schedule.'),
      retentionDays: int('Days to keep run summaries. Starts at 30.', { minimum: 1 }),
      raisePriorityAfterDays: nullable(int('A run raises open tasks from normal to high priority once they have been overdue for more than this many days, if they come from a schedule and their severity is critical or major. The days count from when the task was created, if it was overdue before that. Each task is raised once. Starts at 30. Null for never.', { minimum: 1 })),
      serverTimeZone: str("The vessel's time zone, in which dates are counted. It is the time zone of the Signal K server."),
      vesselDate: date('Today in that time zone.'),
      nightlyTime: str('When the nightly run starts, in that time zone. It first reads the meters connected to Signal K, even if generation is off.'),
      mcpEnabled: bool('The MCP endpoint. On at first. Independent of generation.')
    },
    'Settings for the whole vessel.'
  ),
  RunDetail: obj(
    {
      definitionId: uuid('The schedule.'),
      outcome: oneOf(['created', 'reactivated', 'raised', 'reused', 'forecast', 'skipped', 'failed'], 'What happened to it, or would in a preview. raised is an open task that went from normal to high priority.'),
      taskId: nUuid('The task created or kept. Null in a preview of a new task.'),
      due: nullable(refTo('DuePoints', 'When it was due at the time.')),
      reasons: list(str(), 'Why it was skipped or failed, and what could not be evaluated.')
    },
    'What one evaluation did for one schedule.'
  ),
  GenerationRun: obj(
    {
      id: uuid('Stable ID.'),
      trigger: oneOf(
        ['enable', 'startup', 'nightly', 'meter', 'manual', 'retry', 'change'],
        "What started it. meter follows a new reading, including those that a night or a retry starts with. enable and manual read the meters first and cover those readings themselves. startup uses the stored readings. change follows an edit to a schedule, to its service history or to its meter's offset."
      ),
      startedAt: instant('When it started.'),
      finishedAt: nInstant('When it finished. Null while running.'),
      outcome: oneOf(['running', 'succeeded', 'partial', 'failed'], 'Schedules skipped for ordinary reasons still succeed.'),
      originRunId: nUuid('For a retry, the nightly run that failed. It can outlive that run.'),
      attempt: int('Zero for a first run. 1 to 3 for a retry.'),
      error: nStr('What went wrong, for a partial or failed run. Shown to every reader, so it never holds credentials or private content.'),
      ...outcomeCounts,
      details: opt(list(ref('RunDetail'), 'One entry for each schedule evaluated.')),
      metersPending: opt(bool('Only in the answers to runGeneration and updateGenerationSettings. True if some meters connected to Signal K could not be read, or not in time, or have never had a reading. Their schedules were evaluated with any stored readings. If one is still being read, its schedules are evaluated again when it answers. Any other new reading evaluates them only while generation is on. While it is off, that takes another run.'))
    },
    'One evaluation of the schedules. Summaries are kept for the configured number of days.'
  ),
  GenerationPreview: obj(
    { evaluatedAt: instant('The instant it was evaluated at.'), ...outcomeCounts, details: list(ref('RunDetail'), 'One entry for each schedule.') },
    'What a run would do now. Nothing is saved.'
  ),
  GenerationRunPage: obj({ items: list(ref('GenerationRun'), 'The runs on this page.'), ...pageFields }, 'One page of run summaries.'),
  GenerationStatus: obj(
    {
      settings: refTo('GenerationSettings', 'The settings.'),
      lastSuccessAt: nInstant('When an evaluation last succeeded. Kept after its summary expires.'),
      failure: nullable(
        obj(
          {
            failedAt: instant('When it last failed.'),
            runId: uuid('The last run that failed. Its summary can expire first.'),
            vesselWide: bool('Evaluating every schedule failed.'),
            definitionIds: list(uuid(), 'Schedules that failed in narrower runs and have not succeeded since.'),
            message: str('Short explanation, as shown on the dashboard and in the Signal K warning.')
          },
          'The warning shown until a run covering what failed succeeds.'
        )
      ),
      retry: nullable(
        obj(
          {
            originRunId: uuid('The nightly run that failed.'),
            attemptsUsed: int('Retries made, from 0 to 3. A restart never resets it.'),
            nextRetryAt: nInstant('Null once automatic retries are used up.'),
            nextAttempt: nullable(int('From 1 to 3.'))
          },
          'Retries after a failed nightly run, 15 minutes apart.'
        )
      )
    },
    'The state of automatic generation.'
  )
}

/** Goes beside a record that an agent reads, and is no part of it (D120). */
export const NAMES: Schema = {
  type: 'object',
  additionalProperties: ref('RecordName'),
  description: 'What the records are that this one refers to, by ID. ShipKeeper makes it for each answer, and a write ignores it. To rename one of them, edit that record. Left out if there are none.'
}
/** The shape of each kind of short row (D102), by the name of what makes it in src/service/briefs.ts. */
export const BRIEF_SCHEMAS = {
  task: 'TaskBrief',
  schedule: 'ScheduleBrief',
  component: 'ComponentBrief',
  document: 'DocumentBrief',
  documentLink: 'DocumentLinkBrief',
  relatedDocument: 'RelatedDocumentBrief',
  incident: 'IncidentBrief',
  meter: 'MeterBrief',
  recommendation: 'RecommendationBrief',
  summary: 'MaintenanceSummaryBrief',
  runDetail: 'RunDetailBrief'
} as const
