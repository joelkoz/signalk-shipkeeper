# ShipKeeper storage design

D30 and D31 define persistence and backup ownership. This document describes what each group of tables is responsible for. The SQL is in `src/storage/migrations.ts`.

**Where fields are defined.** Each field the API shows is described in the contract, `SCHEMAS` in `src/api/schema.ts`. The generated [REST reference](reference/rest.md#shapes) prints the same descriptions. `src/domain/types.ts` names the decisions that govern each record. This document covers only what is stored and never shown: [storage-only records](#storage-only-records) below.

## Data layout

Resolve all paths relative to the plugin data directory returned by `app.getDataDirPath()`. Never use the package installation directory or the webapp public directory.

| Relative path | Purpose |
|---|---|
| `shipkeeper.sqlite` | Live SQLite database. Keep SQLite-managed sidecar files beside it. |
| `uploads/` | Immutable uploaded files named by provider-generated IDs. Original names are metadata only. The text of a Markdown document is in the database (D112). |
| `staging/` | Incomplete uploads. Never serve this directory. |

## Logical schema

The table below groups records by persistence responsibility. Store owned records with their parent or in a keyed child table, with one source of truth. Keep derived values, operation inputs, browser preferences and setup workspace data out of the provider’s business tables.

Use stable UUIDs for independent resources, a positive revision for each editable record and foreign keys for references. Use date-only values for service and due dates, UTC instants for recorded events and observations, and exact decimal representations for money. Keep dates and readings nullable under D15 and D42. A missing value must agree with its quality flag.

| Tables | Keys and constraints |
|---|---|
| Systems, locations | Separate parent links. Reject cycles and dangling references inside the write transaction. |
| Models, components, memberships | Optional model and physical parent per component. Require a location and at least one distinct system membership while installed. Keep retired IDs. A component has notes and a list of links (`components.notes`, `components.links` as JSON, D110). Nothing refers to what a link leads to, and it is never checked. Units from before the columns were added have neither. |
| Templates, definitions | At most one inherited definition for each component and template pair. Keep template-owned rules and local operational settings separate. Use one target per definition and task, with typed references under D09. |
| Meters, observations, offset periods | Each meter names the one component it measures (D17). A unique index allows one meter of each quantity per component. Each meter has a source mode, optional path, unit, freshness limit and current accepted observation reference. Index observations by meter and observation time. An observation's `confirmed_at` is when Signal K last showed the same number, so an unchanged meter adds no row (D21). Preserve offset effective times. Never rewrite a service snapshot from current telemetry. |
| Schedule state, occurrences | One state record per definition with baseline sources, skip progress, suspension and unresolved conflict references. Use a stable occurrence ID independent of the editable due points. Enforce at most one pending or returned task per occurrence. |
| Tasks, completion details, parties | Tasks may reference a definition, occurrence, parent, prior attempt and assignee. Completion details use the task ID as their unique key. Store performer, recorder, recording time, date, reading, quality flags, notes and cost together. History is a query over completed tasks. |
| Documents and evidence links | Keep one document per indexed item and distinct links per task, model, unit, template or incident. A unit cannot be deleted while it has any (D128). Constrain the source to one managed file reference, one memo or one external locator. A document may reference the party it is from, or with (`documents.party_id`, indexed, D98). Null means unknown, as for every document from before the column was added. |
| Incidents, their notes and links | `incidents` holds what is known now, and unknown certainty always goes with an empty cause. `incident_notes` names the memo of each note. `incident_targets` has one of a unit, a system or a location in each row, and none for the vessel as a whole. `incident_tasks` links tasks. Deleting an incident deletes all of these, and its memos in the same write. Deleting a task deletes only the link (D115). `incidents.status_changed_at` is when the status last changed, and null if that was before schema version 10 or never. The latest activity (D126) is worked out from it, the start, the notes and the linked work, and is not stored. |
| Memos and their revisions | A memo is used by exactly one record, which names it (`documents.memo_id` or `incident_notes.memo_id`, each unique). Its revisions are numbered from 1, and the highest is the present text. No row is ever changed. Deleting the memo deletes them. `saved_at` is null for a text that was a file before schema version 7. The size and digest of a document with a memo are read from its latest revision (D112). |
| Settings, runs, run details | Keep generation state, last successful evaluation, unresolved failure and retry state independent of expiring run summaries. Account preferences follow D61. |
| Write receipts | Unique request ID scoped to the caller and operation. Persist request identity and the operation's answer, without retaining past service field values as an edit history. |

### Storage-only records

These are stored but never shown as records of their own. The table they live in is in brackets.

| Record | Fields and rules |
|---|---|
| System membership (`memberships`) | Keyed by component and system. Direct memberships only. A component's `systemIds` reads them. An installed unit keeps at least one, so removing the last needs another in the same write (D08, D56). |
| Upload reference (`documents.file_key`) | A private name under `uploads/`, chosen by the provider. Present exactly for uploads that stay files. Never a host path, and never shown (D31). |
| Occurrence (`occurrences`) | One committed cycle of a schedule, apart from its attempts. `definition_id` owns it and stays fixed when its due points change. `due` holds the accepted due points, keeping the earliest missed fixed date. `procedure` keeps the terms of this cycle, which D34 can preserve for existing work. `state` is `open`, `suspended`, `satisfied`, `skipped` or `superseded`. Returning a task to the forecast keeps the cycle open. At most one pending or returned task per cycle. A suspended cycle can keep canceled attempts. A forecast has no stored cycle until one is committed. It has a revision of its own, and a unique index allows one open or suspended cycle per schedule (D11, D12, D23–D25, D34, D38). |
| Schedule state (`definitions`) | Only `initial`, `skip` and `conflict` are stored, with the schedule. The other fields of the contract's `ScheduleState` are worked out on read. `skip` is `SkipState` in `src/domain/schedule.ts`: `calendar` with a date and its basis, `usage` with a value, its basis and the meter, `fixed` with the last fixed date skipped, and `dueNow` with the instant of the skipped decision. A basis names the service date, reading or decision the point was counted from. The point holds only while that basis still stands, so a newer or corrected service replaces it. `fixed` and `dueNow` are never shown (D11, D13, D14). |
| Schedule bookkeeping (`definitions`) | `meter_chosen` marks a meter the owner chose, which the provider never moves (D84). `status_before_retirement` is what a retired schedule returns to if its model comes back (D80). |
| Second reading (`completions.second_observation_id`) | The observation of the meter to read, when the schedule counts by another meter that gives the service its own reading (D86). |
| Removed recommendation (`templates.removed`) | Set instead of deleting the row, so retired schedules keep their reference (D80). |
| Adjusted reading (`meter_offsets.observation_id`) | For an adjustment, the reading that was current and that it recalibrated. A service that takes that reading later gets the adjusted offset (D19, D66). |
| Evidence mark (`document_links.evidence`) | 1 for a link made by completing the task, which an undo removes. Links made before stay. Each link names its owner in one of `model_id`, `component_id`, `template_id`, `task_id` and `incident_id` (D27, D29, D115, D128). |
| Entry time (`tasks.created_at`) | When the task was entered. Used to order tasks, and as the first day that counts for raising a priority (D125). |
| Raised priority (`tasks.raised_at`, `tasks.raised_after`) | `raised_at` is when a run raised the task to high, and stays for good, so that no run does it again. `raised_after` is the number of days in the setting then. It is cleared once anyone changes the priority, and the contract's `priorityRaised` is then null (D125). |
| Scheduler (`scheduler`) | One row. `last_reading_date` is the server-local day on which the nightly run, or the startup that made up for it, last read the connected meters. A retry, Run Now and turning generation on read them too, but do not set it (D69, D70). If that is not today, or a connected meter has no observation, startup reads them. So it does after a reading in its first two minutes that missed something (D69, D70). `last_success_at` is the latest successful evaluation, also by Run Now while generation is off (D124), kept after its run summary expires. `last_nightly_date` is the server-local day already claimed by the nightly run. Startup evaluation is separate. `failure` and `retry` hold what `GenerationStatus` shows. Expiring a run never clears the warning or resets the retry count (D22, D69–D73). |
| Failure warning (`scheduler.failure`) | At most one for the vessel. A later failure updates it. Only a successful run covering what failed clears it. `definitionIds` keeps narrower failures across unrelated successes (D71, D72). |
| Retry state (`scheduler.retry`) | Belongs to the nightly run that failed. A retry never starts retries of its own. `attemptsUsed` goes from zero to three and survives a restart. The next retry is 15 minutes after a failure, and none once they are used up. One that came due while the server was off waits 15 minutes after startup. It stays until superseded, cleared or disabled (D69, D72, D73). |
| Run details (`run_details`) | Keyed by run and schedule. Recorded at run time, so later changes to tasks leave them as they were. They expire with their run. A preview builds the same details without storing them (D36, D70, D71). |
| Write receipt (`receipts`) | For specialized writes that take a `requestId`. Keyed by caller, operation and request ID. `fingerprint` is a SHA-256 of the canonical input, so the same key with a different intent is refused. `results` holds the operation's whole answer, which a repeat gets back: mostly committed IDs and revisions, without old service values, so receipts never become an edit history. Written in the same transaction as the result. Authorization is checked again before a replay (D01, D30, D44, D48–D51). |

A specialized write that can be retried takes a `requestId`, which is reused only to retry the same intent. An edit takes the `expectedRevision` it read. A decision after a review names each task with the revision it showed. A generic resource write uses the record's own ID and revision, where zero means create only and is never stored (D44, D50, D51).

### Occurrence identity

Serialize evaluation for a given definition. Reuse the open occurrence when manually creating, generating, returning, reactivating or rescheduling work. Allocate identity only on a committed write. Forecast and Preview never reserve IDs. Preserve the task ID on completion or undo. A skip advances the applicable schedule once. Suspension preserves the due point and canceled task, allowing a new attempt on resumption. Derive the next due point from the accepted service, rule and skip state, never by counting task rows.

## Write consistency

Enable foreign keys on every connection. Serialize mutations through a single writer. Run each domain change in a transaction, including its affected relationships and scheduling state. Recheck invariants inside the transaction. Publish change notifications only after commit. Rollback emits no change.

Record the schema version in SQLite. Run ordered migrations before accepting traffic or starting generation. Advance the version in the same transaction as its migration. On failure, stop startup and report the failing version. Never initialize an empty replacement over unreadable data or open a newer schema for writes. The step to version 7 reads stored Markdown files. It takes only texts that match their digest, in the same transaction, and deletes those files after the commit. One that a crash leaves behind does no harm (D113). The step to version 9 changes no task, and starts the setting of D125 at 30 days. The step to version 10 leaves the time of earlier status changes unknown (D126). The step to version 11 rebuilds the table of document links so that one can name a unit, and keeps every link in its order (D128).

An SQLite rollback cannot undo a filesystem change. Stream an upload to a private staging file, validate it, flush it and move it into place on the same filesystem before committing its database reference. A failed commit may leave an unreferenced file. Remove it only after verifying no committed reference or active upload needs it. Delete a retired file only after committing removal of its last managed file reference. Removing a document link alone is not a file deletion.

## Run summary retention (D71)

Store the vessel’s retention setting and run summaries in SQLite. Use the finish timestamp to identify expired summaries. Clean up automatically, including when generation is disabled, independently of Preview. Delete only expired summaries and their owned detail rows. Never cascade from a summary to a task, definition, observation or service record. Keep the scheduler’s last successful evaluation time independent of the retained summaries.

## Scheduled retries (D73)

Persist the originating nightly run, attempts used and next retry time separately from expiring history. Recheck generation state and recovery before claiming a retry. Restarting must never reset the retry limit. Run the D22 startup check once. On failure, resume any remaining retries without replaying missed attempts in a burst.

## External backup boundary

All durable provider state lives under the plugin data directory. Work preferences (D61) live separately in Signal K user application data or anonymous browser storage. Copying the plugin directory alone does not transfer them. Resolve managed files using relative identifiers. External documents remain outside this boundary. ShipKeeper stores their locators only. Backup and restoration are external operations.

On clean shutdown, stop accepting new writes, drain pending mutations and close SQLite. An external system can copy the closed directory or take a consistent point-in-time snapshot of the entire directory, including any SQLite journal or write-ahead log. A file-by-file copy during concurrent writes may capture database and upload files from different instants.

## Acceptance tests

- Interrupt an upload before and after the file move and before database commit. No committed document may point to a partially written file.
- Fail a migration midway and verify the prior schema version and records survive. Reject a database from a newer unsupported schema.
- Start from a cleanly closed directory copied to a new path. Verify that uploaded files resolve without the original path and scheduler state survives.
