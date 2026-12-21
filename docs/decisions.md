# ShipKeeper design decisions

## Starting point

The owner selected the name ShipKeeper and package directory signalk-shipkeeper for a community Signal K plugin. The source brief is draft 0.8 dated December 18, 2026. Preserve it as design input.

## D01 · Server-connected clients (accepted)

The owner selected A for v1. Internet access is optional. Clients require connectivity to the vessel’s Signal K server. No disconnected data replica or synchronization engine is required.

## D02 · One vessel per installation (accepted)

The owner selected A. Each installation manages only `vessels.self`. Fleet management is outside v1.

## D03 · Shared access (accepted)

The owner selected A. ShipKeeper adds no role or permission tiers. Signal K access controls still apply. Assignment and performance describe the work and confer no privileges.

## D04 · Maintenance core (accepted)

The owner selected A. See REQUIREMENTS.md for the release boundary. D45 supersedes the original deferral of a running MCP server. Defer the departure and inventory workflows in brief scenarios 2, 4 and 8.

## D05 · Physical assemblies (accepted)

The owner selected B. A physical component may have zero or one parent and any number of children. There is no fixed depth limit. This hierarchy is independent of the location and system trees.

## D06 · Guided replacement (accepted)

The owner selected B. Review child components and choose transfer, retirement or detachment during replacement. Preserve transferred component identities, schedules and history.

## D07 · Retirement and outstanding tasks (accepted)

Deactivate retired equipment’s recurring definitions. Cancel pending tasks by default with reason `Component retired` and allow selected pending tasks to transfer. Retain canceled tasks without service credit. Preserve completed work on the original unit. Give the replacement independent schedules based on its model.

## D08 · Minimum component information (accepted)

The owner selected C. Require a name, one location and at least one system for each installed component. Allow manufacturer and model identification later.

## D09 · One target per task (accepted)

The owner selected B. Target one component, system, location or the vessel itself. A task cannot directly target both engines.

## D10 · Explicit parent closure (accepted)

The owner selected B. All children must be completed or canceled before the user can close the parent. The last child never closes it automatically.

## D11 · Recurring cancellation (accepted)

The owner selected D. Require a reason and a choice between skipping one scheduled occurrence and suspending generation for that definition. Neither counts as completed service.

## D12 · Combined service intervals (accepted)

The owner selected B. Calendar and meter intervals may stand alone or be combined with OR. One actual service resets elapsed and usage intervals. Fixed calendar rules retain alignment under D37.

## D13 · Skipping combined intervals (accepted)

The owner selected B. Advance only reached thresholds by one interval each. Preserve the other due point.

## D14 · Initial baseline without reliable history (accepted)

The owner selected D. Allow immediate service, an explicit starting baseline or an unresolved definition. Keep owner-supplied baselines distinct from completed service records.

## D15 · Missing service readings (accepted)

The owner selected C. Accept dated completions without a reading. Preserve the calendar deadline and allow an explicitly identified owner estimate to support an estimated usage forecast.

## D16 · Automatic generation from estimated thresholds (accepted)

The owner selected A. An owner-estimated service reading can trigger automatic generation without additional confirmation. Preserve the estimate label on the generated task’s usage threshold.

## D17 · Meters measure equipment (accepted, amended)

The first interview recorded only that the owner chose option C: named meters defined on their own, which each schedule then referenced. The question and the other options were not written down. On December 20, 2026, after trying the webapp, the owner amended the decision. A meter with no link to equipment left nothing on the equipment to show that it had a meter. Every schedule had to be pointed at its meter by hand, and work that was not due by usage had nowhere to record a reading.

Each meter measures exactly one piece of equipment. A piece of equipment has at most one meter of each kind (D18), so a watermaker can have both an hours meter and a volume meter. The owner considered meters of the vessel as a whole and decided against them: a meter exists to make usage-based work due, and that usage always belongs to some piece of equipment. Distance run, for example, goes on the hull or on the log that measures it. A meter is still shared: every schedule of that equipment and of its parts reads it (D84). Sharing a reading still shares no service history and no interval decision.

Meters are added, read, changed and deleted on the equipment they measure. The separate Meters destination was removed. A meter's equipment is fixed when it is added, and the form shows it without letting it change. A meter added to the wrong unit is deleted and added again. Deleting is allowed while no service, due point or starting point holds one of its readings, and the schedules that used it then take another meter by D84.

When a unit is replaced (D06), its meters move to the replacement. The logical meter carries on with its readings and counter history. If the new unit has a new physical counter, the owner records that on the meter as a counter replacement (D20). The owner chose this so that a generator replaced twice keeps one hours meter, and so that the setup toolkit can enter such a history in one pass. Retiring a unit without a replacement leaves its meters with it.

## D18 · Cumulative meter types (accepted)

The owner selected C. Support running time, distance, cycle count, volume and custom cumulative measurements using the same scheduling model.

## D19 · Per-meter source selection (accepted, amended)

Choose the [source mode](webapp.md#meter-source-selection-d19) independently for each meter. Support manual entry, read-only Signal K and Signal K with manual fallback. For read-only meters the configured path supplies the physical reading, even when the last observation is stale. Only the ShipKeeper offset is adjustable. Preserve the source and observation time of accepted readings. Historical service evidence remains separate from live readings.

## D20 · Meter continuity (accepted)

The owner selected B. Maintain cumulative usage across confirmed physical resets and replacements using an offset. A decreasing reading triggers review without automatically adjusting the offset.

## D21 · Reading freshness (accepted)

The owner selected B. An optional age limit per meter flags stale observations. Retain forecasts and generate work when a stale reading already demonstrates that service is due.

## D22 · Automatic evaluation triggers (accepted)

The owner selected B. Evaluate affected definitions on meter crossings and reconcile nightly. Also evaluate on enablement and recover at startup.

## D23 · Advance planning (accepted)

The owner selected C. Allow per-definition lead times, defaulting to zero, and manual creation of the next occurrence. Neither changes the actual due thresholds.

## D24 · Return to forecast (accepted)

Before a recurring task is due, allow the user to return it to forecast. Preserve the occurrence and suppress lead-time reactivation until an actual due threshold is reached.

## D25 · Late evidence conflicts (accepted)

The owner selected C. When new service evidence changes the baseline of outstanding tasks, require review. Offer rescheduling, cancellation of obsolete work or completion of the existing task with that evidence.

## D26 · Direct corrections (accepted)

The owner selected A. Overwrite incorrect service details in place without revision history. Recalculate schedules and apply D25 if outstanding tasks conflicts with the corrected baseline.

## D27 · Mistaken completions and unsuccessful repairs (accepted)

Undo a mistaken completion in place and recalculate affected schedules. When work was performed but did not resolve the issue, preserve the completed attempt and create a separate linked follow-up.

## D28 · Simple maintenance costs (accepted)

The owner selected B. Allow one total cost and currency per completed task. Keep invoice itemization and payment management outside v1.

## D29 · Document sources (accepted)

The owner selected C. Support both local uploads and external references. Include locally managed files in the data protection design. External references preserve the locator without guaranteeing availability of the external content.

## D30 · Persistence architecture (accepted)

Use SQLite with foreign keys, transactions and versioned migrations for structured data. Keep uploaded documents in the plugin data directory alongside the database. See [storage design](storage.md) for implementation requirements.

## D31 · External backup responsibility (accepted)

An external system backs up plugin data directories. This supersedes the portable backup proposal in D30. ShipKeeper owns no backup or restore workflow. Keep all durable provider state under the plugin data directory and use relative references for managed files.

## D32 · Automatic template inheritance (accepted)

The owner selected A. All model recommendations automatically create permanently linked definitions for each installed unit. Retain independent unit histories and baselines. No selection step is required.

## D33 · Strict inheritance (accepted)

The owner selected A. Edit inherited recommendations only at the model. All installed instances follow the shared recommendation while retaining their individual operating data.

## D34 · Model change impact review (accepted)

The owner selected C. Review affected outstanding tasks when saving model changes. Automatically recalculate definitions without outstanding tasks. An occurrence-level disposition cannot override the model for future cycles.

Amended by the owner on December 20, 2026: a change to the wording alone, with the same intervals, is saved without a review. Open tasks take the new wording and keep their due points.

## D35 · Model variants (accepted)

The owner selected A. Use separate model records with optional variant labels and independent recommendations and manual links. No conditional template rules or base-model inheritance.

## D36 · Global backfill confirmation (accepted)

The owner selected A. Enabling the vessel-wide generation switch confirms backfill globally. Determine eligibility from available baselines without per-definition sign-off.

## D37 · Calendar recurrence (accepted)

The owner selected B. Support elapsed intervals and fixed monthly and annual dates. Early and late completion preserve fixed calendar alignment. Exclude weekday patterns from v1.

## D38 · Missed fixed-date occurrences (accepted)

The owner selected B. Retain a single outstanding task with its earliest due date and count additional missed dates. One completion advances the schedule to the next aligned date without fabricating intervening work.

## D39 · Task classification (accepted)

Keep category, severity and priority as independent task fields.

## D40 · Fixed classification values (accepted)

The owner selected A. ShipKeeper defines all three lists. The design uses the values proposed in D39, allows unclassified and unassessed work and defaults priority to normal.

## D41 · Assignment and performance (accepted)

The owner selected A. A task supports one assignee and one performer. Either role can reference a person or organization. The recording user is a separate identity.

## D42 · Historical service dates (accepted)

The owner selected C. Estimated dates participate in scheduling and retain their quality label. Unknown dates are allowed on completed work but do not establish calendar baselines.

## D43 · Task-by-task backfill (accepted)

The owner selected A. Enter completed tasks individually and reuse the indexed invoice across as many tasks as it supports. Exclude invoice-led batch entry from v1.

## D44 · Hybrid Signal K API (accepted)

Use Signal K v2 resources for ordinary reads and edits, and ShipKeeper routes for specialized operations, including attributed service entry. Both share the provider, SQLite store and OpenAPI contract. The bundled webapp uses the server session. See [Signal K integration](signal-k-integration.md).

## D45 · Operational MCP adapter with full coverage (accepted)

The owner selected C and moved the working adapter into v1. It is the last implementation phase. An external agent must be able to build the full vessel catalog from interviews, operator manuals and invoices, then populate maintenance history. This extends D04 while retaining the one-task-at-a-time backfill semantics of D43.

### SDK and skill delivery

Target the TypeScript SDK v2 Skills extension. Package the setup workflow as a portable `SKILL.md` directory. Deployment is defined in D46.

## D46 · Embedded MCP on the vessel network (accepted)

The owner selected A. Serve MCP inside the Signal K plugin over the existing server listener. Support agents reaching the vessel locally or through the owner's existing VPN. No standalone adapter, additional port, public relay or cloud connection service in v1.

## D47 · MCP enabled by default (accepted)

The owner selected A. Enable the embedded endpoint with the plugin and enforce the existing Signal K permissions for each operation. No separate ShipKeeper read/write tiers. This does not enable automatic maintenance generation.

## D48 · Direct entry during setup (accepted)

The owner selected A. Agents write ordinary records through supported interfaces, resolve ambiguity with the owner and report progress. There is no draft database, approval queue or separate record lifecycle. The owner described iterating on a vessel-specific population program before operational use. D48 does not authorize clearing an existing installation.

## D49 · Official initial setup toolkit (accepted)

Ship the sandbox, repeatable population, gap analysis, owner review and API transfer workflow in v1. Local utilities operate separately from the production plugin. Direct writes under D48 apply within the selected installation. The owner reviews the sandbox before transfer. See [setup toolkit](setup-toolkit.md).

## D50 · Existing installations (accepted)

The owner selected C. Pull existing vessel data into a sandbox, enhance it there and transfer reviewed changes back with conflict detection. Preserve intervening vessel edits. See [update workflow](setup-toolkit.md).

### Setup input · Purchase survey

The owner identified the original purchase survey as an initial equipment source. Include it in the setup interview when available. Treat it as a dated snapshot and check later changes with the owner.

## D51 · Field-level conflict resolution (accepted)

The owner selected B. Merge independent field changes automatically using the original pull as a baseline. Review divergent edits to the same field or coupled values. Validate dependencies and guard against concurrent edits at commit. See [field-level comparison](setup-toolkit.md#field-level-comparison-d51).

## D52 · Dashboard landing page (accepted)

The owner selected A. Open the dashboard by default. Link its summaries to matching filtered lists and individual records. See [webapp design](webapp.md).

## D53 · Adaptive layouts (accepted)

The owner selected C. Provide full webapp functionality on phone, tablet and desktop. Adapt navigation, lists, comparisons and editors to available width. Preserve work when moving between layouts.

## D54 · Frontend stack (accepted)

The owner selected A. Use React, TypeScript and Vite for the bundled webapp. See [frontend architecture](webapp.md#frontend-architecture-d54).

## D55 · Component library (accepted)

The owner selected B. Use Mantine throughout the React application. See [component mapping](webapp.md#component-library-d55).

## D56 · Equipment explorer (accepted)

Provide system, location and assembly views with descendant inclusion, intersecting filters, equipment search, maintenance indicators and a shared component detail view. Deduplicate by physical instance ID before counting and paging. D83 changes how the webapp presents this. See [explorer behavior](webapp.md#equipment-explorer-d56-d83).

## D57 · Component detail scope (accepted)

The owner selected C. Default to including physical descendants. A single toggle switches outstanding tasks, upcoming maintenance, history and cost totals to direct-only mode. Always identify the actual target.

## D58 · History and costs after component transfers (accepted)

The owner selected A. Use the current assembly for history and cost totals, even for service performed before a transfer. The service stays with the physical component. This keeps the model simple and avoids tracking past parent relationships.

## D59 · Task list ordering (accepted)

The owner selected D. Let users change the Task list sort and remember their last selection. Use priority first, then due status, as the initial order. See [Task list sorting](webapp.md#task-list-sorting-d59).

## D60 · Saved task filters (accepted)

The owner selected C. Save named combinations of task filters and allow one optional default. Keep the remembered sort independent under D59. See [saved task filters](webapp.md#saved-task-filters-d60).

## D61 · Task list preferences by Signal K account (accepted)

The owner selected C. Follow Freeboard’s use of Signal K user application data. The owner decides whether an account represents a person or a device. Saved filters, the optional default and the remembered sort follow that account. Anonymous sessions use browser-local preferences. See [Task list preferences](webapp.md#task-list-preferences-d61).

## D62 · Multi-step jobs in Tasks (accepted)

The owner selected C. Offer both a collapsible hierarchy and a flat list. Start with the hierarchy and show progress on each parent job. See [multi-step jobs in Tasks](webapp.md#multi-step-jobs-in-tasks-d62).

## D63 · Filtered task hierarchy (accepted)

The owner selected B. In Hierarchy, show matching tasks beneath their parents. Include nonmatching ancestors only for context, visually distinguish them and exclude them from the match count. Omit unrelated branches. See [filtered task hierarchy](webapp.md#filtered-task-hierarchy-d63).

## D64 · Completing outstanding tasks (accepted)

The owner selected C. Open a [compact confirmation dialog](webapp.md#completion-dialog-d64) with editable defaults for the service date and applicable meter reading. Expand it for cost, performer, notes and documents. Require explicit confirmation.

## D65 · Updating the current meter at completion (accepted)

The owner selected C. Prefill the service field with the existing reading on the bound meter under D64. Only for meters that allow manual updates, default [Update current meter reading](webapp.md#meter-update-at-completion-d65) to checked for a newly observed actual reading entered manually for service performed today. Disable it for historical, estimated or unknown values. Accepting a prefilled value creates no new observation.

## D66 · Physical meter input (accepted)

The owner selected A. Where manual entry is allowed, enter the number shown on the physical meter. Apply the effective offset automatically and show the calculated cumulative value beside the [physical reading](webapp.md#physical-meter-input-d66). This also applies to the D64 completion prefill.

## D67 · Displaying service thresholds (accepted)

The owner selected C. Show the [physical reading due](webapp.md#service-thresholds-d67), the cumulative threshold when the offset is nonzero and the usage remaining. Keep cumulative usage as the scheduling basis.

## D68 · Vessel time zone (accepted)

The owner selected A. Use the Signal K server’s operating system time zone for all vessel-local dates and nightly reconciliation. ShipKeeper has no time zone override. See [vessel dates](webapp.md#vessel-dates-d68).

## D69 · Nightly reconciliation time (accepted)

The owner selected B. With generation enabled, reconcile daily at 00:05 in the Signal K server’s operating system time zone (D68). The time is fixed. Keep the other D22 triggers independent.

## D70 · Manual reconciliation and preview (accepted)

The owner selected C. Offer [Run Now and Preview](webapp.md#manual-reconciliation-d70). Run Now requires generation to be enabled. Preview shows the outcome of evaluating current data with generation enabled, even during backfill. Neither operation changes the generation switch.

## D71 · Configurable reconciliation history (accepted)

The owner selected C. Make the retention period for [run summaries](webapp.md#reconciliation-history-d71) configurable for the vessel. Expiration applies only to these summaries. The proposed default is 30 days.

## D72 · Task generation failures (accepted)

The owner selected C. Record failures in run history, show a persistent dashboard warning and publish a Signal K notification. Clear the warning and notification automatically after a successful reconciliation covering the failed work.

## D73 · Automatic retries for scheduled reconciliation (accepted)

The owner selected B. Retry a failed nightly reconciliation up to three times at 15-minute intervals. Stop on recovery or when generation is disabled. Exhausting retries leaves the D72 warning active and the next nightly run unchanged.

## D74 · Service history export formats (accepted)

The owner selected B. Offer [CSV and PDF](webapp.md#service-history-exports-d74) in v1. Both formats represent the same service history. JSON remains available through the REST API.

## D75 · Optional archive of supporting documents (accepted)

The owner selected B. Offer an [optional ZIP](webapp.md#supporting-documents-d75) with the selected CSV or PDF report and its supporting files. Include each selected upload once. Keep external documents as references under D29.

## D76 · Selecting supporting documents (accepted)

The owner selected B. Start each ZIP export with all eligible documents selected. Allow [individual exclusions](webapp.md#document-selection-d76) by document ID across the entire archive. The choice affects only this export.

## D77 · Export privacy (accepted)

The owner selected B. Allow independent [field exclusions](webapp.md#export-privacy-d77) for costs, notes, assignees and performers on each export. Supporting document selection remains separate under D76.

## D78 · Export scope (accepted)

The owner selected C. Offer [all history, current filter results or individually selected records](webapp.md#export-scope-d78) for CSV and PDF, including ZIP exports. Use the chosen services to determine which documents are eligible.

## D79 · Undated services in date ranges (accepted)

The owner selected C. When filtering by service date, leave [Include undated records](webapp.md#history-date-filters-d79) unchecked by default. Without a date filter, keep undated services visible in their own group. Filtered exports use the same criteria.

## D80 · Model changes and removed recommendations (accepted)

Settled with the owner on December 20, 2026, at the start of implementation. When a component's model association changes, or a recommendation is deleted from a model, retire the affected inherited definitions and preserve their history and template reference. Before committing, show an impact review listing each retiring definition, its outstanding tasks and the definitions that the new model supplies.

The owner may match a retiring definition to a new one. A match copies the latest usable service date and cumulative reading, with their quality, into the new definition's explicit starting baseline (D14). It creates no completion and no second service credit, and the original service stays with the retired definition. A usage value carries over only with a compatible meter binding. Unmatched definitions start unresolved. Outstanding tasks on retiring definitions are canceled with the owner's confirmation. Apply everything in one transaction, and abandoning the review changes nothing.

Returning to an earlier model reactivates the definitions retired when it was changed, with their original IDs, history and settings, instead of adding a second definition for the same component and template.

## D81 · Deleting mistaken history entries (accepted)

Settled with the owner on December 20, 2026. Offer **Delete entry**, with confirmation, only for a completed task that was created directly as past work (D43) and was never pending. Remove the task, its completion details and its evidence links, keep the indexed documents, and recompute the affected schedule under D25 and D26. Reject the action for work that began as a pending task, which uses Undo completion (D27), and for a task that other tasks reference as parent or original attempt.

## D82 · One list-and-details screen (accepted)

Settled with the owner on December 20, 2026, after trying the first version. Tasks, Schedules, History, Documents, People, Models and Equipment each show [a list beside the selected record](webapp.md#list-and-details-d82) wherever both fit. There is no separate list-only page at those widths. Choosing another entry in the list replaces the current address, so Back leaves the screen instead of stepping through earlier selections. A tab opens the entry last viewed there, or the first one listed. Below that width, as on a phone, the list and the record remain separate pages.

## D83 · Equipment tree (accepted)

Settled with the owner on December 20, 2026. It replaces the separate results list, the assembly view and the Systems and locations page of D56. Equipment, its parts, and the systems or locations around it form [one tree](webapp.md#equipment-explorer-d56-d83) that selects what the details show. A part appears under the unit it belongs to. It also appears under its own system or location when that differs from its parent's. The webapp no longer combines a system with a location. The API, MCP and toolkit still do.

## D84 · Finding a schedule's meter (accepted)

Settled with the owner on December 20, 2026, with the amendment to D17. A schedule for a piece of equipment that has a usage interval and no meter uses the meter of that kind on the equipment itself, or else on the closest unit it is part of. A raw-water pump that is part of the port engine runs on the port engine's hours. The provider binds the schedule as soon as such a meter exists, including after a move, a new model or a newly linked meter. On December 21, 2026 the owner settled what happens when a closer meter appears, or the unit moves to another parent or none: the schedule moves to the closest meter of its kind, or to none, as long as nothing is counted on the meter it has. Counted means a service or starting reading on it, a skipped usage due point on it, or open work due at a reading. A schedule waiting for a review of conflicting history does not move until the review is settled. A schedule with such history keeps its meter, so nothing it counted is lost, and a pump taken off its engine after years of service keeps that engine's hours. Open work moves with the schedule. A meter the owner chose by hand, other than the one the provider would find, is never moved. Choosing none, or the closest meter, hands it back to the provider. This way the result does not depend on the order in which meters and parts were added. When new terms count something else, the old meter no longer fits, and the schedule takes the equipment's meter of the new kind in the same save, so an open task given the new terms (D34) counts it too. A schedule for a system, a location or the vessel, or one with no meter of its kind above it, stays unbound until the owner chooses one.

Completing any work on a piece of equipment with a meter offers that meter's reading, including one-off repairs and schedules with only a calendar interval. The reading is optional service evidence (D15). It sets no due point for a schedule that uses another meter, and it gives no service credit to any schedule but the task's own.

A recommendation applies to the units of its own model, so work on a part goes on the part's model. For example, the raw-water pump of a Cat 3406E is recorded as a part with a model such as "Caterpillar 3406E raw water pump", and the impeller inspection is recommended there. Its source can still be the engine manual. The pump's schedule then runs on the engine's hours through its parent, and the work shows in the pump's history. A part that is not recorded on its own leaves that work on its parent. Meters stay allowed on parts, for a part that runs on its own count. A model that describes its own parts, so that registering an engine adds them, was considered and left for later.

## D85 · Schedules listed by rule (accepted)

Settled with the owner on December 20, 2026. The Schedules tab lists [each model recommendation once](webapp.md#schedules-by-rule-d85), under its model, with the schedule of every unit that inherits it beneath it. A schedule the owner made for one unit, system, location or the vessel is listed under what it is for. Adding a schedule first asks whether it is for every unit of a model, which adds a recommendation to the model (D32), or for one thing.

## Review status

The product interview closed at D79. D80 and D81 settle two gaps found when implementation started. D82 and D83 change the webapp's layout after the owner tried it. D84 and D85, with the amendment to D17, link meters to equipment and list schedules by rule. See the [design review](design-review.md) for the technical choices, remaining verification work and implementation sequence. Each [acceptance scenario](../REQUIREMENTS.md#acceptance-scenarios) identifies the decisions it exercises.
