# ShipKeeper for Signal K

**Product interview complete · Design reviewed · Implementation in progress**

The API contract, `SCHEMAS` in `src/api/schema.ts`, describes every field, and the [REST reference](docs/reference/rest.md#shapes) prints it. [Storage](docs/storage.md#storage-only-records) describes the records that are only stored. The [decision log](docs/decisions.md) records the product decisions. The [acceptance scenarios](#acceptance-scenarios) specify expected behavior.

ShipKeeper helps an owner plan maintenance, track outstanding tasks and reconstruct service history.

## First release (D04, amended by D45, D49 and D50)

V1 includes the equipment catalog, system and location trees, task definitions and instances, automatic scheduling, service history and manual backfill, people and service providers, document indexing, the Signal K resource provider, REST and WebSocket integration, a web application, OpenAPI, generated REST and MCP references, an operational MCP adapter covering the entire ShipKeeper API and the initial setup toolkit.

Defer trip profiles, departure restriction evaluation, checklists, inventory and replenishment, an embedded AI assistant and document extraction performed by ShipKeeper itself. V1 supports an external AI agent performing interviews and document analysis through the workflow in D45. Handing out the text that a stored document holds is not extraction: ShipKeeper draws no conclusion and creates no record from it, and reads no scans (D104). The corresponding examples in the brief are future scenarios outside v1 acceptance.

## Connectivity (D01)

V1 requires clients to reach the vessel’s Signal K server. All core workflows must work without internet access. Serve required client assets locally. The server holds the authoritative records. Disconnected browsing, queued writes and synchronization are out of scope. If connectivity fails during a save, show that the outcome is unknown until the client verifies it with the server.

## Vessel scope (D02)

Each installation manages only the vessel represented by `vessels.self`. All equipment, tasks, history and operating settings share this scope. D61 personalizes the Tasks view independently. Provide no vessel selector or client-supplied vessel routing. Resolve live meter paths against self only.

## Shared access (D03)

All users authorized to use ShipKeeper have the same application capabilities, including schedule changes, history corrections and generation settings. Respect Signal K access controls across every interface. Do not introduce ShipKeeper roles, per-user grants or assignment-based restrictions. Keep the recording identity, assignee and performer separate. Listing a person or organization as a party grants no access.

## Physical assemblies (D05)

Each component instance has a stable ID and an optional `parentComponentId` referencing one other physical instance. Allow multiple roots and arbitrary nesting depth. Reject missing parents, self-parenting and any change that creates a cycle. A model, system or location cannot serve as a physical parent.

Each child may have its own model, serial number, schedules and service history. Attaching a component to an assembly does not merge their records. Physical containment, functional system membership and location are independent relationships.

## Guided replacement (D06)

Create a new physical identity for the replacement and retire the original. Before applying changes, show the affected assembly and let the user transfer children to the replacement, retire them with the original or detach them from the assembly. Show the resulting hierarchy, including nested descendants. Detaching removes the parent link and preserves the component record. Preserve the IDs, schedules and histories of transferred parts. Keep the retired unit’s history accessible under its original ID.

The original keeps its notes and its documents (D128). Offer its links for the replacement, and let the user change or remove them first (D110). Over the API, say which links were left behind and what to do about them (D119).

The original's meters move to the replacement in the same transaction (D17). The logical meter carries on, so its readings and counter history stay. If the new unit has a new physical counter, the owner records that on the meter as a counter replacement (D20). The replacement's schedules then find them (D84). Retiring a unit without a replacement leaves its meters with it. Show the meters that move before applying.

Apply the confirmed replacement as one transaction. Canceling or failing validation leaves the original assembly intact. Show open work and schedules affected by retirement.

### Retirement and outstanding tasks (D07)

For each retired component, deactivate recurring definitions and preserve their history. Default its pending tasks to canceled with reason `Component retired`. During replacement, allow the owner to select applicable pending tasks for transfer instead. Show the proposed dispositions before confirmation. These retirement rules do not apply to transferred parts.

Distinguish pending, returned-to-forecast, completed and canceled tasks explicitly. Retain canceled records for historical lookup. Exclude them from open work, completed service exports and scheduling baselines. Completed work stays associated with the original component. Initialize the replacement’s schedules from its model recommendations with independent baselines. Transferring pending tasks does not establish a completion or carry over prior service credit.

## Minimum equipment record (D08)

Registering an installed component requires a nonblank display name, one existing location and at least one direct membership in an existing system. Apply the same validation to roots, subassemblies and replacements. A parent’s memberships do not satisfy the child’s requirement. Manufacturer, model, serial number, installation date, physical parent and meters are optional.

Enforce these constraints in the provider on every write. Reject edits or tree deletions that would leave an installed component without a location or a system. Permit reassignment in the same transaction. Allow the owner to link a model later without changing the component ID or its history.

## Task targets (D09)

Each task instance and recurring definition has exactly one target. Use a discriminated union with `kind` equal to `component`, `system`, `location` or `vessel`. The first three require the ID of an existing record of that kind. The vessel target carries no ID and means self. No synthetic component is required for vessel-wide work. Generate instances with the definition’s target.

Targeting a system or location records work on that system or location. It does not create component completions or advance the service baselines of its members. Keep target identity separate from the optional parent task link.

## Multi-step jobs (D10)

A task instance may have one parent task instance. Reject cycles. Each child has its own target, lifecycle and service record. A system-level parent may group tasks targeting different components.

Require explicit closure of the parent. Reject a request to complete or cancel a parent while any child is pending or returned to forecast. Check this in the same transaction as closure. Completing or canceling the last open child leaves the parent pending until explicitly closed. Reject adding an open child to a closed parent. Closing the parent never repeats the children's service credit.

## Canceling recurring work (D11)

For cancellation of a pending recurring task with an active definition, require a nonblank cancellation reason and an explicit choice of `skip` or `suspend`. Returning work to forecast (D24) is a separate, reversible action. Store the cancellation choice, reason and cancellation time on the canceled instance. Persist cancellation and its scheduling effect atomically. Retrying a cancellation must not skip another interval.

- **Skip** consumes only the selected occurrence. Keep the definition active. For a single interval, advance from the scheduled due point by one interval, independent of cancellation time. Preserve the skipped occurrence so reevaluation cannot regenerate it.
- **Suspend** pauses the definition until explicit resumption. Preserve the outstanding due point. On resumption, reevaluate against intervening service history. If still due and generation is enabled, issue one new pending task while retaining the canceled record.

Neither action constitutes service or changes the last actual completion. Retirement follows D07 and requires no separate skip or suspend choice.

## Calendar and usage intervals (D12)

Support a calendar rule (D37), a positive meter interval or both on one service definition. Combined rules use whichever threshold is reached first. Equality counts as due. Expose both due points and which thresholds have been reached. Create at most one pending instance for the cycle, even when both thresholds are reached. A known due threshold suffices when the other cannot be evaluated. If neither is known to be due and one required input is missing, report uncertainty.

Completion resets elapsed intervals from the supplied service date (D42) and usage intervals from the meter reading at service, regardless of which threshold triggered the work. Fixed dates retain their alignment under D37. Never substitute the entry date or current meter reading for missing historical information. AND rules are outside v1.

### Skipping a combined occurrence (D13)

At cancellation, advance each reached threshold by exactly one of its own intervals from its scheduled due point. Preserve future thresholds and any threshold whose status is unknown. If both are reached, advance both once. If a threshold is still overdue, the next evaluation can generate one pending task for that next occurrence. Persist the before and after due points with the skip. A subsequent completion follows D12 and D37.

## Initial service baseline (D14)

When reliable history is absent, ask the owner to choose separately for each definition. New elapsed and usage intervals start unresolved. A configured fixed calendar rule has its own first date under D37. Never assume that equipment was serviced at installation or at the current meter reading.

| Choice | Result |
|---|---|
| Due now | Mark the initial occurrence due at the time of the decision. Do not require a prior service or a working meter to establish that it is due. |
| Explicit baseline | Record owner-supplied starting values for the applicable intervals. Calculate the first thresholds by adding the intervals. Label the source as owner-supplied in the API and UI. |
| Unresolved | Report missing history and exclude this definition from automatic generation. Other eligible definitions continue normally. |

Persist the decision independently of task history. None of these choices creates a completed task. Due now and explicit baseline resolve the missing-history requirement for initial scheduling. Neither bypasses the vessel-wide generation switch. Subsequent service follows D12 and D37.

## Service readings and estimates (D15)

Accept a completed service with a known service date even if its meter reading is missing. For meter-based work, store reading quality as `actual`, `estimated` or `unknown`. Require a value for actual and estimated readings and no value for unknown. Only use an estimate explicitly supplied and identified by the owner.

The latest service resets an elapsed calendar interval independently. If its meter reading is unknown, report the usage threshold and remaining usage as unknown. Do not fall back to an older service reading. An owner estimate permits a provisional usage forecast. Mark derived thresholds and remaining usage as estimated in provider responses, the UI and exports. Keep the calendar deadline independent of that uncertainty. Correcting the reading updates the existing service and recalculates the forecast.

### Automatic generation from estimates (D16)

For an eligible definition with generation enabled, use a threshold derived from an owner-estimated service reading exactly as an actual threshold for scheduling. When the current meter reading reaches or exceeds it, create or reuse the pending occurrence without another confirmation. Preserve the estimated quality on the task’s usage due point and expose it in the API, UI and exports. Do not label the observed current reading or the independent calendar deadline as estimated.

## Meters measure equipment (D17, D84)

A meter is a vessel-scoped resource with a stable ID and display name. It measures exactly one component. A component has at most one meter of each quantity, so a watermaker can have both an hours meter and a volume meter. A usage-based task definition references exactly one meter by ID. Calendar-only definitions require no meter. Any number of definitions may reference the same meter. A Signal K source path, when used, belongs to the meter.

A component's usage-based definition with no meter is bound to the meter of its quantity on that component, or else on the closest unit the component is part of. Bind it as soon as such a meter exists, including after a move, a model change or a newly linked meter, in the same write. While nothing is counted on its meter, move it to the closest meter of its kind, or to none, whenever that changes, and move its open work with it. Counted means a service or starting reading on the meter, a skipped usage due point on it, or open work due at a reading. A definition waiting for a conflict review does not move until it is resolved. Never move a meter the owner chose, unless the owner chooses none or the closest one. Definitions for a system, a location or the vessel are bound only by the owner. A missing binding leaves usage unresolved, as before.

Completing work on a component offers the reading of the meters that component uses, also for one-off work and calendar-only schedules. Such a reading is service evidence only. It gives no service credit to another definition and sets no due point for a definition bound to another meter.

Store the current reading once per meter. Each definition retains its own interval, service baseline and skip decisions. A completion records the meter identity and reading at service separately from the changing current reading. Renaming a meter preserves all references. A meter's component is fixed when it is added, and only a replacement moves it. Reject deleting a meter while a service, a due point or a starting point holds one of its readings, or while a reminder to read it exists (D87). Otherwise delete it with its readings, and leave the definitions that used it unbound, so that the binding rule finds them another meter. That is how a meter added to the wrong unit is corrected.

### A meter to read (D86)

A task or a definition can name one meter to read, on any component. Tasks get it from their definition. It sets no due point. Completing the task requires an actual reading of it on an exact service date, records that reading on the meter, and keeps it with the service. Ask once per distinct meter. When the definition counts usage by another meter, take both readings, and link the second to the service. A reading that is on the meter already counts only if the counter showed it on the service date. A meter that is read only from Signal K takes no entry by hand. A number typed for it is kept with the service alone, and as the second meter it may have no reading. Never require a reading for a backfilled service. Change the meter to read of an open task when its definition's changes, unless the task was given its own.

### Reminders to read a meter (D87)

A definition can be a reminder to read its meter. It must repeat an elapsed calendar interval, with no usage interval, and can't come from a model. Offer one, monthly by default, when a meter that is read by hand is added or edited.

An observation entered by hand completes every reminder of its meter if it is newer than the latest observation before it, whether it is accepted or held for review, and it was taken after the reminder was last done. Compare the time it was taken, never the time it was entered. Complete the pending task, or record a completed one if there is none, on the date of the reading. Record one a day at most. Never complete a reminder from an older reading, a backfilled service or a scheduled Signal K observation. Leave a reminder alone while its task has open steps or its definition waits for a conflict review, and record the observation all the same. A new reminder counts from the meter's latest observation, or is due now without one. Replacing the component moves its meters' reminders, with their open tasks, to the replacement. A reminder that was never done can be deleted along with its tasks, so that a meter added to the wrong unit can be too.

### Cumulative measurements (D18)

Support running time, distance, cycle count, volume and owner-defined cumulative measurements. Use the same threshold and skip rules for every kind. Each meter declares a measurement kind and a storage unit. Store readings, usage intervals and due points in that unit. Use seconds for running time, metres for distance, whole counts for cycles and cubic metres for volume. A custom meter requires a quantity name and unit. Do not infer conversions between arbitrary custom units.

Accept finite, nonnegative cumulative readings and strictly positive intervals. Require whole values for cycle counts. Reject incompatible source units. For Signal K paths honor server display-unit preferences, convert user input to storage units and apply rounding only for display. Changing display units must never alter a stored reading, baseline, interval or due point.

### Reading sources (D19)

Choose the [source mode](docs/webapp.md#meter-source-selection-d19) per logical meter. Equipment type does not determine the mode. All definitions sharing a meter use its source policy.

| Mode | Signal K path | Current physical reading |
|---|---|---|
| Manual | None required | Entered by the user |
| Signal K (read-only) | Required | Supplied exclusively by the configured path |
| Signal K with manual fallback | Required | Supplied by the path or an explicit manual observation that preserves the binding |

For read-only feeds, reject manual current observations through every interface, including task completion. Missing or stale data never changes the selected mode. Allow the owner to adjust the ShipKeeper offset under D20. Never write a reading or offset back to the source path. Historical service readings remain independent of the current meter.

Read every connected meter [once a day](docs/signal-k-integration.md#reading-meters-d19-d21), before the nightly evaluation and its retries (D69), before Run Now and turning generation on (D70), and when it is added or given another path. Take the latest value from the Signal K History API when a provider exists. Otherwise, or when it fails or does not record the path, use the last value received on the path. Add a reading only when the number differs from the most recent one. A meter that cannot be read must not stop the others or the nightly run. If it had nothing new, record the next value received. Record the last values received when the plugin stops, so that hours run during the day are not lost on a server without a history provider.

Apply the same validation and scheduling rules to accepted current readings from either source. Manual entry of an observed value does not by itself make that value an estimate.

Record the meter ID, normalized value, source (`manual` or `signalk`), observation time and server recording time for each accepted reading. Retain the recorder identity when available for manual entries and the source path for Signal K readings. Expose the current value, source and observation time to clients. A late observation must not replace a more recent current reading solely because it arrived later. Entering a historical service reading does not update the live meter.

### Meter resets and replacements (D20)

Maintain a continuous cumulative value for each logical meter. In storage units, cumulative value = physical reading + offset. Start with zero offset. Keep physical readings, effective offsets and cumulative values distinguishable. Use cumulative values for service baselines, thresholds and scheduling. Replacing a physical counter does not replace the logical meter or the equipment it measures.

Allow a confirmed offset adjustment independently of a detected decrease. Show the physical reading and resulting cumulative usage before confirmation. Record the effective time, reason and previous offset. Reevaluate affected schedules without altering the source observation, its freshness or prior service records. Apply the following reset procedure when the counter itself changes.

After checking observation order, flag a newer decreasing physical reading for review. Keep the last accepted value and offset unchanged. Hold subsequent readings from the affected source for review until resolved. Show the last accepted observation and proposed reading. Never infer a reset solely from a decrease. Allow the owner to dismiss erroneous data or confirm a reset or replacement.

On confirmation, record the effective time, reason, recorder, final cumulative value before the change and initial physical reading after the change. Set the new offset to the final cumulative value minus the initial physical reading. Apply it only from the change onward. Preserve previous offsets and service history. Do not treat the first sample received after an outage as the initial physical reading unless confirmed. Persist the change atomically and prevent retries from applying it twice.

### Reading freshness (D21)

Each meter may specify a positive maximum reading age in seconds. Default to no age limit. Compare the server evaluation time with the current reading’s observation time. Flag the reading as stale when its age exceeds the limit. A missing reading is unknown regardless of this setting. Retain the last accepted value, source and observation time across restarts.

Expose freshness separately from estimate quality. Show stale forecasts as of the observation time. Below threshold, report the remaining usage at that observation and flag current due status as uncertain. Do not extrapolate usage or generate work from elapsed time alone on a meter-only rule. At or above threshold, the last accepted reading suffices to generate due work even if stale. Evaluate calendar deadlines independently. Reassess freshness when a new reading is accepted. When Signal K reports the current number again, add no reading and measure its age from that later time. Never move it because nothing was reported.

## Automatic evaluation triggers (D22)

Persist the vessel-wide generation switch, initially off. While off, keep recording readings and showing forecasts without creating tasks, except when someone chooses Run Now (D70, D124). When enabled, evaluate immediately, reconcile nightly at 00:05 server-local time (D69) and run one catch-up evaluation at startup. Evaluate the current state once after downtime instead of replaying missed nights.

On acceptance of a manual or Signal K reading, evaluate affected eligible definitions whose generation or due thresholds are newly met or exceeded. Include the first usable observation already at or above a threshold. Do not wait for the nightly run after a manual reading. Signal K readings come with that run, or with another reading of the meters (D19, D70). Evaluate against the accepted cumulative value, including any confirmed offset. Unrelated definitions need no event-driven scan.

Use the same evaluation logic for every trigger. Recheck eligibility, generation state, current service baseline and existing work before committing. Enforce one pending occurrence per definition and cycle in storage. Preserve the original due point, assignment and notes when reusing pending tasks.

### Advance planning (D23)

Each definition may specify a nonnegative lead for each configured interval. Default both leads to zero. Express calendar lead in whole days and usage lead in the meter’s units. Evaluate each known threshold independently. Automatic creation becomes eligible when the date or cumulative reading reaches its corresponding due point minus its lead. Apply D21 first. A stale reading below the due point cannot trigger advance creation on its own. A lead changes when work appears, never when it is due.

Offer an explicit action to create the next occurrence of an active definition with a usable baseline and no unresolved conflict immediately, even outside the lead window. Use the same occurrence identity for manual creation, lead-time generation and due-time evaluation. Return existing pending tasks unchanged on retry. Allow assignment and notes before the due point. Distinguish pending tasks due later from work already due or overdue. Early completion follows D12 and D37.

### Return to forecast (D24)

Allow a pending recurring task created in advance to return to forecast only before it is due. Recheck due status when applying the action. Reject it at or beyond either applicable due threshold. Retain the occurrence ID, due points, assignment and notes. Keep it visible in forecasts and exclude it from the active list. This action records no completion, cancellation or skip.

Suppress automatic lead-time creation for this occurrence only, including after restart. With generation enabled, reactivate the same task when either actual due threshold is reached. Explicit manual creation before then restores the existing task. Apply normal lead times to the next cycle.

### Late evidence and pending tasks (D25)

When a backfill or correction changes the baseline behind a pending or returned-to-forecast occurrence, preserve the existing task and flag the conflict for owner review. Show the evidence, old and proposed due points, assignment and notes. Pause automatic changes to that definition while the conflict is unresolved, including across restarts. Continue evaluating unrelated definitions. Older history that leaves the baseline unchanged does not trigger this conflict.

For newly reported service, offer the three resolutions below. For a D26 correction, the service already exists. Keep its ID and offer rescheduling or cancellation of obsolete work against that corrected record. Never record it again or complete a second task with the same event. Apply the selected resolution, evidence links and baseline update atomically. Recheck for intervening edits and prevent repeated requests from counting the service twice.

- **Reschedule** retains the historical service separately and updates the outstanding task's due points, preserving its ID, assignment and notes.
- **Cancel obsolete task** keeps the historical service and cancels the superseded task with a reason. This reconciliation does not skip a future interval or suspend the definition. Resume normal generation from the corrected baseline.
- **Complete existing task** uses the documented service date, reading and evidence to complete the outstanding task under its existing ID. Do not create a second completion for the same service.

## Corrections to completed work (D26)

Authorized users can directly edit completed service details, including the service date, meter reading and its quality, performer, notes and evidence links. Overwrite the edited fields on the existing task ID. Preserve the original recording time and recorder. Do not retain prior field versions, require a correction reason or create a replacement service. History, exports and subsequent reads show the corrected values.

Let the owner also correct what one-off work was for, to any unit, system or location or to the vessel, including a unit that is retired (D122). Its costs, documents and history then belong there. Keep its reading unless a corrected one is sent, and say in the webapp when its meter is not one that the new equipment uses. Leave its steps, its job, its follow-ups and its incidents as they are. Refuse this for work from a schedule, with the reason, because the schedule decides what it is for. Offer in the edit form of a closed task only what can still be saved there.

Recompute affected service baselines from corrected history, including when a date correction changes which completion is latest. If an outstanding task conflicts with the result, apply D25. The conflict review concerns the outstanding task and its proposed schedule. It does not require a revision log of the edited service.

## Mistaken completions and unsuccessful repairs (D27)

Offer two distinct actions on completed tasks.

- **Undo completion** applies when the work was recorded as complete by mistake. Return the same instance to pending, clear its completion details and remove its service credit. Preserve the task description, assignment and general notes. Remove completion evidence links without deleting indexed documents or links to other tasks. Recalculate the definition from the remaining history. If the parent is closed, require it to be reopened first (D10). If undo would duplicate outstanding tasks for the same cycle, require reconciliation before committing. Apply the change atomically.
- **Create follow-up** applies when the work occurred but the problem persists or recurs. Create a new pending one-off task with its own ID and a `followUpOfTaskId` reference to the completed attempt. Default to the same target. This relationship is separate from the parent link and does not reopen the previous task. Preserve the original completion, evidence, recorded costs and service credit. The follow-up does not automatically satisfy the next scheduled service.

### Deleting mistaken history entries (D81)

Offer a confirmed **Delete entry** action only on completed tasks created directly as past work that were never pending. Remove the entry, its service credit and its evidence links, preserve indexed documents and recompute the schedule under D25 and D26. A task that began as pending uses Undo completion instead.

## Maintenance costs (D28)

A completed task may carry one total cost and currency. Require both fields together. Store an exact nonnegative decimal amount with an uppercase ISO 4217 currency code. A missing amount means unknown. Zero explicitly means no cost. Include the amount and currency in history, the API and exports unless the export excludes costs under D77. Keep totals separate by currency. V1 excludes line items, payment tracking and exchange-rate conversion.

Costs belong to individual completed tasks. Linking an invoice never copies its total to a task. When one invoice covers several tasks, the owner may enter each task’s share manually. Count each completed task once regardless of document links. Do not roll child costs into a parent’s stored amount. Undoing completion clears its cost. A follow-up has no cost until separately recorded.

Totals cover the services listed. Report a job with a cost apart when it is not listed itself but steps of it are, at any level: how many such jobs there are, their amounts by currency, and which they are (D121). Count each once, and never add it to the total, because it can cover other work too. Let the API say how many services without a cost are steps of a job that has one, and never that its cost covers them.

## Document sources (D29)

Maintain one document index supporting both externally referenced documents and local uploads. Give each document a stable ID, title, type, optional revision and a source kind. An external record stores a locator. An upload stores a managed file reference, original filename, media type and byte length. Link the same document to multiple records without duplicating its contents. Link shared manuals to models, what is about one unit to that unit (D128) and service evidence to individual task instances.

Display the source kind and keep metadata and links available when external files are unreachable. Saving an external reference requires no network fetch and does not automatically cache the file. An external locator never grants the server permission to read arbitrary host files. Store uploaded files persistently outside the webapp's public assets and make them retrievable through the authorized provider while disconnected from the internet. Removing one link must preserve the document and all other links.

Let an uploaded Markdown document [link to ShipKeeper's own pages and show uploaded images](docs/webapp.md#links-and-images-in-a-document-d93) by document ID (D93). Treat the document as untrusted: it must not lead to a form within the app, or make the app fetch anything but those images. Say why an image cannot be shown.

Show an uploaded PDF [in the browser's own viewer](docs/webapp.md#reading-documents-d29) inside the app, wherever the browser can show all of it there (D95). Open it in a new tab elsewhere. Never put a file in a frame unless the server sends it as a PDF.

Show the description first on the page of any document, and then [a preview](docs/webapp.md#previews-d117) of any text file, up to seven lines, or of an image, at most 125 px high (D117). Format Markdown, and show any other text as it is written. Open the document from there. Load nothing that a text refers to, read no more than the start of a large file other than Markdown and images, and say why when a preview cannot be shown. PDFs, videos and files that need a converter have none.

Let the owner [filter the index by one or more document types](docs/webapp.md#finding-a-document-d96) together with the search text (D96). Offer the types in use. Never let a filter make a document that was just added, or that a link opens, look lost.

Let a document name [one person or organization](docs/webapp.md#who-a-document-is-from-d98) from the party directory: who it is from, or who a conversation is with (D98). It is optional, and independent of who did the work the document is linked to. Never infer it. An omitted value means unknown, and an edit that leaves it out keeps it. List on the page of a person only the documents that name them. Let the owner filter the index by that person, or for documents that name nobody, together with the text and the types. A form may suggest who did the work for a document added to a completed service, if it says so and a person's own choice stays. Linking an existing document never changes it.

### Editable documents (D112–D114)

Keep the text of an uploaded Markdown document in the database with every version of it, if it is UTF-8 and has at most 1 MB. Any other file never changes. Let a client say with the upload whether the document is read only, and default to yes. Protect the text of a read-only document through every interface, and leave its description editable.

A save adds a version and changes no earlier one. Require the version it started from, and refuse it when there is a newer one. Accept the whole text or a list of passages to replace. Each passage must occur exactly once, and all are applied or none. Record when, by which account and whether over MCP, and an optional comment. Show the versions, what each one changed, and offer to restore one as a new version.

Let the owner [write and edit Markdown](docs/webapp.md#editing-a-document-d114) formatted or as source. Never save a text that the formatted view would change for a reader, except as that reader changed it. Never fetch anything from outside ShipKeeper while editing.

## Documents of tasks (D89)

Let any task carry [documents](docs/webapp.md#documents-of-tasks-and-equipment-d89), such as a photo of the problem, from the moment it is added. Save those given with a new task or follow-up in the same write. Keep them linked through completion, corrections that leave them in the list, and undo. For a unit, system or location, list every document linked to the work on it, open or closed, with the manuals of the units in scope. List each document once with all of its uses. Derive the list from the links. Never copy a link to the equipment.

Let any unit carry documents of its own, also one without a model and one that is retired (D128). List them after the manuals of its model and before the documents of its work, and say for each document why it is listed. Keep them with the unit when it is retired or replaced. Refuse to delete a unit or a document while they are linked.

## Incidents (D115)

Record what went wrong as an incident, apart from the work it leads to. Require only a title. Keep a status (`open`, `watching`, `closed`) and a cause with how certain it is (`unknown`, `suspected`, `confirmed`), independent of each other. Require a text for a cause unless it is unknown. Record the moment it started, or only the day, or neither. Never infer one from when it was entered, and refuse one that is still to come.

Let an incident name any number of units, systems and locations, or none for the vessel as a whole. Keep it with a unit that is retired or replaced, and refuse to delete what it names. Link it to tasks in any state and to documents. Changing an incident never changes a task, and work on a task never changes an incident.

Keep [notes](docs/webapp.md#incidents-d115) with a title, an optional date and a text with all its versions (D112). List them with the repairs, the newest first, and give them to agents from the oldest on. Let a note be moved to another incident. Delete an incident only together with its notes, and say so first. Keep its tasks and documents.

Show open and watched incidents on the dashboard, every incident on a screen of its own, and those of a unit, system, location or task on its page. Find them by what their notes say. Leave them out of the service history and its exports.

Let an agent [keep an incident](docs/mcp.md) after one yes of the owner, and have it ask again before it decides anything (D116). Give it all notes in one call, as far as they fit in one answer, and the names of what a record refers to (D120).

Have the setup skill say, in one table, when something is an incident, a task or a service (D116). Never let a fault that was only found or reported become a finished service. Have an agent show the incidents it proposes before it enters them, and look for unsolved problems and for services without work before it finishes.

Have the setup skill go through the boat with the owner, system by system, for equipment that no paper names, ask about both sides of a pair, and ask every open question before it reports (D127). Have it look for wiring records on the owner's server before it proposes systems and locations, and start from them where there are any (D119).

Work out [what was last done](docs/webapp.md#beside-the-chart-d126) about each incident, for every client (D126). It is the latest of its start, a note, a change of its status and the completion of linked work. Notes and work count on the day they are about, or at the moment they were entered if that is the same day. A later version of a note and a change of status count when they were saved. Leave it unknown while nothing has a date. Announce the incident when linked work is completed, corrected or reopened, without making a new revision.

## Persistence and external backups (D30–D31)

Use SQLite for structured records, relationships, meter observations, offsets, operational settings and scheduler state. Store uploaded document bytes as private files. Keep both under the plugin data directory returned by `app.getDataDirPath()`. Require no external database or cloud service. Enforce foreign keys, transactional writes and versioned migrations. An external system backs up plugin data directories. Do not implement backup or restore commands, endpoints, screens, archives, retention or scheduling. Service history export remains in scope. See [storage design](docs/storage.md) for consistency and recovery requirements.

## Manufacturer maintenance templates (D32)

Every installed component automatically receives one linked task definition for every maintenance template on its model. Apply this when registering a component, identifying its model later, adding a recommendation to a model with existing installations and registering a replacement. Enforce uniqueness of the component and template pair. Reapplying inheritance must preserve the existing definition ID, settings and history.

Keep the template link for the lifetime of the inherited definition. Each definition targets its own component and maintains its own meter binding, service baseline, scheduling state and task instances. A template is never itself completed. Creating an inherited definition does not establish a service baseline or create a pending task. Apply D14 before automatic generation. Owner-authored definitions may exist alongside inherited definitions.

### Strict inheritance (D33)

The model template owns the recommended procedure, interval rules and source references. Resolve these fields through the template link. Show them read-only on inherited definitions, direct edits to the model and reject per-unit overrides in the provider. A model edit applies to every linked installation. Keep definition IDs stable and recompute forecasts against each unit’s own baseline. Do not rewrite completed service records.

Operational data remains local to the definition, including meter binding, lead times (D23), suspension and skip decisions. These settings cannot change the recommended intervals. Definitions authored independently of a model retain their own editable procedures and rules.

### Model change impact review (D34)

Before saving a change to a model recommendation, compute its impact on every linked definition. Recalculate forecasts automatically for definitions without outstanding tasks. For affected pending or returned-to-forecast tasks, require review before committing. Show the unit, current and proposed procedure and due points, task state, assignment and notes. Mark each schedule that is due now under the current terms, and each that would be due under the new ones.

For each affected occurrence, allow the owner to apply the revised terms to the existing task or keep that occurrence’s original terms. Preserve task identity, assignment and notes in either case. Keeping the original terms is a one-occurrence decision. All linked definitions still inherit the updated template under D33, and the next cycle uses the revised rule.

A change to the title or description alone, with the same intervals, moves no due point and needs no review. Save it at once, for a recommendation and for an owner's own schedule. Open tasks take the new title and description, and keep their due points.

Commit the model change and confirmed dispositions together. Abandoning review leaves the model and tasks unchanged. If another client changes the affected work before confirmation, refresh the impact review before saving. Reevaluate eligible definitions after commit without duplicating existing work. Never change a completed task as a side effect of editing its model.

### Model variants (D35)

Identify a model record by a stable ID. Require manufacturer and model number, with an optional owner-assigned variant label. Show the variant in model selectors and equipment details. Treat each variant as an independent record with its own manual links and maintenance templates. The same document may be explicitly linked to several variants.

Each identified component references exactly one model record. Apply D32–D34 only to that record’s installations. The owner selects the appropriate variant. Do not infer applicability from a serial number or production date, inherit from a base variant or copy changes across variants.

### Changing a model association or removing a recommendation (D80)

Retire the affected inherited definitions, preserving their history. Review the impact first and let the owner match each retiring definition to one supplied by the new model. A match carries the latest usable service date and reading into the new definition's D14 starting baseline without creating a completion. Cancel outstanding tasks on retiring definitions only with confirmation. Commit the review as one transaction.

## Global backfill confirmation (D36)

Enabling generation is the only backfill confirmation. Run Now while it is off confirms nothing for later (D124). Derive readiness from available information on each evaluation. Do not store a per-definition approval flag. For elapsed intervals use the latest dated completion. For usage intervals apply D15 and D42 independently, including usable readings from undated service. D14 supplies initial values when history is absent. For fixed schedules use the first scheduled date and subsequent occurrence dates (D37). A definition with a usable baseline becomes eligible automatically, including when the baseline is supplied after enablement. Never reactivate suspended or retired definitions or bypass unresolved D25 conflicts.

Evaluate each available interval independently under D12. Report missing inputs for unevaluable intervals. Show the enablement run summary with created and reused tasks, future forecasts and skipped definitions with reasons. A definition without usable history or a D14 decision stays unresolved and does not block other work.

## Calendar recurrence (D37)

Choose one calendar rule per definition when calendar scheduling applies. Use vessel-local dates. Lead times affect task visibility only.

| Rule | Configuration | Effect of completion |
|---|---|---|
| Elapsed | Positive whole number of days, weeks, months or years | Add the interval to the actual or explicitly estimated service date. |
| Fixed monthly | First scheduled date, recurring on that day of each month | Satisfy the selected occurrence. Keep the configured day for subsequent months. |
| Fixed annual | First scheduled date, recurring on that month and day each year | Satisfy the selected occurrence. Keep the configured month and day for subsequent years. |

Store the scheduled date separately from the actual service date. Use the original scheduled date to identify a fixed occurrence, including when completed early. The first scheduled date establishes the calendar starting point without fabricating a completion. Do not infer earlier occurrences. If a scheduled day does not exist in a target month, use its last day and retain the original fixed rule for later months. Weekday-based patterns are outside v1.

### Missed fixed dates (D38)

Keep one outstanding occurrence for a fixed schedule even when additional dates pass. Preserve its earliest unsatisfied due date, ID, assignment and notes. On each evaluation, count the additional scheduled dates after that due date through the evaluation date, inclusive. Expose this count alongside the original due date in the API and work list. Derive the count from the schedule, independent of the number of scheduler runs. Apply the same rule after downtime.

Completing the task records one actual service. Preserve the original due date and number of additional dates missed through the actual completion date in history. Advance to the first aligned date strictly after both the original due date and actual completion date. If service was entered late, evaluate from that next date through today. Never create fictional completions or automatic cancellations for intervening dates. Explicitly skipping remains a one-interval action under D11 and D13.

## Task classification (D39)

Keep three independent fields on task instances. Category describes the kind of work. Severity describes what could happen if it is left undone. Priority describes how soon the owner wants it done. Explain both beside their labels ([D90](docs/webapp.md#severity-and-priority-d90)). Expose all three in the API and allow the work list to filter on them individually or in combination. A severity without a value is not assessed yet. An agent can suggest one, and offer to raise the priority of what is critical or major, but only the owner decides (D107).

Changing one classification must leave the other two unchanged. ShipKeeper never derives one from another, except for the [priority of overdue work](#priority-of-overdue-work-d125). Changing a classification does not change due points, completion state or scheduling eligibility. Departure restrictions remain outside v1.

### Priority of overdue work (D125)

In every vessel-wide run, raise a task from `normal` to `high` priority if it is pending, comes from a schedule, has a severity of its own of `major` or `critical`, and has been overdue for more than a configurable number of days. That covers the nightly run, its retries, startup, enablement and Run Now, also while generation is off. Leave every other task and the priority of the schedule alone. Never raise a priority when a single reading or change is evaluated, nor while a review of the schedule is pending (D25).

Count the days in vessel-local time from the day the task became overdue or was created, whichever is later. It became overdue on its due date, or on the day of the first reading above its usage threshold, counting each reading with the last adjustment of its counter. With both, use the earlier day. Never raise a task whose day cannot be known.

Raise each task at most once, also after someone sets it back. Persist that with the task. Keep the number of days with the other generation settings: 30 at first, 1 or more, and null for never. Report raised tasks as an outcome of their own in previews, results and run history. Show when and why on the task for as long as nobody has changed its priority since.

### Fixed classifications (D40)

ShipKeeper defines the allowed values. Use stable lowercase identifiers in the provider and OpenAPI schemas. Do not expose configuration for adding, renaming or reordering values. Reject unsupported identifiers. These restrictions apply to work classification only. Equipment systems and locations remain owner-defined.

| Field | V1 identifiers | Default when no value is supplied |
|---|---|---|
| Category | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative` | Null, displayed as Unclassified |
| Severity, lowest to highest | `cosmetic`, `minor`, `major`, `critical` | Null, displayed as Unassessed |
| Priority, lowest to highest | `low`, `normal`, `high`, `urgent` | `normal` |

Allow quick entry without answering classification questions. Unassessed severity carries no rank. Make missing category and severity independently filterable. For generated work, use the definition’s supplied values before applying defaults.

## Assignment and performance (D41)

Use one party directory for people and organizations. Each party has a stable ID, a kind (`person` or `organization`) and a nonblank display name. A task has at most one `assigneeId` and a completion has at most one `performerId`. Both reference the directory. The same party may fill both roles. Do not infer the performer from the assignee or the user recording the completion.

Allow an unassigned task and preserve an unknown performer as null when the evidence is incomplete. If an invoice names only the yard, record the yard as the performer. Additional technician names may be recorded in notes. Preserve assignment on completion. Show the assignee and performer separately in the task view, history and export. Apply D77 exclusions to exports only. Keep the recorder identity independent under D03. Refuse to remove a party that a task, a schedule's open question or a document (D98) names, and say how many do.

## Historical service date quality (D42)

Determine completion from the explicit task state. A completed task has a server-recorded entry timestamp and a separate service date with one of three quality values. Date quality and meter reading quality are independent.

| Date quality | Required value | Scheduling behavior |
|---|---|---|
| `actual` | Known service date | Use the date for calendar evaluation. |
| `estimated` | Date explicitly estimated by the owner | Evaluate and generate normally. Label any elapsed deadline derived from it as estimated, including on pending tasks. |
| `unknown` | Null service date | Retain the completion in history and exports. Exclude it from calendar baseline selection and do not infer a fixed occurrence from it. |

For elapsed rules, select the latest actual or estimated service date. An undated entry cannot displace a dated baseline by being recorded later. If no usable calendar baseline exists, report it as missing unless the owner supplied a D14 starting point. A usable meter baseline can still drive generation under D12. Never substitute a document date, upload time or entry timestamp for an unknown service date.

Show undated work in a distinct history group. Include date quality in the API and exports. Adding or correcting a date updates the same task under D26. Recalculate affected schedules and invoke D25 for conflicts.

## Task-by-task backfill (D43)

Enter one historical service at a time. Start from its target or recurring definition, or create a completed one-off task. Search for a matching task before saving. If the work is already recorded, attach evidence to the existing instance. For outstanding tasks use the existing completion action or D25 conflict review as applicable.

For an undated backfill, leave the service date unknown until the owner supplies an actual date or an explicit estimate. The D64 default applies only to the completion of outstanding tasks.

Within the task form, select an existing indexed document or register a new upload or external reference. Save the task and its evidence links together. For a multi-service invoice, repeat the task workflow and reuse the same document ID. Do not duplicate the file, infer that linking an invoice completes work, or use a document ID as a unique service key. Apply D28 costs independently. V1 has no invoice-led batch entry screen.

## Direct entry and repeatable setup (D48)

Agents can populate a vessel with normal API or MCP operations. Writes immediately become real records visible in the webapp. There are no staging tables or approval gates on individual writes. The owner can review the result in the regular equipment and history views. Retain all domain validation and conflict checks. Enabling automatic task generation remains a separate explicit decision under D36.

A setup client must be able to rediscover its previous records and resume interrupted work without creating duplicates. Support repeatable setup through the public interfaces. Do not require direct SQLite access or a database reset endpoint. See [setup workflow](docs/mcp.md).

## Setup and update toolkit (D49–D51)

Ship the [setup toolkit](docs/setup-toolkit.md) in v1. The owner can iterate on a disposable local installation, inspect real records in the normal webapp, review gaps and transfer the reviewed result to the vessel through the public API. Treat the vessel installation as authoritative after handoff. The guides advise the owner to rerun the setup against the sandbox as often as needed, and to make later changes aboard (D50). Keep these utilities separate from production server operations and the automatic generation switch.

When available, use the purchase survey to seed the initial equipment list. Reconcile observations with later evidence and the owner’s account of changes since purchase. Follow the [survey workflow](docs/setup-toolkit.md#starting-with-a-purchase-survey).

For an existing installation, pull the vessel records into an isolated sandbox, retain a baseline for comparison, then apply reviewed changes through the API. Automatically combine independent field edits on the same record. Compare related fields as a group and require review for incompatible changes. Check for conflicts during review and again at write time. This is a deliberate toolkit operation separate from disconnected editing by ordinary clients (D01).

## Domain rules from the brief

See [domain relationships and task lifecycle](docs/domain-model.md) for the links between these records.

- Give each physical unit its own identity. Two engines can share a model, manuals and recommendations while accumulating independent histories. Replacement creates a new identity.
- Track one current location per installed unit and allow multiple system memberships. Keep both hierarchies independent.
- A recurring definition specifies the procedure and interval. Each performance is a distinct task instance. Completing a pending instance preserves its ID. One-off work can exist without a definition.
- Derive history from completed instances. Preserve when the work happened, when it was recorded, who was responsible and who performed it. One invoice may cover multiple services and multiple documents may support one service.
- Allow manual backfill with generation disabled. Require explicit enablement. Repeated evaluation of the same outstanding occurrence must never duplicate it.

## Provider and clients (D44)

Use the [hybrid interface](docs/signal-k-integration.md). Expose ordinary records through Signal K v2 custom resource providers. Use plugin routes for lifecycle actions, operations requiring recorder identity, multi-record workflows, document transfers and derived queries. Enforce domain rules and atomicity in one shared service layer. A generic resource write must never bypass a specialized operation.

The bundled webapp uses the same public operations as independent clients and shares the Signal K server session. Record the authenticated principal on service entry when available. A generic edit has no verified recorder and must not overwrite a completion’s attribution.

Independent clients must be able to use the same Signal K resource provider and observe changes over WebSockets. Maintain one versioned OpenAPI contract covering all ShipKeeper HTTP operations. Generate offline REST and MCP references from it. Map every supported ShipKeeper operation to an MCP tool under D45. The tool list has those for everyday work, and leads to all others (D105).

## Full MCP coverage and agent-led setup (D45–D47)

Enable MCP by default under the existing Signal K permissions. Keep automatic task generation off until explicitly enabled. Embed the MCP adapter in the Signal K plugin at `/plugins/signalk-shipkeeper/mcp` over Streamable HTTP. Support local and existing VPN access only. Exclude a standalone adapter, additional listener and public relay from v1. Use the TypeScript SDK v2 Skills extension to publish the vessel setup workflow alongside the tools. Keep the same workflow available as a locally installable skill. Design the OpenAPI mappings alongside the REST contract. Implement and test the adapter as the final phase after the data model, API and UI have passed their acceptance tests. V1 is incomplete until an external agent can set up the vessel and backfill maintenance through MCP without UI-only steps. See [MCP requirements](docs/mcp.md).

## Default landing page (D52)

Open the [dashboard](docs/webapp.md) by default. Summarize overdue and due work, critical issues, upcoming maintenance, recent activity and meter status. Link each work summary to the matching filtered view, and each meter to its page under its equipment. Keep generation state and data quality visible. A count must not pass for more than it says (D121). Beside the overdue, due and critical tasks, say how many schedules are overdue, due or critical without a task, and how much of the work has no severity. Add nothing when there is none. Tell an agent the same in words.

## Adaptive webapp (D53)

Provide full webapp functionality on phones, tablets and desktops. Follow the [adaptive layouts](docs/webapp.md#adaptive-layouts-d53) for navigation, input, state preservation and test sizes. Use the same underlying records, permissions and operations on every device.

## Frontend stack (D54–D55)

Use React, TypeScript and Vite with [Mantine](docs/webapp.md#component-library-d55) for the shared UI components. Follow the [frontend architecture](docs/webapp.md#frontend-architecture-d54) for packaging, routing, data access and build verification. Serve the built app under `/signalk-shipkeeper/` with all required assets available aboard.

## List and details (D82)

Show a [list beside its selected record](docs/webapp.md#list-and-details-d82) on every screen that lists records, wherever both fit. Choosing entries in the list adds nothing to the browser history. Above every page show a breadcrumb of the pages that led to it, each of which leads back to its page. Choosing an entry after going to its list in the menu clears it on every tab.

Load long lists [as they are scrolled](docs/webapp.md#a-list-that-loads-as-it-is-scrolled-d94) instead of in pages (D94): the history, the outstanding and canceled tasks, and the past runs. The past runs load only on request, because other settings follow them (D124). Return to the same place in them, and keep that place while records change.

## Equipment explorer (D56, D83)

Browse systems or locations, the equipment in them and its parts as one tree on the [Equipment screen](docs/webapp.md#equipment-explorer-d56-d83). Include descendants and search by equipment identity. Show maintenance status and open a single canonical detail record per unit. In REST and MCP, also browse by physical assembly and intersect filters. Deduplicate by component ID before counts and pagination in every interface.

Meters have no screen of their own. Show each unit's meters, with their readings, in the tree and on the unit's details. Add, edit, read and delete them there, and open a meter's page beside the tree with its unit selected (D17).

## Beside the chart (D126)

Offer a [panel](docs/webapp.md#beside-the-chart-d126) to chart plotters through the Plotter Extensions API, for the open tasks and the incidents. From it, a person can add a task or an incident, add a note, complete a task, and close, watch or reopen an incident, with the same checks and the same result as in the webapp. Everything else is in the full app, which the panel opens in a window of the plotter.

A plotter is optional, and so is every capability of it beyond panels and buttons. ShipKeeper works the same without one. Write nothing for one plotter alone, and never store a theme, an address or a login that belongs to the plotter. Load none of the views of the full app, which fetches all of them ahead, and keep no connection open for a panel that nobody sees. Never lose what someone typed because the panel was closed.

## Schedules by rule (D85)

List [each model recommendation once](docs/webapp.md#schedules-by-rule-d85), under its model, with the schedule of every unit that inherits it beneath it. List the owner's own schedules by what they are for. Each model, recommendation and group opens its own details, and folds with an arrow beside it. Adding a schedule asks first whether it is for every unit of a model or for one thing.

## Component detail (D57)

Default [component detail](docs/webapp.md#component-detail-d57) to include all physical descendants. One toggle controls outstanding tasks, upcoming maintenance, completed history, documents and cost totals together. Identify the actual component on every entry. Direct-only mode filters strictly by the selected component ID.

Let people close any section below the details, and on the page of any other record each section [that lists records](docs/webapp.md#sections-that-can-be-closed-d118) (D118). Remember that in their browser, for each kind of page. Start with all of them open. A closed section still shows its count, says so if something in it could not be loaded or saved, and loses nothing that was entered in it. What adds to a section is in its heading, so that it can be used while the section is closed. List retired subcomponents only when asked.

## Component transfers (D58)

When including subcomponents, resolve the assembly from current parent links at query time. A transferred component’s entire service history and costs count under its new ancestors and leave its former branch, even for earlier reporting periods. Detaching it leaves its history accessible on the component itself. Preserve task targets, service credit and vessel totals. No parent history is required.

## Task list sorting (D59)

Let users choose the [Task list sort](docs/webapp.md#task-list-sorting-d59) and restore their last selection when they return. Start with highest priority first, then due status within each priority. Apply the requested order to all matching tasks before pagination. Sorting never changes task classifications or due points.

## Saved task filters (D60)

Support [named filter combinations](docs/webapp.md#saved-task-filters-d60) with an optional default for opening Tasks. Evaluate saved criteria against current tasks. The list can also be searched by text (D100), which a saved filter includes only if asked to. Explicit filters from dashboard links and other direct links take precedence over the default. Keep the selected sort independent under D59.

## Task list preferences (D61)

Store the D59 sort and D60 saved filters and default per authenticated Signal K account using [user application data](docs/signal-k-integration.md#user-application-data-d61). An account can represent a person or a device at the owner's discretion. For anonymous use, keep those preferences local to the browser and server origin. These settings affect presentation only. Vessel records and shared access under D03 remain unchanged.

## Multi-step jobs in Tasks (D62)

Provide [Hierarchy and Flat views](docs/webapp.md#multi-step-jobs-in-tasks-d62) of the same outstanding tasks. Default to a collapsible hierarchy using D10 parent links. Show completed and total child counts on each parent. Switching views preserves the active filters, sort choice and count of distinct matching tasks. Parent closure remains explicit under D10.

## Scheduled and one-off tasks (D123)

In the hierarchy of Tasks, put the jobs that come from a schedule under one root and all others under a second, [**Scheduled** and **One-off**](docs/webapp.md#scheduled-and-one-off-tasks-d123). The top task of a job decides, and its steps stay with it. Apply the D59 sort under each root. Show both roots whenever anything matches, each with the number of matching tasks under it. They open and close like jobs. A closed root must neither stop the list from loading what can be seen, nor make it load what cannot, except to get past it. Other clients get this order only if they ask for it.

## Filtered task hierarchy (D63)

Apply filters to each task independently. In [Hierarchy](docs/webapp.md#filtered-task-hierarchy-d63), show the path to each match, including nonmatching ancestors for context. Exclude nonmatching siblings unless needed to reach another match. Only matching task IDs contribute to totals and page sizes in both views.

## Jobs with steps in History (D97)

Provide [Hierarchy and Flat views](docs/webapp.md#jobs-with-steps-in-history-d97) of the service history. Default to the hierarchy in the web app, and to flat in the API. In Flat, put a step directly after its job when their dates tie in the order by service date, and never move a service with a different date out of order. Keep the order by entry strict. In Hierarchy, put steps under their job whatever their dates, and show jobs that do not match, are open or were canceled for context only. Start with every job closed, or with every job open while a search or filter is set, and keep what the person opens or closes. A closed job says when the service open beside the list is inside it. Both views have the same matches, totals, selection and exports, with each service counted once. Selecting a job does not select its steps.

## Completing outstanding tasks (D64)

Open a [compact completion dialog](docs/webapp.md#completion-dialog-d64) with today's vessel-local date and the current reading for the task's meter, if applicable (D88). Keep an authoritative Signal K reading read-only. Allow edits to the service date, quality and separately recorded historical evidence. Expand the form for cost, currency, performer, notes and documents. Confirmation completes the existing task once. Dismissing the dialog leaves the task and schedule unchanged.

## Meter update at completion (D65)

Default the service reading to the current value of a meter with a Signal K path (D88), and otherwise to the existing accepted value on the bound meter under D64. Never substitute the due threshold or previous service baseline. Offer [Update current meter reading](docs/webapp.md#meter-update-at-completion-d65) only when D19 permits a manual observation on the task’s meter. Default it on only for an actual reading entered for an actual service date of today aboard the vessel. Disable and clear it for historical, estimated or unknown dates or readings. An unchanged prefill of a stored reading is a reference to that observation and must not refresh its timestamp.

The provider requires an explicit update request and validates eligibility at submission. When requested, process the manual observation and completion in one retry-safe transaction. Apply D19–D22 observation ordering, offset, review and scheduling rules. Preserve any configured Signal K source. With the option off, record the service reading and recalculate its schedule without changing the current meter. The option does not apply to a value new from Signal K, which always goes into the meter's history (D88).

## Current value of a connected meter (D88)

Provide one operation that suggests the reading of a meter now, for every client. For a meter with a Signal K path, take the most recent entry of the History API, or else the current value of the path, by the rules of the nightly reading (D19). Answer within a few seconds, and fall back to the latest stored reading. Say which source it is from, when it was observed, and whether it needs review. Store nothing until a service uses it.

A form that asks for a reading of today starts with this value, whatever the age of the last stored reading. Keep it stable while the form is open. When it is confirmed unchanged, store the sample as a Signal K observation, with its own time, in the same transaction as the service. If a newer observation has arrived, keep it as an earlier one, so that the service has the number that was shown. If the meter already has the same number, refer to that observation. Accept a suggestion only for an exact service date on which the counter showed it, from its observation to the last day it was suggested. That also satisfies a task that asks for a reading (D86), even if the equipment has not run for days. Refuse a suggestion that is unknown, as after a restart, or that a newer or held reading contradicts, and let the person check the new value. Never suggest a value below the last reading. Say that Signal K shows it.

## Physical meter input (D66)

Use [physical readings](docs/webapp.md#physical-meter-input-d66) for manual meter entry and service forms, including D64–D65 prefills. Show cumulative usage alongside as a calculated value. The provider applies the D20 offset effective at the observation or service time exactly once. Use the resulting cumulative value for scheduling. Never assume the current offset applies to a historical reading when its effective period is unclear.

## Service thresholds (D67)

Display the [physical meter reading due](docs/webapp.md#service-thresholds-d67) first, followed by the cumulative due threshold when the offset is nonzero and the remaining usage. The provider derives the physical due reading by subtracting the current effective offset from the cumulative threshold. Subtract current cumulative usage from that same threshold to obtain remaining usage. Recompute both after an offset change without moving the cumulative threshold. Apply D18 display units and D21 freshness rules.

## Vessel time zone (D68)

Define vessel-local time by the operating system time zone of the Signal K server, including UTC when configured there. Use it for calendar deadlines, lead dates, nightly reconciliation, the completion date default and same-day meter update eligibility. ShipKeeper provides no time zone override. The provider supplies the [vessel date](docs/webapp.md#vessel-dates-d68) and effective zone to clients and checks eligibility again on submission.

Keep calendar dates unchanged across time zones. Preserve exact instants for observations and entry timestamps. Compute each nightly run by local calendar date so daylight saving transitions do not shift the schedule or duplicate work.

## Nightly reconciliation time (D69)

While automatic generation is enabled, schedule one nightly reconciliation at 00:05 each server-local day under D68. The time is fixed. Read the connected meters first (D19), whether or not generation is enabled, and evaluate with those readings. Calendar due dates still begin at midnight. Preserve immediate evaluation on enablement, after reading the meters (D70), and on qualifying meter updates. If the server is offline at 00:05, use the D22 startup catch-up without replaying missed runs. If the meters were not read that day, or a connected meter has never had a reading, or a reading asked for right after startup missed something, read them shortly after startup and evaluate the schedules that the new readings affect.

## Manual reconciliation (D70)

Expose [Preview and Run Now](docs/webapp.md#manual-reconciliation-d70) through the webapp, REST and MCP. Both use the same vessel-wide evaluation as D22 and return the D36 summary with proposed or actual outcomes, including reactivations.

- **Preview** evaluates current data as if the generation switch were on. Keep all other eligibility rules in force. Do not persist changes, update run history, reserve task IDs or publish change events.
- **Turning generation on** reads the connected meters first, with the limits of Run Now, while the switch is still off. If the settings change or the plugin stops meanwhile, leave it off. Before the webapp asks for confirmation with the numbers of a preview (D36), it has the meters read by a separate operation, which works while generation is off and stores readings only.
- **Run Now** works whether or not generation is enabled (D124). It does everything that the nightly run does. While generation is off, nothing starts by itself afterwards, except that the schedules of meters slower than 20 seconds are evaluated when these answer. The webapp then asks first, with the number of tasks, if there would be any or a meter is missing. Read the connected meters first, as the nightly run does, but continue after 20 seconds without those that are still missing, and say so. A connected meter is also missing if its history failed and nothing new was received, or if it has never had a reading. A meter that cannot be read must not fail the run. Concurrent requests share one run. Reevaluate current data before committing. Turning generation off does not stop a run that someone asked for. Never apply a saved preview. Overlapping triggers must preserve a single pending instance per occurrence.

Neither action changes the switch or reschedules the nightly run. Preview is optional and never confirms backfill.

## Reconciliation history (D71)

Keep a [history of reconciliation runs](docs/webapp.md#reconciliation-history-d71) for a vessel-wide, configurable number of days. Persist the setting across restarts. Use the same retention policy for the webapp, REST and MCP. Record start and finish times, trigger, outcome, created, reactivated, raised (D125) and reused tasks, future forecast counts, skipped definitions with reasons and any failure details. Exclude previews and requests rejected before a run starts.

Expire only [run summaries](docs/storage.md#run-summary-retention-d71). Preserve tasks, service history, meter observations and scheduler state, including the last successful evaluation time. Changing retention does not enable generation or trigger a run.

## Task generation failures (D72)

Record failures of actual generation runs in D71 history, show a [persistent dashboard warning](docs/webapp.md#generation-warning-d72) and publish one [Signal K warning](docs/signal-k-integration.md#generation-notification-d72) for the vessel. A run that fails to evaluate part of its scope still raises the warning. Expected skips such as missing baselines are normal outcomes under D36.

Keep unresolved failure status independent of history retention. Clear both warnings automatically when a subsequent successful reconciliation covers the failed scope, even if it creates no tasks. Preview, an unrelated meter update or the expiry of a run summary cannot establish recovery. Retain the original failure in history under D71.

## Scheduled reconciliation retries (D73)

After a failed nightly run, allow three additional attempts. Wait 15 minutes from each failure before retrying. Read the connected meters first, reevaluate current data under D22 and record each retry in D71 history. Expected skips, previews and manual runs never start a retry sequence.

Stop pending retries when generation is disabled or a successful reconciliation covers the failed work, including a successful Run Now. A preview cannot cancel a retry. After the third failed retry retain the D72 warning. Keep the next regular run at 00:05. Preserve the [retry state](docs/storage.md#scheduled-retries-d73) across restarts and show [retry progress](docs/webapp.md#retry-progress-d73) on the dashboard.

## Service history exports (D74)

Provide [CSV and PDF exports](docs/webapp.md#service-history-exports-d74) of completed work. Use the same provider query for both formats. Include each selected completed task once, using its latest corrected values. By default, preserve the actual target, work description, service date and date quality, meter reading with units and quality when applicable, assignee, performer, cost and currency, notes and supporting document references. Keep unknown values distinct from zero. Both exports must work without internet access.

## Supporting documents (D75)

Allow either D74 report to be downloaded alone or in a [ZIP archive](docs/webapp.md#supporting-documents-d75) with supporting documents. Limit evidence to documents directly linked to the exported services. Include each selected accessible upload once by document ID and preserve all matching service links. Keep distinct documents with identical filenames separate. Provide an index mapping services to files and identifying external references and any unavailable uploads. Do not fetch external files during export. The ZIP must be usable offline.

## Document selection (D76)

Default to all eligible documents for each new ZIP export. Allow [individual exclusions](docs/webapp.md#document-selection-d76) for uploads and external references. Apply the selection consistently to the files, index and document references in the enclosed report. Excluding a shared document removes it from every exported service without removing any service, changing its cost or modifying stored records or links.

## Export privacy (D77)

Allow [independent exclusions](docs/webapp.md#export-privacy-d77) for costs, notes, assignees and performers. Apply the choices to generated CSV, PDF and ZIP index content for this export only. Omit excluded columns and labels entirely. Excluding costs removes amounts, currencies and cost summaries, also those of jobs that the services are part of. Otherwise the PDF gives the amount of such a job when it is not in the export, and the CSV marks its steps. Neither names it (D121). Excluding a party role removes its name and identifier while preserving any independently included role. The ZIP index names who a document is from only when both roles are included (D98). Leave stored records, ordinary API reads and original attachments unchanged.

## Export scope (D78)

Offer three [export scopes](docs/webapp.md#export-scope-d78). Export the entire history regardless of current filters, every match across all filtered pages, or only the completed tasks selected by ID. Include each service once. Preserve selections across sorting, filtering and scrolling. Selecting all covers every match, including those not loaded yet. Never interpret an empty selection as all records.

Resolve the scope before computing totals or identifying eligible supporting documents. Use the same distinct service IDs for the report and ZIP index. A shared invoice cannot pull an unselected service into the export. Apply D76 and D77 independently of scope.

## Picking services for an export (D99)

Show check boxes in the history only while services are [picked for an export](docs/webapp.md#picking-services-for-an-export-d99), which starts from the export dialog. Keep a bar in view meanwhile, with the number selected and a way to stop. Never keep, count or export a selection that cannot be seen: stopping clears it, after a question if more than a few would be lost. An export that failed or was canceled keeps the selection. Keep the place in the list when the boxes come and go.

## History date filters (D79)

Apply the [service date filter](docs/webapp.md#history-date-filters-d79) to actual and estimated dates using inclusive vessel-local calendar bounds. With either bound active, exclude unknown dates unless **Include undated records** is checked. An undated record must still match all other criteria. Without a date range, include undated work in its own group under D42. Never substitute the entry timestamp for a missing service date.

Resolve this predicate before counting, summing costs, paging and generating filtered exports. D78 entire-history and explicit-ID exports retain their own scope.

## Acceptance scenarios

| Decision | Scenario | Required outcome |
|---|---|---|
| D80 | Service an engine at 920 h on a 100 h recommendation, then correct its model to a variant recommending 150 h. Match the two schedules. Repeat without matching. | The old definition is retired with its service intact. Matched, the new one forecasts 1,070 h from an explicit baseline. Unmatched, it is unresolved. History counts one service either way. Abandoning the review changes nothing. |
| D81 | Enter the same past service twice, then delete the duplicate. Try to delete a completion that began as a pending task. | One service and its shared invoice remain, and the forecast matches the surviving entry. The second request is rejected and the completion stays. |
| D79, D42, D78 | Filter January 2027 to Port Engine. Port has an actual January 1 service, an estimated January 31 service, a February 1 service and one undated service entered in January. Starboard has an undated service. | Expect two port matches by default, three with Include undated records and four after clearing only the date range. Filtered CSV, PDF and ZIP use exactly those services. Entire history includes all five. |
| D78, D76 | With five services and two rows per page, filter to three matches and select one match on each page. Resort before export. | Entire history exports five, filtered results three and selected records exactly the two chosen IDs. Verify the same IDs and totals in CSV and PDF. The ZIP excludes evidence linked only to omitted services. |
| D77 | Export the same services with each of the 16 combinations of field choices, as CSV and PDF, standalone and in a ZIP. | Verify excluded fields and derived totals are absent, included fields and service IDs are preserved and the ZIP index respects the choices. An included invoice remains byte-for-byte unchanged. A new export defaults to all fields. |
| D76 | Deselect a shared invoice and an external reference while retaining a photo. Generate a ZIP, then start another export. | The first ZIP contains both services and the photo. Neither the invoice nor the external reference appears in the files, index or report references. Original links are intact. The new export starts with all three selected. |
| D75 | Export two services sharing one uploaded invoice. Each also has a different photo named photo.jpg. One service has an external reference. | For either report format the ZIP contains the chosen report, one invoice, both photos and an index linking them to the correct services. The external reference is listed without downloading it. Exclude files linked only to unrelated services. |
| D74 | Export two services sharing one invoice as CSV and PDF. One service has an estimated reading and zero cost. The other has an unknown date and cost. | Both exports contain two distinct services. Preserve the estimate label, distinguish zero from unknown, retain the undated service and identify the shared invoice on each record. |
| D73 | Simulate immediate failures starting at 00:05 with generation enabled. | Expect retries at 00:20, 00:35 and 00:50. Record four failures and one active warning. No retry at 01:05. The next nightly run remains scheduled for 00:05. |
| D73, D22 | After the first retry fails, restart before the second. | Successful startup reconciliation cancels the remaining retries. If startup fails, only two scheduled retries remain. Disabling generation cancels both. |
| D72, D70 | Fail the nightly run and first retry, then preview successfully and evaluate one unrelated meter. Finally complete a successful vessel-wide Run Now. | Both failures appear in history. One dashboard warning and one Signal K warning persist until Run Now succeeds. Recovery clears both and preserves the failure summaries. |
| D71 | Set retention to 7 days with completed runs aged 8 days and 6 days. Perform cleanup, restart and preview. | The 8-day-old summary expires. The 6-day-old summary and setting survive. Preview adds no entry. Tasks and service records from both runs remain available. |
| D70, D36 | With generation off, preview one due definition, one future service and one missing baseline. Choose Run Now, then enable and run again. | Preview reports one proposed task, one forecast and one skip with a reason, and changes nothing. Run Now creates one task and leaves generation off (D124). Enablement and the next run reuse its ID. |
| D69, D22 | With generation already enabled, a calendar-only task with zero lead becomes due at midnight. No other trigger fires. | At 00:04 the forecast is due. At 00:05 the nightly run creates one pending task. Restarting at 00:06 preserves the same task ID. With generation disabled, no task is created. |
| D68, D65 | At 00:30 UTC on January 2, open Tasks from New York against a UTC server with a pending calendar task due January 2. | The task is due today and completion defaults to January 2, even though the browser is still on January 1. A January 1 service cannot update the current meter. |
| D67, D20 | At 150 h physical with a 2,450 h offset, service is due at 2,700 h cumulative. Change the offset to 2,440 h. | Initially show 250 h physical, 2,700 h cumulative and 100 h remaining. After the change show 260 h physical, 2,700 h cumulative and 110 h remaining. The physical observation stays at 150 h. |
| D66, D65 | Replace a meter at 2,450 h with one starting at zero. Enter 150 h and complete a 100 h service using the prefill. | The editable field shows 150 h and the calculated total shows 2,600 h. The next cumulative threshold is 2,700 h. Confirming the prefill creates no additional observation. |
| D19, D20 | Configure three independent read-only Signal K meters for port, starboard and generator plus a manual meter with no path. | Manual entry works only on the manual meter. A stale generator feed remains read-only. Adjusting its offset leaves the raw value, timestamp, other meters and service records unchanged. |
| D65 | On a manual meter, start at 920 h and enter an actual 935 h for today's 100 h service. Test checked and unchecked separately. | Both record service at 935 h and forecast 1,035 h. Checked records one manual observation at 935 h even after retry. Unchecked leaves the meter at 920 h with its original timestamp. |
| D64 | Open Complete for a 100 h oil change due at 900 h with an existing meter reading of 920 h. Cancel, then reopen and confirm the defaults. | Both times the field starts at 920 h. Cancel leaves the task pending. Confirmation preserves its ID, records one service at 920 h and forecasts 1,020 h without writing another meter observation. No optional details are required. |
| D63 | Open Overdue when only one of five children of Annual Engine Service is overdue. | Hierarchy shows the parent for context and the overdue child. Flat shows just the child. Both views and the dashboard count one overdue task. |
| D62, D10 | Create Annual Engine Service with five pending children. Complete three and switch between Hierarchy and Flat. | Initially both views count six tasks. After three completions, both count three outstanding tasks and the parent shows 3 of 5 completed. Completing the remaining children leaves the parent pending until explicitly closed. |
| D61 | Save a default filter and sort on a phone. Open Tasks on a tablet with the same login, then switch to a separate helm account and finally sign out. | The same login retrieves both settings. The helm account and anonymous browser each see their own preferences. All sessions with equal access can still retrieve the same tasks. |
| D60, D100 | Save Critical Repairs as the default. Add an overdue inspection and a critical repair due tomorrow. On each size, search the tasks for two words that are in a title, a description, the name of a unit, the notes and a step of a job. Add a filter, change the sort and the view, and open a task. Save the filter with the text and without it, and text alone as the default. | Opening Tasks shows the repair. Opening Overdue from the dashboard shows the inspection. Reopening Tasks restores Critical Repairs with the same sort. Every task with both words is found and counted once. The job of the step is there for context, and a match out of sight is explained. The text stays until it is removed. Only the filter saved with it fills the search box and counts it as a change. Tasks opens with the default, and stays unfiltered once the box is emptied. |
| D59 | Open Tasks with an urgent task due now and a normal overdue task. Select due status first, then reopen Tasks. | Initially the urgent task appears first. After reopening, the overdue task appears first. Both retain their original priority and due status. |
| D58 | Record a USD 120 alternator repair in January under Port Engine. Move the alternator to Starboard Engine in March. | With subcomponents included, January now shows the repair only under Starboard Engine. Neither engine shows the repair in direct-only mode. The alternator and vessel each still show the same single USD 120 repair. |
| D57 | Record USD 300 on an engine and USD 40 on its pump’s impeller against one invoice | Show USD 340 and two services by default. Turning off Include subcomponents shows one service and USD 300. Preserve both component histories. |
| D51 | Correct a serial number aboard and an installation date on the same unit in the sandbox | Merge both changes automatically. If both sides instead changed the serial number to different values, show both values and the original for owner review. |
| D56 | Browse the six-unit electrical installation in the explorer tests | Count each inverter once under Electrical despite dual membership. Through the API, intersect DC and Forward to find both converters. Confirm that every appearance in the tree opens the same unit by ID. |
| D53 | Begin editing a service on a phone, rotate or resize across layout boundaries and save | Preserve the target and unsaved fields. Submit once. Verify the same completion and forecast from tablet and desktop views. |
| D82 | Open Tasks from the dashboard on a wide screen, choose three tasks in the list, then press Back | Each choice changes only the details. Back returns to the dashboard at once. Returning to Tasks opens the third task. |
| D83 | Give a pump that is part of an engine its own system, and open it from both places in the tree | The pump appears under the engine and under its own system. Both open the same record, and it counts as one unit. |
| D84 | Link Port Engine Hours to the port engine, which inherits a 250 h oil change and has a raw-water pump part with a 500 h impeller recommendation. Then record a hose replaced on the engine as one-off work. | Both schedules use Port Engine Hours without being bound by hand. The starboard engine, with no meter, stays unbound. The hose repair records 1,234 h, and neither schedule moves. |
| D85 | Two engines of one model with an oil-change recommendation, plus an owner-made schedule for the vessel | Schedules lists the oil change once, under the model, with both engines beneath it. The vessel schedule is listed under the vessel. |
| D86 | Give a monthly genset check the port engine's hour meter to read, and an oil change that counts port engine hours the genset's. Complete both today. | The check asks once, and the port meter gets the reading. The oil change asks for both meters, and only the port reading moves its due point. Neither is completed without the reading. |
| D87 | Add a genset hour meter read by hand with a monthly reminder. Read it on January 5 and February 3, then enter a forgotten reading from January 20. | The reminder is completed on January 5 and February 3, and is next due March 3. The forgotten reading completes nothing. |
| D52 | Open the dashboard with one critical overdue repair and one critical undated task | Show one overdue task and two critical issues. Opening either count returns the matching tasks. Completing the repair in a second client refreshes both counts. |
| D50 | Update a sandbox while the vessel receives a new service record | Transfer the sandbox additions without losing the vessel service. Detect conflicting edits against the original baseline and reject stale writes. Preserve the vessel’s generation setting. |
| D49, D48 | Populate a local sandbox twice, edit a record in the UI, then transfer and verify the reviewed data | Preserve the UI edit, document links and service credit. Resume a failed transfer without duplicate records. Leave generation disabled until explicitly enabled. |
| D45, D46, D47, D48 | Starting empty, an external agent uses an interview, a manual and a shared invoice to populate two engines through MCP | Verify the complete scenario in docs/mcp.md. The UI and REST API show the same IDs, links, baselines and forecasts. Repeating an interrupted run adds no duplicate equipment or services. |
| D44, D03 | Assign a pending task using the Resources API, then attempt to complete it with a generic PUT | Persist the assignment and reject the state change. Complete via the plugin route and verify the recorder, unchanged task ID, one schedule advance and a v2 change visible to a second client. |
| D43, D29 | Enter port oil service, starboard oil service, generator service and a pump replacement individually from one invoice | Expect four task IDs, one indexed invoice and four links. Retry the final save without adding a fifth task. Adding another report to the generator task leaves its service count unchanged. |
| D42 | Backfill a completed annual service without a date or prior baseline | History and export show one undated completion. No calendar deadline is inferred. Add an estimated date of 2026-05-10 and verify an estimated deadline of 2027-05-10. Correct to 2026-05-12 before generation and verify an actual baseline, revised deadline and unchanged task ID. |
| D41 | Assign a repair to a management company and record a yard invoice without a technician name | Preserve the company as assignee, the yard as sole performer and the entering user as recorder. Reject a list of performers. Allow a single independent mechanic to fill both roles on another task. |
| D40 | Capture a one-off vessel task with a title and no classifications | Save it as unclassified, unassessed and normal priority. Find it using the unassessed filter. Reject a custom category without changing the task. |
| D39 | Record a transmission leak as a repair with major severity and normal priority | Raise its priority to urgent. The category, severity and due point stay unchanged. Filtering for major repairs with urgent priority finds the task. |
| D38 | Monthly work starts January 1. Evaluate April 10 after downtime or repeated nightly runs. | In both cases show one task due January 1 with three additional missed dates. Complete April 10 and retain one service with that count. Forecast May 1. If entered May 12, May 1 is already due. |
| D35 | Create two variants of one manufacturer and model number, each with its own manual and service interval | Select one variant per engine. Changing the first variant’s interval affects only its installations. The second variant retains its manual, interval and forecasts. |
| D37 | Complete an annual May 1 task on April 20 or May 12 of the same year | In either case the next occurrence is May 1 of the following year. A separate elapsed one-year task instead follows the actual service anniversary. |
| D37 | Start a fixed monthly rule on January 31, 2027 | Due dates include February 28 and March 31. The shortened month does not permanently move the rule to the 28th. |
| D36 | Enable once for 30 active definitions with 12 usable baselines and 18 unresolved | Evaluate all 12 without individual confirmation. Show 18 missing-history reasons. Supply a baseline for one more and verify eligibility without toggling the global switch. |
| D34 | Extend a shared 100 h interval to 150 h with an assigned port task due at 1,000 h and no outstanding starboard work | Preview 1,050 h for port and recalculate starboard from its own baseline. Cancel to verify no changes. On confirmation, preserve port ID and assignment whether retaining 1,000 h or applying 1,050 h. Completing port at 1,010 h forecasts 1,160 h either way. |
| D33 | Two engines last serviced at 920 and 960 h inherit a 250 h procedure | Reject a port-only interval edit and retain forecasts of 1,170 and 1,210 h. Change the model interval to 200 h and verify forecasts of 1,120 and 1,160 h with the same definition IDs, meter bindings and service records. |
| D32 | Register two engines of a model with 15 recommendations, then retry inheritance | Expect 15 model templates and 30 linked definitions with no pending tasks. Add a sixteenth template and verify 32 definitions. Establish a baseline and service one engine without changing the other’s history or baseline. |
| D30, D31 | After clean shutdown, copy the complete plugin data directory to another path and start an isolated instance using the copy | Verify the same IDs, working file links, locator, cumulative reading and generation state. The next evaluation must not duplicate pending tasks. |
| D29 | Upload a manual, reference an external invoice and disconnect the vessel from the internet | Both remain searchable. The manual opens from the vessel server. The external invoice still shows its locator. Removing one of two links to a document leaves the other usable. |
| D28 | Link one USD 600 invoice to two completed tasks with costs of USD 250 and USD 350 | Export each amount once. An additional evidence link changes neither amount. The sum is USD 600. Keep a missing cost distinct from an explicit zero. |
| D27 | Undo an accidental oil change completion at 1,000 h when the previous service was at 900 h on a 100 h interval | Restore the same pending task due at 1,000 h. Remove the mistaken completion from history. Reevaluate without creating a second pending task. |
| D27 | A repaired transmission leaks again two weeks later | Create a linked pending follow-up. Keep the first repair completed, with its invoice and original service date. The follow-up is not a child of the closed repair. |
| D26, D25 | Correct a completed service from 920 h to 925 h and change its performer | History and export show one service under the original ID with the corrected performer and reading. A 100 h rule now forecasts 1,025 h. If work is already pending at 1,020 h, flag it for D25 review. Resolve by rescheduling and confirm the corrected service still appears exactly once. No prior version is exposed or retained as a revision. |
| D25 | A pending oil change is due at 1,000 h. A late invoice documents service at 975 h on a 100 h interval. | Show the proposed 1,075 h threshold without silently changing the pending task. Run each resolution separately and retry. Expect one service at 975 h and a next due point of 1,075 h. Verify the original task is respectively rescheduled, canceled or completed. |
| D24 | Return an assigned task to forecast at 985 h with a 20 h lead and 1,000 h due point | Restart and reconcile at 990 h. Keep it off the active list. At 1,000 h reactivate the same ID with notes and assignee intact. Reject another return at 1,000 h. |
| D23 | Due at 1,000 h with 20 h lead | At 979 h show a forecast only. At 980 h create one pending task due at 1,000 h. Alternatively create it manually at 950 h and assign it. At 980 h and 1,000 h retain its ID, original due point, notes and assignee. |
| D22 | With generation enabled, observe 999 h then 1,001 h for service due at 1,000 h | Create one pending task due at 1,000 h as soon as the reading is recorded. With a Signal K meter, that is when the crossing is read, at the latest that night. Race the crossing with nightly reconciliation, repeat the reading and restart. Verify one unchanged task ID. With generation off, create none until enablement or Run Now. |
| D21 | With a 7-day age limit and service due at 1,000 h, evaluate a 21-day-old reading | At 995 h show 5 h remaining as of the observation, stale status and no usage-triggered task. At 1,000 h generate one task despite staleness. A reached calendar deadline independently triggers the same occurrence. |
| D20 | Replace a physical meter at 2,450 h with one starting at zero. Service was last done at 2,400 h on a 100 h interval. | A decrease alone changes no offset or schedule. After confirmation, 49 h physical reads as 2,499 h cumulative. At 50 h, generate one task due at 2,500 h. Restart and retry confirmation without doubling the offset. |
| D20 | A replacement counter starts at 10 h when cumulative usage is 2,450 h | Offset is 2,440 h. A physical reading of 60 h means 2,500 h. Historical service readings remain unchanged. |
| D19 | Enter a mechanical meter manually and use a generator meter configured for Signal K with manual fallback during a sensor outage | Both readings can drive scheduling. The connected meter retains its path. A delayed sensor sample observed before the manual reading cannot supersede it. Backfilling an older service leaves the current reading unchanged. |
| D18 | Exercise one definition for each meter kind, including a custom cumulative quantity | For each, verify generation at equality and no generation just below threshold. Reject fractional cycles and incompatible source units. Switch distance display from nautical miles to kilometres and verify the same stored threshold and due status. |
| D17 | Share Port Engine Hours between engine oil and raw water pump definitions | At 1,000 h, oil last changed at 900 h on a 100 h interval is due. Pump service at 850 h on a 200 h interval is due at 1,050 h. Completing the oil change at 1,000 h moves only oil to 1,100 h. |
| D16 | Estimate the last service at 920 h with a 100 h interval and generation enabled | At 1,019 h show only the estimated forecast. At 1,020 h generate one pending task without confirmation. Reevaluate at 1,025 h and verify the same ID, estimated 1,020 h due point and observed 1,025 h reading. |
| D15 | Backfill service on 2026-10-15 with a 100 h / 12-month interval and no reading | Preserve one completion and forecast 2027-10-15 with unknown usage deadline. Enter an estimate of 920 h and display an estimated 1,020 h threshold. Correct to an actual 925 h and show 1,025 h without the estimate flag. Keep the same completion ID throughout. |
| D14 | Configure a 100 h generator service at 1,500 h with no history and generation off | Each choice leaves zero completed and zero generated tasks. On enablement, due now produces one pending task, a 1,500 h baseline forecasts 1,600 h, and unresolved reports missing history without generating work. Restart and verify the decision survives. |
| D13 | Skip a 100 h / 12-month service due at 1,000 h or 2026-12-01 | At 1,000 h in October, forecast 1,100 h or 2026-12-01. At 950 h on December 1 instead, forecast 1,000 h or 2027-12-01. At 1,210 h on December 1 instead, advance once to 1,100 h or 2027-12-01 and report still due. |
| D12 | Service at 900 h on 2026-01-10 with 100 h and 12-month intervals | Due at 1,000 h or 2027-01-10, whichever comes first. Test each threshold first and both together. Expect one pending instance. Completion at 1,015 h on 2027-01-12 forecasts 1,115 h or 2028-01-12. |
| D11 | Cancel a 100-hour service due at 1,000 h at a reading of 1,010 h | Reject a missing reason or choice. Skip forecasts 1,100 h even after retry. Suspend creates no work across restarts until resumed. With no intervening service, resumption restores work due at 1,000 h. Both paths preserve the prior service record. |
| D10 | Group port and starboard filter tasks under a propulsion job | Complete port and reject early parent closure. Complete or cancel starboard and verify the parent stays pending. Explicitly complete the parent. Only engines with a completed child receive service credit, once each. |
| D09 | Record a port engine oil change, electrical system inspection, engine room cleaning and vessel registration renewal | Accept each with its respective single target. Reject multiple targets and mismatched target IDs. The electrical inspection advances no individual equipment schedule. |
| D08 | Register Freshwater pump in Engine Room under Plumbing without a model | Accept the record. Reject a blank name, missing location or removal of the last system membership. Adding the model later preserves the pump ID and existing tasks. |
| D07 | Retire an engine with a completed inspection, overdue oil change and pending repair. Select only the repair for transfer. | The original definitions are inactive. The inspection stays with the old engine. The canceled oil change remains searchable with its reason and advances no interval. Only the repair transfers as pending. The new engine inherits no service baseline. |
| D06 | Replace the port engine, transfer its alternator, retire its starter and detach its pump | The new engine has a fresh ID. Alternator ID, schedule and service history survive. The starter is retired and the pump has no parent. Canceling before confirmation changes nothing. |
| D05 | Register Port Engine → Raw water pump → Impeller | Retrieve three distinct component IDs. Reject making the engine a child of the impeller and leave the hierarchy unchanged. |
| D03 | Two equally authorized users share a job | Either can complete it regardless of assignment. Preserve the recorder, assignee and actual performer independently. |
| D02 | Another vessel publishes the same meter path as self | Only self readings affect forecasts and task generation. |
| D01 | Disconnect internet access while retaining the vessel LAN | Open the app in a fresh browser, enter a service and retrieve it from another client. |
| D01 | Lose the server connection during a save | Show no unconfirmed success. After reconnecting, verify the outcome without duplicating the service. |
| D12, D17 | Port and starboard engines last serviced at 920 and 960 hours on a 100-hour interval | Thresholds are 1,020 and 1,060 hours. Completing port service at 1,020 advances only port to 1,120. |
| D22, D43 | Seven generator oil changes entered out of order, latest at 720 hours, interval 100 hours | At 805 hours show 15 hours remaining. With generation enabled and a usable baseline, evaluating at 820 then 835 leaves one pending job due at 820. Completion at 835 advances the threshold to 935. |
| D04, D45, D49 | Inspect the v1 package and run the initial setup workflow offline with local fixtures. | The app, provider, local references, MCP adapter and toolkit are present. No trip profiles, inventory, checklist engine or embedded document extraction are required. |
| D54, D55 | Build the webapp, load it at /signalk-shipkeeper/ and open a filtered deep link in a clean browser with no internet. | Verify a type-checked React and Mantine build, locally served assets and a working editor using both keyboard and touch. |
| D44, D48, D51 | Lose the acknowledgement of a component creation. Read the preallocated ID, then retry a specialized write after losing its response. | Find one component and one inherited definition per template. An identical retry returns the original committed IDs. A different payload under the same request ID fails. |
| D19, D65 | Call the completion operation with a manual meter update on a read-only feed, including while it is stale. | Reject the combined write with no partial completion. Complete separately using historical evidence. Verify the live path, observation time and offset stay unchanged. |
| D12, D15, D36, D42 | Backfill an undated service with a usable reading of 920 h on a 100 h interval and no other baseline. | Retain the undated service. Forecast 1,020 h, leave elapsed calendar timing unknown and never substitute the entry date. |
| D14, D36, D37 | Configure a fixed annual appointment with a first date but no completion history. Enable generation on that date. | The fixed date supplies the first due point. Create one pending instance without inventing a prior completion. |
| D25, D26 | Correct a completed service with a pending successor. Choose cancellation of obsolete work and retry. | The original completion keeps its ID, the obsolete successor is canceled and the correction earns no second service credit. |
| D88 | Last night the port meter read 900 h. The engine now shows 908 h in Signal K. Open the completion dialog of a port task, let the engine reach 908.5 h, then confirm. Repeat with the engine off, without a history provider, and with a counter that shows 4 h. | The dialog shows 908 h and its time. The service and the meter both get 908 h. With the engine off, the history still gives 908.5 h. With neither source, the last stored reading is offered. The 4 h is pointed out, not filled in. |
| D89, D27 | Add a photo of a leak to an open engine task. Complete the task with an invoice, then undo the completion. | The photo shows on the task and on the engine from the start. After completion both documents are in the history and on the engine. After the undo only the photo is left on both, and the invoice is still in the index. |
| D90 | On a phone and with a mouse, open the explanation of severity in the task form. Press Escape. | It names each level by where the boat could still go. Escape closes only the explanation, and the entries stay. The task page, the schedule and the filters explain both too. |
| D91 | Scroll a long list on every tab to its end, change the sort, then make the window very low. Open the last schedule from a link, with the due dates arriving late. | The heading, buttons and filters do not move, and the last entry can be read. The new order starts at its first entry. The schedule stays in sight. In the low window everything scrolls, and all of it can be reached. |
| D92 | On a computer that prefers light and lets guests look, open Settings in a new browser while its server settings cannot be loaded. Choose Light and reload. Then open **Account** at the foot of the sidebar and sign in. | ShipKeeper starts in Dark, which Settings shows as chosen. The light theme stays after the reload. **Account** says that a guest can view records and offers **Sign in**, which comes back to the same page. The sidebar then shows the name, and opening it offers **Switch user**, which asks for the other account and comes back too. |
| D93 | Copy the link of an uploaded photo over plain HTTP and paste it into a Markdown document that also links to a task. Upload that, read it on a phone, choose the photo and go back. Then remove the photo. | The photo shows in the text, without anything moving as it loads, and opens its document in the app. Back returns to the same place. The task opens in the app too. After the removal its description says that the document is gone. An address that is not a page of ShipKeeper neither leads anywhere nor is fetched. |
| D94, D78 | With 130 services, scroll the history to its end on each size. Open one far down, go back, then reload. Meanwhile add, correct and remove services elsewhere. At the top, select all and export. Repeat with the connection failing at the end of the list. | Every service appears once, without page buttons. The list returns to the same place, and what is being read does not move. The export has all 130. After the failure the loaded services stay, and **Try again** loads the rest. |
| D94, D62, D63, D71 | With 123 outstanding tasks, among them a job with 70 steps, one of which has 12 of its own, scroll Tasks to its end in Hierarchy and Flat on each size. Close the job, and filter to its steps. Open a task far down, go back, then reload. Meanwhile complete, cancel and add tasks. Do the same with 120 canceled tasks and 230 past runs. Then keep the runs for less time. | Every task appears once, in the order of the whole list, with each job once above all its steps. Progress and totals stay right, and a job shown for context is not counted. Nothing is skipped or repeated after a change. Each list returns to the same place. Only the runs that are kept remain. More of them load only on request, so that what follows them can be reached. |
| D96 | With 45 documents of five types, one with a comma and one spelled both Invoice and invoice, choose two types and search on each size. Reload, open a match and go back. Add a document of another type, then change the type of a listed one. Open an address with a type that no document has. | Only documents that match the text and have either type are listed, and both spellings count as one type. The filter stays through the reload and the way back. The new document is listed. A message says that the changed one left the list, and it stays open. The unused type is named as not in use, with a way to show everything. |
| D97, D63, D78, D94 | Enter a yearly service, then three steps with its date and one with an earlier date, one of the steps with a step of its own. Complete a step of an open job, and add a service without a date. Open the history, then the job and its nested step. Compare both views on each size, close the job, filter to one step, and select the job and two of its steps. Select all and export. Do the same with a job of 60 steps that is scrolled past, left and returned to. Open a service that is in a closed job. | Every job starts closed, also those that load later, and one that was opened stays open. Filtered, the matches are in sight. Opened, Hierarchy shows every step under its job. Flat shows the steps with the same date right after it, and the earlier one at its own date. Totals are the same in both, and the open job is in none of them. Selecting the job selects one service, and once closed it says how many are selected inside. A closed job also says that the open service is inside. The export has each service once, in the order of Flat. Nothing is skipped or repeated while scrolling, and the list returns to the same place. |
| D98, D29, D41, D77 | Record a job that a diver did and a yard billed. Name the yard on the bill. On each size, open both people, then see all documents of the yard, search among them, reload and go back. Complete a task: add a document before and after choosing who did it, choose another sender for a third, then change who did it. Add one to an open task. Try to remove the yard. Upgrade an older database, repeat an edit from a client that does not know the field, and carry the records through the setup toolkit. | The bill is listed under the yard and not under the diver. The filter stays in the address. The documents without a choice of their own follow who did the work, and the third keeps its sender. The one of the open task names nobody. The yard stays, with the number of its documents. The upgraded documents are intact and name nobody, the older client clears nothing, and both installations of the toolkit agree. |
| D99, D78, D94, D97 | With 122 services, some with long titles, open the history on each size in both views. Start an export, leave out costs and choose to select services. Tick some, filter, open one, go to another screen and back. Cancel the export, let it fail, then let it work. Stop with two and with four selected. Repeat far down the list and with the keyboard alone, and reload while picking. | There are no boxes until then, and no gap for them. The bar is there from the start, and the first tick moves nothing. The selection lasts through all of it, and costs stay left out of that export. Stopping hides the boxes and clears the selection, and asks first with four that were not exported. What is being read stays in place, also after the reload, which ends picking. The focus goes to the bar and back to **Export**. |
| D100, D56, D78 | Record a service whose notes name a symptom, an open task with a note, a canceled task with a reason and a retired unit. Search for words in another order than they were written, one of them only in the notes. On each size, do the same in the history, and export what it finds. | Every record with all the words is found, in any order and across its fields, and none that lacks one. A match that is only in the notes says so, with the text around it, and one in the title says nothing. The export has the services that the search lists. Finding equipment says how many retired units it left out. |
| D101, D102, D45, D47 | List the tools for a writer and for a reader. With 123 tasks and a few of everything else, call every tool that lists something, page by page and with whole records. Send a record back as it was read, then with a field changed that only ShipKeeper sets. Compare with REST and with the Signal K resources. | The lists of tools stay within their limits. Every page says which rows it has and whether there is more, and all pages together have each row once. Rows are short, name people and equipment, and have no revision. Whole records are the ones that REST gives, which still sends complete lists. The record is accepted, and the changed field refused. |
| D103, D07, D45 | Given a symptom, search everything on a boat with equipment, open, returned, completed and canceled tasks, schedules and documents. Read about the unit, retire it with a replacement and read about both. Search for two words that are never together. | Each kind of record is found in every state, with a total. The unit is shown with its place, parts, work, the meter that it counts on, what is due and its documents, each capped with a total. The retired unit keeps its history and names its replacement, which names it back. The search says how many records have each word alone. |
| D104, D29, D47 | Store a PDF of 30 pages, one with scanned pages among others, a damaged one, one with a password, one that unpacks to hundreds of megabytes, a text file and a photo. As an account that may only read, find words in each and read the pages. Repeat with little time allowed, and with several requests at once. Do the same from the packed plugin, without the development packages. | The text comes by page, with where to go on, and the words with the page they are on. Pages without text are named each time, and never pass for pages without the words. The damaged, the protected and the photo are refused with the reason. The one that is too much is stopped while the server goes on answering. What was read in time is kept, and the next request goes on from there. |
| D70, D69, D19 | With generation enabled, copy the records of a server that read its meters today and found nothing to one with a history provider. Start it, or choose Run Now. Repeat Run Now with a provider that does not answer for one meter, and stop the plugin meanwhile. | Two minutes after startup every meter has its reading. Run Now reads them at once and creates the work that is due in the same run. With the slow provider it finishes after 20 seconds, says that a meter is missing and evaluates that meter's schedules when the reading arrives. Stopping ends the request without a run, and keeps the readings made. |
| D36, D70, D19 | With generation off, run an engine past a due point, start the server and turn generation on within two minutes. Repeat with a history provider that does not answer or has not started, with someone else changing the settings meanwhile, and stop the plugin meanwhile. | The confirmation counts the work that has come due, and the run creates it. Without the history, turning on finishes within 20 seconds, says that a meter is missing and evaluates its schedules when the reading arrives. A change or a stop meanwhile leaves generation off without a run. |
| D105, D101, D45, D47 | List the tools for a writer and for a reader, and compare both with the reference. Look up several that are not in the list, then run one that reads, one that writes and one that deletes. Try each with the wrong run tool, by its own name, with a wrong argument and from the account that may only read. | Every tool is either in the list or named with the tool that runs it, and the lists stay within their limits. The reader sees no tool that writes, nor the name of one, and gets nowhere with one. The wrong run tool changes nothing and names the right one. A tool run this way gives the same results, pages and field errors as one in the list. |
| D106, D103, D56 | Enter services, open and canceled tasks and schedules for nested systems and locations, for a unit in two systems, for one that is then retired and for the vessel. List each by system, by location and by both. Read about a unit whose systems and assembly have open tasks, then retire it and read again. | Each list has the work on the place, on those beneath it and on all their units, once each, with matching totals. The retired unit is among them, and the unit in two systems is found under both. Asking for work on a system itself still gives only that. The overview shows the related tasks apart from those of the unit, says that they are not on it, and keeps them once it is retired. |
| D107, D90, D102 | List the schedules without a severity and those with a given one, over MCP and as a Signal K resource. Give one a severity and list again. With the toolkit, report the gaps of a sandbox that has schedules and tasks without one, then set them all. | Only those that fit are listed, and a short row says which severity it has. The report has one line with both numbers, worded as a question for the owner. Paused and retired schedules and finished tasks do not count. Once all have one, the line is gone. |
| D108, D103, D104 | Store a long Markdown file that names a part only near its end, a text file with that part in its title, a PDF, a photo, a file that is too large and one that is then deleted from the disk. Search everything for the part, for one word of a title with one inside, and for a word that nothing has. | The Markdown file is found, with the text around the word and the part to read, after the one found by its title. The totals and the numbers for each word include both. The result says how many PDFs it did not look inside and which text files it left out. |
| D109, D104, D29, D47 | Store a photo of 12 million pixels with large and very small lettering, the same photo taken with the camera held in each of the eight ways, a clear PNG drawing, a WebP and one file of each kind that cannot be shown. As an account that may only read, look at each, then at one part. Do the same with small files that claim to be huge, with cut and changed ones, with little time, with little memory free and with several requests at once, and from the packed plugin. | The picture fits within its limits and is upright. The large lettering can be read at once, and the small in the part. What cannot be shown is named, with what to do instead. A forged file is refused before it is unpacked, a changed one is shown or refused, and the server goes on. PDFs and pictures take turns. |
| D110, D06, D50, D100 | Upgrade a database that has units with all that refers to them, and start again. Give a unit notes and one link of each kind, one of them to nothing, in the webapp on each size and theme and over the API. Edit it from a client that does not know the fields. Search for a word of the notes. Replace the unit, keeping one link. Carry it through the setup toolkit, with changes on either side. | Every unit is there as before, without notes or links, and the second start changes nothing. Both are kept by the older client and shown whole. A wrong link is marked in its row, and nothing else that was typed is lost. The search finds the unit and quotes the notes. The old unit keeps its notes and links, and the new one has the link that was kept. Both installations agree, and a change on both sides is asked about. |
| D111, D110, D100, D105 | Link two units to one device of a wiring plugin that is not there, retire one of them, and link a third unit to another device. As an account that may only read, ask for both devices and one that nothing links to, over REST and MCP. Search for the bare ID of a device, for the label of a link, and for a name with part of it in brackets. Do the last also in the webapp, in the equipment list and in the boxes that choose from a list. | There is an answer for each device, in order. The first has both units and says which one is retired. The one without a unit says that no link is recorded. The searches find the units and quote the link. Brackets and quotation marks around a word make no difference, and a search for them alone does not find everything. The server's instructions say to trace a circuit in the owner's wiring records, if there are any, and everything works without them (D119). |
| D112, D113, D29 | Upgrade a database with stored Markdown files of every kind: with Windows line ends, with a mark at the start, in another encoding, above 1 MB, changed on the disk and gone from it. Start again. Upload Markdown with and without saying whether it is read only. Edit it as a whole and by passages, from an older version, with a passage that occurs twice, and over MCP. Send the first upload again. Delete it. | What can be kept byte for byte is in the database with its digest, and every other file is as it was. The second start changes nothing. Nothing that is read only is changed. Each save is a version that says who, when and whether an agent. A refused one leaves the text alone. The repeated upload gives the same document. No text is left after the deletion. |
| D114, D113, D93 | On each size, open the ways to add a document with a finger and with the keyboard. Choose a type that is in use and name a new one. Write a note, edit it, look at what changed and restore the first version. Switch to the source and back. Edit a text with line breaks, one with a comment, a footnote or front matter, and one with pictures from ShipKeeper and from outside. Let someone else save meanwhile. | There is one button with three choices, and the keyboard comes back to it. Every type is offered, whatever is chosen. The stored text is what was typed. A text that the formatted view would change opens as source. Tidied formatting is a version of its own. No request leaves for another server. Someone else's change is shown before the choice between the two, and both stay in the versions. |
| D113, D51, D49 | With the toolkit, populate a Markdown file that can be edited and one that is read only. Transfer them. Edit the text in the sandbox, then on the boat, then on both. Give each entry another file. | Both servers have the same texts and settings. An edit on one side arrives as a new version, and an edit on both is asked about. The text that is read only is never replaced. |
| D115, D112, D52 | On each size, log an incident from the dashboard with only a title. Say what happened, name a pump and suspect a cause. Add a note, edit it, add a task from the incident and complete it. Look at the dashboard, the pump, its engine, their system and place, and the task. Close the incident with another task open. Move a note to another incident, delete one, and delete an incident. | The time is filled in, and nothing else is made up. A cause without a text is refused. The task starts with the pump and comes back to the incident, and is listed among the notes by its date once it is done, the newest first. The incident is on every page named, and leaves the dashboard when it is closed, after a hint about the open task. Notes are deleted with all versions, and tasks and documents stay. |
| D115, D113, D51, D49 | With the toolkit, populate two incidents with several notes each, some of them on one day and one from a file with a table. Populate again. Transfer them, and lose the connection at each note in turn. Edit a text in the sandbox, then on the boat, then on both. Add a note aboard, pull and start a new round. Move a note, delete one, and delete an incident in the sandbox. Name a task that isn't sent, a document that was deleted aboard, and one marked as private. | Both servers have the same incidents, links and texts, byte for byte, with the notes of a day in the order of the list. The second run changes nothing. No note is there twice. An edit on one side is kept and named, and one on both is asked about. A move arrives, and a deletion never does. The incident goes without the link that can't be made, which is said. A private document is refused. |
| D115, D07, D81, D110 | Upgrade a database with documents linked to models, recommendations and tasks. Give incidents a moment, only a day and neither. Let them name a unit that is then retired and replaced, and try to delete what they name. Link a mistaken service entry and delete it. | Every link is as it was. The day follows from the moment, in the time zone aboard. The incident stays with the retired unit. A deletion says that incidents refer to the record. The deleted entry leaves the incident. |
| D116, D115, D105, D103 | As an agent, open an incident for a pump, add a note, replace a passage in it, suspect a cause and read it all back. Search for a word that only a note has. Repeat with an account that may only read. Move a service in which nothing was done to an incident or a task: one that was entered as past service, one that began as a task, one with a follow-up, and one that counted for a schedule, with and without an open task. | Each version says that an agent saved it. The search names the note and its part. The overview of the pump and the dashboard list the incident. The account that may only read sees everything and changes nothing. The tool list and the instructions stay within their limits. Nothing that such an entry held is lost on the way. |
| D120, D116, D110, D105 | As an agent, read a unit, a schedule, an incident and a task that refer to others, one of them retired, and send each back as it came. Read an incident with ten notes, one of them longer than an answer, and change a passage in it. Repeat with an account that may only read. | Each ID that has a name comes with it, and tasks with their state. The records are saved, and nothing of the names is. Over REST the records are as before. The notes come whole and in order, none twice and none missing, and the parts of the long one make up its text. |
| D117, D113, D93, D29 | On each size and theme, open a long Markdown text, a photo, a drawing and a panorama. Open the viewer with either button, and that of an image also with a click on its thumbnail, and close it. Try texts that start with a heading, a long paragraph, a deep list, a wide table or code, one with links and pictures, one kept as a file, one with only comments and one above 1 MB. Try a CSV, a log, an HTML page, a text in an old encoding, one of 30 MB in a single line and a photo that is named as a text. Try an image that is damaged, one that is no image and one that is too large. Hold back a download, then let it fail. Repeat with an account that may only read. | The description comes first. The preview has seven whole lines at most, and says if there is more. A thumbnail is at most 125 px high, keeps its proportions and stays within the panel. The focus returns to the button that was used, or to **View** after a click on the thumbnail. A double click opens the viewer once. Nothing in the preview loads or takes the keyboard. Nothing moves when the preview of an image or of a long text arrives. A very large image waits until someone views it. A text other than Markdown is shown as written, nothing in it runs, and only its start is read. Its button is **Open file**. What cannot be shown says why, without a button that leads nowhere. No other kind of document has a preview. |
| D118, D57, D93 | On each size and theme, open an engine that has retired subcomponents, tasks, services, an incident, a document and costs. Close every section, reload, and open another unit. Do it with the keyboard, in large text, with storage that is blocked or holds nonsense, and with an account that may only read. Let the sections fail to load, and let the deletion of a meter fail, while they are closed. Show the retired subcomponents, open one and go back. Follow a link in a document, close sections on the page it leads to and go back. Open a unit whose subcomponents are all retired. | Everything starts open. A closed section keeps its heading, count, link and action, and stays closed for every unit in that browser. The page stays where the person clicked. What failed is said in the closed section. Retired subcomponents are listed only when asked, the count is that of those listed, and the choice is there after Back but not on another unit. A unit whose subcomponents are all retired says how many are hidden. Back opens the document again, in its section. |
| D118, D93 | On a computer and a small phone, open a task with steps, a service, a system, a location, an equipment type, a recommendation, a meter, a schedule, the schedules of a model, a recommendation and a unit, a document, a person and an incident. Close every section that lists records and reload. Let what they list fail to load. Begin an entry in a section, open a note, and close and open their sections. Close a section while a change made in it is under way, and let that fail. Follow a link in a document, close its section and go back. | Facts, descriptions, forms and ways to remove a record have no arrow. A closed section keeps its heading and count, and stays closed on that kind of page only. It says what could not be loaded and how the change ended, with what is left to do. The entry and the note are as they were. Back opens the document again, in its section. |
| D118, D47 | On the page of each kind of record, add to each section that can be added to, while it is open and while it is closed. Do it with the keyboard, on the smallest phone, in a wide font and in large text. Link something that is there already from a closed section, begin it, close the section and use the button again. Add a document and a task from a closed section. Look at empty sections. Do it with an account that may only read, while a change is being saved, and without a connection. | Each has one button in its heading, which looks the same everywhere, and none in its content. It is beside the heading wherever there is room. Linking opens the section with the keyboard in its field, and nothing that was begun is lost. What opens a page or a dialog leaves the section closed, and its count goes up. Afterwards the keyboard is at the button again. An empty section says so and has no button of its own. A reader has no such button, and what cannot be saved now is off. |
| D119, D111, D110 | On a server that never had signalk-wiring, ask for the units of a device, read the server's instructions and replace a unit that has links without sending any for the new one. | The answer says that no link is recorded, and to search by name. The instructions say to trace a circuit in the owner's wiring records, if there are any, and name no plugin as required. The replacement goes through, and the result says which links were left behind and what to do about them. No package is required for any of it. |
| D121, D28, D52, D77, D90, D107 | With automatic tasks off, enter an open task of major severity. Then add two tasks without a severity, a critical schedule and one without a severity that are overdue, and a minor one that is due today. Record a yard visit of USD 900 to a system, with steps on both engines, one of them a step of a step. Give one step a cost, and one engine a service of its own for USD 100. Export the services of that engine as CSV and PDF, with and without costs. Repeat the reads as an agent. | At first the dashboard says that nothing is overdue and that there are no critical issues, without another line. Then it still counts no overdue and no critical task, and says beside that how many schedules and tasks those counts leave out, with links to them. The unit counts the critical schedule. The visit is in the costs of the system once, and in those of neither engine, which each report it apart with its amount. The PDF gives its amount and the CSV marks its steps, both without its name, and neither has anything about it without costs. An agent reads the same in words at the start of each answer. |
| D122, D26, D09, D28 | Correct what a finished one-off service was for, from one unit to another and to a retired one with the same name. Repeat with a reading from the first unit's meter, with a job and its steps, while someone else corrects it, over MCP, and in `setup.json` after it was entered. Try the same for work from a schedule. Open the edit form of the finished work. | It remains one service. Its costs and documents are in the totals and lists of the new unit alone. The reading stays until someone changes it, and the form says whose meter it is from. The steps, the follow-up and the incident keep their equipment. The two units are told apart. Work from a schedule is refused with the reason, and its form says so in place of the field. The edit form has no field that cannot be saved. |
| D123, D62, D63, D94 | Open Tasks on each size and theme with one-off tasks only. Then let automatic tasks make some, one of them with a one-off step, and put more than 50 tasks under each root. Scroll to the end, close and open either root and both, with the keyboard too, then search, choose Flat, reload, go to another page and back. Open a task by a link while its root is closed. Meanwhile add tasks and complete the last scheduled one. Look at it in large text at 320 px. | Every task appears once, under the root of its job. The counts add up to the total, and an empty root says 0 without an arrow. Nothing moves when more loads. With both roots closed nothing more is read, and with the first closed the second is reached in one request. A closed root stays closed and says that the open task is inside. The page returns to the same place, and titles stay readable. |
| D124, D70, D72, D36, D94, D118 | On each size and theme, open Settings with automatic tasks off, some work due and many past runs. Preview, then choose Run Now, cancel, and choose it again. Repeat with a meter that does not answer, with a failure, and while someone turns the switch off. Let a night, a reading and a restart pass, then turn automatic tasks on. Do it with the keyboard, and as someone who may only read. Open the past runs, and follow the links to them. | Preview and results open in a dialog that scrolls, closes and gives the focus back. Before a run while off, the webapp says how many tasks it adds, and asks nothing if there are none. It creates each once, also for a meter that answers a minute later, and nothing starts by itself after that. The messages about missing meters and failures promise no check that will not come. The next run clears a failure. The past runs start closed, are read only once opened, and leave what follows within reach. The old address leads to Settings. A reader can preview and not run. |
| D125, D39, D90, D59 | With automatic tasks off, run for schedules that are critical, major, minor and unassessed, some due today, one years ago and one by a meter that passed the due point weeks before. Preview and run on day 30 and on day 31, and again on that day. Set one raised task back to normal, and run. Empty the setting, enter 0, and look at it as someone who may only read. Edit a task while a run raises it. Turn automatic tasks on. Update from an earlier version, and send another round of the setup toolkit. | On day 31 the critical and major tasks go from normal to high, and no other task or schedule changes. The preview names them and stores nothing. The result, the past run and the task say so, on each size. The one set back stays normal for good. An empty field raises nothing, and 0 is refused. What was typed in the form is kept. A backlog is not raised on its first day. Existing records are unchanged after the update, and the toolkit neither sets a raised task back nor asks about it. |
| D126, D01, D10, D59, D62, D86, D92, D115 | Open the panel in a chart plotter, at the width of a phone and of a drawer. Sort the tasks in all orders, complete one with a reading, one that asks for a reading and a job after its last step, and add a task. Log an incident, add a note to an older one, and close it with a cause and a note while someone else changes it and an answer is lost. Hide the panel with entries in a form. Open the full app from it. Repeat with a plotter that has only panels and buttons, with a read-only account, signed out and without a connection. | The orders are those of the webapp, and a completed task has the record that the webapp would make. Steps are on the page of their job. The incident touched last comes first, and a log entered at once keeps its order. The change of the other person is shown before anything replaces it, and the note is there once. Entries stay, a hidden panel has no connection, and it is up to date when it is shown. The full app opens in one window, and says what cannot be done in it. The theme follows the plotter, and that of the webapp stays. The number on the button is that of the critical tasks. The lesser plotter misses only what it cannot show. |
| D128, D129, D29, D57, D89, D06, D49 | Upgrade a database of the first release that holds links of every kind. On each size, add a photo, a text and an existing document to a unit without a model. Link the manual of a model to one of its units as well, and a paper to a part of that unit. Remove links from both sides. Look at a list with an image, a note and a PDF, also on the smallest phone and in a wide font. Try to delete the unit and the document, and replace the unit. Do the same over MCP and in `setup.json`, with a change aboard in between. | Every earlier link is as it was. The unit lists the manual first, then its own documents, those of its work and those of its part, each once and with its reasons. Removing one link leaves the others. The button of each document says whether it opens an image, a note or another document, and all buttons of a list are equally wide. Neither can be deleted while they are linked. The documents stay with the old unit. An agent that finds the note learns which unit it is about. The toolkit links each document once, and keeps what the crew linked. |

## Boundary cases

How the rules apply in cases the decisions do not name directly.

| Situation | Interpretation |
|---|---|
| Two pieces of historical evidence lack enough information to order them | Keep both. Use only a defensible baseline for each of date and usage. If a choice would change service credit and cannot be established, show the ambiguity for the owner to resolve. Never sort by entry time to invent the order of services. |
| A historical reading could belong to either side of a meter replacement | Ask which counter was in use, or leave the reading unknown. Never apply today's offset silently. |
| An inherited usage recommendation has no meter yet | Create its schedule and report the missing meter until one of its kind exists on the unit or a unit above it, which binds it at once (D84). Evaluate any calendar interval on its own. Never make up a zero reading. |
| A job and one of its steps are for equipment being retired | Apply the replacement plan in one write, and check the resulting task tree before committing. Retiring a unit never closes a job that still has open steps. Show unresolved transfers before confirmation. |
| A task returned to the forecast belongs to a schedule being retired | Include it in the review of outstanding tasks. The retired schedule never reactivates it. Keep the original service records, and never transfer a retired unit's baseline. |
| An advance task is below both thresholds of a combined rule | Offer Return to forecast. A skip cannot consume a threshold that has not been reached (D13). |
| A stale reading is below the due threshold but inside the lead window | Keep the D21 uncertainty visible. A stale reading alone never creates advance work. Evaluate a usable calendar threshold separately. |
| The signed-in account changes while a history selection is active | Drop the export selection and check authorization again. Take evidence from the final authorized task IDs, and honor exclusions in every output. |
