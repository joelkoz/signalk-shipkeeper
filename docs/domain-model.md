# ShipKeeper domain model

**[Look up individual entity properties](data-dictionary.md)** for types, required fields, defaults and constraints. The diagram labels below link directly to each record.

| Diagram label | Field definitions | Represents |
|---|---|---|
| MODEL | [ComponentModel](data-dictionary.md#componentmodel) | A manufacturer model or variant |
| COMPONENT | [ComponentInstance](data-dictionary.md#componentinstance) | An individual installed or retired unit |
| SYSTEM | [System](data-dictionary.md#system) · [SystemMembership](data-dictionary.md#systemmembership) | Functional groups and direct memberships |
| LOCATION | [Location](data-dictionary.md#location) | A place in the location tree |
| TEMPLATE | [ScheduleTemplate](data-dictionary.md#scheduletemplate) · [Procedure](data-dictionary.md#procedure) | A shared recommendation |
| DEFINITION | [TaskDefinition](data-dictionary.md#taskdefinition) · [ScheduleState](data-dictionary.md#schedulestate) | A recurring rule and its independent progress |
| METER | [Meter](data-dictionary.md#meter) · [MeterOffset](data-dictionary.md#meteroffset) | A logical counter and its calibration history |
| OBSERVATION | [MeterObservation](data-dictionary.md#meterobservation) | A physical reading at an instant |
| TASK | [TaskInstance](data-dictionary.md#taskinstance) · [CompletionDetails](data-dictionary.md#completiondetails) · [CancellationDetails](data-dictionary.md#cancellationdetails) | One attempt at a job |
| PARTY | [Party](data-dictionary.md#party) | A person or organization |
| DOCUMENT | [Document](data-dictionary.md#document) · [DocumentLink](data-dictionary.md#documentlink) | A file or reference and its uses |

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
    METER ||--o{ OBSERVATION : records
```

Location and system cardinalities apply to installed units. Locations and systems have separate acyclic parent links. Neither determines physical parentage. A model variant is its own model record.

The containment link represents only the current physical parent (D58). Moving a component changes its `parentComponentId`. The provider uses that same tree for past and present service queries without storing parent snapshots on tasks.

A meter measures exactly one component. A component has at most one meter of each quantity. A definition for a component with a usage interval and no meter is bound to the meter of that quantity on the component, or else on the closest unit it is part of (D84). It follows the closest meter while nothing is counted on its own, unless the owner chose it.

Every installed unit with a known model receives one definition per model template. For an inherited definition, the target is that unit. A definition without a template is owner-authored. Each definition and each task has one target chosen from component, system, location or vessel. A vessel target represents self without a separate equipment record.

## Work, people and evidence

```mermaid
erDiagram
    DEFINITION |o--o{ TASK : generates
    TASK |o--o{ TASK : groups
    TASK |o--o{ TASK : precedes
    PARTY |o--o{ TASK : assigned
    PARTY |o--o{ TASK : performed
    DOCUMENT }o--o{ TASK : documents
    DOCUMENT }o--o{ MODEL : describes
    DOCUMENT }o--o{ TEMPLATE : supports
```

The two task relationships have distinct meanings. A child step can prevent its parent from closing. A follow-up links to a completed attempt without reopening it. Neither relationship changes which component receives service credit.

The two party links are independent. A manager can be responsible while a yard performs the work. The user who enters the invoice is identified by the recording context. A party record has no access privileges.

Completion details belong to the task. History selects by completed state, including undated services. Date quality and meter quality are independent. Joining multiple documents must never duplicate a completion, cost or meter credit.

## Scheduling and task identity

A [TaskDefinition](data-dictionary.md#taskdefinition) can generate many [occurrences](data-dictionary.md#occurrence) over time. A suspended cycle can have a canceled attempt followed by a new attempt on resumption. Only one pending or returned attempt may exist at once. A one-off task needs neither a definition nor an occurrence.

For example, two engines can share an oil service template and still have separate definitions and meters. Each engine's definition finds its own engine's hours meter. Servicing one engine at 920 h with a 100 h interval sets its next threshold to 1,020 h. The [service reading](data-dictionary.md#servicereading) stays at 920 h when the live meter advances. The other engine’s history stays unchanged.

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
