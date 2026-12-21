# ShipKeeper v1 data dictionary

Use this reference to find the properties of a record. The [domain model](domain-model.md) shows how records relate. The [requirements](../REQUIREMENTS.md) and [decision log](decisions.md) govern behavior. The [storage design](storage.md) governs transactions and persistence.

**Design status.** This is the proposed logical schema for v1. Names, nesting, identifiers and engineering defaults fill in details where the decisions specify only behavior. They do not add owner decisions. SQLite can normalize nested values and links. The [sample contract](api-example.md) demonstrates selected projections and command inputs with abbreviated example IDs. The release contract will define the complete wire schema.

## Find a record

| Area | Records |
|---|---|
| [Equipment and documents](#equipment-and-documents) | [System](#system) · [Location](#location) · [ComponentModel](#componentmodel) · [ComponentInstance](#componentinstance) · [SystemMembership](#systemmembership) · [Party](#party) · [Document](#document) · [DocumentLink](#documentlink) |
| [Meters and readings](#meters-and-readings) | [Meter](#meter) · [Quantity](#quantity) · [MeterObservation](#meterobservation) · [MeterOffset](#meteroffset) |
| [Procedures and schedules](#procedures-and-schedules) | [TaskTarget](#tasktarget) · [ScheduleTemplate](#scheduletemplate) · [Procedure](#procedure) · [CalendarRule](#calendarrule) · [UsageInterval](#usageinterval) · [TaskDefinition](#taskdefinition) · [InitialBaseline](#initialbaseline) · [ScheduleState](#schedulestate) · [DuePoints](#duepoints) · [Occurrence](#occurrence) · [ScheduleConflict](#scheduleconflict) |
| [Work and service history](#work-and-service-history) | [TaskInstance](#taskinstance) · [CompletionDetails](#completiondetails) · [ServiceReading](#servicereading) · [CompletionInput](#completioninput) · [ReadingInput](#readinginput) · [CancellationDetails](#cancellationdetails) · [Forecast](#forecast) |
| [Provider operations](#provider-operations) | [GenerationSettings](#generationsettings) · [SchedulerState](#schedulerstate) · [GenerationRun](#generationrun) · [RunDetail](#rundetail) · [GenerationFailure](#generationfailure) · [RetryState](#retrystate) · [WriteEnvelope](#writeenvelope) · [WriteReceipt](#writereceipt) · [ResourceVersion](#resourceversion) |
| [Preferences and export requests](#preferences-and-export-requests) | [TaskListPreferences](#tasklistpreferences) · [SavedFilter](#savedfilter) · [TaskCriteria](#taskcriteria) · [HistoryCriteria](#historycriteria) · [HistoryExport](#historyexport) |
| [Setup workspace](#setup-workspace) | [SetupMapping](#setupmapping) · [TransferEntry](#transferentry) |

## Reading the tables

| Use | Meaning |
|---|---|
| Required | Must have a value. A listed default or containing workflow can supply it. |
| Optional | Omission uses the listed default. A null default permits absence. |
| Conditional | Required only in the stated case. Otherwise leave absent or null as indicated. |
| Managed | The provider supplies the value or controls it through a domain operation. |
| Derived | Computed on read. Do not write it back as a separate fact. |

A **?** following Managed or Derived permits null. A dash means no default. In the Default column, words such as *query*, *owner* and *snapshot* identify the source of a value. Empty lists contain no entries. The word *omitted* means the property is absent and can have different semantics from explicit null or an empty list. Default rules apply to new records. Omission on a partial update never silently clears a field.

An `object` is a structured copy of the referenced business fields. A linked record name in **Type** denotes a nested object. **UUID →** denotes a foreign key or a reference by stable ID. The suffix `[]` denotes a list. For example, a component’s `systemIds` contains UUIDs, while a definition’s `procedure` is an object. Resolve references within the same installation. An ID recorded for a pruned run can outlive that run. Domain resource revisions are positive integers. The write precondition zero means create only and is never stored as a revision. Owned records and associations use their parent’s revision unless a separate revision is shown. Each association has one authoritative set of links. Lists of related IDs are projections of those links.

| Type | Meaning and constraints |
|---|---|
| `uuid` | Stable UUID. A server-assigned ID or a validated client-supplied creation ID remains fixed. |
| `string`, `enum`, `boolean` | Text, one of the listed identifiers, or true/false. Names and titles must contain non-whitespace text. |
| `integer`, `number`, `decimal` | Whole number, finite numeric value, or exact decimal amount. Preserve precision until display. Counts and readings are nonnegative unless a field explicitly permits a signed value. |
| `date`, `instant` | Calendar date YYYY-MM-DD in the server’s local calendar, or UTC timestamp with an explicit zone. A missing historical date never defaults to an entry timestamp. |
| `principal` | Server-authenticated Signal K identity. Never infer it from a party, display name or UI cookie. |
| `Quality` | `actual`, `estimated` or `unknown`. A known or estimated value must be present. Unknown requires null. Service date and usage have independent quality. |
| `Category` | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative`. Null means unclassified. |
| `Severity` | `cosmetic`, `minor`, `major`, `critical` in ascending order. Null means unassessed. |
| `Priority` | `low`, `normal`, `high`, `urgent` in ascending order. Never infer priority from severity. |

**Scope.** D01–D04 and D30–D31 apply across the provider. D44, D45, D46 and D47 govern access through REST and MCP. D52 defines the dashboard. D53, D54 and D55 govern layouts and presentation. Trips, departure restrictions, inventory and checklist entities are deferred. The provider does not store UI copies of history, dashboard counts or exported files.

## Equipment and documents

### System

**Resource** · D08, D09, D56

A functional group. The system tree is independent of physical containment and location.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `name` | `string` | Required | — | Nonblank display name. |
| `parentSystemId` | UUID → [System](#system) | Optional | `null` | Parent in this tree. Null at a root. Reject self-links and cycles. |

### Location

**Resource** · D08, D09, D56

A place aboard. A move changes the location reference on the same unit.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `name` | `string` | Required | — | Nonblank display name. |
| `parentLocationId` | UUID → [Location](#location) | Optional | `null` | Parent location. Null at a root. Reject self-links and cycles. |

### ComponentModel

**Resource** · D32, D33, D35

MODEL in the diagrams. Each variant owns its recommendations and manual links. A model never accumulates service hours.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `manufacturer` | `string` | Required | — | Nonblank manufacturer. |
| `modelNumber` | `string` | Required | — | Nonblank model identifier. Preserve punctuation and leading zeros. |
| `variant` | `string` | Optional | `null` | Owner’s distinguishing label. No implicit base-model inheritance. |
| `manualIds` | UUID → [Document](#document)[] | Derived | `links` | Distinct manuals from [DocumentLink](#documentlink). |
| `templateIds` | UUID → [ScheduleTemplate](#scheduletemplate)[] | Derived | `query` | Recommendations belonging to this exact model. |

### ComponentInstance

**Resource** · D05, D06, D07, D08, D32, D56, D57, D58

COMPONENT in the diagrams. One physical unit retains its ID through a move. Replacing a unit creates a new ID. Register the unit and its direct memberships together.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `displayName` | `string` | Required | — | Nonblank name distinguishing this installation. |
| `modelId` | UUID → [ComponentModel](#componentmodel) | Optional | `null` | Selected model or variant. Adding it later triggers inheritance. |
| `parentComponentId` | UUID → [ComponentInstance](#componentinstance) | Optional | `null` | Current physical parent. Null for a root. Reject cycles. A retired record may preserve its last parent, so an assembly's history still includes parts since replaced. |
| `locationId` | UUID → [Location](#location) | Conditional | `null` | Exactly one while installed. A retired record may preserve its last location. |
| `systemIds` | UUID → [System](#system)[] | Required | `links` | Direct memberships. Supply at least one on installation. An empty list is allowed only after retirement. Persist through [SystemMembership](#systemmembership). |
| `serialNumber` | `string` | Optional | `null` | Preserve as text. A missing number does not prevent registration. |
| `installedOn` | `date` | Optional | `null` | Actual installation date when known. Never a service baseline by itself. |
| `removedOn` | `date` | Optional | `null` | Removal date if known on retirement. Must not precede a known installation. Can be corrected on a retired unit, never set on an installed one. |
| `status` | `enum` | Managed | `installed` | installed or retired. Change through the retirement or replacement workflow. |
| `replacesId` | UUID → [ComponentInstance](#componentinstance) | Managed? | `null` | Predecessor when created by replacement. A transferred child keeps its own identity. |
| `manufacturer` | `string` | Derived? | `model` | Resolved from the selected model. |
| `modelNumber` | `string` | Derived? | `model` | Resolved from the selected model. |
| `variant` | `string` | Derived? | `model` | Resolved from the selected model. |

### SystemMembership

**Association** · D08, D56

Composite key (componentId, systemId). Store direct memberships only. Removing the last membership of an installed unit requires a replacement in the same transaction.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `componentId` | UUID → [ComponentInstance](#componentinstance) | Required | — | Member unit. |
| `systemId` | UUID → [System](#system) | Required | — | Assigned functional group. |

### Party

**Resource** · D03, D41

Directory entry. An organization and an individual each use one record. Referencing a party never grants access.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `kind` | `enum` | Required | — | person or organization. |
| `displayName` | `string` | Required | — | Nonblank name shown for either assignment or performance. |

### Document

**Resource** · D28, D29, D31, D43, D75, D76

One index entry per document. Only one source branch can be populated. The provider manages the upload metadata and file bytes together. The edition printed on a manual is separate from the record revision.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `title` | `string` | Required | — | Nonblank searchable title. |
| `type` | `string` | Required | — | Document category, for example manual, invoice or report. |
| `documentRevision` | `string` | Optional | `null` | Edition or revision printed on the document. |
| `sourceKind` | `enum` | Required | — | upload or external. |
| `locator` | `string` | Conditional | `null` | Required only for external references. A locator grants no file access. |
| `fileKey` | `string` | Managed? | `null` | Upload only. Private, provider-generated relative reference beneath uploads/. Never expose a host path. |
| `originalFilename` | `string` | Conditional | `null` | Upload only. Metadata, never a server storage path. |
| `mediaType` | `string` | Conditional | `null` | Upload only. Media type of the stored file. |
| `byteLength` | `integer` | Managed? | `null` | Upload only. Nonnegative length measured by the provider. |
| `contentDigest` | `string` | Managed? | `null` | Upload only. Content checksum for toolkit verification. Compare using the same algorithm at both ends. |

### DocumentLink

**Association** · D29, D33, D43, D75, D76

Distinct links connect the same file to multiple records. Use one typed foreign key per owner kind in storage. The logical key is (ownerKind, ownerId, documentId, section), treating a missing section as one value. Adding or removing a link to a task raises the task’s revision, because a correction replaces the whole list.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `ownerKind` | `enum` | Required | — | model for manuals, template for source references, task for evidence. |
| `ownerId` | `uuid` | Required | — | Existing [ComponentModel](#componentmodel), [ScheduleTemplate](#scheduletemplate) or [TaskInstance](#taskinstance) selected by ownerKind. |
| `documentId` | UUID → [Document](#document) | Required | — | Referenced document. Removing a link leaves other links intact. |
| `section` | `string` | Optional | `null` | Page or section for a template citation. Null for other links. |

## Meters and readings

### Meter

**Resource** · D02, D17, D18, D19, D20, D21, D65, D66, D67, D84

A logical counter of one piece of equipment, shared by its definitions. Use the latest accepted observation for the physical reading and the effective offset for cumulative usage. Offset changes leave the observation and its freshness intact.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `displayName` | `string` | Required | — | Nonblank meter label. |
| `componentId` | UUID → [ComponentInstance](#componentinstance) | Required | — | The equipment it measures. At most one meter of each quantity per component. Schedules of the component and its parts find it (D84). Fixed when the meter is added. Only a replacement of the component moves it (D06). |
| `quantity` | [Quantity](#quantity) | Required | — | Kind and storage unit for this counter. |
| `sourceMode` | `enum` | Required | — | `manual`, `signalk` (read-only) or `signalkWithFallback`. Only the first and third accept manual current updates. |
| `path` | `string` | Conditional | `null` | Required in both connected modes. Relative to the self vessel. No source path in manual mode. |
| `maxAgeSeconds` | `integer` | Optional | `null` | Positive age limit in seconds. Null disables the limit. |
| `currentObservationId` | UUID → [MeterObservation](#meterobservation) | Managed? | `null` | Latest accepted observation for this meter by observation time. Reject supersession by older samples. |
| `currentOffset` | `number` | Derived | `0` | Offset in effect now. Zero until changed. May be negative if cumulative usage stays nonnegative. |
| `physicalReading` | `number` | Derived? | `observation` | Current accepted physical value. Missing until a reading exists. |
| `cumulativeReading` | `number` | Derived? | `calculated` | Current physical value plus current offset, once. |
| `freshness` | `enum` | Derived | `calculated` | missing if no accepted reading, stale when the age limit is exceeded, otherwise current. |
| `reviewPending` | `boolean` | Derived | `query` | True while readings await a decrease decision. |

### Quantity

**Value object** · D18

Use this same type on a meter and a usage interval. Reject incompatible bindings. Physical, cumulative and interval values use the stated storage unit. Respect Signal K display units at the UI boundary.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `kind` | `enum` | Required | — | runtime, distance, cycles, volume or custom. |
| `unit` | `string` | Required | — | s, m, count or m³ respectively for standard kinds. Specify a nonblank unit for a custom quantity. |
| `name` | `string` | Conditional | `null` | Required only for custom quantities. Never infer custom conversions. |

### MeterObservation

**Provider record** · D18, D19, D20, D21, D65

OBSERVATION in the diagrams. Capture the physical reading even when it awaits review. Keep a pending decrease out of the current value. Confirming a service with an unchanged prefill never creates an observation.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `meterId` | UUID → [Meter](#meter) | Required | — | Counter sampled. |
| `physicalReading` | `number` | Required | — | Nonnegative, normalized to the meter unit. Whole values for cycles. |
| `source` | `enum` | Managed | `context` | manual or signalk. Set by the ingestion route. |
| `sourcePath` | `string` | Managed? | `null` | Signal K observation only. Preserve the path used at observation time. |
| `observedAt` | `instant` | Required | — | Instant measured. Distinct from server receipt time. |
| `recordedAt` | `instant` | Managed | `now` | Server receipt timestamp. |
| `recorderId` | `principal` | Managed? | `null` | Authenticated recorder for manual entry when available. |
| `status` | `enum` | Managed | `evaluated` | accepted, held or dismissed. A newer decrease and subsequent affected readings stay held until review. |
| `offsetId` | UUID → [MeterOffset](#meteroffset) | Managed? | `null` | Offset effective when accepted. Null represents the original zero offset. |
| `cumulativeReading` | `number` | Derived? | `calculated` | For accepted readings, physical value plus the offset at observation. Historical interpretation remains stable. |

### MeterOffset

**Provider record** · D19, D20, D66

A confirmed change opens a period ending at the next change for the same meter. Order by effective time. Never apply the current offset retroactively to an old service.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `meterId` | UUID → [Meter](#meter) | Required | — | Counter whose calibration changed. |
| `kind` | `enum` | Required | — | adjustment, reset or replacement. |
| `effectiveAt` | `instant` | Required | — | Inclusive start. Unique per meter. Preserve prior periods. |
| `reason` | `string` | Required | — | Nonblank reason supplied on confirmation. |
| `recorderId` | `principal` | Managed? | `null` | Confirming principal when available. |
| `recordedAt` | `instant` | Managed | `now` | Server confirmation time. |
| `previousOffset` | `number` | Managed | `prior` | Offset in effect immediately before this change. Initially zero. |
| `finalCumulative` | `number` | Conditional | `null` | Required for reset or replacement. Last cumulative value before the change. |
| `initialPhysical` | `number` | Conditional | `null` | Required for reset or replacement. Confirmed starting value on the new counter. |
| `offset` | `number` | Managed | `confirmed` | For an adjustment use the confirmed offset. For reset or replacement compute finalCumulative minus initialPhysical. |

## Procedures and schedules

### TaskTarget

**Value object** · D09

Use on a definition and a task. Enforce the appropriate foreign key for each non-vessel target. The vessel is always self.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `kind` | `enum` | Required | — | component, system, location or vessel. |
| `id` | `uuid` | Conditional | `omitted` | Required for the first three kinds. References [ComponentInstance](#componentinstance), System or Location respectively. Omit for vessel. |

### ScheduleTemplate

**Resource** · D32, D33, D34, D35

TEMPLATE in the diagrams. A recommendation belongs to one model. Apply revisions to all inherited definitions only after any required impact review.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `modelId` | UUID → [ComponentModel](#componentmodel) | Required | — | Exact model or variant. |
| `procedure` | [Procedure](#procedure) | Required | — | Shared procedure and recurrence. |
| `sourceDocumentIds` | UUID → [Document](#document)[] | Derived | `links` | Distinct sources from [DocumentLink](#documentlink). Section references live on each link. |

### Procedure

**Value object** · D12, D18, D32, D33, D37

Shared structure for a template or an independent definition. Supply at least one interval. With both present, the first reached threshold governs.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `title` | `string` | Required | — | Nonblank name for the work. |
| `description` | `string` | Optional | `null` | Work instructions. |
| `calendar` | [CalendarRule](#calendarrule) | Optional | `null` | Elapsed or fixed calendar schedule. |
| `usage` | [UsageInterval](#usageinterval) | Optional | `null` | Positive cumulative interval. |

### CalendarRule

**Value object** · D12, D37, D38, D68

Represent one rule. Calendar arithmetic uses the server's local date. For fixed rules preserve the configured day when a shorter month temporarily clamps it.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `kind` | `enum` | Required | — | elapsed, fixedMonthly or fixedAnnual. |
| `interval` | `integer` | Conditional | `null` | Positive whole number for elapsed rules only. |
| `unit` | `enum` | Conditional | `null` | Choose day, week, month or year for elapsed rules only. |
| `firstDate` | `date` | Conditional | `null` | Required only for fixed rules. Supplies the first occurrence and original day or month and day. |

### UsageInterval

**Value object** · D12, D17, D18

A model can specify the interval before the owner binds the installed unit to a meter.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `quantity` | [Quantity](#quantity) | Required | — | Match the meter kind and normalized unit, including custom quantity identity. |
| `interval` | `number` | Required | — | Strictly positive amount in storage units. Whole counts for cycles. |

### TaskDefinition

**Resource** · D09, D14, D17, D23, D32, D33, D34, D35, D36, D39, D40

DEFINITION in the diagrams. Each installed component receives one definition per applicable template. Enforce uniqueness of (component target ID, templateId) when inherited. Several independent definitions may share a target.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `target` | [TaskTarget](#tasktarget) | Required | — | For inherited definitions the provider sets the installed component as the target. |
| `templateId` | UUID → [ScheduleTemplate](#scheduletemplate) | Managed? | `null` | Fixed on inheritance. Null for an owner-authored procedure. |
| `ownProcedure` | [Procedure](#procedure) | Conditional | `null` | Required only when templateId is null. Reject attempts to override inherited procedure fields. |
| `procedure` | [Procedure](#procedure) | Derived | `resolved` | Read the linked template or ownProcedure. Resolve the next cycle from current terms. |
| `meterId` | UUID → [Meter](#meter) | Optional | `null` | Per-definition binding for a usage rule. While null, the provider binds a component's definition to the meter of that quantity on the component, or else on the closest unit it is part of (D84). While nothing is counted on it, the provider moves it to the closest such meter, or to none, whenever that changes. A meter the owner chose other than that one stays. Missing binding leaves usage unresolved and preserves eligible calendar work. |
| `calendarLeadDays` | `integer` | Optional | `0` | Nonnegative whole days before calendar due date. Zero without calendar work. |
| `usageLead` | `number` | Optional | `0` | Nonnegative lead in meter units. Whole counts for cycles. Zero without usage work. |
| `category` | `Category` | Optional | `null` | Default for new tasks. |
| `severity` | `Severity` | Optional | `null` | Default for new tasks. |
| `priority` | `Priority` | Optional | `normal` | Default for new tasks. |
| `status` | `enum` | Managed | `active` | active, suspended or retired. Only active definitions are eligible. A suspended definition can resume. |
| `schedule` | [ScheduleState](#schedulestate) | Managed | `initialized` | One per definition. Recompute derived forecasts without rewriting history. |

### InitialBaseline

**Value object** · D14, D36, D37

An owner decision without service credit. Missing information on one dimension never invalidates a usable independent dimension.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `choice` | `enum` | Required | `unresolved` | unresolved, dueNow or baseline. |
| `decidedAt` | `instant` | Managed? | `null` | Set on an explicit decision. For dueNow this establishes the initial due instant. |
| `date` | `date` | Optional | `null` | Optional starting date only for an explicit elapsed baseline. Later service replaces it. Older history entered afterwards does not. |
| `dateQuality` | `Quality` | Conditional | `unknown` | actual or estimated with a date, otherwise unknown. |
| `meterId` | UUID → [Meter](#meter) | Conditional | `null` | Required with a starting cumulative reading. Must match the binding. |
| `cumulativeReading` | `number` | Optional | `null` | Explicit starting usage for the baseline choice only, in the bound meter unit. Never infer it from a live reading. Only a higher reading, or service after the decision, replaces it. |
| `usageQuality` | `Quality` | Conditional | `unknown` | actual or estimated with a reading, otherwise unknown. |

### ScheduleState

**Owned record** · D11, D13, D14, D15, D24, D25, D36, D38, D42

Keyed by definitionId. Persist owner choices, committed schedule advances and review state. Resolve service sources from the corrected history. Do not maintain a separate backfill approval flag.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `definitionId` | UUID → [TaskDefinition](#taskdefinition) | Managed | `owner` | Primary key. One state per definition. |
| `initial` | [InitialBaseline](#initialbaseline) | Managed | `initialized` | Owner-supplied starting information. The baseline choice requires a date or a reading. |
| `calendarServiceId` | UUID → [TaskInstance](#taskinstance) | Derived? | `query` | Latest applicable dated completion for elapsed scheduling. Undated entries cannot displace it. |
| `usageServiceId` | UUID → [TaskInstance](#taskinstance) | Derived? | `query` | Latest applicable service for usage. An undated service can supply a usable reading. Leave usage unresolved if chronology is ambiguous or the latest service lacks a reading. Never substitute an older value. |
| `nextFixedDate` | `date` | Managed? | `rule` | Earliest unfulfilled fixed date, initialized from firstDate. Early or late completion keeps alignment. |
| `calendarAfterSkip` | `date` | Managed? | `null` | Next calendar point after a committed skip. Preserve an unreached point. Applies while the date or reading it was measured from stands, so later or corrected service replaces it. After a skipped due-now decision, count from the day of that decision. |
| `usageAfterSkip` | `number` | Managed? | `null` | Equivalent cumulative usage point after a skip. May still be overdue. A skipped due-now decision recorded no reading, so usage stays unresolved. |
| `openOccurrenceId` | UUID → [Occurrence](#occurrence) | Managed? | `null` | Current committed cycle, including a returned or suspended cycle. Preview alone never assigns it. |
| `conflict` | [ScheduleConflict](#scheduleconflict) | Managed? | `null` | Unresolved change affecting outstanding tasks. Pause automatic changes to this definition only. |

### DuePoints

**Value object** · D12, D13, D14, D15, D16, D21, D37, D38, D42

Use for committed due points, schedule previews and skip results. A missing threshold may be inapplicable or unresolved. Consult the rule and the evaluation reasons. A meter-based threshold is cumulative.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `date` | `date` | Optional | `null` | Scheduled date, independent of the service date. |
| `dateQuality` | `Quality` | Required | `unknown` | Use actual for a known fixed date. Propagate estimated provenance for elapsed due dates. |
| `meterId` | UUID → [Meter](#meter) | Conditional | `null` | Required for a bound usage rule and whenever usage is present. |
| `usage` | `number` | Optional | `null` | Nonnegative cumulative threshold in meter units. |
| `usageQuality` | `Quality` | Required | `unknown` | Estimated when derived from an estimated reading, independently of date quality. |
| `dueNowAt` | `instant` | Optional | `null` | Initial due-now decision that applies even without a known date or usable reading. |

### Occurrence

**Provider record** · D11, D12, D23, D24, D25, D34, D38

A committed cycle, separate from its attempts. One pending or returned task at most per cycle. A suspended cycle may retain canceled attempts. An ordinary forecast has no stored cycle until committed.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `definitionId` | UUID → [TaskDefinition](#taskdefinition) | Required | — | Owning schedule. Cycle identity remains stable when due points change. |
| `due` | [DuePoints](#duepoints) | Managed | `evaluated` | Accepted dates and thresholds for this cycle. Preserve the earliest missed fixed point. |
| `procedure` | [Procedure](#procedure) | Managed | `snapshot` | Terms for this cycle. Preserve them when the user elects to keep existing work under D34. |
| `state` | `enum` | Managed | `open` | open, suspended, satisfied, skipped or superseded. Returning a task to forecast keeps the cycle open. |
| `missedCount` | `integer` | Derived | `0` | Additional aligned dates after the first due date through evaluation or service, excluding the first. Zero for other rules. |

### ScheduleConflict

**Owned record** · D25, D26, D34

One unresolved baseline conflict per affected definition. A model edit uses the same before-and-after comparison during review, then applies the selected terms in a single transaction. No permanent correction log.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `taskId` | UUID → [TaskInstance](#taskinstance) | Required | — | Pending or returned task whose terms are affected. |
| `taskRevision` | `integer` | Required | — | Revision reviewed. Recheck all dependencies before applying the decision. |
| `cause` | `enum` | Required | — | backfill, correction, deletion or undo. |
| `serviceTaskId` | UUID → [TaskInstance](#taskinstance) | Conditional | `null` | The corrected service. After an undo, the later service that already covers the task. Null when an entry was deleted (D81). No second service may be credited. |
| `proposedService` | `object` | Conditional | `null` | Incoming past work for new evidence still under review, with its [CompletionInput](#completioninput) and recorder. No service credit until resolution. |
| `currentDue` | [DuePoints](#duepoints) | Required | — | Original due points of the outstanding tasks. |
| `proposedDue` | [DuePoints](#duepoints) | Required | — | Due points after applying the evidence. |
| `detectedAt` | `instant` | Managed | `now` | Detection time. Keep the conflict until explicitly resolved. |

## Work and service history

### TaskInstance

**Resource** · D07, D09, D10, D11, D23, D24, D26, D27, D38, D39, D40, D41, D43, D62, D63

TASK in the diagrams. One ID follows the task from pending to completion. Backfill can create a completed task directly. One-off work has no definition. Capture the occurrence’s terms when creating work, including any changes accepted under D34.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `title` | `string` | Required | `procedure` | Nonblank. Provide explicitly for one-off work. |
| `description` | `string` | Optional | `null` | Copy the applicable instructions for generated work. |
| `target` | [TaskTarget](#tasktarget) | Required | `definition` | Exactly one target. Set explicitly for one-off work. A follow-up defaults to the original target. |
| `definitionId` | UUID → [TaskDefinition](#taskdefinition) | Optional | `null` | Recurring definition receiving service credit. A historical completion may reference a definition without a fixed occurrence. The target must agree with the credited definition. |
| `occurrenceId` | UUID → [Occurrence](#occurrence) | Conditional | `null` | Required for scheduled attempts. The occurrence must belong to definitionId. Null for one-off or unallocated historical work. |
| `parentTaskId` | UUID → [TaskInstance](#taskinstance) | Optional | `null` | Parent job. Acyclic. Block parent closure while any direct child remains pending or returned. |
| `followUpOfTaskId` | UUID → [TaskInstance](#taskinstance) | Optional | `null` | Independent follow-up referencing a completed attempt. This link never creates a parent relationship. |
| `state` | `enum` | Managed | `pending` | pending, returned, completed or canceled. Only pending is active work. Completion and cancellation are mutually exclusive. |
| `category` | `Category` | Optional | `inherited` | Definition default, else null. Null displays as Unclassified. |
| `severity` | `Severity` | Optional | `inherited` | Definition default, else null. Null displays as Unassessed. |
| `priority` | `Priority` | Optional | `inherited` | Definition default, else normal. Independent of severity and due status. |
| `assigneeId` | UUID → [Party](#party) | Optional | `null` | At most one responsible party. Preserve on completion. |
| `notes` | `string` | Optional | `null` | General task notes retained through undo. |
| `due` | [DuePoints](#duepoints) | Optional | `null` | Planned points from the occurrence or optional one-off deadline. Reference active occurrence terms while open and freeze the accepted points when the attempt ends. |
| `completion` | [CompletionDetails](#completiondetails) | Conditional | `null` | Exactly one for completed tasks. Absent on all other states. |
| `cancellation` | [CancellationDetails](#cancellationdetails) | Conditional | `null` | Exactly one for canceled tasks. |
| `documentIds` | UUID → [Document](#document)[] | Derived | `links` | Documents linked to this task only. Use [DocumentLink](#documentlink) for membership. |
| `evidenceIds` | UUID → [Document](#document)[] | Derived | `links` | The subset linked with or after the completion. Undo removes these links and keeps those made before it (D27). |
| `childCount` | `integer` | Derived | `query` | All direct children regardless of pagination, filters and expansion. |
| `completedChildCount` | `integer` | Derived | `query` | Direct completed children only. |
| `canceledChildCount` | `integer` | Derived | `query` | Show separately from completion credit. |

### CompletionDetails

**Owned record** · D03, D15, D26, D27, D28, D41, D42, D43, D64, D65

One-to-one with a completed TaskInstance. Uses its ID. The task state establishes completion even if the actual date is unknown. Corrections retain the original recorder and recording time. Undo removes this record and its completion evidence links.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `taskId` | UUID → [TaskInstance](#taskinstance) | Managed | `owner` | Primary key. References the same task before and after completion. |
| `serviceDate` | `date` | Conditional | `null` | Required for actual or estimated dates. Null only when dateQuality is unknown. |
| `dateQuality` | `Quality` | Required | — | Explicit quality. Never infer the service date from an invoice or entry timestamp. |
| `reading` | [ServiceReading](#servicereading) | Conditional | `null` | Required for a bound meter even if quality is unknown. With no binding, leave absent and flag missing usage. |
| `performerId` | UUID → [Party](#party) | Optional | `null` | Actual performer. An assignee and recorder never supply an implicit performer. |
| `recordedAt` | `instant` | Managed | `now` | Server time of first entry of this completion. Preserve through correction. |
| `recorderId` | `principal` | Managed? | `null` | Verified Signal K identity when available. Never a client-provided party reference. |
| `notes` | `string` | Optional | `null` | Service-specific remarks, separate from general task notes. |
| `cost` | `decimal` | Optional | `null` | Nonnegative exact amount. Zero means no cost. Null means unknown. |
| `currency` | `string` | Conditional | `null` | Uppercase ISO 4217 currency required with cost and absent otherwise. |
| `missedCount` | `integer` | Managed? | `null` | For fixed schedules, capture additional missed dates through the known service date. Null when indeterminate or inapplicable. |
| `fixedDate` | `date` | Managed? | `null` | The fixed occurrence this service satisfied. Kept with past work entered without a scheduled task. |

### ServiceReading

**Value object** · D15, D16, D17, D19, D20, D42, D65, D66

Immutable with respect to later meter updates. An explicit correction can replace the value on the same completed task. Retain the physical value and offset that produced the cumulative baseline.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `meterId` | UUID → [Meter](#meter) | Required | — | Logical meter at service, independent of future definition changes. |
| `quality` | `Quality` | Required | `unknown` | actual, estimated or unknown. The last requires null numeric values. |
| `unit` | `string` | Managed | `meter` | Storage unit at service. Preserve for historical interpretation. |
| `physicalReading` | `number` | Conditional | `null` | Required for actual or estimated readings. Nonnegative in storage units. |
| `offset` | `number` | Managed? | `null` | Effective signed offset for a known reading. Zero before the first change. Null if the reading is unknown, while its observation awaits review, and once that observation is discarded. |
| `cumulativeReading` | `number` | Managed? | `null` | Snapshot of physicalReading plus offset. Null whenever the offset is. Apply the offset once. |
| `observationId` | UUID → [MeterObservation](#meterobservation) | Optional | `null` | Optional provenance for an accepted observation on the same meter. An estimate cannot represent a sensor observation. |

### CompletionInput

**Operation input** · D25, D43, D64, D65

A single service submission or proposed evidence. This shape describes normalized service data after resolving input references. The [write envelope](#writeenvelope) carries retry and concurrency data. Supply either a known observation ID or a manual reading, never both. The provider resolves the snapshot without accepting a client-authored offset or recorder.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `serviceDate` | `date` | Conditional | `null` | Match dateQuality. Only the outstanding-task dialog prefills the server's current date. |
| `dateQuality` | `Quality` | Required | — | Specify date quality independently of meter quality. |
| `observationId` | UUID → [MeterObservation](#meterobservation) | Optional | `null` | Existing accepted observation on the bound meter. Do not refresh its timestamp or create a new observation. |
| `reading` | [ReadingInput](#readinginput) | Optional | `null` | Manual service value. With neither input, the service reading is unknown for a bound meter. |
| `performerId` | UUID → [Party](#party) | Optional | `null` | Party who performed the work, if known. |
| `notes` | `string` | Optional | `null` | Service remarks. |
| `cost` | `decimal` | Optional | `null` | Same constraints as [CompletionDetails](#completiondetails). |
| `currency` | `string` | Conditional | `null` | Required exactly when cost is present. |
| `documentIds` | UUID → [Document](#document)[] | Optional | `[]` | Distinct evidence links to attach atomically with this completion. |
| `updateCurrentMeter` | `boolean` | Optional | `false` | Explicit request to record a new manual observation. D65 UI preselects only for a new actual reading taken today on a permitted meter. Never update live data from backfill. |

### ReadingInput

**Operation input** · D15, D19, D20, D65, D66

Supply the physical number in normalized storage units. Resolve the applicable offset before saving a [ServiceReading](#servicereading). When an old reading is ambiguous across a reset, require an explicit period choice or record it as unknown.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `meterId` | UUID → [Meter](#meter) | Required | — | The schedule's meter when completing scheduled work. Past work and corrections may name an earlier meter of the same kind, whose readings never set due points for the current one. Work with no bound meter may name any meter, normally one its equipment uses (D84). |
| `physicalReading` | `number` | Conditional | `null` | Required for actual and estimated readings. Nonnegative. Whole counts for cycles. |
| `quality` | `Quality` | Required | — | Only an actual new observation can update a live meter. |
| `observedAt` | `instant` | Conditional | `null` | Required for a current meter update. Use the time observed, never the time a delayed submission arrives. |
| `offsetId` | UUID → [MeterOffset](#meteroffset) | Optional | `omitted` | Historical period when needed. Explicit null selects the initial zero-offset period. Validate against known times. |

### CancellationDetails

**Owned record** · D07, D11, D13, D25

One-to-one with a canceled attempt. A canceled task stays searchable and never counts as service.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `taskId` | UUID → [TaskInstance](#taskinstance) | Managed | `owner` | Primary key. |
| `reason` | `string` | Conditional | `null` | Nonblank for recurring cancellations and conflict resolution. Retirement uses `Component retired`. |
| `action` | `enum` | Managed | `context` | skip, suspend, retirement, obsolete or oneOff. Require the owner’s skip or suspend choice for ordinary active recurring work. |
| `canceledAt` | `instant` | Managed | `now` | Server time of cancellation. |
| `before` | [DuePoints](#duepoints) | Managed? | `null` | Capture pre-skip due points on skip. |
| `after` | [DuePoints](#duepoints) | Managed? | `null` | Capture the one-step skip result. Advance only reached dimensions of a combined rule. |

### Forecast

**Derived view** · D12, D15, D16, D21, D23, D24, D36, D38, D52, D59, D67

Read-only evaluation for one definition and its next occurrence. Use the same result for dashboard, scheduler and preview. History selects completed tasks, never forecasts.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `definitionId` | UUID → [TaskDefinition](#taskdefinition) | Derived | `context` | Definition being evaluated. |
| `occurrenceId` | UUID → [Occurrence](#occurrence) | Derived? | `query` | Null until a real cycle has been committed. |
| `taskId` | UUID → [TaskInstance](#taskinstance) | Derived? | `query` | Active or returned instance for this cycle. Show only one row. |
| `evaluatedAt` | `instant` | Derived | `clock` | Shared instant for comparison and freshness. |
| `due` | [DuePoints](#duepoints) | Derived | `calculated` | Calendar and cumulative usage thresholds with independent quality. |
| `dateStatus` | `enum` | Derived | `calculated` | notApplicable, unknown, upcoming, due or overdue. |
| `usageStatus` | `enum` | Derived | `calculated` | notApplicable, unknown, stale, upcoming, due or overdue. A reached stale threshold remains actionable. |
| `status` | `enum` | Derived | `calculated` | overdue outranks due, then uncertain, upcoming and undated. Apply the due-now decision where applicable. |
| `remainingUsage` | `number` | Derived? | `calculated` | Signed usage threshold minus current cumulative value. Zero is due. Negative means overdue. |
| `physicalDue` | `number` | Derived? | `calculated` | Cumulative threshold minus current offset. Null outside the current counter range or if unknown. |
| `observedAt` | `instant` | Derived? | `observation` | Latest accepted observation time for interpreting a stale result. |
| `stale` | `boolean` | Derived | `calculated` | Evaluate the configured age limit independently of estimated provenance. |
| `missedCount` | `integer` | Derived | `calculated` | Additional fixed dates missed. Count the task only once. |
| `reasons` | `string`[] | Derived | `calculated` | Explain missing baselines, missing binding, stale readings, disabled generation or outstanding review as applicable. |

## Provider operations

### GenerationSettings

**Vessel singleton** · D22, D36, D45, D47, D68, D69, D70, D71

One settings record per installation. Keep generation independent from MCP access and per-user preferences.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `installationId` | `uuid` | Managed | `generated` | Stable installation identity for setup and retry scoping. A separate sandbox uses its own identity. |
| `enabled` | `boolean` | Required | `false` | Requires explicit enablement. Enabling evaluates immediately. |
| `retentionDays` | `integer` | Required | `30` | Positive number of days for run summaries. The initial 30 days is an engineering default. |
| `serverTimeZone` | `string` | Derived | `server` | Operating system time zone. No owner override. |
| `vesselDate` | `date` | Derived | `clock` | Current date in serverTimeZone. |
| `nightlyTime` | `string` | Derived | `00:05` | Fixed server-local reconciliation time. |
| `mcpEnabled` | `boolean` | Required | `true` | Embedded endpoint setting, independent of generation (D46–D47). |

### SchedulerState

**Vessel singleton** · D22, D30, D69, D70, D71, D72, D73

Provider-only durable state. Expiring a run never clears a live warning or alters a retry budget.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `revision` | `integer` | Managed | `1` | Increase on each committed edit. Check the expected revision on updates. |
| `lastSuccessAt` | `instant` | Managed? | `null` | Latest successful evaluation, independent of retained run history. |
| `lastNightlyDate` | `date` | Managed? | `null` | Server-local scheduled day claimed for the nightly reconciliation. Keep startup evaluation independent. |
| `failure` | [GenerationFailure](#generationfailure) | Managed? | `null` | Current unresolved warning, independent of UI acknowledgement. |
| `retry` | [RetryState](#retrystate) | Managed? | `null` | Retry sequence for the originating nightly run. Cancel on recovery or disablement. |

### GenerationRun

**Provider record** · D22, D36, D69, D70, D71, D72, D73

A real evaluation with its own identity. Preview produces equivalent proposed outcomes in memory and never allocates a run, task or occurrence. Prune completed runs by finish time only.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Managed | `generated` | Immutable primary key. |
| `trigger` | `enum` | Managed | `context` | enable, startup, nightly, meter, manual or retry. Use change for provider-initiated evaluation after a rule or offset change. |
| `startedAt` | `instant` | Managed | `now` | Start of the actual evaluation. |
| `finishedAt` | `instant` | Managed? | `null` | Present after finalization. |
| `outcome` | `enum` | Managed | `running` | running, succeeded, partial or failed. Ordinary eligibility skips alone are successful. |
| `originRunId` | `uuid` | Managed? | `null` | Original nightly ID for a retry. Historical correlation survives pruning of the original row. |
| `attempt` | `integer` | Managed | `0` | Zero for an initial run. Retry number 1 through 3 for a retry. |
| `error` | `string` | Managed? | `null` | Failure summary for partial or failed runs. No credentials or secret payloads. |
| `details` | [RunDetail](#rundetail)[] | Managed | `[]` | One result per evaluated definition when available. |
| `createdCount` | `integer` | Derived | `details` | Number of newly created tasks. |
| `reactivatedCount` | `integer` | Derived | `details` | Number returned from forecast to pending. |
| `reusedCount` | `integer` | Derived | `details` | Existing matching tasks preserved. |
| `forecastCount` | `integer` | Derived | `details` | Future occurrences with no new work. |
| `skippedCount` | `integer` | Derived | `details` | Definitions skipped with an explanation. |
| `failedCount` | `integer` | Derived | `details` | Per-definition failures. A run-level failure may have no details. |

### RunDetail

**Owned record** · D36, D70, D71

Composite key (runId, definitionId). Preview uses a transient result without runId. Record outcomes at run time even if later tasks change.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `runId` | UUID → [GenerationRun](#generationrun) | Managed | `owner` | Parent run for persisted details. |
| `definitionId` | UUID → [TaskDefinition](#taskdefinition) | Managed | `evaluated` | Evaluated definition. |
| `outcome` | `enum` | Managed | `evaluated` | created, reactivated, reused, forecast, skipped or failed. Preview presents the corresponding proposed action. |
| `taskId` | UUID → [TaskInstance](#taskinstance) | Managed? | `null` | Affected existing or newly committed task. Never invent an ID for preview. |
| `due` | [DuePoints](#duepoints) | Managed? | `null` | Applicable due points at evaluation. |
| `reasons` | `string`[] | Managed | `[]` | Include reasons for all skips or failures and unresolved inputs on partially evaluable rules. |

### GenerationFailure

**Owned record** · D71, D72

At most one active vessel warning. Update it on subsequent failures. Only recovery covering the failed scope clears it.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `failedAt` | `instant` | Managed | `now` | Latest failure time. |
| `runId` | `uuid` | Managed | `context` | Latest failed run ID. The summary can expire independently. |
| `vesselWide` | `boolean` | Managed | `context` | True for an unresolved full evaluation failure. |
| `definitionIds` | UUID → [TaskDefinition](#taskdefinition)[] | Managed | `[]` | Outstanding failed definitions for narrower evaluations. Preserve unresolved failures across unrelated successes. |
| `message` | `string` | Managed | `context` | Short explanation suitable for the dashboard and Signal K warning. |

### RetryState

**Owned record** · D69, D72, D73

Owned by scheduler state. A retry starts no independent retry sequence. Retain the exhausted state until superseded, cleared or disabled.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `originRunId` | `uuid` | Managed | `context` | Nightly run identity independent of history expiration. |
| `attemptsUsed` | `integer` | Managed | `0` | Claimed retries, from zero through three. Preserve across restart. |
| `nextRetryAt` | `instant` | Managed? | `calculated` | Fifteen minutes after the last failure when another attempt is allowed. Null after exhaustion. |

### WriteEnvelope

**Operation input** · D44, D48, D50, D51

These are logical inputs to a specialized write. The [example operation](api-example.md#completetask) places the task identifier in the route and the other inputs in the body. Generic resource PUT uses its own ID and revision precondition under [write recovery](signal-k-integration.md#write-recovery).

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `requestId` | `uuid` | Required | — | Reuse only for a retry of the same authorized operation. |
| `taskId` | UUID → [TaskInstance](#taskinstance) | Conditional | `omitted` | Target for actions on an existing task. Other resource actions use their own target ID. |
| `expectedRevision` | `integer` | Conditional | `omitted` | Current revision for an edit to a versioned target. |
| `dependencies` | [ResourceVersion](#resourceversion)[] | Optional | `[]` | Reviewed dependencies for multi-record writes. Independently verify the full affected set. |

### WriteReceipt

**Internal record** · D01, D30, D44, D48, D49, D50, D51

Specialized writes only. Composite key (installationId, caller, operationId, requestId). Check authorization before replay. Persist in the same transaction as the result. Receipts never become a service revision log.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `installationId` | `uuid` | Managed | `installation` | Stable destination identity independent of vessel names. |
| `caller` | `string` | Managed | `context` | Verified caller scope or an explicit anonymous scope. Never manufacture a recorder identity. |
| `operationId` | `string` | Managed | `context` | Operation from the versioned contract. |
| `requestId` | `uuid` | Required | — | Stable client retry ID for this intent. |
| `requestFingerprint` | `string` | Managed | `calculated` | Fingerprint of normalized input. Reject changed intent under the same key. |
| `results` | [ResourceVersion](#resourceversion)[] | Managed | `committed` | Committed identities and revisions. No old editable service details. |
| `committedAt` | `instant` | Managed | `now` | Successful transaction time. |

### ResourceVersion

**Value object** · D44, D50, D51

Identity and concurrency token for a committed change or a reviewed dependency.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `type` | `string` | Required | — | Resource collection or singleton kind. |
| `id` | `uuid` | Conditional | `omitted` | Required for an independent resource. Singleton kind identifies a single record. |
| `revision` | `integer` | Required | — | Positive committed revision. Expected revision zero is a create-only request precondition. |

## Preferences and export requests

### TaskListPreferences

**User preference** · D53, D59, D60, D61

One value per Signal K user in ShipKeeper application data. Anonymous sessions use separate local storage by browser and server origin. These fields never grant access or change shared work.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `sort` | `enum` | Required | `priority` | priority, due or severity. Store the last explicit selection independently of filters. |
| `savedFilters` | [SavedFilter](#savedfilter)[] | Required | `[]` | Named filter combinations in this account or anonymous scope. |
| `defaultFilterId` | UUID → [SavedFilter](#savedfilter) | Optional | `null` | Must reference a filter in this scope. Clear when the default is deleted. |

### SavedFilter

**User preference** · D59, D60, D61

Embedded in TaskListPreferences. Explicit dashboard and deep link filters take precedence. Never store a page of results.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `id` | `uuid` | Required | `generated` | Stable inside this preference scope. |
| `name` | `string` | Required | — | Nonblank display name. |
| `criteria` | [TaskCriteria](#taskcriteria) | Required | — | Filters only. Preserve sort independently. |

### TaskCriteria

**Value object** · D39, D40, D41, D52, D60, D63

Each supplied criterion narrows the result. An omitted criterion matches all values. For nullable fields, explicit null matches unclassified, unassessed or unassigned work respectively.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `category` | `Category` | Optional | `omitted` | Category predicate. |
| `severity` | `Severity` | Optional | `omitted` | Severity predicate. |
| `priority` | `Priority` | Optional | `omitted` | Priority predicate. |
| `assigneeId` | UUID → [Party](#party) | Optional | `omitted` | Assignment predicate. |
| `status` | `enum` | Optional | `omitted` | overdue, due, uncertain, upcoming or undated. |
| `target` | [TaskTarget](#tasktarget) | Optional | `omitted` | Filter by target identity. |
| `includeSubcomponents` | `boolean` | Optional | `scope` | Only for a component target. Default true on component detail. Ancestor context rows never contribute to counts. |

### HistoryCriteria

**Operation input** · D42, D57, D58, D74, D78, D79

Shared history query and filtered export criteria. Empty criteria select all completed work. Omitted predicates impose no restriction.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `componentId` | UUID → [ComponentInstance](#componentinstance) | Optional | `omitted` | Optional component scope based on the current assembly. |
| `includeSubcomponents` | `boolean` | Optional | `true` | Applies only with componentId. |
| `category` | `Category` | Optional | `omitted` | Optional category predicate. Explicit null selects unclassified work. |
| `assigneeId` | UUID → [Party](#party) | Optional | `omitted` | Responsible party. |
| `performerId` | UUID → [Party](#party) | Optional | `omitted` | Party that did the work. |
| `search` | `string` | Optional | `omitted` | Search title and target. |
| `from` | `date` | Optional | `omitted` | Inclusive lower bound on service date. |
| `through` | `date` | Optional | `omitted` | Inclusive upper bound. Reject a reversed range. |
| `includeUndated` | `boolean` | Optional | `false` | With either bound set, permit unknown dates within the same filters. Ignore the flag without a bound. |

### HistoryExport

**Operation input** · D74, D75, D76, D77, D78, D79

Transient export request. Resolve the authorized task set before document selection and field exclusions. Keep the same selection across all pages. Attachments retain their original contents.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `format` | `enum` | Required | — | csv or pdf. |
| `scope` | `enum` | Required | — | all, filtered or selected. |
| `filters` | [HistoryCriteria](#historycriteria) | Conditional | `omitted` | Required only for filtered. Use the same predicate as History. |
| `taskIds` | UUID → [TaskInstance](#taskinstance)[] | Conditional | `omitted` | Required only for selected. Distinct completed IDs. Reject empty or invalid selections. |
| `archive` | `boolean` | Optional | `false` | True packages the chosen report with an index and selected uploads. |
| `documentIds` | UUID → [Document](#document)[] | Optional | `omitted` | Applies to the report with or without an archive. Omission includes all eligible documents. Empty includes none. Exclude unselected references from the report, the files and the index. |
| `servicesVersion` | string | Optional | `omitted` | The value from the preview. The export is refused if a service has joined, left or changed since. |
| `exclude` | `string`[] | Optional | `[]` | Distinct choices from costs, notes, assignees and performers. Apply to every generated representation. |

## Setup workspace

### SetupMapping

**Local toolkit record** · D48, D49, D50, D51

Private toolkit record, outside the provider database. One row per stable source identity and destination. Never use display names or list positions to match records.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `inputKey` | `string` | Required | — | Stable owner-workspace key distinct for each unit, event or document. |
| `type` | `string` | Required | — | Resource kind. Keep service and invoice keys separate. |
| `sandboxId` | `uuid` | Conditional | `null` | ID assigned on successful creation or discovery in the sandbox. |
| `destinationInstallationId` | `uuid` | Conditional | `null` | Required once transferring a reviewed dataset. Reject replay against a different installation. |
| `destinationId` | `uuid` | Conditional | `null` | Confirmed target record after transfer or matching. |
| `baselineRevision` | `integer` | Optional | `null` | Positive destination revision at pull for three-way comparison. |
| `baselineRecord` | `object` | Optional | `null` | Complete original business fields for existing records, using the corresponding dictionary shape. Exclude credentials and runtime settings. |

### TransferEntry

**Local toolkit record** · D48, D49, D50, D51

Private transfer journal for the reviewed dataset. Keep credentials out of it. Verify uncertain outcomes by ID and content before retrying.

| Property | Type | Use | Default | Description and constraints |
|---|---|---|---|---|
| `installationId` | `uuid` | Required | — | Destination bound to the reviewed plan. |
| `planId` | `uuid` | Required | — | Identifies one reviewed dataset and its planned changes. |
| `inputKey` | `string` | Required | — | Corresponding [SetupMapping](#setupmapping) in this workspace. |
| `operationId` | `string` | Required | — | Operation for this step. |
| `requestId` | `uuid` | Conditional | `null` | Stable retry identity for a specialized write. For ordinary creation preallocate the destination ID. |
| `expectedRevision` | `integer` | Conditional | `null` | Zero for a create-only PUT. Positive for a guarded update. |
| `state` | `enum` | Required | `planned` | planned, submitted, verified or conflict. A lost acknowledgement leaves a submitted step awaiting readback. |
| `result` | [ResourceVersion](#resourceversion) | Optional | `null` | Verified server identity and revision. Record each affected resource separately. |
