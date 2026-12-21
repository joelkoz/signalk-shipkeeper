# ShipKeeper storage design

D30 and D31 define persistence and backup ownership. This logical schema defines the first migration’s responsibilities. Physical SQL and migration tests belong to implementation.

## Data layout

Resolve all paths relative to the plugin data directory returned by `app.getDataDirPath()`. Never use the package installation directory or the webapp public directory.

| Relative path | Purpose |
|---|---|
| `shipkeeper.sqlite` | Live SQLite database. Keep SQLite-managed sidecar files beside it. |
| `uploads/` | Immutable uploaded files named by provider-generated IDs. Original names are metadata only. |
| `staging/` | Incomplete uploads. Never serve this directory. |

## Logical schema

See the [data dictionary](data-dictionary.md) for field definitions. The table below groups records by persistence responsibility. Store owned records with their parent or in a keyed child table, with one source of truth. Keep derived values, operation inputs, browser preferences and setup workspace data out of the provider’s business tables.

Use stable UUIDs for independent resources, a positive revision for each editable record and foreign keys for references. Use date-only values for service and due dates, UTC instants for recorded events and observations, and exact decimal representations for money. Keep dates and readings nullable under D15 and D42. A missing value must agree with its quality flag.

| Tables | Keys and constraints |
|---|---|
| Systems, locations | Separate parent links. Reject cycles and dangling references inside the write transaction. |
| Models, components, memberships | Optional model and physical parent per component. Require a location and at least one distinct system membership while installed. Keep retired IDs. |
| Templates, definitions | At most one inherited definition for each component and template pair. Keep template-owned rules and local operational settings separate. Use one target per definition and task, with typed references under D09. |
| Meters, observations, offset periods | Each meter names the one component it measures (D17). A unique index allows one meter of each quantity per component. Each meter has a source mode, optional path, unit, freshness limit and current accepted observation reference. Index observations by meter and observation time. Preserve offset effective times. Never rewrite a service snapshot from current telemetry. |
| Schedule state, occurrences | One state record per definition with baseline sources, skip progress, suspension and unresolved conflict references. Use a stable occurrence ID independent of the editable due points. Enforce at most one pending or returned task per occurrence. |
| Tasks, completion details, parties | Tasks may reference a definition, occurrence, parent, prior attempt and assignee. Completion details use the task ID as their unique key. Store performer, recorder, recording time, date, reading, quality flags, notes and cost together. History is a query over completed tasks. |
| Documents and evidence links | Keep one document per indexed item and distinct links per task, model or template. Constrain the source to one managed file reference or one external locator. |
| Settings, runs, run details | Keep generation state, last successful evaluation, unresolved failure and retry state independent of expiring run summaries. Account preferences follow D61. |
| Write receipts | Unique request ID scoped to the installation, caller and operation. Persist request identity and resulting resource IDs and revisions, without retaining past service field values as an edit history. |

### Occurrence identity

Serialize evaluation for a given definition. Reuse the open occurrence when manually creating, generating, returning, reactivating or rescheduling work. Allocate identity only on a committed write. Forecast and Preview never reserve IDs. Preserve the task ID on completion or undo. A skip advances the applicable schedule once. Suspension preserves the due point and canceled task, allowing a new attempt on resumption. Derive the next due point from the accepted service, rule and skip state, never by counting task rows.

## Write consistency

Enable foreign keys on every connection. Serialize mutations through a single writer. Run each domain change in a transaction, including its affected relationships and scheduling state. Recheck invariants inside the transaction. Publish change notifications only after commit. Rollback emits no change.

Record the schema version in SQLite. Run ordered migrations before accepting traffic or starting generation. Advance the version in the same transaction as its migration. On failure, stop startup and report the failing version. Never initialize an empty replacement over unreadable data or open a newer schema for writes.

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
