# ShipKeeper domain model

**Fields are defined in the API contract**, `SCHEMAS` in `src/api/schema.ts`, and printed in the [REST reference](reference/rest.md#shapes). The diagram labels below link to each record there. Records that are only stored are described in [storage](storage.md#storage-only-records).

| Diagram label | Field definitions | Represents |
|---|---|---|
| MODEL | [ComponentModel](reference/rest.md#componentmodel) | A manufacturer model or variant |
| COMPONENT | [ComponentInstance](reference/rest.md#componentinstance) | An individual installed or retired unit, with its notes and its links to Signal K paths and resources (D110), by which it can be found (D111), and documents of its own (D128) |
| SYSTEM | [System](reference/rest.md#system) · [SystemMembership](storage.md#storage-only-records) | Functional groups and direct memberships |
| LOCATION | [Location](reference/rest.md#location) | A place in the location tree |
| TEMPLATE | [ScheduleTemplate](reference/rest.md#scheduletemplate) · [Procedure](reference/rest.md#procedure) | A shared recommendation |
| DEFINITION | [TaskDefinition](reference/rest.md#taskdefinition) · [ScheduleState](reference/rest.md#schedulestate) | A recurring rule and its independent progress |
| METER | [Meter](reference/rest.md#meter) · [MeterOffset](reference/rest.md#meteroffset) | A logical counter and its calibration history |
| OBSERVATION | [MeterObservation](reference/rest.md#meterobservation) | A physical reading at an instant |
| TASK | [TaskInstance](reference/rest.md#taskinstance) · [CompletionDetails](reference/rest.md#completiondetails) · [CancellationDetails](reference/rest.md#cancellationdetails) | One attempt at a job |
| PARTY | [Party](reference/rest.md#party) | A person or organization |
| DOCUMENT | [Document](reference/rest.md#document) · [DocumentLink](reference/rest.md#documentlink) | A file, a text or a reference, and its uses |
| INCIDENT | [Incident](reference/rest.md#incident) | Something that went wrong, with its notes |
| MEMO | [Memo](reference/rest.md#memo) · [MemoRevision](reference/rest.md#memorevision) | A Markdown text that can be edited, with every version |

These diagrams describe the logical records in [REQUIREMENTS.md](../REQUIREMENTS.md). All relationships are scoped to one installation. See the [storage model](storage.md#logical-schema) for keys and transactional boundaries. Each diagram shows a different view of the same records.

## Equipment and recommendations

```mermaid
erDiagram
    MODEL |o--o{ COMPONENT : identifies
    MODEL ||--o{ TEMPLATE : defines
    COMPONENT |o--o{ COMPONENT : contains
    LOCATION ||--o{ COMPONENT : locates
    SYSTEM }|--o{ COMPONENT : classifies
    TEMPLATE |o--o{ DEFINITION : supplies
    COMPONENT ||--o{ METER : "measured by"
    METER |o--o{ DEFINITION : measures
    METER |o--o{ DEFINITION : "to read for"
    METER ||--o{ OBSERVATION : records
```

Location and system cardinalities apply to installed units. Locations and systems have separate acyclic parent links. Neither determines physical parentage. A model variant is its own model record.

The containment link represents only the current physical parent (D58). Moving a component changes its `parentComponentId`. The provider uses that same tree for past and present service queries without storing parent snapshots on tasks.

A meter measures exactly one component. A component has at most one meter of each quantity. A definition for a component with a usage interval and no meter is bound to the meter of that quantity on the component, or else on the closest unit it is part of (D84). It follows the closest meter while nothing is counted on its own, unless the owner chose it.

A definition or a task can also name a meter to read when the work is done (D86), on any component. That link sets no due point. A definition that is only a reminder to read that meter is completed by any newer reading of it (D87).

Every installed unit with a known model receives one definition per model template. For an inherited definition, the target is that unit. A definition without a template is owner-authored. Each definition and each task has one target chosen from component, system, location or vessel. A vessel target represents self without a separate equipment record.

## Work, people and evidence

```mermaid
erDiagram
    DEFINITION |o--o{ TASK : generates
    TASK |o--o{ TASK : groups
    TASK |o--o{ TASK : precedes
    PARTY |o--o{ TASK : assigned
    PARTY |o--o{ TASK : performed
    PARTY |o--o{ DOCUMENT : "from or with"
    DOCUMENT }o--o{ TASK : documents
    DOCUMENT }o--o{ MODEL : describes
    DOCUMENT }o--o{ COMPONENT : "is about"
    DOCUMENT }o--o{ TEMPLATE : supports
    DOCUMENT |o--o| MEMO : "has its text in"
    INCIDENT }o--o{ TASK : "leads to"
    INCIDENT ||--o{ MEMO : "is worked out in"
    DOCUMENT }o--o{ INCIDENT : shows
```

The two task relationships have distinct meanings. A child step can prevent its parent from closing. A follow-up links to a completed attempt without reopening it. Neither relationship changes which component receives service credit.

An incident is something that happened, and a task is something to do (D115). It names the units, systems and locations involved, and stays with a unit that is retired. Neither an incident nor its tasks change the other.

The party links are independent. A manager can be responsible for a job that a diver performs and a yard bills for. The document names the yard (D98), and never takes its party from the task or gives it one. The user who enters the invoice is identified by the recording context. A party record has no access privileges.

Completion details belong to the task. History selects by completed state, including undated services. Date quality and meter quality are independent. Joining multiple documents must never duplicate a completion, cost or meter credit.

## Scheduling and task identity

A [TaskDefinition](reference/rest.md#taskdefinition) can generate many [occurrences](storage.md#storage-only-records) over time. A suspended cycle can have a canceled attempt followed by a new attempt on resumption. Only one pending or returned attempt may exist at once. A one-off task needs neither a definition nor an occurrence.

For example, two engines can share an oil service template and still have separate definitions and meters. Each engine's definition finds its own engine's hours meter. Servicing one engine at 920 h with a 100 h interval sets its next threshold to 1,020 h. The [service reading](reference/rest.md#servicereading) stays at 920 h when the live meter advances. The other engine’s history stays unchanged.

## Task lifecycle

```mermaid
stateDiagram-v2
    [*] --> Pending : Create work
    [*] --> Completed : Backfill service
    Pending --> Returned : Return before due
    Returned --> Pending : Due or manually restored
    Pending --> Completed : Record service
    Completed --> Pending : Undo mistake
    Pending --> Canceled : Cancel
    Returned --> Canceled : Resolve obsolete work
    Returned --> Completed : Match late service evidence
```

An ordinary forecast is calculated and need not have a task ID. Returned means an existing advance task is visible only in forecasts. This preserves its ID, notes and assignment. Due, overdue, estimated and stale describe timing or data quality, never lifecycle states.

Apply parent closure guards under D10, scheduling effects under D11–D13 and D37–D38, and conflict resolution under D25. When requested, a follow-up for an unsuccessful repair creates a new pending task, leaving the completed attempt unchanged. Editing a completed record in place does not transition its state.
