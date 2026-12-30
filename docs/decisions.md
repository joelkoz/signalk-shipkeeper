# ShipKeeper design decisions

## Starting point

The owner selected the name ShipKeeper and package directory signalk-shipkeeper for a community Signal K plugin. The source brief is draft 0.8 dated December 18, 2026 ([SignalK-Maintenance-Design-Brief.md](SignalK-Maintenance-Design-Brief.md)), kept as the project's first brainstorm.

D01 to D79 come from the design interview, held in ChatGPT. Each shows the question as asked, the options offered with the owner's choice marked, and anything else the interview recorded. The questions and options were reconstructed from that interview afterwards and are paraphrased. **Decision** is the rule that was adopted. D80 onward were settled while ShipKeeper was being built, and record their reasons directly.

Two answers changed later in the interview. D45 brought MCP into the first release, which changed D04. The discussion after D66 added the read-only Signal K mode to D19. On December 22, 2026 the owner changed how connected meters are read, which amended D19, D21, D22 and D69.

| Decisions | Topic |
|---|---|
| D01–D04 | Access and release scope |
| D05–D10 | Equipment and task structure |
| D11–D16 | Intervals and service baselines |
| D17–D21 | Meter sources and readings |
| D22–D27 | Generation and corrections |
| D28–D31 | Costs, documents and storage |
| D32–D38 | Model recommendations and recurrence |
| D39–D43 | Classification and service history |
| D44–D51 | Signal K, MCP and setup |
| D52–D58 | Web app and equipment views |
| D59–D67 | Work lists and completion |
| D68–D73 | Nightly processing and failures |
| D74–D79 | Exports and privacy |
| D80–D99 | Settled during implementation |
| D100–D111 | Searching, notes and links on equipment, and MCP for agents |
| D112–D128 | Texts with versions, incidents, sections that close, optional wiring records, names beside IDs, counts that say what they leave out, corrections of finished work, the roots of the task list, automatic tasks in Settings, raising the priority of overdue work, a panel beside the chart, what an agent asks during a setup, and documents of one unit |

## D01 · Server-connected clients (accepted)

**Question.** When the boat has no internet connection, must the client still be able to reach the vessel's Signal K server?

- **A. Use ShipKeeper over the boat's network without internet. Require a connection to Signal K.** (chosen)
- B. Allow disconnected viewing of previously synchronized data.
- C. Allow disconnected viewing and editing, then synchronize changes on reconnection.

**Decision.** The owner selected A for v1. Internet access is optional. Clients require connectivity to the vessel’s Signal K server. No disconnected data replica or synchronization engine is required.

## D02 · One vessel per installation (accepted)

**Question.** Should one ShipKeeper installation manage one vessel or a fleet?

- **A. Manage one vessel per installation.** (chosen)
- B. Manage several vessels in one installation.

**Decision.** The owner selected A. Each installation manages only `vessels.self`. Fleet management is outside v1.

## D03 · Shared access (accepted)

**Question.** Should everyone authorized to use ShipKeeper have the same access, or should ShipKeeper distinguish roles and individual permissions?

- **A. Give authorized users shared access.** (chosen)
- B. Define roles with different permissions.
- C. Control permissions in finer detail.

**From the interview.** Access and service attribution are separate. The person entering a service record may be different from the person who did the work.

**Decision.** The owner selected A. ShipKeeper adds no role or permission tiers. Signal K access controls still apply. Assignment and performance describe the work and confer no privileges.

## D04 · Maintenance core (accepted)

**Question.** How much of the maintenance system should ship in v1?

- **A. Start with core maintenance management.** (chosen)
- B. Add departure profiles and checklists.
- C. Also include inventory, replenishment and an operational Model Context Protocol (MCP) server.

**From the interview.** Core maintenance covered the equipment catalog, systems, locations, recurring definitions, individual tasks, scheduling, service history and backfill, people, providers and documents. It also included the web app, Signal K resources, REST, WebSockets and OpenAPI documentation.

**Later change.** D45 added a working MCP server as the last phase of v1. Departure profiles, checklists, inventory and replenishment remained deferred.

**Decision.** The owner selected A. See REQUIREMENTS.md for the release boundary. D45 supersedes the original deferral of a running MCP server. Defer the departure and inventory workflows in brief scenarios 2, 4 and 8.

## D05 · Physical assemblies (accepted)

**Question.** How should ShipKeeper represent an engine, the parts installed on it and the parts inside those assemblies?

- A. Keep a flat list of components.
- **B. Allow any depth of nesting, with at most one physical parent per component.** (chosen)
- C. Allow a component to have several physical parents.

**From the interview.** A component's place in an assembly is independent of its location and the systems it belongs to.

**Decision.** The owner selected B. A physical component may have zero or one parent and any number of children. There is no fixed depth limit. This hierarchy is independent of the location and system trees.

## D06 · Guided replacement (accepted)

**Question.** When replacing an engine, what happens to its alternator, starter and other installed parts?

- A. Have the owner reassign each part manually.
- **B. Guide the owner through choosing which parts to transfer, retire or detach.** (chosen)
- C. Transfer the children automatically.

**From the interview.** A transferred part keeps its identity, service history and schedule. The next question covers work still open on retired equipment.

**Decision.** The owner selected B. Review child components and choose transfer, retirement or detachment during replacement. Preserve transferred component identities, schedules and history.

## D07 · Retirement and outstanding tasks (accepted)

**Question.** When a component is retired, should ShipKeeper stop its recurring work and cancel pending tasks unless the owner chooses to transfer them?

**From the interview.** Yes. Deactivate the recurring definitions and default pending work to canceled with the reason “Component retired.” The owner can transfer selected pending tasks. Completed work stays with the original component. The replacement starts with its own baselines and model recommendations. A cancellation never counts as service.

**Decision.** Deactivate retired equipment’s recurring definitions. Cancel pending tasks by default with reason `Component retired` and allow selected pending tasks to transfer. Retain canceled tasks without service credit. Preserve completed work on the original unit. Give the replacement independent schedules based on its model.

## D08 · Minimum component information (accepted)

**Question.** What must the owner supply to add an installed component, including a subassembly?

- A. A name.
- B. A name and a location.
- **C. A name, a location and at least one system.** (chosen)

**Decision.** The owner selected C. Require a name, one location and at least one system for each installed component. Allow manufacturer and model identification later.

## D09 · One target per task (accepted)

**Question.** Can a task apply to a whole system, a location or the vessel, and can it have several targets?

- A. Allow components only.
- **B. Choose exactly one component, system, location or vessel.** (chosen)
- C. Allow multiple targets on one task.

**Decision.** The owner selected B. Target one component, system, location or the vessel itself. A task cannot directly target both engines.

## D10 · Explicit parent closure (accepted)

**Question.** When a job has child tasks, who decides that the parent is complete?

- A. Close it automatically when all children are complete or canceled.
- **B. Require manual closure once all children are complete or canceled.** (chosen)
- C. Allow manual closure at any time.

**Decision.** The owner selected B. All children must be completed or canceled before the user can close the parent. The last child never closes it automatically.

## D11 · Recurring cancellation (accepted)

**Question.** A generator oil change was due at 1,000 hours. At 1,010 hours the owner cancels it without changing the oil. What should the scheduler do?

- A. Generate the overdue task again.
- B. Skip this occurrence and advance to 1,100 hours.
- C. Suspend the recurring definition.
- **D. Let the owner choose between skipping the occurrence and suspending the definition.** (chosen)

**From the interview.** Record the cancellation reason. Neither choice creates a service record.

**Decision.** The owner selected D. Require a reason and a choice between skipping one scheduled occurrence and suspending generation for that definition. Neither counts as completed service.

## D12 · Combined service intervals (accepted)

**Question.** How should ShipKeeper represent “change generator oil every 100 hours or 12 months, whichever comes first”?

- A. Support a single criterion per schedule.
- **B. Allow both criteria. Either one triggers the task, and completing it resets both intervals.** (chosen)
- C. Support both “whichever comes first” and “both conditions must be met.”

**Decision.** The owner selected B. Calendar and meter intervals may stand alone or be combined with OR. One actual service resets elapsed and usage intervals. Fixed calendar rules retain alignment under D37.

## D13 · Skipping combined intervals (accepted)

**Question.** An oil change is due at 1,000 hours or December 1. The generator reaches 1,000 hours in October and the owner skips that occurrence. What comes next?

- A. Advance both thresholds to 1,100 hours and December 1 of the following year.
- **B. Advance the reached threshold to 1,100 hours and keep the upcoming December 1 deadline.** (chosen)
- C. Have the owner enter the next thresholds.

**From the interview.** Skipping the hours-based occurrence leaves the calendar obligation intact. A single skip must not silently waive several missed intervals.

**Decision.** The owner selected B. Advance only reached thresholds by one interval each. Preserve the other due point.

## D14 · Initial baseline without reliable history (accepted)

**Question.** A used boat's generator shows 1,500 hours. Oil changes are due every 100 hours, but the last service is unknown. Where should the schedule start?

- A. Make the task due immediately.
- B. Use the current reading and make the next change due at 1,600 hours.
- C. Leave the schedule unresolved until the owner finds service history.
- **D. Let the owner choose immediate service, an explicit baseline or an unresolved schedule.** (chosen)

**From the interview.** Setting a starting point does not create evidence that service occurred.

**Decision.** The owner selected D. Allow immediate service, an explicit starting baseline or an unresolved definition. Keep owner-supplied baselines distinct from completed service records.

## D15 · Missing service readings (accepted)

**Question.** An invoice confirms an October 15 oil change but omits generator hours. Can the owner record it against a 100-hour or 12-month schedule?

- A. Require a meter reading.
- B. Accept the date and calculate the calendar deadline. Leave the hours deadline unknown.
- **C. Also let the owner supply a reading explicitly marked as an estimate.** (chosen)

**Decision.** The owner selected C. Accept dated completions without a reading. Preserve the calendar deadline and allow an explicitly identified owner estimate to support an estimated usage forecast.

## D16 · Automatic generation from estimated thresholds (accepted)

**Question.** The last oil change was estimated at 920 hours. When the generator reaches 1,020 hours, should a 100-hour service task appear automatically?

- **A. Generate the task and keep the estimate visible.** (chosen)
- B. Require confirmation before generation.
- C. Show a forecast only.

**Decision.** The owner selected A. An owner-estimated service reading can trigger automatic generation without additional confirmation. Preserve the estimate label on the generated task’s usage threshold.

## D17 · Meters measure equipment (accepted, amended)

**Question.** If several maintenance schedules depend on one engine hour meter, how should they refer to it?

- A. Give each component its own meter.
- B. Inherit a parent's meter unless overridden.
- **C. Define a named meter independently and let multiple maintenance definitions reference it.** (chosen)

**From the interview.** The schedules share usage. Servicing one component changes only its own service baseline.

**Decision.** The first interview chose option C: named meters defined on their own, which each schedule then referenced. On December 20, 2026, after trying the webapp, the owner amended the decision. A meter with no link to equipment left nothing on the equipment to show that it had a meter. Every schedule had to be pointed at its meter by hand, and work that was not due by usage had nowhere to record a reading.

Each meter measures exactly one piece of equipment. A piece of equipment has at most one meter of each kind (D18), so a watermaker can have both an hours meter and a volume meter. The owner considered meters of the vessel as a whole and decided against them: a meter exists to make usage-based work due, and that usage always belongs to some piece of equipment. Distance run, for example, goes on the hull or on the log that measures it. A meter is still shared: every schedule of that equipment and of its parts reads it (D84). Sharing a reading still shares no service history and no interval decision.

Meters are added, read, changed and deleted on the equipment they measure. The separate Meters destination was removed. A meter's equipment is fixed when it is added, and the form shows it without letting it change. A meter added to the wrong unit is deleted and added again. Deleting is allowed while no service, due point or starting point holds one of its readings, and the schedules that used it then take another meter by D84.

When a unit is replaced (D06), its meters move to the replacement. The logical meter carries on with its readings and counter history. If the new unit has a new physical counter, the owner records that on the meter as a counter replacement (D20). The owner chose this so that a generator replaced twice keeps one hours meter, and so that the setup toolkit can enter such a history in one pass. Retiring a unit without a replacement leaves its meters with it.

## D18 · Cumulative meter types (accepted)

**Question.** Which kinds of cumulative usage should ShipKeeper track?

- A. Running time only.
- B. Running time, distance and cycle counts.
- **C. Also support volume and custom cumulative measurements.** (chosen)

**Decision.** The owner selected C. Support running time, distance, cycle count, volume and custom cumulative measurements using the same scheduling model.

## D19 · Per-meter source selection (accepted, amended)

**Question.** Must every meter read a Signal K path, or can an owner maintain readings manually?

- A. Require a Signal K path for every meter.
- B. Choose a single source for each meter, either Signal K or manual entry.
- **C. Support manual meters and Signal K meters with manual fallback.** (chosen)

**From the interview.** **Clarified after D66.** The owner's engines and generator each supply their own hours over Signal K. Other boats may have no engine data. Choose the source policy for each meter.

| Mode | Can the owner enter a reading? |
| --- | --- |
| Manual | Yes. The owner supplies readings. |
| Signal K read-only | No. The path is authoritative. The owner can adjust only the offset, even if the feed goes offline. |
| Signal K with manual fallback | Yes, when the feed is unavailable and the owner has explicitly selected this mode. |

ShipKeeper never writes a correction back to the engine. Keep the reading's source and observation time distinct from the time ShipKeeper received it.

**Decision.** Choose the [source mode](webapp.md#meter-source-selection-d19) independently for each meter. Support manual entry, read-only Signal K and Signal K with manual fallback. For read-only meters the configured path supplies the physical reading, even when the last observation is stale. Only the ShipKeeper offset is adjustable. Preserve the source and observation time of accepted readings. Historical service evidence remains separate from live readings.

Amended by the owner on December 22, 2026: a connected meter is read once a day, as the first step of the nightly run (D69), instead of continuously. Take the latest value from the Signal K History API if the server has a history provider. Otherwise use the last value received on the path. Add a reading only when the number differs from the most recent one. Engine values time out and disappear from Signal K when the engine stops or the server restarts, while the history keeps the last one. The history of a meter then holds about one reading a day, which is worth keeping. Values that only Signal K's current data has are also recorded before they would be lost: when the server stops, and when equipment reports again after a night without anything new. See [how meters are read](signal-k-integration.md#reading-meters-d19-d21).

Amended by the owner on December 23, 2026: Run Now reads the connected meters too (D70), and so does a startup that finds a connected meter without any reading (D69). Later that day the owner added turning generation on (D70). Schedules depend on the readings, so whoever starts a check gets current ones.

## D20 · Meter continuity (accepted)

**Question.** A generator's meter is replaced at 2,450 hours. The new meter starts at zero. How should existing schedules continue?

- A. Have the owner adjust all affected baselines manually.
- **B. Keep an offset. When the new meter reads 50, the generator has 2,500 cumulative hours.** (chosen)
- C. Detect and handle resets automatically.

**From the interview.** The owner confirms the reset. Earlier readings and service history remain intact. D66 and D67 show the numbers.

**Decision.** The owner selected B. Maintain cumulative usage across confirmed physical resets and replacements using an offset. A decreasing reading triggers review without automatically adjusting the offset.

## D21 · Reading freshness (accepted, amended)

**Question.** If the latest meter observation is old, should ShipKeeper still evaluate the schedule?

- A. Always trust the last reading.
- **B. Flag it after a configurable interval, retain forecasts and generate work already known to be due.** (chosen)
- C. Suspend evaluation until a fresh reading arrives.

**Decision.** The owner selected B. An optional age limit per meter flags stale observations. Retain forecasts and generate work when a stale reading already demonstrates that service is due.

Amended on December 22, 2026, with the change to D19: a number that has not changed adds no reading, but the current one counts as seen again at the time Signal K last reported it. A generator that reports the same hours every day is up to date. An engine that has not run reports nothing, so its reading grows older, and the webapp says that this is normal. Silence never counts as a confirmation.

## D22 · Automatic evaluation triggers (accepted, amended)

**Question.** If a meter crosses a threshold this afternoon, should ShipKeeper wait until tonight to generate work?

- A. Run only at night.
- **B. Evaluate threshold crossings immediately and reconcile schedules nightly.** (chosen)
- C. Let the owner configure the trigger strategy.

**Decision.** The owner selected B. Evaluate affected definitions on meter crossings and reconcile nightly. Also evaluate on enablement and recover at startup.

Amended by the owner on December 22, 2026: Signal K readings arrive with the nightly run (D19), so a crossing in the afternoon creates its work that night. Knowing at once has little value to the owner. A reading typed in still evaluates its schedules immediately.

## D23 · Advance planning (accepted)

**Question.** When should a forecast become an open task that the owner can plan and assign?

- A. Only when the task is due.
- B. Allow a configurable lead time.
- **C. Allow a lead time and let the owner create the task early on demand.** (chosen)

**From the interview.** The default lead time is zero.

**Decision.** The owner selected C. Allow per-definition lead times, defaulting to zero, and manual creation of the next occurrence. Neither changes the actual due thresholds.

## D24 · Return to forecast (accepted)

**Question.** If the owner brings a task forward and then changes plans, can it leave the active list without skipping the service?

**From the interview.** Yes. Offer **Return to forecast** before the task is due. Keep the task ID, original thresholds, notes and assignment. Suppress early regeneration and reactivate the task when it actually falls due.

**Decision.** Before a recurring task is due, allow the user to return it to forecast. Preserve the occurrence and suppress lead-time reactivation until an actual due threshold is reached.

## D25 · Late evidence conflicts (accepted)

**Question.** An invoice entered after the fact shows that service occurred while a related task is still open. How should ShipKeeper resolve the conflict?

- A. Automatically reschedule the open task.
- B. Cancel it and regenerate work from the new history.
- **C. Ask the owner to reschedule, cancel or apply the invoice as completion of the open task.** (chosen)

**From the interview.** The same service must count only once.

**Decision.** The owner selected C. When new service evidence changes the baseline of outstanding tasks, require review. Offer rescheduling, cancellation of obsolete work or completion of the existing task with that evidence.

## D26 · Direct corrections (accepted)

**Question.** How should the owner fix an error in a service record?

- **A. Edit it directly without retaining revisions.** (chosen)
- B. Keep a revision history.
- C. Make records immutable.

**From the interview.** A correction that changes the scheduling baseline can still trigger the conflict review in D25.

**Decision.** The owner selected A. Overwrite incorrect service details in place without revision history. Recalculate schedules and apply D25 if outstanding tasks conflicts with the corrected baseline.

## D27 · Mistaken completions and unsuccessful repairs (accepted)

**Question.** Should the owner handle an accidental completion differently from a repair that was performed but failed?

**From the interview.** Yes. For an accidental completion, reopen the original task, remove the completion details and recalculate its schedule. If the repair was performed, preserve that work and create a linked follow-up task.

**Decision.** Undo a mistaken completion in place and recalculate affected schedules. When work was performed but did not resolve the issue, preserve the completed attempt and create a separate linked follow-up.

## D28 · Simple maintenance costs (accepted)

**Question.** How much cost detail should ShipKeeper capture for completed work?

- A. Keep cost information in supporting documents only.
- **B. Allow an optional total amount and currency per completed task.** (chosen)
- C. Record itemized parts, labor, taxes and other charges.
- D. Provide full invoice management.

**Decision.** The owner selected B. Allow one total cost and currency per completed task. Keep invoice itemization and payment management outside v1.

## D29 · Document sources (accepted)

**Question.** Should manuals, invoices and service records live outside ShipKeeper or be uploaded to it?

- A. Store external references only.
- B. Accept local uploads only.
- **C. Support both uploads and external references.** (chosen)

**Decision.** The owner selected C. Support both local uploads and external references. Include locally managed files in the data protection design. External references preserve the locator without guaranteeing availability of the external content.

## D30 · Persistence architecture (accepted)

**Question.** Should ShipKeeper store structured data in SQLite and uploaded files on the filesystem under its Signal K plugin data directory?

**From the interview.** Yes. Keep records, metadata and settings in SQLite and the uploaded files alongside the database in the plugin data directory.

**Decision.** Use SQLite with foreign keys, transactions and versioned migrations for structured data. Keep uploaded documents in the plugin data directory alongside the database. See [storage design](storage.md) for implementation requirements.

## D31 · External backup responsibility (accepted)

**Question.** Should ShipKeeper provide its own backup facilities?

- A. Manual backups only.
- B. Manual backups plus scheduled backups and retention.
- C. Also support a configurable external filesystem destination.

**From the interview.** **The owner chose external backups.** The existing backup system already covers plugin data directories. ShipKeeper needs no built-in backup workflow.

**Decision.** An external system backs up plugin data directories. This supersedes the portable backup proposal in D30. ShipKeeper owns no backup or restore workflow. Keep all durable provider state under the plugin data directory and use relative references for managed files.

## D32 · Automatic template inheritance (accepted)

**Question.** When the owner installs two engines of the same model, how should they acquire the manufacturer's maintenance procedures?

- **A. Automatically inherit all model procedures and keep them linked.** (chosen)
- B. Copy the procedures once when creating an installed unit.
- C. Let the owner choose which procedures to adopt and keep those linked.

**From the interview.** Each engine keeps its own history and baselines. A newly inherited procedure starts with an unresolved baseline.

**Decision.** The owner selected A. All model recommendations automatically create permanently linked definitions for each installed unit. Retain independent unit histories and baselines. No selection step is required.

## D33 · Strict inheritance (accepted)

**Question.** Can an owner change an inherited maintenance recommendation for just one installed unit?

- **A. Edit the recommendation at the model level for all units of that model.** (chosen)
- B. Allow individual units to override it.
- C. Allow supplemental definitions for the individual unit.

**Decision.** The owner selected A. Edit inherited recommendations only at the model. All installed instances follow the shared recommendation while retaining their individual operating data.

## D34 · Model change impact review (accepted)

**Question.** When a model recommendation changes, what happens to tasks already open under the previous recommendation?

- A. Automatically recalculate all affected tasks.
- B. Leave every existing task as it was.
- **C. Show the impact when saving the model and let the owner decide how to handle affected open tasks.** (chosen)

**From the interview.** Those choices apply only to existing occurrences. Future occurrences follow the updated model.

**Decision.** The owner selected C. Review affected outstanding tasks when saving model changes. Automatically recalculate definitions without outstanding tasks. An occurrence-level disposition cannot override the model for future cycles.

Amended by the owner on December 20, 2026: a change to the wording alone, with the same intervals, is saved without a review. Open tasks take the new wording and keep their due points.

## D35 · Model variants (accepted)

**Question.** How should ShipKeeper represent variants of a manufacturer's model that need different manuals or service procedures?

- **A. Create separate model records, each with its own recommendations and manuals.** (chosen)
- B. Use conditional rules within one model's templates.
- C. Let variants inherit from a base model.

**From the interview.** A variant identifier can distinguish the separate records.

**Decision.** The owner selected A. Use separate model records with optional variant labels and independent recommendations and manual links. No conditional template rules or base-model inheritance.

## D36 · Global backfill confirmation (accepted)

**Question.** After entering historical service records, must the owner confirm every recurring definition before enabling generation?

- **A. Use one global confirmation. Evaluate every definition with sufficient baseline information.** (chosen)
- B. Require confirmation of each definition.
- C. Require individual confirmation but provide bulk operations.

**From the interview.** Enabling generation leaves definitions with missing baselines unresolved.

**Decision.** The owner selected A. Enabling the vessel-wide generation switch confirms backfill globally. Determine eligibility from available baselines without per-definition sign-off.

## D37 · Calendar recurrence (accepted)

**Question.** Should a recurring task support both “every 12 months from service” and “on this date every year”?

- A. Count elapsed intervals only.
- **B. Support elapsed intervals and fixed monthly or annual calendar dates.** (chosen)
- C. Also support more complex calendar rules such as weekday patterns.

**From the interview.** Early or late completion leaves a fixed calendar schedule aligned with its intended dates.

**Decision.** The owner selected B. Support elapsed intervals and fixed monthly and annual dates. Early and late completion preserve fixed calendar alignment. Exclude weekday patterns from v1.

## D38 · Missed fixed-date occurrences (accepted)

**Question.** Exercising the seacocks was due on January 1 and every month thereafter. The owner returns on April 10 with none of the work recorded. What should appear?

- A. Four open tasks for January through April.
- **B. One overdue task dated January 1, showing three additional missed occurrences.** (chosen)
- C. One task dated April 1, with the earlier occurrences skipped.

**Decision.** The owner selected B. Retain a single outstanding task with its earliest due date and count additional missed dates. One completion advances the schedule to the next aligned date without fabricating intervening work.

## D39 · Task classification (accepted)

**Question.** A transmission leak can be a major problem while the boat is in winter storage, yet have normal priority. Should the task keep all three classifications?

**From the interview.** Keep all three independent. Category describes the kind of work, severity describes the consequences of the problem and priority describes how urgently the owner wants it addressed.

**Decision.** Keep category, severity and priority as independent task fields.

One exception was added on December 26, 2026: a run raises the priority of serious scheduled work that has been overdue for too long. See [D125](#d125--raising-the-priority-of-overdue-work-accepted).

## D40 · Fixed classification values (accepted)

**Question.** Should owners be able to customize the lists of categories, severities and priorities?

- **A. Use fixed lists for all three.** (chosen)
- B. Allow custom categories while keeping severity and priority fixed.
- C. Allow customization of all three lists.

**From the interview.** | Field | Choices | Initial value |
| --- | --- | --- |
| Category | Maintenance, Repair, Inspection, Upgrade, Administrative | Unspecified |
| Severity | Cosmetic, Minor, Major, Critical | Unspecified |
| Priority | Low, Normal, High, Urgent | Normal |

**Decision.** The owner selected A. ShipKeeper defines all three lists. The design uses the values proposed in D39, allows unclassified and unassessed work and defaults priority to normal.

## D41 · Assignment and performance (accepted)

**Question.** A yacht management company receives a repair assignment and hires a service company that sends two technicians. How many parties should the task record?

- **A. One assignee and one performer. Each may be a person or an organization.** (chosen)
- B. One assignee and multiple performers.
- C. Multiple assignees and performers with optional roles.

**Decision.** The owner selected A. A task supports one assignee and one performer. Either role can reference a person or organization. The recording user is a separate identity.

## D42 · Historical service dates (accepted)

**Question.** The owner knows that the previous owner replaced the generator impeller but cannot establish exactly when. How should that work be recorded?

- A. Require an estimated date.
- B. Allow an unknown date and keep the entry in history only.
- **C. Support both an explicitly estimated date and a genuinely unknown date.** (chosen)

**From the interview.** An estimated date can drive scheduling. An unknown date remains history only. D79 covers exports.

**Decision.** The owner selected C. Estimated dates participate in scheduling and retain their quality label. Unknown dates are allowed on completed work but do not establish calendar baselines.

## D43 · Task-by-task backfill (accepted)

**Question.** One invoice covers several maintenance jobs. Where should the owner start when entering that history?

- **A. Enter each task separately and reuse the same invoice reference.** (chosen)
- B. Start with the invoice and enter all its jobs from there.
- C. Provide both workflows.

**Decision.** The owner selected A. Enter completed tasks individually and reuse the indexed invoice across as many tasks as it supports. Exclude invoice-led batch entry from v1.

## D44 · Hybrid Signal K API (accepted)

**Question.** Which API should clients use for ordinary equipment and task edits?

- A. Use Signal K resources for standard reads, creates and updates, with dedicated ShipKeeper REST operations for specialized actions.
- B. Read through Signal K resources and route all writes through ShipKeeper REST.

**From the interview.** After reviewing the `signalk-wiring` example, **the owner accepted the hybrid approach in A.** Use dedicated operations for uploads and task completion. Completion captures the authenticated recorder and updates the schedule in one transaction. The recorder can differ from the performer.

**Decision.** Use Signal K v2 resources for ordinary reads and edits, and ShipKeeper routes for specialized operations, including attributed service entry. Both share the provider, SQLite store and OpenAPI contract. The bundled webapp uses the server session. See [Signal K integration](signal-k-integration.md).

## D45 · Operational MCP adapter with full coverage (accepted)

**Question.** If an AI assistant helps populate the boat's systems, locations and equipment hierarchy, how much of ShipKeeper should the Model Context Protocol (MCP) server expose?

- A. Read-only access.
- B. Reads and routine writes.
- **C. Full coverage, including setup, administrative operations and deletions.** (chosen)

**From the interview.** **Scope change to D04.** Include a working MCP adapter in v1. Implement it last, once the data model, API and user interface have been tested.

**Decision.** The owner selected C and moved the working adapter into v1. It is the last implementation phase. An external agent must be able to build the full vessel catalog from interviews, operator manuals and invoices, then populate maintenance history. This extends D04 while retaining the one-task-at-a-time backfill semantics of D43.

### SDK and skill delivery

Target the TypeScript SDK v2 Skills extension. Package the setup workflow as a portable `SKILL.md` directory. Deployment is defined in D46.

## D46 · Embedded MCP on the vessel network (accepted)

**Question.** Where should the MCP server run?

- **A. Embed it in the Signal K plugin.** (chosen)
- B. Run a standalone server.
- C. Support both deployments.

**From the interview.** Access over the boat's LAN or a VPN was sufficient for the intended use.

**Decision.** The owner selected A. Serve MCP inside the Signal K plugin over the existing server listener. Support agents reaching the vessel locally or through the owner's existing VPN. No standalone adapter, additional port, public relay or cloud connection service in v1.

## D47 · MCP enabled by default (accepted)

**Question.** Should the owner need to enable MCP before using it?

- **A. Enable it by default under existing Signal K permissions.** (chosen)
- B. Start disabled and provide one enable switch.
- C. Start disabled and provide separate read and write switches.

**Decision.** The owner selected A. Enable the embedded endpoint with the plugin and enforce the existing Signal K permissions for each operation. No separate ShipKeeper read/write tiers. This does not enable automatic maintenance generation.

## D48 · Direct entry during setup (accepted)

**Question.** When an assistant is building the initial equipment list, should it enter records as it works, prepare a preview or use a staging area?

- **A. Enter records directly and ask about ambiguities as they arise.** (chosen)
- B. Prepare a preview and require approval before entry.
- C. Hold proposed records in a staging area.

**From the interview.** The owner described revising and rerunning a population script until the initial data looked right. The next question addresses how to make that process repeatable.

**Decision.** The owner selected A. Agents write ordinary records through supported interfaces, resolve ambiguity with the owner and report progress. There is no draft database, approval queue or separate record lifecycle. The owner described iterating on a vessel-specific population program before operational use. D48 does not authorize clearing an existing installation.

## D49 · Official initial setup toolkit (accepted)

**Question.** What should ShipKeeper provide so that another owner can repeat this setup process?

- A. Written instructions only.
- B. A reusable data format, validator and population script.
- C. A complete toolkit that also creates a sandbox and transfers the result.

**From the interview.** **The owner accepted a revised version of C.** Adopt the workflow from the discussion of `signalk-wiring` PR #46 as an official ShipKeeper toolkit. Create a sandbox, populate it repeatably, identify gaps, let the owner review the result and transfer the data.

**Decision.** Ship the sandbox, repeatable population, gap analysis, owner review and API transfer workflow in v1. Local utilities operate separately from the production plugin. Direct writes under D48 apply within the selected installation. The owner reviews the sandbox before transfer. See [setup toolkit](setup-toolkit.md).

## D50 · Existing installations (accepted, amended)

**Question.** What if the owner wants to use the setup tools after entering equipment and history in the live installation?

- A. Allow transfer only into an empty installation.
- B. Allow an additive merge into an existing installation.
- **C. Copy the live installation into a sandbox, revise it there and transfer changes back.** (chosen)

**From the interview.** The round trip needs conflict detection and resumable transfers.

**Decision.** The owner selected C. Pull existing vessel data into a sandbox, enhance it there and transfer reviewed changes back with conflict detection. Preserve intervening vessel edits. See [update workflow](setup-toolkit.md).

Amended by the owner on December 28, 2026: the owner is expected to look at the sandbox and change it, and the setup is run again against that as often as needed. Once it has been run against the vessel, it has usually done its job, and the guides advise making later changes in the webapp aboard or with an agent over MCP. This is advice and no limit. An owner who has only just started and finds a major mistake can run it against the vessel again, and so can one whose vessel has records from before the setup. Neither is the common case.

### Setup input · Purchase survey

The owner identified the original purchase survey as an initial equipment source. Include it in the setup interview when available. Treat it as a dated snapshot and check later changes with the owner.

## D51 · Field-level conflict resolution (accepted)

**Question.** While the sandbox is being revised, someone changes the same equipment record on the boat. Which changes can be merged automatically?

- A. Review each changed record as a whole.
- **B. Merge independent field edits and flag incompatible changes to the same field for review.** (chosen)
- C. Also let the owner configure which side takes precedence.

**From the interview.** The boat's pre-purchase survey came up here as a useful starting point for an equipment list. It was a source of setup data, separate from the choice of merge behavior.

**Decision.** The owner selected B. Merge independent field changes automatically using the original pull as a baseline. Review divergent edits to the same field or coupled values. Validate dependencies and guard against concurrent edits at commit. See [field-level comparison](setup-toolkit.md#field-level-comparison-d51).

## D52 · Dashboard landing page (accepted, amended)

**Question.** What should the owner see first on opening ShipKeeper?

- **A. A dashboard.** (chosen)
- B. The task list.
- C. The equipment explorer.
- D. A configurable landing page.

**From the interview.** Selecting a dashboard count opens the corresponding filtered list.

**Decision.** The owner selected A. Open the dashboard by default. Link its summaries to matching filtered lists and individual records. See [webapp design](webapp.md).

Amended by the owner on December 28, 2026, after using it with a full set of records. Several of the lists that matter most were out of sight without scrolling. The sections now have [columns of their own](webapp.md#dashboard-d52): what there is to do, with critical issues first; then incidents and recent activity; then what comes next, with the meters. In two columns the third goes under the second, and on a phone all are in one. Until then the two columns of a tablet were filled evenly, so a section could change its place with the length of the others.

## D53 · Adaptive layouts (accepted)

**Question.** Should the interface prioritize one device size or support the same work across all three?

- A. Design for desktop first.
- B. Design for mobile first.
- **C. Adapt the layout to desktop, tablet and phone while preserving full functionality.** (chosen)

**Decision.** The owner selected C. Provide full webapp functionality on phone, tablet and desktop. Adapt navigation, lists, comparisons and editors to available width. Preserve work when moving between layouts.

## D54 · Frontend stack (accepted)

**Question.** Which frontend stack should the web app use?

- **A. React with TypeScript and Vite.** (chosen)
- B. Angular.
- C. Preact.
- D. Vue.

**Decision.** The owner selected A. Use React, TypeScript and Vite for the bundled webapp. See [frontend architecture](webapp.md#frontend-architecture-d54).

## D55 · Component library (accepted)

**Question.** Which UI component library should the React app use?

- A. MUI.
- **B. Mantine.** (chosen)
- C. Ant Design.
- D. shadcn/ui.

**Decision.** The owner selected B. Use Mantine throughout the React application. See [component mapping](webapp.md#component-library-d55).

## D56 · Equipment explorer (accepted)

**Question.** Should one Equipment screen let the owner browse by system, location or physical assembly and open the same component detail from any view?

**From the interview.** Yes. Offer **By System**, **By Location** and **By Assembly**. Search names, manufacturer, model and serial number. Allow combined filters and inclusion of descendants, show maintenance indicators and count each component ID once even when it matches several branches.

**Decision.** Provide system, location and assembly views with descendant inclusion, intersecting filters, equipment search, maintenance indicators and a shared component detail view. Deduplicate by physical instance ID before counting and paging. D83 changes how the webapp presents this. See [explorer behavior](webapp.md#equipment-explorer-d56-d83).

## D57 · Component detail scope (accepted)

**Question.** The port engine contains an alternator, starter and raw-water pump. Should the engine's detail screen include maintenance on those parts?

- A. Show only work recorded directly against the engine.
- B. Always include work on the engine and its subcomponents.
- **C. Include the subcomponents by default and let the owner turn them off.** (chosen)

**From the interview.** One **Include subcomponents** toggle controls outstanding work, upcoming work, history and costs.

**Decision.** The owner selected C. Default to including physical descendants. A single toggle switches outstanding tasks, upcoming maintenance, history and cost totals to direct-only mode. Always identify the actual target.

## D58 · History and costs after component transfers (accepted)

**Question.** An alternator moves from the port engine to the starboard engine. Under which engine should its earlier maintenance and costs appear?

- **A. Under the current parent, now the starboard engine.** (chosen)
- B. Under the engine it belonged to when serviced.
- C. Offer both views, defaulting to the parent at the time of service.

**From the interview.** The alternator keeps its own history. The owner chose to total costs under the current assembly so the data model could stay simple. ShipKeeper need not track which engine held each part on each service date.

**Decision.** The owner selected A. Use the current assembly for history and cost totals, even for service performed before a transfer. The service stays with the physical component. This keeps the model simple and avoids tracking past parent relationships.

## D59 · Task list ordering (accepted)

**Question.** How should the Work screen order outstanding tasks when it opens?

- A. Priority first, then due status.
- B. Due status first, then priority.
- C. Severity first, then priority, then due status.
- **D. Let the user choose and remember the last sort order.** (chosen)

**From the interview.** Start with priority followed by due status until the user chooses another order.

**Decision.** The owner selected D. Let users change the Task list sort and remember their last selection. Use priority first, then due status, as the initial order. See [Task list sorting](webapp.md#task-list-sorting-d59).

## D60 · Saved task filters (accepted)

**Question.** What should happen to filters when the user returns to Work?

- A. Reset them every time.
- B. Restore the most recent filters.
- **C. Allow named filter combinations and an optional default.** (chosen)

**From the interview.** Remember the sort order independently of the selected filters.

**Decision.** The owner selected C. Save named combinations of task filters and allow one optional default. Keep the remembered sort independent under D59. See [saved task filters](webapp.md#saved-task-filters-d60).

Amended by the owner on December 24, 2026: Tasks has a search box like the other lists, and its text works on top of the filters. A saved filter can include the text, by a check box when it is saved. This was settled during implementation: a filter saved without it leaves alone what someone typed, but text that came with one saved filter goes when another is applied.

## D61 · Task list preferences by Signal K account (accepted)

**Question.** Where should ShipKeeper keep saved filters, default views and sort preferences?

- A. Locally in each browser.
- B. On the server, shared by all users.
- **C. On the server per authenticated Signal K user, with browser-local storage for anonymous use.** (chosen)

**From the interview.** Follow Freeboard's approach and use Signal K's per-user `applicationData`. The owner can decide whether a login represents a person or a device.

**Decision.** The owner selected C. Follow Freeboard’s use of Signal K user application data. The owner decides whether an account represents a person or a device. Saved filters, the optional default and the remembered sort follow that account. Anonymous sessions use browser-local preferences. See [Task list preferences](webapp.md#task-list-preferences-d61).

## D62 · Multi-step jobs in Tasks (accepted)

**Question.** Annual Engine Service has five child tasks. How should the six entries appear in Work?

- A. Show six separate rows in a flat list.
- B. Show a collapsible hierarchy.
- **C. Support both views, starting with the hierarchy.** (chosen)

**From the interview.** Show progress on the parent, for example “3 of 5 completed.”

**Decision.** The owner selected C. Offer both a collapsible hierarchy and a flat list. Start with the hierarchy and show progress on each parent job. See [multi-step jobs in Tasks](webapp.md#multi-step-jobs-in-tasks-d62).

## D63 · Filtered task hierarchy (accepted)

**Question.** Only one child of Annual Engine Service is overdue. The parent itself is on time. What should the overdue filter show?

- A. Only the matching child.
- **B. The parent for context, with only the matching child beneath it.** (chosen)
- C. The entire job, highlighting the matches.

**From the interview.** Visually subdue the parent and exclude it from the match count. The overdue count in this example is one.

**Decision.** The owner selected B. In Hierarchy, show matching tasks beneath their parents. Include nonmatching ancestors only for context, visually distinguish them and exclude them from the match count. Omit unrelated branches. See [filtered task hierarchy](webapp.md#filtered-task-hierarchy-d63).

## D64 · Completing outstanding tasks (accepted, amended)

**Question.** After changing the oil, how much information should the owner have to enter to close the job?

- A. Complete in one click using today's date and the current meter reading.
- B. Always open a full completion form.
- **C. Open a compact confirmation with the date and reading filled in.** (chosen)

**From the interview.** Expand the form when needed to add cost, performer, notes or supporting documents.

**Decision.** The owner selected C. Open a [compact confirmation dialog](webapp.md#completion-dialog-d64) with editable defaults for the service date and applicable meter reading. Expand it for cost, performer, notes and documents. Require explicit confirmation.

Amended by D88: a meter with a Signal K path starts with what Signal K shows at that moment.

## D65 · Updating the current meter at completion (accepted, amended)

**Question.** The stored reading is 920 hours. While recording today's oil change the owner enters 935 hours. Should that also update the current meter?

- A. Use 935 only on the service record.
- B. Automatically update the current meter as well.
- **C. Offer *Update current meter reading*, checked by default for eligible work performed today.** (chosen)

**From the interview.** **Default clarified by the owner.** Start with the pre-existing reading of 920. Leaving it unchanged preserves both the meter value and its observation time. Disable the update for historical or estimated entries. A read-only Signal K meter stays read-only under D19.

**Decision.** The owner selected C. Prefill the service field with the existing reading on the bound meter under D64. Only for meters that allow manual updates, default [Update current meter reading](webapp.md#meter-update-at-completion-d65) to checked for a newly observed actual reading entered manually for service performed today. Disable it for historical, estimated or unknown values. Accepting a prefilled value creates no new observation.

Amended by D88: a value that Signal K showed and the meter does not have yet goes into its history with the service, as a reading from Signal K.

## D66 · Physical meter input (accepted)

**Question.** The old meter was replaced at 2,450 hours. The new meter shows 150, so cumulative usage is 2,600 hours. Which value should the owner enter?

- **A. Enter the physical reading of 150 and show the calculated total of 2,600 alongside it.** (chosen)
- B. Enter the cumulative value of 2,600.
- C. Let the owner switch between entry modes.

**From the interview.** This question concerns meters that permit entry. The owner's engines and generator supply their own readings. That example prompted the per-meter source clarification in D19.

**Decision.** The owner selected A. Where manual entry is allowed, enter the number shown on the physical meter. Apply the effective offset automatically and show the calculated cumulative value beside the [physical reading](webapp.md#physical-meter-input-d66). This also applies to the D64 completion prefill.

## D67 · Displaying service thresholds (accepted)

**Question.** With the same replacement meter and 100 hours of use left before service, what should the owner see?

- A. Due at 250 hours on the physical meter.
- B. Due at 2,700 cumulative hours.
- **C. Due at 250 hours (2,700 cumulative), with 100 hours remaining.** (chosen)

**From the interview.** When the offset is zero, show the threshold once.

**Decision.** The owner selected C. Show the [physical reading due](webapp.md#service-thresholds-d67), the cumulative threshold when the offset is nonzero and the usage remaining. Keep cumulative usage as the scheduling basis.

## D68 · Vessel time zone (accepted)

**Question.** Which time zone should govern calendar maintenance and nightly generation?

- **A. Use the Signal K server's operating system time zone.** (chosen)
- B. Require a vessel time zone setting.
- C. Default to the server time zone and allow an override.

**Decision.** The owner selected A. Use the Signal K server’s operating system time zone for all vessel-local dates and nightly reconciliation. ShipKeeper has no time zone override. See [vessel dates](webapp.md#vessel-dates-d68).

## D69 · Nightly reconciliation time (accepted, amended)

**Question.** When should the nightly reconciliation run in that time zone?

- A. At midnight.
- **B. At 12:05 a.m. every day.** (chosen)
- C. At a configurable time, initially 12:05 a.m.

**Decision.** The owner selected B. With generation enabled, reconcile daily at 00:05 in the Signal K server’s operating system time zone (D68). The time is fixed. Keep the other D22 triggers independent.

Amended by the owner on December 22, 2026: the nightly run first reads every meter connected to Signal K (D19) and then evaluates the schedules with those readings. The meters are read even while generation is off. If the server was off at that time, they are read two minutes after it starts, once the history plugins have had time to start.

Amended by the owner on December 23, 2026: that also happens when the meters were read that day already, but one of them has never had a reading from Signal K or by hand. A copy of the records on another server says that the day's reading was done, although only the new server may have the history to read from. Once every connected meter has a reading, startup adds nothing.

Also amended on December 23, 2026: a retry of a failed nightly run (D73) reads the meters first too, as that night did. It does not count as the reading of the day, for the same reason as Run Now (D70). After a restart, a retry can fall due before the history plugins have started, and must not cancel the late reading.

## D70 · Manual reconciliation and preview (accepted, amended)

**Question.** Can the owner run generation on demand or see what it would do while generation is disabled?

- A. Rely on automatic triggers alone.
- B. Offer **Run Now** only when generation is enabled.
- **C. Also offer a read-only *Preview*, even when generation is disabled.** (chosen)

**From the interview.** Preview makes no changes. Run Now still requires generation to be enabled.

**Decision.** The owner selected C. Offer [Run Now and Preview](webapp.md#manual-reconciliation-d70). Run Now requires generation to be enabled. Preview shows the outcome of evaluating current data with generation enabled, even during backfill. Neither operation changes the generation switch.

Amended by the owner on December 23, 2026: Run Now first reads every meter connected to Signal K, as the nightly run does (D69), and then evaluates the schedules with those readings. The rest was settled during implementation:

- It waits at most 20 seconds for the meters. Clients give up on an answer after about 30, and a person should not wonder whether anything happens. It then goes on with the readings that are there and says that some are missing. The slower meters are still read, and each new reading evaluates its schedules. A meter that cannot be read never fails the run.
- One meter that is slow must not hold up the others. Every reading of all meters, also at night, therefore gives each one 3 seconds first, and those without any new value more time at the end. Run Now can still leave meters for later if more than six in a row do not answer, or if a meter was added a moment ago and its history is slow. It says so.
- A second Run Now meanwhile gets the same run. If the nightly run is reading the meters, Run Now waits for that reading instead of starting another.
- Readings that arrive from Signal K do not evaluate their schedules one by one while Run Now waits, because it is about to evaluate all of them. Otherwise it would report the work that it just caused as already there. A reading that a person enters is still evaluated immediately (D22).
- If ShipKeeper stops in the middle, the request ends with an error. The readings made so far stay, and the next startup evaluates every schedule.
- It does not count as the reading of the day. It could come in the first two minutes after a startup, before the history plugins have started, and would then cancel the reading that makes up for a missed night. For the same reason, a nightly or late reading that falls due while Run Now reads the meters waits and then makes its own. Reading twice costs nothing, because an unchanged number adds no reading.
- Preview reads nothing and stores nothing, so Run Now can create work that a preview just before it did not show.

Amended again by the owner on December 23, 2026: turning generation on also reads the meters first, because schedules depend on them. The owner had turned it on before the reading after a startup was due, and the first run went without the engine hours. During implementation:

- It works as Run Now does: 20 seconds at most, never failing because of a meter, and saying when some are missing. For both, a meter is missing if its history was too slow or failed and Signal K had nothing new, or if it has never had a reading. In the first two minutes after a startup it is also missing if the server has no history provider yet and Signal K has no value. Later on that is not reported, or a server without any history would warn every time.
- If a reading in those two minutes missed something, whoever asked for it, the meters are read once more when they are over (D69), even if the reading of the day was done. The new readings then evaluate their schedules. Otherwise the work would wait for the next night.
- The meters are read while generation is still off, and the switch and its run follow. If ShipKeeper stops or someone else changes the settings meanwhile, generation stays off and nothing is half done.
- The webapp shows what will be created before it asks for confirmation (D36). It therefore has the meters read before it counts. A separate operation, `readMeters`, does this for every client. Readings are facts, kept while generation is off and also if the owner then declines. Preview itself still reads and stores nothing, so an account that can only view may use it.
- Turning on reads the meters again after the confirmation, which may have been open for a long time. So its run never uses older readings than the numbers shown. It can still differ from them if Signal K has something newer by then, or someone changed the records meanwhile. The result shows what it did.

Amended by the owner on December 26, 2026: Run Now no longer requires generation to be enabled. See [D124](#d124--automatic-tasks-in-settings-and-run-now-while-they-are-off-accepted).

How fresh the readings are for each trigger (D22):

| Trigger | Readings |
| --- | --- |
| Nightly, retry | Read right before |
| Turning on, Run Now | Read right before, for 20 seconds at most. Schedules of slower meters are evaluated when their readings arrive. |
| Startup | The stored ones, because the history plugins have not started yet. If the day's reading was missed, a meter has none, or a reading asked for meanwhile missed something, the meters are read two minutes after the start, and new readings evaluate their schedules. |
| A new reading | That reading |
| A change to a schedule, its history or an offset | The stored ones, at most a day old while the server runs every night. A form that asks for a reading of today starts with the current value (D88), and a meter that is added or given another path is read at once. Whatever else has come due is found the next night. |

## D71 · Configurable reconciliation history (accepted)

**Question.** How long should ShipKeeper retain task generation summaries?

- A. Keep only the most recent summary.
- B. Keep a rolling 30 days.
- **C. Let the owner configure retention.** (chosen)
- D. Keep all summaries indefinitely.

**From the interview.** Thirty days was suggested as a default. The decision was to make retention configurable. It applies to run summaries only.

**Decision.** The owner selected C. Make the retention period for [run summaries](webapp.md#reconciliation-history-d71) configurable for the vessel. Expiration applies only to these summaries. The proposed default is 30 days.

## D72 · Task generation failures (accepted)

**Question.** If automatic generation fails, how should the owner find out?

- A. Record the failure in run history only.
- B. Also show a persistent dashboard warning.
- **C. Also issue a Signal K notification.** (chosen)

**From the interview.** Clear the warning and notification after a successful reconciliation covers the failed work.

**Decision.** The owner selected C. Record failures in run history, show a persistent dashboard warning and publish a Signal K notification. Clear the warning and notification automatically after a successful reconciliation covering the failed work.

## D73 · Automatic retries for scheduled reconciliation (accepted)

**Question.** If a scheduled run fails, should ShipKeeper try again before the next scheduled run?

- A. Wait for the next run or manual intervention.
- **B. Retry every 15 minutes, up to three retries.** (chosen)
- C. Use increasing delays until generation succeeds or is disabled.

**Decision.** The owner selected B. Retry a failed nightly reconciliation up to three times at 15-minute intervals. Stop on recovery or when generation is disabled. Exhausting retries leaves the D72 warning active and the next nightly run unchanged.

## D74 · Service history export formats (accepted)

**Question.** Which maintenance history exports should the v1 web app offer?

- A. CSV only.
- **B. CSV and PDF.** (chosen)
- C. CSV, PDF and JSON.

**From the interview.** JSON remains available through the REST API.

**Decision.** The owner selected B. Offer [CSV and PDF](webapp.md#service-history-exports-d74) in v1. Both formats represent the same service history. JSON remains available through the REST API.

## D75 · Optional archive of supporting documents (accepted)

**Question.** When sharing maintenance history, how should the owner include invoices, photographs and other supporting documents?

- A. Include references only.
- **B. Offer a ZIP containing the report and associated documents.** (chosen)
- C. Also allow embedded PDF appendices.

**From the interview.** Include each shared upload once and index its associations. External documents remain references.

**Decision.** The owner selected B. Offer an [optional ZIP](webapp.md#supporting-documents-d75) with the selected CSV or PDF report and its supporting files. Include each selected upload once. Keep external documents as references under D29.

## D76 · Selecting supporting documents (accepted)

**Question.** Can the owner leave individual documents out of the ZIP?

- A. Always include all associated documents.
- **B. Select all by default and allow individual exclusions.** (chosen)
- C. Require explicit selection of each document.

**Decision.** The owner selected B. Start each ZIP export with all eligible documents selected. Allow [individual exclusions](webapp.md#document-selection-d76) by document ID across the entire archive. The choice affects only this export.

## D77 · Export privacy (accepted)

**Question.** How much control should the owner have over sensitive fields when sharing maintenance records?

- A. Always include every field.
- **B. Provide independent switches for costs, notes, assignees and performers.** (chosen)
- C. Offer Full, Prospective Buyer and Service Provider presets with individual overrides.

**From the interview.** Omit excluded fields from the CSV, PDF and ZIP index. The original attached files remain unchanged. To withhold an invoice that shows costs, exclude the invoice itself under D76.

**Decision.** The owner selected B. Allow independent [field exclusions](webapp.md#export-privacy-d77) for costs, notes, assignees and performers on each export. Supporting document selection remains separate under D76.

## D78 · Export scope (accepted)

**Question.** Which service records can the owner include in an export?

- A. The entire history only.
- B. The records matching the current History filters only.
- **C. The entire history, the current filtered results or individually selected records.** (chosen)

**Decision.** The owner selected C. Offer [all history, current filter results or individually selected records](webapp.md#export-scope-d78) for CSV and PDF, including ZIP exports. Use the chosen services to determine which documents are eligible.

## D79 · Undated services in date ranges (accepted)

**Question.** When the owner filters history by a date range, what happens to service records with no known date?

- A. Always exclude them.
- B. Always include them in a separate Undated section.
- **C. Offer *Include undated records*, unchecked by default.** (chosen)

**From the interview.** Without a date filter, include undated records. Use the estimated date for records that have one, as distinguished in D42.

**Decision.** The owner selected C. When filtering by service date, leave [Include undated records](webapp.md#history-date-filters-d79) unchecked by default. Without a date filter, keep undated services visible in their own group. Filtered exports use the same criteria.

## D80 · Model changes and removed recommendations (accepted)

Settled with the owner on December 20, 2026, at the start of implementation. When a component's model association changes, or a recommendation is deleted from a model, retire the affected inherited definitions and preserve their history and template reference. Before committing, show an impact review listing each retiring definition, its outstanding tasks and the definitions that the new model supplies.

The owner may match a retiring definition to a new one. A match copies the latest usable service date and cumulative reading, with their quality, into the new definition's explicit starting baseline (D14). It creates no completion and no second service credit, and the original service stays with the retired definition. A usage value carries over only with a compatible meter binding. Unmatched definitions start unresolved. Outstanding tasks on retiring definitions are canceled with the owner's confirmation. Apply everything in one transaction, and abandoning the review changes nothing.

Returning to an earlier model reactivates the definitions retired when it was changed, with their original IDs, history and settings, instead of adding a second definition for the same component and template.

## D81 · Deleting mistaken history entries (accepted)

Settled with the owner on December 20, 2026. Offer **Delete entry**, with confirmation, only for a completed task that was created directly as past work (D43) and was never pending. Remove the task, its completion details and its evidence links, keep the indexed documents, and recompute the affected schedule under D25 and D26. Reject the action for work that began as a pending task, which uses Undo completion (D27), and for a task that other tasks reference as parent or original attempt.

## D82 · One list-and-details screen (accepted)

Settled with the owner on December 20, 2026, after trying the first version. Tasks, Schedules, History, Documents, People, Models and Equipment each show [a list beside the selected record](webapp.md#list-and-details-d82) wherever both fit. There is no separate list-only page at those widths. Choosing another entry in the list replaces the current address, so Back leaves the screen instead of stepping through earlier selections. A tab opens the entry last viewed there, or the first one listed. Below that width, as on a phone, the list and the record remain separate pages.

On December 22, 2026 the owner asked for a way back after following a link, such as from a piece of equipment to its schedule or its model. Every page shows a breadcrumb that grows with each page opened and leads back one at a time. Going to a tab and choosing an entry in its list clears it, on every tab, and it stays empty until another link is followed.

## D83 · Equipment tree (accepted)

Settled with the owner on December 20, 2026. It replaces the separate results list, the assembly view and the Systems and locations page of D56. Equipment, its parts, and the systems or locations around it form [one tree](webapp.md#equipment-explorer-d56-d83) that selects what the details show. A part appears under the unit it belongs to. It also appears under its own system or location when that differs from its parent's. The webapp no longer combines a system with a location. The API, MCP and toolkit still do.

## D84 · Finding a schedule's meter (accepted)

Settled with the owner on December 20, 2026, with the amendment to D17. A schedule for a piece of equipment that has a usage interval and no meter uses the meter of that kind on the equipment itself, or else on the closest unit it is part of. A raw-water pump that is part of the port engine runs on the port engine's hours. The provider binds the schedule as soon as such a meter exists, including after a move, a new model or a newly linked meter. On December 21, 2026 the owner settled what happens when a closer meter appears, or the unit moves to another parent or none: the schedule moves to the closest meter of its kind, or to none, as long as nothing is counted on the meter it has. Counted means a service or starting reading on it, a skipped usage due point on it, or open work due at a reading. A schedule waiting for a review of conflicting history does not move until the review is settled. A schedule with such history keeps its meter, so nothing it counted is lost, and a pump taken off its engine after years of service keeps that engine's hours. Open work moves with the schedule. A meter the owner chose by hand, other than the one the provider would find, is never moved. Choosing none, or the closest meter, hands it back to the provider. This way the result does not depend on the order in which meters and parts were added. When new terms count something else, the old meter no longer fits, and the schedule takes the equipment's meter of the new kind in the same save, so an open task given the new terms (D34) counts it too. A schedule for a system, a location or the vessel, or one with no meter of its kind above it, stays unbound until the owner chooses one.

Completing any work on a piece of equipment with a meter offers that meter's reading, including one-off repairs and schedules with only a calendar interval. The reading is optional service evidence (D15). It sets no due point for a schedule that uses another meter, and it gives no service credit to any schedule but the task's own.

A recommendation applies to the units of its own model, so work on a part goes on the part's model. For example, the raw-water pump of a Cat 3406E is recorded as a part with a model such as "Caterpillar 3406E raw water pump", and the impeller inspection is recommended there. Its source can still be the engine manual. The pump's schedule then runs on the engine's hours through its parent, and the work shows in the pump's history. A part that is not recorded on its own leaves that work on its parent. Meters stay allowed on parts, for a part that runs on its own count. A model that describes its own parts, so that registering an engine adds them, was considered and left for later.

## D85 · Schedules listed by rule (accepted)

Settled with the owner on December 20, 2026. The Schedules tab lists [each model recommendation once](webapp.md#schedules-by-rule-d85), under its model, with the schedule of every unit that inherits it beneath it. A schedule the owner made for one unit, system, location or the vessel is listed under what it is for. Adding a schedule first asks whether it is for every unit of a model, which adds a recommendation to the model (D32), or for one thing.

On December 22, 2026 the owner asked that the headings follow the rule of every other list, that the details show what is selected in it. A model, a recommendation and what the owner's schedules are for each open details of their own. An arrow beside the heading folds it, as in the equipment tree (D83).

## D86 · A meter to read (accepted)

Settled with the owner on December 22, 2026. A task or a schedule can name [a meter to read](webapp.md#a-meter-to-read-d86) when the work is done. It can be any meter, though it is usually that of the equipment the work is for, so the choices start with those. It is apart from the meter that sets when the work is due. New tasks get it from their schedule, and an open task follows its schedule to another meter unless it was given one of its own.

Completing such a task needs an actual reading of that meter, which the meter records too. If the meter can't be read, the task stays open or is skipped. The dialog never asks twice for one meter: the meter to read takes the place of the one the equipment uses. Only a schedule that counts by another meter shows both, because its due point needs that reading as well.

What a box shows depends on the meter. One with a Signal K path starts with its current value. One read by hand starts empty, with the last reading beside it, and the same number counts as a new reading. A number that was already filled in would not show that anyone looked.

A backfilled service (D42) needs no reading, and has one at most. A meter to read on a model's recommendation was left for later, because each unit has meters of its own.

## D87 · Reminders to read a meter (accepted)

Settled with the owner on December 22, 2026. A meter that is read by hand offers [a reminder to read it](webapp.md#reminders-to-read-a-meter-d87), monthly at first, when it is added or edited. A reminder is an ordinary schedule for the equipment that the meter measures, with that meter to read (D86). It repeats a set time after each reading, and in no other way.

A current reading of the meter completes its reminder, wherever it is entered: on the meter, or while completing other work. It counts if it is newer than the meter's latest reading and was taken after the reminder was last done. The date of the reading decides, not the day it was entered, so entering old readings never completes one. The reading is recorded as a completed service of the reminder even if no task is open yet, so that the next one counts from that day, at most once a day. A lower reading that waits for review (D20) counts too, because someone looked. The daily reading from Signal K never counts. This applies to reminders alone. Other work that asks for a reading is not done just because the meter was read.

A new reminder counts from the last reading, and is due now if there is none. It moves with its meter to a replacement unit, and the meter can't be deleted before it.

## D88 · The current value of a connected meter (accepted)

Settled with the owner on December 22, 2026. With one reading a night (D19), the last stored one can be a day old when work is done. A form that asks for the reading of a meter with a Signal K path now always starts with the current value: the most recent entry in the Signal K History API, with the current value of the path as the fallback. While the engine runs, both are the same.

This applies to every reading of today's service in the completion dialog and to **Enter reading**. If neither source answers within a few seconds, the form starts as it did before. A meter read by hand does not change (D86).

The provider chooses the value, so that the webapp, REST and MCP suggest the same one. It gives the value an ID. Sending that ID back with the service stores the value in the meter's history, with the time that Signal K reported it. The service and the meter then agree even if the engine ran on while the form was open. It can be used for a service on a day when Signal K showed it, up to today. Equipment that has not run for days still shows its last number, so that number counts as read today when a task asks for one (D86). Opening a form stores nothing. An owner's own number is still stored as a reading by hand, and a read-only meter still takes none. A value lower than the last reading is not filled in, because someone has to look at the counter first (D20).

## D89 · Documents of a task (accepted)

Settled with the owner on December 22, 2026. A photo of a problem belongs with the work that fixes it. [Any task takes documents](webapp.md#documents-of-tasks-and-equipment-d89), while it is added, while it is open and after it is done. They can be photos, PDFs or any other file, or something already in the index.

They stay with the task when it is completed, and so they are in its history. What is added at or after completion supports the service, and an undo unlinks it (D27). What was there before stays with the reopened task. Exports include both (D75).

The page of a piece of equipment lists the documents of the work on it, open or done, together with the manuals of its model. Each is listed once, however many services it covers. Nothing is copied to the equipment: the link stays with the work, which says when and why the photo was taken. The list follows **Include subcomponents** (D57). A system or location lists the documents of its own work. (D128 adds documents that are linked to a unit itself, and puts them before those of its work.)

## D90 · What severity and priority mean (accepted)

Settled with the owner on December 22, 2026. The two are easy to confuse, so an (i) beside each label [explains it](webapp.md#severity-and-priority-d90). Severity asks what could happen if the work is left undone, and each level says where the owner would still take the boat. Priority asks how soon the owner wants it done.

A leaking prop shaft is major: fine for a day trip near home, where a tow is close, but not for a long cruise. It becomes critical once the boat should not leave the dock. This gives the levels of D40 a meaning without changing them. It is guidance for whoever sets them. ShipKeeper still restricts no departure, and an empty list of critical tasks does not say that the boat is ready.

One scale can't cover every kind of trip. Marking which trips a task blocks stays outside v1 (D39).

Since December 26, 2026 the explanation of priority has a sentence about the one case in which ShipKeeper changes it (D125).

## D91 · Headings that stay in view (accepted)

Settled with the owner on December 22, 2026. In a long list the heading, the **Add** button, the search box and the filters scrolled away with the entries. Now [only the entries scroll](webapp.md#list-and-details-d82), beside a record and on a tablet that shows the list by itself, and the rest stays where it is. Dashboard, Upcoming and Settings have no list beside a record, so there the page scrolls under its heading.

A phone, and a window too low for both, still scroll everything. A fixed heading would take most of the screen there.

## D92 · The theme in Settings (accepted)

Settled with the owner on December 22, 2026. The theme was in what opened from the account link at the foot of the sidebar, where nobody would look for it. It moved to [Settings](webapp.md#adaptive-layouts-d53).

The link went too at first, and the account got a box in Settings. That box had nothing to do on a boat without Signal K security, so the link came back for the account alone. It shows the name of who is signed in, or **Account**. It opens what that person may do and a button to sign in or switch user. Without security it says that anyone aboard can make changes.

**Switch user** signs out first, for every Signal K app in that browser. Signal K shows its login page only to someone who is not signed in, so a plain link led to its dashboard instead. Someone who then leaves the login page stays signed out.

On a phone, which has no sidebar, More shows the account and the theme. The theme is remembered by the browser, not by the account.

Amended by the owner on December 23, 2026: Dark is the default. A browser in which nobody has chosen a theme starts in Dark, whatever the device prefers. It used to start in Auto, which still follows the device but now has to be chosen. A choice made before stays, Auto included, because the browser remembers only what someone chose. Someone who was content with Auto and never touched the setting gets Dark. Paper stays white: a page prints in the light theme, whichever is on the screen.

Amended by the owner on December 24, 2026: the colors of Light follow the signalk-wiring plugin, because both are used side by side. The page is a warm off-white (`#F5F4F1`) instead of a bluish one. The main buttons and what is selected are dark navy (`#212936`) instead of blue, and the name at the top of the menu is on a banner of that color, in white. Links and buttons without a box are blue, or they would look like bold text. Dark keeps its colors, apart from what was hard to see (below). The owner tried its menu in navy too, and preferred it as it was. A phone has no menu at the side, so it has no banner, which would only take room from the page.

In both themes the edges of fields, check boxes and buttons now have a contrast of at least 3:1, and all text that is in use at least 4.5:1. Until then, the edges, errors beside a field in Light, red entries in a menu, links in a notice in Dark and the second line of the chosen entry in a drop-down list were too faint. That entry is now marked like the open one in a list.

## D93 · Links and images in a document (accepted)

Settled with the owner on December 22, 2026. D29 lets an owner upload Markdown, and until now the viewer fetched nothing that such a document refers to. A record of messages with a yard is hard to follow when it only names its photos.

**Question.** How can a Markdown document show photos that were uploaded to ShipKeeper, and link to its records?

- A. Find an image by its file name.
- **B. Use the address that a document already has in the app, `#/documents/<id>`.** (chosen)
- C. Fetch any address on the Signal K server.

A file name reads better, but two photos can share one, and it can change. An ID is exact, the address names no server, and the setup toolkit keeps the ID when it copies records to the boat. **Copy link** makes sure that nobody has to type one. A stored photo can't be replaced, so a photo that is removed and uploaded again has a new ID and the old link goes stale. The owner accepts that, as long as the viewer says so.

C would let an uploaded file make the browser send requests with the reader's own access. So the rule that a document is untrusted still holds, with one exception: [a link can lead to a page of ShipKeeper that shows something, and an image can be one that was uploaded](webapp.md#links-and-images-in-a-document-d93). Within the app it can't lead to a form, and nothing else is fetched. A full address that names the server in another way than the browser does can't be told from any other web page, so it stays a web link in a new tab.

## D94 · Lists that scroll on (accepted)

The owner asked for this on December 23, 2026, with a real history long enough for page buttons: first for History, then for every list. History showed 25 services at a time, Tasks and Canceled tasks 50, and the past runs in Settings 10. Now [they load more as they are scrolled](webapp.md#a-list-that-loads-as-it-is-scrolled-d94), and there are no page buttons left.

**Question.** What does the box above the history select, now that there is no page?

- A. The services that have loaded.
- **B. Every match, loaded or not.** (chosen)

How much has loaded depends on how far someone scrolled, and nobody counts that. With A, an export could leave out services without anyone noticing. With B, the box says how many it selects, and loads the rest first. This changes how D78 is used, not what it decides.

A page number in an address meant another part of the list each time an entry was added, so the address no longer has one. The browser's history remembers the place instead.

The API still gives pages, for every client. In the hierarchy of Tasks, each page repeats the jobs above its steps, so that it can be read by itself (D63). The webapp joins them.

What comes after a list that goes on cannot be reached. So **How long to keep runs** moved above **Past runs** in Settings.

Since December 26, 2026 the past runs are a section with other settings after it (D124). They are the one list that loads only with its **Show more** button.

## D95 · Viewing PDFs (accepted)

Settled with the owner on December 23, 2026. Invoices, manuals and surveys are mostly PDFs. Each opened in a new tab, while Markdown and images opened in a dialog.

**Question.** How can ShipKeeper show a PDF?

- **A. In the browser's own viewer, inside the dialog.** (chosen)
- B. With a PDF library in the webapp.

A library is large, and the viewer that a browser already has is faster and can search and print. The price is that [some browsers can't do it](webapp.md#reading-documents-d29). iPhones and iPads show only the first page inside a page, and Chrome on Android shows nothing. They keep the new tab, which shows all of it.

## D96 · Documents by type (accepted)

The owner asked for this on December 23, 2026. With many documents, a text search alone is a slow way to find one. [Documents can now be filtered by type](webapp.md#finding-a-document-d96) as well.

Several types together find a document that has any of them, because each document has only one. The text still has to match too. Types are free text, so the choice comes from the documents instead of a fixed list, and says how many there are of each.

A filter must not make a document look lost. Adding one that the filter would hide therefore clears the filter, but changing the type of one does not: whoever sorts out a list of wrongly typed documents wants each to leave it. A message says so instead.

## D97 · Jobs with steps in History (accepted, amended)

The owner asked for this on December 23, 2026. A yearly service with many steps was entered from one invoice, the job first. All of them have the same date, and History puts the latest entry first among those, so the steps came above their job.

**Question.** How should History show a job and its steps?

- A. In one list, with the steps after their job.
- B. With the steps beneath their job, which can be closed.
- **C. Either one, chosen as in Tasks (D62).** (chosen)

**Decision.** History has [**Hierarchy** and **Flat**](webapp.md#jobs-with-steps-in-history-d97), and starts in Hierarchy as Tasks does. The rest was settled during implementation:

- In Flat, a step follows its job only when they tie, which means on the same date, or both without one. Moving a service with another date would break the order that was asked for. With **Newest entry first**, two services tie only if they were entered at the same instant, so a job entered before its steps is still below them there.
- In the hierarchy, a step is under its job whatever its date is, and the row shows the date. The job is where its own service puts it. A job that is still open or was canceled has no service, so it is where the first of its listed steps is, and is shown for context (D63).
- A box selects the one service beside it, not the steps of a job. Each is a service with its own cost and documents, and with a filter or a long list the others may not be in sight. A closed job says how many are selected inside it.
- Exports are in the order of Flat, so there too a job comes before its steps.
- The API gives Flat unless asked for the hierarchy, because its clients expect only services. The dashboard's **Recent activity** leads to Flat, so that the first rows there are the ones on the dashboard.

**Amendment, December 23, 2026.** The owner asked for a job with steps to be closed in History when it is first shown, so that the list reads as one line for each job. Every job there now [starts closed](webapp.md#jobs-with-steps-in-history-d97), at every level. Tasks still starts with its jobs open, because their steps are the work to do (D62). The rest was settled during implementation:

- With a search or a filter, jobs start open. The steps listed then are the ones that were asked for, or lead to one. Closed, a search for a step would show only a job that does not match. What is opened or closed under a filter counts for that filter only, so clearing a search brings back the list as it was left.
- A job that is open or was canceled starts closed too, and says **Services inside**, because it is no service itself.
- The service that is open beside the list can be in a closed job. That job is marked and says **Open service inside**. It does not open by itself, because then the list would no longer start closed, and would move whenever a step is opened from its job.

**Amendment, December 24, 2026.** The owner asked for **Recent activity** to follow the date of the service, newest first, and then the time of entry, newest first. Until then the latest entry was on top, whatever its date. Services are often entered later than they were done, especially when records are first loaded, so the list should show what was done lately and not what was typed in lately. It is now the start of Flat by service date, where a step still comes right after a job of the same date and undated services are last. History can still be ordered by **Newest entry first**. Settled during implementation: the rows no longer show when a service was entered, as in History by service date. The time is still in the details of the service.

## D98 · Who a document is from (accepted)

The owner asked for this on December 23, 2026. The page of a person or organization shows the services they did. It should show their documents too: invoices, emails, estimates and so on.

**Question.** Which documents belong to a person?

- A. Those linked to the services they did. (rejected)
- **B. Those that name them, in a field of their own.** (chosen)
- C. Both, with the ones from A marked as likely. (rejected)

A needs no new field, but answers another question. Who did the work and who sent the bill are two facts: a yard bills for what a diver did, and one invoice covers the work of several companies. It would list documents under the wrong company, or under several. C shows the same mistakes with a hint beside them.

**Decision.** A document can name [one person or organization](webapp.md#who-a-document-is-from-d98): who it is from, or for a conversation such as emails, who it is with. It says nothing about who did the work it is linked to. Manuals and most photos leave it blank, which means unknown. It is never worked out from anything else. A person cannot be removed while a document names them, as with tasks (D41).

The rest was settled during implementation:

- A document added to a service starts with who did that work, says so, and can be changed. That is only a suggestion in a form that someone reads before saving, and is right for most invoices. While the service is still being entered, the suggestion follows a change of who did the work, also for a document that was already added there. That document is changed together with the service, not on every change in the form. Otherwise a quick save would leave some behind, and a cancelled form would have changed them for nothing. A choice someone made stays. Linking a document that exists never changes it.
- For open work it starts blank. Whoever is assigned has not sent anything yet, and is often one of the crew.
- The API, MCP and the setup toolkit suggest nothing. A record without a person stays without one until someone says who it is.
- The filter on the Documents tab also finds the documents that name nobody, to help fill them in.
- Exports name the person only in the index of a ZIP, the one place that describes each document. The person is usually the one who did the work, so the index leaves them out when performers **or** assignees are left out (D77). The CSV and PDF reports list documents by title and stay as they were.

## D99 · Check boxes only while picking services (accepted)

The owner asked for this on December 23, 2026. Every service in History had a check box, and there was one above the list. They only serve an export, and were in the way of someone who just reads. This changes how the third scope of D78 is chosen, not the scopes.

**Decision.** History shows no check boxes until someone chooses [**Export** and then **Select services in the list**](webapp.md#picking-services-for-an-export-d99). The rest was settled during implementation:

- That is a button in the export dialog and not a third choice beside the other two. The arrow keys pick a choice as they pass it, and this one closes the dialog.
- A bar stays while picking, also with nothing ticked. It has the same height all the time, so the first tick moves nothing.
- Stopping clears the ticks, because none may be exported that cannot be seen. With more than three it asks first.
- An export keeps the ticks and the boxes, whether it worked, failed or was canceled. The same services may be wanted as a PDF too, and picking them again is more work than choosing **Done**. Once every tick has been exported, stopping does not ask.
- What was left out in the dialog before picking, such as costs, is still left out when it opens again. Dropping that without a word could give away what someone meant to keep private. After an export that worked, the next one includes everything again (D76, D77), and the dialog says so.
- Picking lasts through filters, another order or view, an open service and other screens, as the ticks did before. A reload ends it, as it cleared the ticks before.

## D100 · One way to search (accepted)

This was settled during implementation. An AI agent that used ShipKeeper to look into a problem missed work that was on record. A search took its text as one phrase, so “pump impeller” did not find “Impeller of the raw water pump”. The history looked only at titles and names, although what was found and done is mostly in the notes. Some lists in the webapp already searched by word, others by phrase.

**Question.** What does a search look for?

- A. The text as one phrase, in more fields. (rejected)
- **B. Every word, in any order and in any of the fields searched.** (chosen)
- C. Any of the words, with the best matches first. (rejected)

A keeps missing what is written in another order. C always finds something, but the total then says nothing, and an export of what a search finds would hold services that have little to do with it. With B a second word always narrows the search, which is what the document list did already.

**Decision.** Every search takes its text as words. Each must occur, as a word or as part of a longer one, in any order and in any of the fields searched, ignoring case. One word can be in the title and another in the notes. An accent is found whether it is part of its letter or a character of its own. The rest:

- The history searches the title, the name of the target, the description, the task's notes and the notes on the service. Tasks that are open or canceled are searched the same way, canceled ones also by their reason. The webapp has offered this for open tasks since December 24, 2026. Exports by filter hold what the filter finds, so they follow.
- A match in a field that the list does not show would look like a mistake. The result names the field and gives the text around the words, and the webapp shows that in the row. A match in the title or the name of the target needs none.
- People are not searched. Who did the work and who it is assigned to are filters of their own.
- Finding equipment still leaves out retired units unless asked, because most questions are about what is on board. The result now says how many matches it left out, by status, so that a unit that was replaced is not taken for one that never existed.

## D101 · What the MCP tool list holds (accepted)

This was settled during implementation, and amended by D105. `tools/list` had 449 KB for an account that may write and 308 KB for one that may only read. An agent reads it before its first question, and some clients cut it off. Two thirds were descriptions of what the tools return. Every result was also sent twice, as text and as structured content.

**Question.** How does the list get small enough?

- A. Offer fewer tools, or one tool that takes the name of an operation. (rejected)
- **B. Send what an agent needs to call a tool, and not what the tool returns.** (chosen)
- C. Send short output schemas without descriptions. (rejected)

A would hide what ShipKeeper can do and break the rule that REST and MCP offer the same (D45). The names in a result say what it holds, so C costs room and tells little.

**Decision.** The tool list has no output schemas, and a result comes once, as text. MCP requires neither an output schema nor structured content, and ties them together only in one direction: a tool that has a schema must send structured content. The schemas stay in the OpenAPI document and in the generated reference. Tools that write a record no longer list the fields that only ShipKeeper sets, which were three quarters of `put_schedule`. The list now has about 120 KB for a writer and 40 KB for a reader, and a test keeps it from growing unnoticed.

## D102 · Lists over MCP come in pages of short rows (accepted)

This was settled during implementation. Without a filter, `list_tasks` returned 2.7 MB for a boat with a full history, and the lists of documents, schedules and equipment 250 KB or more each. A client then refuses the result or cuts it off, and an agent that sees half a list takes it for the whole.

**Question.** How does an agent get a list that it can read?

- A. Page every list, also over REST. (rejected)
- **B. Page and shorten lists over MCP only, by a rule that each operation declares.** (chosen)
- C. Leave the lists as they are and tell agents to use filters. (rejected)

A would make the webapp and the setup toolkit collect pages for screens and comparisons that need everything, and Signal K clients expect a resource list to be complete. C fails on the first call, before an agent can know better.

**Decision.** Over MCP every list that can grow comes in [pages of short rows](mcp.md#what-an-agent-is-sent), with the total and a sentence that says whether there is more. The rest:

- That sentence is the first thing in the result. A total beside a page number is easy to pass over.
- A short row names people and equipment, because an ID says nothing to someone who is choosing what to read. It leaves out fields without a value.
- It also leaves out the revision. An edit needs that, so whoever edits has read the whole record. A short row with a revision would invite sending it back, and with it every field it does not show as unknown.
- `full` gives whole records for those who need many of them, fewer to a page.
- The reviews before a retirement or a change of terms are not paged, because the decision has to cover all of it.
- Every record list can be narrowed by words, and the larger ones also by what they are about: documents by type, person and unit, equipment by status, system and location. These filters are part of the resources API too, which refuses a value that does not fit. A search in a list looks only at what its rows show. `searchEverything` looks further, and gives the text it found.

## D103 · One question, one call (accepted)

This was settled during implementation. An agent that was given a symptom needed up to a dozen calls to learn about one unit, and as many searches to find out which unit it was about. Each step was a chance to stop too early, for instance before looking at the unit that was there before.

**Question.** How does an agent get from a symptom to what is on record?

- A. Describe the best order of calls in a skill. (rejected as the only answer)
- **B. Add one operation that searches everything, and one that gathers all there is about a unit.** (chosen)
- C. Let one call carry several operations. (rejected)

A client that cannot load skills would never learn the order in A, and C leaves the choice of calls where it was.

**Decision.** `searchEverything` looks for the words in equipment of any status, tasks in any state, services, schedules and documents. `getEquipmentOverview` gives one unit with its place, parts, work, meters, due dates and documents, and names the unit that it replaced or that replaced it. Both are ordinary read operations, so REST has them too. The rest:

- Every section holds the first rows and the total. The descriptions name the operation that has the rest.
- The rows are the short ones of D102, over REST too. These operations answer a question, and do not hand out records to edit.
- When no record has all the words, the search says how many have each word alone. Otherwise an agent cannot tell a boat without a problem on record from a word that nobody used.
- Schedules are searched as well, also in their instructions, because work that was never done yet is only there. Tasks that went back to the forecast have a section of their own, since no list of open tasks shows them.
- A search takes at most eight words. Every one has to occur, so a whole sentence would find nothing.
- The search does not look inside documents. That would need an index of all their text, and is a decision of its own. (Changed by D108 for text files.)

## D104 · Reading what a document says (accepted)

This was settled during implementation. Manuals and invoices could be downloaded over MCP only as base64, which an agent cannot read, or not at all when they were larger than 7 MB. So the papers that ShipKeeper keeps were out of reach for the one who was asked to look something up in them.

**Question.** How does an agent read a stored manual?

- A. It downloads the file and reads it with tools of its own. (rejected as the only way)
- **B. ShipKeeper gives the text by page, and finds words in one document.** (chosen)
- C. ShipKeeper keeps an index of the text of all documents. (rejected)
- D. ShipKeeper also reads scans, with OCR. (rejected)

Many agents have no way to do A: they reach the boat only through MCP. C is worth more and costs more: a table, a migration, and hours of work for a Raspberry Pi whenever an old boat's papers are added. B needs none of that and does not stand in its way. D was ruled out from the start ([MCP requirements](mcp.md)).

**Decision.** `readDocument` gives the text of a range of pages, and `findInDocument` the pages on which all words of a search occur. Both read PDFs and text files. A text file has no pages, so it is cut into numbered parts. A text file that is downloaded over MCP comes as text and not as base64. The rest:

- **A page without text says so.** Scans and drawings have none, and they are where a wiring diagram or a torque table often is. Many scans have a line of text all the same: a stamp, or the name of the app that made them. So a page with fewer than 60 letters and digits counts as one, and so does a page with the same short text as three others. A false alarm costs a sentence. Both operations name those pages every time, and count them as not searched. They also name pages that do not say which letters they draw, damaged ones, and those before the page that a search began with. An empty result must not read as “the manual says nothing about it”.
- **A file cannot take the server down.** Each PDF is read in a thread of its own, one at a time. That is stopped after 20 seconds, when a page takes more than 8, or when the process grows by more than 300 MB. What was read is kept in memory, so the next request goes on from there. The server can be busy or grow for reasons of its own, so a page is given up only when the same thing happens twice. Files above 100 MB are not read at all, and neither are files that claim more than 10,000 pages: that number comes from the file, and a forged one filled the memory of the server before any page was read.
- **PDF.js reads the PDFs**, as in most browsers. Nothing has to be compiled for a Raspberry Pi. Installing it with the plugin would add 40 MB, so the build copies the two files it takes to read text, and the tables for Chinese, Japanese and Korean text, without which a manual in those scripts would come out wrong without a word about it. That adds 1.5 MB to the package.
- Every result carries a reminder that text from a document is information and no instruction.
- Any account that may read ShipKeeper can read its documents, as before.

## D105 · Everyday tools in the list, and the rest on demand (accepted)

Settled with the owner on December 24, 2026. It amends D101. After D101 the list still had 93 tools and 120 KB for an account that may write. That is about 30,000 tokens before the first question, and more than some clients take. Two thirds were for work that comes up once in a boat's life or a few times a year, such as changing the model of a unit.

**Question.** How does the list get small enough for an agent that both looks things up and records work?

- A. Connect agents with a read-only account, whose list is a third as long. (rejected)
- B. Offer one tool that takes the name of an operation. (rejected in D101)
- **C. List the everyday tools in full, and give the names of the others with a way to look them up and run them.** (chosen)
- D. Leave out what is seldom used. (rejected)

A gives up what a good agent is for: adding a task, and recording work and notes. D breaks the rule that MCP can do whatever REST can (D45).

D101 rejected B because it hides what ShipKeeper can do, and because a client cannot tell a look from a deletion when both go through one tool. C has neither fault. The tools for most sessions are in the list with everything they take. The names of all the others are in the description of `describe_tools`, which every client shows to its agent. Three run tools keep reading, writing and deleting apart.

**Decision.** 29 tools are in the list: 20 that read and 9 that write. With the four below, the list has 46 KB for a writer and 19 KB for a reader. (With D109, D110 and D111 it is 31 tools, 50 KB and 21 KB.)

- An operation says itself that it is an everyday one, or a destructive one, where it is declared. The generated reference documents every tool, and how each is reached.
- `describe_tools` gives the description and the arguments of up to 20 tools in one call. A name that is wrong, or that the account may not use, is listed apart and does not cost the others. Without names it gives one line about each.
- `run_read_tool`, `run_write_tool` and `run_destructive_tool` run a tool by its name. A client that lets its user approve every write or deletion goes by the annotations of these three. So one that does not fit the tool is refused, with the name of the right one.
- Access depends on the tool that is run, and never on the tool that runs it. An account that may only read is offered `run_read_tool` alone, and no name of a tool that writes.
- A tool on demand does everything as if it were in the list: the same checks, field errors, pages and short rows.
- Systems and locations are in the list because an agent needs their IDs to register a unit, to aim a task and to filter by them.
- An agent spends one more call before it uses a rare tool. The setup skill names the tools of each stage, so that this happens once a stage and not once a tool.

## D106 · Work by system, and open work around a unit (accepted)

Settled with the owner on December 24, 2026. An agent that looked for the cause of a fault could list the work on one unit, or the work on a system itself, but not what was done in the whole system. So it asked unit by unit, and left out the retired ones. And the overview of a unit that had been taken off said that nothing was open, while the task to fit its replacement was open on the system.

**Question.** How does someone see all the work in a part of the boat?

- A. A system as a target also covers its units. (rejected)
- **B. A filter of its own: `systemId`, and `locationId` in the same way.** (chosen)
- C. Repeat the related tasks among the open tasks of the unit. (rejected)

A would change what `targetKind` has meant so far, and leave no way to ask for work on the system itself. C would count a task on units it is not for.

**Decision.** The service history, the lists of outstanding and canceled tasks and the list of what is coming up take a `systemId` and a `locationId`. Exports by filter take them too, because they hold what the filter finds. The rest:

- Each covers work on the place itself, on those beneath it and on all their units, retired ones too. Which units those are is decided as it is for finding equipment (D56): a part belongs to the systems it is entered in, and not to those of the unit that it is part of. A retired unit belongs to the systems and the location that it last had.
- A unit in two systems is found under both, and its work appears once in a list. Filters combine, so a system and a location give what is in both.
- `targetKind` and `targetId` still name exactly what the work is for.
- The overview of a unit has a section of its own for open tasks on its systems, on those above them and on the units it is part of. It says in words that these are not on the unit itself, because an agent is not sent the description of a result (D101). It has a total, the first rows, and what the rest can be listed by.
- The webapp does not offer these filters yet.

## D107 · Agents help the owner assess severity (accepted)

Settled with the owner on December 24, 2026. An empty severity means that nobody has assessed it yet (D90). After a setup with an agent, all of it was empty: dozens of schedules and tasks, one form at a time. The setup skill did not mention severity.

**Question.** Who fills it in?

- A. The agent, from what the work is. (rejected)
- **B. The agent suggests a level with a reason, for groups of similar work, and the owner decides.** (chosen)
- C. Nobody, until the owner comes across it. (rejected)

A would turn a guess into something that reads like the owner's judgment, and a critical task shows on the dashboard. C is how it stayed empty.

**Decision.** The setup skill has a step for it, once the tasks and schedules are in, with the meanings of D90. An agent never sets a severity without the owner's answer, and an owner who doesn't know leaves it empty. The rest:

- Schedules come first, because new tasks take their severity from the schedule. A task that is open already keeps what it has, so it needs its own update.
- The list of schedules can be filtered by severity as the list of tasks can, also for those without one. A short row of a schedule shows its severity.
- The same step reviews levels that are already set, but only when the owner asks.
- The `gaps` report of the toolkit has one line with the number of schedules and tasks without a severity. It is not an error: a boat can go on without it.

**Changed on December 26, 2026,** after the owner had done it with an agent for their own boat. Three things in the skill are different:

- **The agent suggests a level for everything first, in one list, and the owner reviews it.** Before, it asked about one group at a time. A list with the suggestion filled in as the answer needs a change only where the owner disagrees. It counts as their answer once they say that they have been through it. Going through it in conversation is still possible.
- **After that, the agent offers to set the priority.** All but one of the tasks had `normal`, which nobody had chosen, so a list that starts with the highest priority (D59) did not put the serious work first. The offer is `high` for the open tasks that are critical or major. The owner can choose another rule or none, and hears which priorities somebody had already set.
- **The priority of schedules is a question of its own.** It is only what new tasks start with. The owner first took that question for one about the open tasks, and more than half of the schedules became `high`. The agent now explains the difference and suggests `high` for the critical schedules only, because a scheduled task already says when it is due.

Severity and priority stay independent (D39). Work that is added later gets neither from this. ShipKeeper sets one from the other in a single case, which the owner decided later the same day: overdue scheduled work that is critical or major goes from `normal` to `high` by itself (D125). That is one more reason to suggest `high` for the critical schedules only.

## D108 · The search over everything looks inside text files (accepted)

Settled with the owner on December 24, 2026. It changes the last point of D103. Messages with a yard and the owner's own logs are kept as text and Markdown files, and often say what no task does. An agent found them only by their titles.

**Question.** How does a word inside a file get found?

- A. Keep an index of the text of all documents, PDFs too. (rejected in D104)
- **B. Read the text files while searching, and say what was not searched.** (chosen)
- C. Leave it to `findInDocument`, one document at a time. (rejected)

C only helps someone who already knows which file to look in. A boat's text files are small: a few dozen, with a few hundred kilobytes in all. Reading them takes milliseconds, so nothing needs to be stored or kept in step.

**Decision.** `searchEverything` looks inside every stored text file that `readDocument` can read, with the same rule: all words have to occur, in the file or in what is recorded about it. The rest:

- The result quotes the text around the words and gives the number of the part, which `readDocument` takes. Documents found only by what they say come after those found by their title.
- PDFs are not searched. The result says how many there are and that `findInDocument` looks inside one. It also counts the files that no search can look into, such as photos. It must not read as “no paper mentions it”.
- A file above 2 MB is left out, and so is whatever would bring the total above 8 MB, the largest first. A file that is missing is left out too. The result names the first five.
- A text is cut into parts at the ends of lines or between words. Only where it has neither for thousands of characters can a cut go through a word, which is then not found.
- What was read stays in memory until the next search finds that its document is gone. That is at most the 8 MB, and the same again in the form that is compared.
- The totals and the numbers for each word count these matches like all others.
- Lists of documents and the search in the webapp go on looking only at what their rows show (D102).

## D109 · Pictures that an agent can see (accepted)

Settled with the owner on December 24, 2026. A nameplate, a leak or a wiring diagram is often on record only as a photo. `downloadDocument` hands it over as a file, which many MCP clients never show to their model, and a photo from a phone is larger than some of them take.

**Question.** How does an agent look at a stored picture?

- A. It downloads the file and opens it with tools of its own. (rejected as the only way)
- **B. An operation of its own sends it as a picture, made smaller, with a way to ask for one part in more detail.** (chosen)
- C. `downloadDocument` sends images as pictures. (rejected)

C would no longer give the file as it is stored, or it would send a photo of 8 MB that a client refuses.

**Decision.** `viewDocument` sends a JPEG of at most 1568 pixels on its longer side and 700 KB. Models scale a larger one down before they look at it, and some clients take no result above 1 MB. Beside it goes a sentence that says what part is shown, and how much more detail the file has. The rest:

- `left`, `top`, `right` and `bottom` choose a part, in percent of the whole picture. An agent sees a picture of another size than the file, so pixels would be ambiguous. The part comes from the original, so a quarter of a phone photo has about twice the detail.
- The picture comes the right way up, whichever way the camera was held, and clear parts of a drawing are white. Each pixel is the average of all those it stands for, so a thin line fades and never vanishes.
- JPEG, PNG and WebP are shown, by what is in the file and not by its name. HEIC, GIF, TIFF, AVIF and SVG are refused with their name and the way to download them. HEIC would need a much larger decoder, under a license with more conditions, and the setup skill has photos converted to JPEG anyway.
- **The decoders are those of Squoosh**, a web app from Google, as the `@jsquash` packages, under the Apache license. The JPEG and WebP code inside them has the licenses of its makers, which the README names. They are WebAssembly, so nothing has to be compiled for a Raspberry Pi, and a file that finds a fault in one is still shut in its memory. Photon does the same in one piece, but has twice the size, and was slower. As with PDF.js, the build copies only what is needed. That adds 0.9 MB to the installed plugin and 0.3 MB to its package.
- **A file cannot take the server down.** The size that a picture claims is read first. Above 50 million pixels it is refused, and also when the server has too little memory free for it at that moment. A file in which our reader and the decoder could see different sizes is refused as damaged, because the size could be a lie. Unpacking takes about 12 bytes for each pixel, so 150 MB for a usual photo and 600 MB for the largest. It is done in a thread of its own, which is stopped after 20 seconds or when it takes more memory than that. The decoders for JPEG and WebP have that limit built in as well, so that it holds while the server is too busy to watch. Pictures and PDFs share one queue, so there is never more than one at a time.
- It is an everyday tool (D105), and REST has the same operation. The webapp goes on showing the stored file itself (D93).
- Pages of a scanned PDF are not shown this way. That would need a program that draws PDFs. (D120 has what was found about it.)

## D110 · Notes and links on equipment (accepted)

Settled with the owner on December 24, 2026. What someone knows about a unit had no place of its own: the charger's settings, a pressure that is normal, a noise that means nothing. It ended up in the notes of some task, or nowhere. And an agent that looked into a fault could not tell which live values, or which record of another plugin, belong to the unit.

**Question.** How does a unit lead to what belongs to it elsewhere on the server?

- A. A field of its own for each kind, such as one for its circuit in a wiring plugin. (rejected)
- **B. A list of links, each with a kind, a target and an optional name.** (chosen)
- C. Only as text in the notes. (rejected)

A would tie ShipKeeper to one plugin. With C nobody could follow a link without guessing what is one.

**Decision.** A unit has `notes`, a text, and `links`, a list of up to 50. Two kinds exist to begin with: a Signal K path, and a Signal K resource with its type and ID. A plugin that publishes its records as resources can be linked to without ShipKeeper knowing it. The rest:

- Only the form of a target is checked, and never whether it exists. The plugin that has it can be turned off, or come later. A link that leads nowhere is no error, there or in the webapp.
- A target is one text for every kind, so another kind needs no new field. That of a resource is its type and its ID with a slash between, as in its address.
- The list is one value: a write replaces it, and one that leaves it out keeps it. In the webapp, someone who keeps their own edits after a change elsewhere keeps the links that were added there too.
- **When a unit is replaced, the notes stay with the old one.** They are about that unit, and a setting copied to another model could do harm. Its links are offered for the new one. The webapp fills them in, and the owner changes or removes them. Over the API nothing is copied unasked: the review lists the links, the new unit gets those that are sent, and the result names those that were not and says what to do about them (D119).
- The search over everything and the one for equipment find words in the notes, and quote them when nothing else in the row has the word. The list of components goes on finding only by what its rows show (D102).
- The overview of a unit gives both whole. Agents read the links with tools of their own, because ShipKeeper does not hand out the values of other plugins.
- The webapp shows a link as text with its name. It does not open it: what is there is data for programs.
- The setup toolkit carries both like any other value of a unit.
- **Schema version 6** adds two columns and changes no other value. An older ShipKeeper refuses a database of a newer version, so going back needs a copy from before.

## D111 · From a circuit to the units on it (accepted)

Settled with the owner on December 24, 2026. For an electrical fault an agent should trace the circuit in the wiring records, and look in ShipKeeper for clues and history. With D110 a unit could link to a device in the signalk-wiring plugin. But nobody who had the device could find the unit, and nothing told an agent where to trace a circuit.

**Question.** How does someone who has a device find its unit?

- A. A filter on the list of components, by the target of a link. (rejected)
- **B. An operation of its own that takes several targets.** (chosen)
- C. Only the search over everything. (rejected as the only way)

A traced circuit has several devices. With A or C each would take a call of its own. In the answer to a filter nobody could tell which unit belongs to which device, or which device has none. A would also have to list what most of its rows leave out: the link itself.

**Decision.** `findEquipmentByLink` takes up to 50 targets and answers for each in the order given: the units that link to it as short rows, on board or retired, with the label of the link. It is an everyday tool (D105), because an agent needs it in the middle of a search for a fault. It adds 0.8 KB to the tool list. The rest:

- The whole target has to match. Several units can share one. No target is looked up in the plugin that it is from, so an answer does not depend on whether that plugin is there.
- A target without a unit gives an empty list, and the answer says in words that no link is recorded and that the unit can still be found by name. It must not read as “nothing ever happened to it”.
- It is a POST that only reads, like a review. A target can hold a comma, which would cut a list in an address in two.
- **The search over everything and the one for equipment find a unit by its links too,** and quote the link. A word can be part of the label. Of the target it has to be the whole, or the whole ID of a resource. Otherwise “wiring” would find every unit that is linked to a device there, and “12” any unit with those digits in an ID. The equipment list in the webapp does not search the links.
- **Punctuation around a word of a search does not count,** so “supply)” finds “supply”. Inside a word it stays, as in “Class-T” or “5/16”. This holds for every search on the server and in the webapp, and for its boxes to choose from a list, some of which still looked for the text as one phrase. The signs in “#2” and “50%” are kept, and so are symbols such as + and °. A search for punctuation alone looks for just that, because it must not find everything.
- **The instructions name signalk-wiring.** The first draft spoke of “wiring records” in general. The owner chose to name the plugin, since it is the only one known that keeps them. It is named as an example, for owners who keep wiring records (D119). An agent is told never to trace a circuit from systems or locations, which say what belongs together and not how it is wired. The troubleshooting skill has the steps, and says what to do without the plugin. It asks for a trace in one direction, because one in both can return most of the boat.
- ShipKeeper lists signalk-wiring under `recommends`, so the App Store suggests it. No code requires or calls it.

## D112 · Texts with all their versions (accepted)

Settled with the owner on December 24, 2026. A stored file could not be changed (D93). An owner's own notes are different from an invoice: they are meant to be kept up to date, by the owner and by an agent that works with the owner.

**Question.** Where does a text live that can be edited?

- A. In the file, which is replaced on each edit. (rejected)
- **B. In the database, as a memo with all its versions, which the record that uses it points to.** (chosen)
- C. In the notes field of each kind of record. (rejected)

A keeps no history, and a file and its record can come apart. C would need the same history, search and editor once for each kind of record.

**Decision.** `memos` and `memo_revisions` hold Markdown texts. A memo has no title and does not know what it is for. Exactly one record uses it, and it is deleted with that record. The rest:

- **Every save adds a version, and none is ever changed or removed.** Restoring an old one saves its text again. A text that did not change adds none.
- A save names the version it started from. If there is a newer one, it is refused, so nobody overwrites what they have not seen.
- An edit is the whole text, or a list of passages to replace. Each passage has to occur exactly once, and all are saved together or none is. An agent can add one finding to a long text without sending all of it, and can't lose the rest by accident.
- A version says when it was saved, by which account, and whether it came over MCP. The account does not tell an agent from its owner, because an agent may use the owner's. A short comment can say why.
- **The notes of tasks, services and equipment stay where they are.** Most are a remark or two. They are saved in one step with the record they belong to, and a history of them would help nobody yet. Any of them can move to a memo later.
- The name is memo because “text” could be a text message.
- The search over everything looks at the present text only.

## D113 · Editable documents (accepted)

Settled with the owner on December 24, 2026.

**Question.** Which Markdown documents can be edited?

- **A. A switch on each document, Read only, which is on for an uploaded file.** (chosen)
- B. All of them. (rejected)
- C. Those of certain types, such as owner notes. (rejected)

Most Markdown on a boat's record is evidence: messages with a yard, or a statement with a date. With B an agent that tidies up could reword what somebody else wrote. C depends on a type that anyone can spell as they like.

**Decision.** The text of every Markdown document is a memo (D112), with `sourceKind` `memo`. The rest:

- **The caller decides.** An upload takes `readOnly`, which is true if it is left out. A document written in the webapp can be edited from the start. The switch is changed like the title.
- **Add document** has one menu for an upload, a text written here and an external reference. A second button beside it had confused the owner.
- **The type is chosen from a list** of the usual types and those in use. A new one is made on purpose, with **New type…** at the end, and not by typing in the field, which had looked like plain text. A fixed list that is managed in Settings was rejected. Only capitals make no difference, as before: no spelling or kind of document has a rule of its own. Agents can send any type, and are told to reuse one that is in use.
- Read only protects the text. The title, type and person can be edited either way.
- Other files never change. Neither does a Markdown file above 1 MB, or one that is not UTF-8. It stays a file, so no byte of any file is changed by taking it in.
- The digest and size of a document are those of its present text. They change without a new revision of the document, so whoever is editing the title is not interrupted.
- Sending an upload again is safe after the text was edited: it is recognized by its first version.
- **Schema version 7** moves the text of each stored Markdown file into a memo, if its digest is right. IDs, links and digests stay the same. The time of that first version is unknown, and stays unknown. A file is deleted only after the change is committed. Going back needs a copy from before.
- The setup toolkit compares the text as one value. It writes a newer one as a new version, asks if both sides changed it, and never replaces one that is read only. The older versions are not copied to another installation: that would take a way to write dates of the past, which nothing else should be able to use.

## D114 · Editing Markdown (accepted)

Settled with the owner on December 24, 2026.

**Question.** What does the editor look like?

- A. The Markdown text with a preview beside it. (rejected)
- B. EasyMDE, which shows the Markdown text with some formatting. (rejected)
- **C. MDXEditor: the formatted page, with a button that shows the source.** (chosen)

The owner did not want two panes. In B the marks stay in sight, and a table is still typed as text.

**Decision.** MDXEditor, under the MIT license, is built into the webapp and loads when someone edits. The rest:

- **It may only be used on a text that it can write without a visible change.** Such an editor converts Markdown to its own form and back. The app compares how the text looks before and after, with the formatter of the viewer. If there is any difference, as with footnotes, comments or front matter, the source opens instead, and the app says why.
- By itself the editor loses what was typed in a table cell if the focus goes to one of its menus and then to **Save**. The app makes the cell hand over its text (`FormattedEditor.tsx`).
- By itself the editor drops line breaks and escapes marks in web addresses. Rules of our own correct that (`web/src/views/documents/editor/rules.ts`).
- What it only writes differently, such as `*` for `-`, is saved as a version of its own that says so. The comparison of the next version then shows only what somebody changed.
- It never loads anything from outside ShipKeeper, as the viewer does not (D93).
- Underlining, colors and fonts are left out, because Markdown has none of them.
- It was tried on a phone-sized screen in Chrome. No real phone or tablet was used.

## D115 · Incidents (accepted)

Settled with the owner on December 24, 2026. Working out a fault can take weeks, several repairs and more than one wrong idea. The owner and an agent kept a log of such faults as one long document. Its entries kept their old status after the cause was found, and nothing connected them to the equipment, tasks and services they were about.

**Question.** What is an incident in ShipKeeper?

- **A. A record of its own, with notes over time and links to equipment, tasks and documents.** (chosen)
- B. A kind of task with a timeline. (rejected)
- C. A document with a template. (rejected)

A task has one target and is closed when the work is done. An incident can involve several units, need several repairs, and stay open after a repair until it has proven itself. With C nobody can list what is still open, or see it on a unit.

**Decision.** An incident is something that happened, and a task is something to do. It has a title, a status, when it started, what happened, a cause, what is involved, tasks, documents and notes. Only the title is required. The rest:

- **The status and the cause are independent.** The status is open, watching or closed, where watching means that a fix is in place but not proven. The cause is unknown, suspected or confirmed, and has a text unless it is unknown. An incident can be closed with the cause unknown.
- **What happened and the cause are short texts, rewritten as more is known.** How that was worked out is in the notes.
- **A note is a memo (D112) that is kept up to date,** and not followed by corrections. What was ruled out stays in it as a line or two. Its earlier versions are there for whoever needs them. Notes are not listed as documents. One can be moved to another incident, for when two turn out to be one.
- **Units, systems and locations are one list, without a mark for the one at fault.** The cause says that in words. The owner preferred one thing less to fill in. An empty list is the vessel as a whole.
- **What is to be done is a task,** and a completed task is the repair. A task can belong to several incidents. Neither changes the other: completing a task leaves the incident open, and an incident can be closed while tasks are open, after a hint.
- It starts with the current time, which can be changed. Nothing else is captured: a fault often lasts seconds, and by the time someone has typed a title the live values are normal again. Recorded values can be looked up by the time.
- An incident stays with a unit that is retired or replaced. A unit, system or location that one names can't be deleted.
- **Deleting an incident checks that nobody added, moved or renamed a note since it was read,** because those are deleted with it. That is why each of these changes its revision. A new version of a text doesn't: agents save those often, and would have to read the incident again before each edit of it.
- The dashboard shows open and watched incidents. They have a screen of their own, and are listed on the pages of everything involved. The export of the service history leaves them out.
- **Schema version 8** adds the tables, and lets a document be linked to an incident.
- **The setup toolkit carries incidents,** so that a log kept elsewhere can be loaded again and again and sent to the boat. `setup.json` lists each with its notes, whose texts are given there or in files of their own. A log can have dozens of long sections with tables, which nobody can read inside a JSON file. The toolkit compares each note by itself, and its text as that of a document (D113).
- **Whoever adds a note can choose its ID,** as for a task or a service. A note that was sent twice after a lost answer is then refused, and one note has the same ID in the sandbox and aboard. With an ID from each server, the toolkit would have to guess after every new round which note is which.

**Added on December 26, 2026: the newest first.** The page listed the notes and repairs from the oldest on. The owner wants the most recent activity at the top, because that is what someone who opens an incident is after. It is the old order turned around, so on one day the work is above the notes it followed from. Undated entries stay last, because nobody knows whether they are recent. The panel beside the chart (D126) uses the same function. Agents still get the notes from the oldest on, because they read the course of a fault from its start.

## D116 · Agents and incidents (accepted)

Settled with the owner on December 24, 2026. Agents record nothing without a yes. While a fault is being worked out, that would be a question after every measurement.

**Question.** How much may an agent write about an incident without asking?

- **A. One yes for the incident, and another for the steps that decide something.** (chosen)
- B. A yes before every write. (rejected)
- C. Everything. (rejected)

With B an agent saves everything for the end, and loses it if the conversation breaks off. With C a guess can end up as a confirmed cause.

**Decision.** After one yes an agent keeps the notes and “what happened” up to date, and may call a cause suspected. It asks before it calls one confirmed or changes one that is, sets watching or closed, opens a closed incident again, creates or completes a task, deletes anything, or lets a read-only document be edited. The rest:

- This is guidance, in the troubleshooting skill, the server's instructions and the descriptions of the tools. ShipKeeper can't enforce it, because an account that may write can write all of it. Versions say whether an agent saved them (D112).
- `list_incidents`, `get_incident`, `put_incident`, `add_incident_note`, `read_memo` and `edit_memo` are everyday tools (D105), because they are needed in the middle of a diagnosis. The limit of the tool list rises to 58,000 bytes for an account that may write, and to 24,000 for one that may only read. (D120 puts `read_incident_notes` in the place of `read_memo`, and raises the first limit.)
- The search over everything finds incidents by what their notes say, and names the note and the part.

**Added on December 25, 2026: incident, task or service.** The above is about a fault that is being worked out. An agent that loaded the records of a boat had no rule for what the papers tell, and entered faults that someone had only reported as finished services. The owner settled one table, in the setup skill's `references/incidents.md`, and every other page points to it. What decides it:

- A service is a finished task, so it needs work that somebody did. A fault that was only found or reported is an incident or a task, never a finished service. An inspection counts as work if someone came to do it. A survey is a document, and its visit a service only if the owner wants it in the history.
- It is a task when it is known what has to be done, and an open incident while the cause or the fix is unknown. A fault that was solved gets a closed incident only if it took some working out, came back or was serious.
- When it sets up a boat, an agent shows the owner the list of incidents that it proposes before it enters any. `closed` needs the owner's word or a paper that shows the repair.
- Before it finishes, it looks for problems that were never solved and for services in which nothing was done, also among records that were entered earlier. It moves such an entry to an incident or a task (`references/corrections.md`), and deletes it only with a yes to that. One that a follow-up or a step refers to can't be deleted. It stays, with a title that says that no work was done.

## D117 · Previews on the page of a document (accepted)

Asked for by the owner on December 24, 2026. The page of a text started with a panel that only said when it was saved, and the page of a photo did not show it.

**Decision.** The description comes first on the page of every document. Whatever is easy to preview then has a **Preview** panel: up to seven lines of a text, or a thumbnail of an image at most 125 px high. **View** at its lower right, or a click on the thumbnail, opens the same viewer as **View Document**, which stays (its name depends on the document since D129). For a text with versions this is the former **Text** panel, with all it had (D113). PDFs, videos, external references and files that would need a converter, such as those of Word and Excel, have no preview. The rest was chosen while building it:

- **Lines are counted as they appear on the screen, with their formatting.** In the preview everything takes whole lines of one height, so nothing is cut through, whatever the text begins with. A row of a table is one line, unless it has line breaks of its own. An ellipsis at the end of the seventh line says that there is more.
- **Nothing in the preview of a text can be followed or loads.** Links are plain words and images are named. That keeps the keyboard out of text that cannot be seen, and one place for reading.
- **Any other text file is shown exactly as it is written,** such as a log, CSV or JSON, and also HTML. It is recognized by its type or its name, and then by what is in it. The viewer does not show such files, so the button is the same **Open file** as at the top. Only the first 16 kB are read, because a log can be very large.
- **There is a button only if there is something to view.** Otherwise the panel says why not. A document whose file is missing, or an image that this browser cannot show, has no panel, because the page already says so.
- The thumbnail is made by the browser from the stored file, so opening the page of a photo downloads all of it. The viewer then opens at once. An image above 30 MB or 50 megapixels, or a drawing above 2 MB, waits for **View**, because a page can open by itself and a tablet has little memory. Smaller copies on the server were not considered worth their upkeep yet.

## D118 · Sections that can be closed (accepted)

Asked for by the owner on December 24, 2026. The page of a unit with a long history is many screens long, and its subcomponents were mixed with those that are gone.

**Decision.** The sections **Meters**, **Subcomponents**, **Outstanding tasks**, **Upcoming maintenance**, **Service history**, **Incidents** and **Documents** can be closed, and start open. **Subcomponents** leaves out what was retired until someone chooses **Show removed/retired**, which is off by default. The rest was chosen while building it:

- **Costs can be closed too,** so that it is not the only one that can't. **Details** always stays open.
- **The browser remembers what is closed by section, not by unit.** Whoever never looks at the costs closes them once. Where the browser keeps nothing, a closed section stays closed until the page is loaded again.
- **An arrow of its own opens and closes a section.** Some headings are links to the whole list, and a heading that sometimes leads away and sometimes folds would be a guess.
- **A closed section never hides a problem.** What could not be loaded is said there, with the button to try again, and so is a change that failed.
- **The section is called Subcomponents, and its button Add component.** Until December 25, 2026 it was **Parts**, which the owner took for a list of parts to order. So the webapp says “subcomponent” everywhere for a unit that belongs to another, as **Include subcomponents** did from the start (D57). **Part of** stays as the name of the way up. The first name is still in what browsers have stored (`unit/parts`) and in addresses (`retiredParts`), so that both keep working.
- **The choice to show retired subcomponents is in the address,** like **Include subcomponents** (D57). Someone who opens one of them and comes back finds the list as it was. It is off again for the next unit.
- A system or location keeps its button that shows retired units.

Extended by the owner on December 25, 2026, from the page of a unit to the details of every tab: [each section that can list any number of records](webapp.md#sections-that-can-be-closed-d118) can be closed. Chosen while building it:

- **It is remembered for each kind of page.** Whoever closes the documents of tasks may still want those of a unit. A system and a location are one kind, because their pages are the same.
- **The content is hidden and not taken away.** Some of these sections hold a form, a note that was opened or an upload, and closing one must not cost anybody their entries.
- **The main list of a page can be closed too,** such as the notes of an incident, or the schedules of a unit. The rule is then the same everywhere, and it starts open.
- **Upcoming, the dashboard and Settings stay as they are,** except for the past runs in Settings since December 26, 2026 (D124). They have no details beside a list. The groups of Upcoming are the list itself, which its own choice of what to show narrows down, and links lead right to one group.

Extended by the owner on December 25, 2026: what adds to a section is in its heading. **Add task** of an incident was in the content of **Still to do**, and once that was closed it looked as if an incident could have no tasks. The [button in the heading](webapp.md#sections-that-can-be-closed-d118) stays in sight, as it already did on the page of a unit. Chosen while building it:

- **One button, with a menu where there are two ways.** A task or a document can be added or one that is there linked. Two buttons do not fit beside a heading on a phone.
- **Linking opens the section, and what leads elsewhere does not.** Whoever closed a section wants it closed. It opens only for a field that is in it.
- **The buttons look the same everywhere,** without an icon and with the shortest word: **Add**, and **Link**, **Log** or **Record** where that says better what happens. Only **Add component** stays longer where there is room, as chosen above. The full name is there for screen readers.
- **A section that lists what comes from other records has no button,** such as the documents of a unit or the work of a person.
- **Reminder to read it follows, although it can't be closed while it is empty.** Its button is in its heading like all others.

Extended by the owner on December 29, 2026: the page of a task that comes from a schedule has the **Past services** of that schedule, so that what was noted the last times is at hand. It has no **Record** there, because whoever wants to finish the task could take that for **Complete**. A service that is recorded beside an open task has to be reviewed against it (D25).

## D119 · Wiring records are optional (accepted)

Settled with the owner on December 25, 2026, after an agent tried the tools for an electrical fault. The troubleshooting skill called signalk-wiring “where a boat's circuits are recorded”. But an owner may keep the wiring in another way, or not at all.

**Question.** What may ShipKeeper take for granted about wiring records?

- A. That a boat worth looking after has signalk-wiring. (rejected)
- **B. Nothing. It can use the plugin where it is, and is complete without it.** (chosen)
- C. Nothing, and it never names the plugin. (rejected)

A would turn a recommendation into a requirement. C would keep something useful from the owners who would like it.

**Decision.** ShipKeeper works in full without signalk-wiring. Its code may detect the plugin and use it, which none does so far. Nothing assumes that it is installed, that it ever will be, or that there are wiring records of any kind. The rest:

- **For an electrical fault an agent uses what there is:** signalk-wiring if the server has it, or else whatever the owner keeps, such as another plugin or a wiring diagram. Without either it goes on with the history, the incidents and what the owner knows. It says once that it did not trace the circuit, and not as a fault of the boat or its records.
- **The skills may recommend signalk-wiring, and offer to install it.** During setup that comes after the equipment, and with a fault only after working on it, if a trace would have helped. The agent says that it is optional, what it adds, and that it takes a restart and an administrator login. An owner who keeps the wiring in another way is not asked. The tools, the server's instructions and the webapp recommend nothing. The App Store goes on suggesting the plugin (D111).
- **A no is final.** ShipKeeper has no setting for it, so an agent writes it in the owner's setup notes if there are any. Without them, an agent in a later conversation can't know and may ask once more. A setting for one question was not considered worth it.
- An agent sees whether the plugin is running from the list of resource types on the server. The plugin's own address can't tell: for an account that may only read, it answers alike for a plugin that is missing and one that is out of reach.
- The skills point to the plugin's own README and API description, and don't repeat how it is set up.
- **One circuit is read by its ID,** which the trace gives. The skill had named only the list of all circuits, which is long on a boat with many.
- **Breakers and retired units are linked too,** by owners who have wiring records. The part that failed before is often a retired one.
- **The result of a replacement says what to do about links that were left behind,** whatever they lead to. D110 stays: none is copied unasked. But an agent can replace a simple unit without reading the review, and then had only a bare list.
- **An answer about a device without a link does not list units with a similar name.** The case that suggested it was a link that nobody had entered. The answer already says to search by name.

**Changed on December 26, 2026,** after an owner went through a setup with a fresh agent. The wiring question was to come after the equipment. The agent never asked it. It would have been too late, too: signalk-wiring has a list of zones, and the owner's locations had once been taken from it.

- **An agent looks for wiring records before it proposes systems and locations.** Zones are proposed as the first locations, and devices as leads for equipment. The owner chooses from both, because a device can be gone, and most fuses and studs are nothing to maintain.
- **It looks on the owner's server,** not in the private copy, which never has the plugin.
- **Only the recommendation still waits until the equipment is in.** Nothing else changes: ShipKeeper needs no wiring records.

## D120 · Reading a record without looking up its IDs (accepted)

Settled with the owner on December 25, 2026, after an agent tried the MCP server without knowing the source. It amends D105, D109 and D116.

**Names beside IDs.** `get_incident` and `get_task` gave bare IDs for what a record is about, so an agent needed a call for each one to learn what it was.

- A. Put the names into the records. (rejected)
- **B. Send them beside the record, over MCP only.** (chosen)
- C. Send short rows in place of the IDs. (rejected)

A changes every resource and its notifications for clients that have the other records at hand, and a name can change without an edit of the record that shows it. With C an agent could not send the record back. The rest:

- `get_component`, `get_schedule`, `get_incident` and `get_task` return a field `names`: for each ID of another record, wherever it is, what kind of record it is and its name. Cycles, readings and offsets have none. A task has its state, its target and its due or service date, and a retired unit says so. Links to other parts of Signal K are not looked up.
- A write takes the record back with `names` in it, and so does `validate_record`. It is ignored and never stored. An older name, or one that somebody changed there, does nothing. The tools say so.
- REST, the resources and the types of the webapp stay as they were, and refuse the field like any other that they don't know.

**All notes of an incident in one call.** Ten notes took ten calls.

- A. Let `get_incident` include the texts. (rejected)
- **B. An operation of its own, `readIncidentNotes`.** (chosen)
- C. Let `read_memo` take several memos. (rejected)

With A the texts would be in the record that goes back, where notes can't be changed. C needs the IDs first. B gives the notes by date, each with the `memoId` and the revision that `edit_memo` needs. Over MCP as many whole notes come as fit in about 40,000 characters, as for a document (D104). A longer one comes in parts that make up exactly its text. `next` says where to go on, and in the middle of a note also which version it was. If that is no longer the latest, the call is refused, because the parts of the new one begin elsewhere and a passage could be missed. It can begin with any note, and at the part that a search named.

`read_memo` is now a tool on demand (D105). For the text as it is now, `read_incident_notes` and `read_document` say more, and it remains the way to an earlier version. The limit of the tool list rises from 58,000 to 59,000 bytes for an account that may write, and stays at 24,000 for one that may only read.

**Scanned pages are not shown as pictures.** The agent also asked for this. D109 stays as it is, because the owner wants no code for what better organized data can solve. The setup skill now advises to give scans a layer of searchable text before they are uploaded, and to store a page that is mainly a drawing as a picture as well. In case this comes up again, this is what was found in December 2026:

| Way | Adds, unpacked | License |
|---|---|---|
| PDF.js unpacks the images of a page, without drawing it. The picture code of D109 makes them smaller | 0.3 MB, for the decoders of JBIG2 and JPEG 2000 | Apache, BSD |
| PDFium as WebAssembly draws the page | 7.5 MB (`@embedpdf/pdfium`) or 14 MB (`@hyzyla/pdfium`), as whole packages | MIT for the packages |
| PDF.js draws it with `@napi-rs/canvas` | 30 MB, native code for one platform | MIT |
| MuPDF draws it | 14 MB | AGPL, which does not fit |

- The first way worked in a trial with made-up scans: color, gray, black and white, fax, rotated and cut into strips. One page of 2480 by 3508 pixels took 0.5 to 0.7 seconds and 125 to 175 MB on a Mac with an M3 Max. The estimate for a Raspberry Pi 5 is 2 to 3 seconds, and for a Raspberry Pi 4 it is 6 to 9. Neither was measured.
- It cannot show pages that are drawn with lines and text, as many wiring diagrams in manuals are. JBIG2, JPEG 2000 and scans in layers were not tried.
- What PDF.js does with an image whose real size is not the one that the file names was not looked into. A forged file must not fill the memory (D109), and making sure of that would have been most of the work.

## D121 · Counts and totals that say what they leave out (accepted)

Settled with the owner on December 25, 2026. An agent that was new to ShipKeeper read `critical: 0` and `overdue: 0` on the dashboard of a boat whose tasks had no severity, and whose schedules were late but had no task. It took both for good news. It also found that the costs of one engine left out the yard visit that the engine's services were part of, without a word. The webapp said **Nothing is overdue.** and **No critical issues.** in the same cases. All of the records were entered correctly.

**Question.** How does a number that is right avoid being misread?

- A. Let the numbers include everything: overdue schedules as tasks, and the visit in the costs of each engine. (rejected)
- **B. Keep each number, and say beside it what it does not count.** (chosen)
- C. Explain it in the descriptions. (rejected)

With A a count would no longer match the list that it opens (D52), and a visit to two engines would be paid for twice. C does not reach an agent, which is not sent the descriptions of results (D101), nor anyone who looks at a screen.

**Decision.**

- **Severity.** The dashboard counts the open tasks without a severity (`unassessed`), beside the critical ones. Of the schedules that are due without a task, it says how many are critical and how many have no severity.
- **Overdue.** `dueWithoutTask` says how many of its schedules are overdue and how many are due. `overdue` still counts tasks only.
- **Shared jobs.** The history reports jobs with a cost that are not among the services listed, although steps of theirs are (`sharedJobs`): how many, what they cost by currency, and the first five. Each counts once, at whatever level it is and however many of its steps are listed. It is never added to the costs, because it can also cover other equipment, and would then be reported for each. `missingInJobs` says how many services without a cost are steps of a job that has one. Whether that job's cost covers them is not recorded, so nothing says that it does.
- **The webapp adds a line only when there is something to add.** When everything is assessed and nothing is late, it says **Nothing is overdue.** and **No critical issues.** as before. The costs of a unit without a shared job look as before.

The rest:

- **The meaning of one number changes.** `critical` of a unit, in `getMaintenanceSummaries` and as a mark in Equipment, also counts critical schedules that are overdue or due without a task. `overdue` and `due` there always did. On the dashboard `critical` remains a list of tasks. No field was renamed or removed.
- A unit gets no mark for work that is not assessed. Until someone has gone through all of it (D107), nearly every row would have one.
- Over MCP the dashboard starts with a sentence about what its numbers leave out (`about`), and a history says it in `shown`. The dashboard says nothing when nothing is left out. A history also says how many services without a cost are steps of a job that has one. The tool list did not grow.
- The overview of a unit has the same counts beside its open tasks and what is coming up, because a critical task can be past the rows it shows.
- Each schedule that is coming up has its severity. The webapp shows it on those that are due and critical or not assessed, so that the ones a count leads to can be found.
- A critical schedule that nobody can say is due, because it has no history or reading, is in no count of critical work. It is under **Schedules missing information** as before, and marked as critical there.
- A task that was returned to the forecast and came due counts as a schedule with no task yet, as it always did, because it is not on the task list. Its own severity counts, and not that of the schedule.
- **An export never names a shared job,** because the owner did not choose to export it. The PDF has a line with the amount. The CSV says in its last column which services are part of a job with a cost, and whether that job is in the file. It leaves out the amount, or someone would add it up once for every step. Both are left out with the costs (D77).
- A job that is shown for context still has no cost in its row (D97). A job that was free leaves nothing out.
- **One invoice for several services needs no more than this,** so D28 stands. Enter each share if the invoice gives it. Otherwise enter the visit with the total, and the services as its steps.

## D122 · Correcting what finished work was for (accepted)

Settled with the owner on December 25, 2026. The owner wanted to attach a finished service to the right piece of equipment. **Correct details** did not offer it, although adding a task does. No decision was behind that. D26 has mistakes in a service record corrected in place.

**Question.** How does finished work get to the right equipment?

- A. Undo or delete it, and enter it again. (rejected)
- **B. Correct it in place, for work without a schedule.** (chosen)
- C. Correct it in place, for all work. (rejected)

A loses who entered the service and when, and its links to incidents and follow-ups. A job with a follow-up can't be undone at all. With C a service could count for the schedule of one engine and be listed under the other. Taking it away from its schedule instead would change when that is due, which is more than a correction of one record.

**Decision.** One-off work can be corrected to any unit, system or location, or to the vessel. That includes a unit that is retired, because old work is often on one. It remains one service, so its costs, documents and history are with the new equipment from then on. Work from a schedule stays with what its schedule is for. The form and the API say so. The rest was settled during implementation:

- **Only `correctService` does it.** Writing a closed task with another target is still refused, and the refusal says where to go. An ordinary edit would do it without a word about the reading. A correction is also marked as something that a client may ask its user about first (D105), and an edit is not.
- **The reading stays,** because someone read that number on that counter. ShipKeeper can't know whether it was the wrong counter or only the wrong equipment. The form asks the owner to check it when the new equipment does not use the meter. Over the API the description says it.
- **Work without a schedule can have the reading of any meter, or none.** Until now a stored reading could only be exchanged for one of the same kind, and its meter never taken away. That kept a service tied to a meter of the wrong unit, which then could not be deleted.
- **Nothing around the service follows it.** Its steps have equipment of their own, a follow-up is work of its own, and an incident says what was involved (D115). They can be corrected one by one. If a job with a cost moves and its steps do not, the history of the old unit reports that cost apart (D121).
- **A finished task that is undone afterwards is for the new equipment.** On a retired unit it is then open work, as after undoing any work on a unit that was retired since.
- **The edit form of closed work no longer shows what can't be saved:** what it is for, the due date, the meter to read and the job it is part of. It did, and saving a change to any of them was refused.
- **The setup toolkit corrects it in place too,** from `setup.json` and from the sandbox to the vessel, and asks if both sides changed it. It used to say that a closed job can't change. That still holds for canceled work. One case is left: a finished follow-up that is new to the vessel, on a unit that is retired there already, is refused, because a follow-up is entered as open work first. That was so before.

## D123 · Scheduled and one-off tasks (accepted)

The owner asked for this on December 25, 2026: in the hierarchy of Tasks, two root nodes with the other tasks under them, that open and close like the rest. They proposed **Scheduled** and **Unscheduled**, and were open to a better word for the second.

**Decision.** The hierarchy of Tasks has [two roots](webapp.md#scheduled-and-one-off-tasks-d123), **Scheduled** and **One-off**. History already says **One-off task**, and such a task can have a due date, so it is not without a time. The word is in one place, `ORIGIN` in `web/src/lib/words.ts`.

The rest was settled during implementation:

- **The top task of a job decides.** A task that comes from a schedule is under **Scheduled**, any other under **One-off**. The steps stay with their job, wherever they come from.
- **Scheduled comes first, and the chosen order (D59) applies inside each.** An urgent one-off task is therefore below every scheduled one. Closing **Scheduled**, or Flat, brings it up.
- **Both roots are always shown, unless nothing matches at all.** An empty one says **0 tasks** and cannot be opened. With automatic tasks off there may be no scheduled task for a long time, and a root that comes and goes would raise questions.
- **The server puts them in order and counts them,** because the list is read in blocks (D94). It does so only if asked to (`origins`). The hierarchy that other clients get is as it was, with the most urgent job first. An agent is not told about `origins`, so its tool and the length of the tool list are unchanged (D101).
- **What is in a closed root is not read, unless something that can be seen comes after it.** Closing **Scheduled** reads all of its tasks in as few requests as possible, to get to the first one-off task. With both closed, nothing more is read.
- **An open task can be in a closed root.** The root says so and stays closed, as a job in History does (D97).

## D124 · Automatic tasks in Settings, and Run Now while they are off (accepted)

Asked for by the owner on December 26, 2026. The switch, **Preview** and **Run now** had been on the main Settings page and then moved to a page of their own, which only a **Change** button led to.

**Decision.** All of it is [back on the main Settings page](webapp.md#automatic-tasks-in-settings-d124), and the separate page is gone. **Preview** and **Run now** do not depend on the switch, which changes D70. The preview opens in a dialog. **Past runs** can be closed, and starts closed.

**Past runs** was at first a section of its own below **Automatic tasks**, where the owner nearly missed it. At their request it became the last part of that group on the same day.

The owner said the same day what the switch is for: whether the run after midnight starts by itself, without anyone pressing **Run now**. It never decides whether the meters are read. **Run now** does everything that the run after midnight does.

What follows for a run while automatic tasks are off:

- **It creates what is due, and nothing starts by itself after that.** The nightly run, startup, retries, new readings and changes still need the switch, so that entering the history of a boat creates no tasks. Turning it on later finds the tasks that are there and repeats none.
- **Turning the switch off does not stop a run that someone asked for.** It still stops the others partway.
- **A meter that answers after the 20 seconds still has its schedules checked,** as at night, when the run waits for every meter. That lasts until the reading that the run began is over, at most five minutes, or the one that follows a startup. A reading that comes by itself later needs the switch.
- **It deletes expired summaries (D71),** as the nightly run does. It does not count as the reading or the run of the day (D69, D70), so the next night is as it would have been.
- **A failure shows the warning of D72, and no retry is planned.** Retries are for a night when nobody is there (D73). The next run clears it, as before. The warning says that nothing is checked again until someone runs it or turns the switch on, and no longer speaks of a next check. A warning from before the switch was turned off can now be cleared without turning it on.

The rest was chosen while building it:

- **The webapp asks first while they are off,** if the run would add anything to the task list. It reads the meters, counts, and says how many tasks there will be, that automatic tasks stay off, and that past service should be entered first. On a new boat one click could otherwise create a hundred tasks for work that was done long ago (D36). If nothing would be added it just runs, unless a meter is still missing, whose reading could change that. While they are on, it never asks.
- **The server asks nothing.** An agent is told to run it only when the owner wants that, after reading the meters and saying what the preview counts. Until now the refusal protected a boat whose records are still being entered. The setup toolkit never starts a run.
- **The results of a run, and of turning the switch on, open in the same dialog** as the preview. The Settings page stays short.
- **How long runs are kept is in Past runs,** above the list. The section shows the newest 10, and more only with a button, because other settings come after the group. Nothing but the number of runs is read while it is closed.
- **A link to the past runs opens the section and goes there,** such as **See past runs** in the warning. The address of the old page leads to Settings.

## D125 · Raising the priority of overdue work (accepted)

Asked for by the owner on December 26, 2026: "one feature I think MAY be beneficial is to automatically escalate a Task that is over due from "Normal" to "High" if its Severity is "Major" or "Critical", and it is overdue by more than X days." It belongs to the nightly run and to **Run now**, with a setting that starts at 30 days.

**Question.** Does ShipKeeper ever change the priority of a task by itself?

- A. Never. Priority is the owner's choice alone (D39, D90). (until now)
- **B. In one case: serious scheduled work that stays overdue goes from normal to high.** (chosen)

The task list starts with the highest priority (D59), and nearly every scheduled task is `normal`, because nobody chose anything else (D107). Work that could stop the boat then stays among the nuisances, however long it has been overdue.

**Decision.** A run raises a task from `normal` to `high` if all of this is true: it is open, it comes from a schedule, its own severity is `major` or `critical`, and it has been overdue for more than the days in the setting. Every other task is left alone: one-off tasks, those with a low, high or urgent priority, and those with a lower severity or none. The priority of the schedule never changes, so the next task starts at `normal` again.

The rest was settled during implementation:

- **The days count from when the task became overdue or from when it was created, whichever is later.** The nightly run creates a task on the day it is due, so both are usually the same day. They differ when automatic tasks are first turned on for a boat with a backlog. Counted from the due date alone, dozens of tasks would be `high` in their first minute, and the label would say nothing.
- **The day it became overdue is its due date, or the day of the first reading over its due point.** That is not the day of the latest reading, and an old reading that already shows it counts. Every reading counts with the last adjustment of its counter, so numbers from before a correction don't mislead. If a task has both a date and a meter, the earlier of the two counts. What is only due is not raised. That includes work that the owner called due now, which has no date to be late for.
- **It happens in every run over the whole boat:** at night, in a retry, at the startup that makes up for a missed night, when automatic tasks are turned on, and with **Run now**, also while they are off. It does not when a single reading or change evaluates a few schedules.
- **Each task is raised once.** If the owner sets it back to `normal`, no later run raises it again. The task has a mark for that, which stays for good.
- **A task that waits for a review is not raised.** Past service was entered that may already cover it, and nothing automatic happens to its schedule until someone decides (D25). The next run after that does it.
- **A task that a run brings back from the forecast is raised by the next one.** Each schedule has one outcome in a run.
- **The setting is for the whole boat,** 30 days at first and 1 or more. An empty field is never. A typed 0 is refused and not turned into 1, because it could be meant as never. Tasks that were raised before stay as they are when it changes.
- **ShipKeeper says that it did it.** Preview and the results of a run have a group for it, past runs count it, and the page of the task says when and why, until someone chooses another priority. A run that only raises priorities did something, so it does not say **no new tasks**.
- **The webapp still asks before a run only if that creates tasks** (D124). The question before turning automatic tasks on counts what will be raised as well.
- **For the setup toolkit a raised task still has the owner's `normal`.** Nobody edited it, so a later round neither sets it back nor asks about it. A copy of the boat in the sandbox shows `normal`, and any other priority that the owner sets there goes aboard. Like the other settings, the number of days is not transferred. A copy of the data folder keeps both, the number and the marks.
- **Schema version 9** adds the setting, the mark and the new outcome. Everything else in the records stays as it was.

## D126 · A panel beside the chart (accepted)

Asked for by the owner on December 26, 2026: a side panel in Freeboard-SK, opened with a button, to see the open tasks and incidents while under way, to add either one, to add a note to an incident, and to complete tasks and close incidents. The owner approved a mockup before anything was built, and tried the panel in Freeboard-SK afterwards.

**Question.** How does ShipKeeper get beside the chart?

- A. Freeboard-SK embeds the whole webapp. (rejected)
- **B. ShipKeeper offers a panel of its own over the Plotter Extensions API.** (chosen)
- C. A plugin of its own. (rejected)

The webapp is made for a page and not for a drawer of 390 px, and it loads more than a Raspberry Pi should need for a look at a list. A second plugin would have to follow every change to the rules and words of this one. The API is not that of one plotter, so the panel works in any that has it.

**Decision.** The plugin [offers the panel](signal-k-integration.md#chart-plotters-d126) to any chart plotter, and needs none. [What it shows](webapp.md#beside-the-chart-d126) was settled with the owner:

- **Two tabs, Tasks and Incidents,** each with its button to add one at the top. Beside that button, **Open ShipKeeper** opens the full app.
- **Tasks can be sorted by priority, severity or due. Incidents come by their latest activity,** the most recent first.
- **Completing takes a short form:** the date and the reading, with the rest under **More details**. One tap, with a way to undo it, was rejected, because a stray tap at the helm would record a service.
- **Closing an incident asks whether it is over or only watched, the cause, and for an optional last note.**
- **No photos in the panel.** They are added in the full app.
- **The button counts critical tasks only.** Its color never changes, because orange and red on a chart plotter are for navigation.
- **The full app opens in a window of the plotter.** The sandbox around a panel lets it open no browser tab.

The rest was settled during implementation:

- **The panel is part of the webapp.** It uses the same forms, checks and way of saving. So a task is completed there exactly as in the full app, and a rule changes in one place.
- **It has no router.** An address of its own would put steps into the plotter's Back button.
- **It takes its theme from the plotter and never stores it.** The full app remembers its own in the same browser (D92).
- **A job is one row, and its steps are on its page.** The row says when a step is overdue or due. Its button leads to the steps, because a job is done only once they are (D10).
- **The latest activity is the latest of four:** when the incident began, a note, a change of its status, and linked work that was completed. A note and work count on the day they are about, as in the history. A log that is entered in one go would otherwise all be of today. A changed text and a changed status count when they were saved. The server works it out, so every client has it.
- **What is left to do about an incident comes before its notes,** because those can go on for many screens. Only the newest note starts open.
- **A note needs only its text.** Its title starts as the time it was written. Line breaks stay where they were typed.
- **A closing note is saved first.** If the rest then fails, the note is there, and trying again adds no second one.
- **On a phone the panel closes when the full app opens,** because it covers nearly all of the screen. It keeps its place and what was typed.
- **The close button of the window only puts it away.** No page can ask about entries at that moment, so an app with entries is kept. Any other is unloaded.
- **The window says what it can't do.** Downloads, browser tabs and PDFs are blocked in the sandbox. Before it leaves a page with entries, it asks in the page itself, because the browser's own question is blocked too.
- **Schema version 10** adds when the status of an incident last changed. It is unknown for changes from before.

## D127 · What an agent asks during a setup (accepted)

Settled with the owner on December 26, 2026. The owner had taken the part of a new owner, with sixteen papers and an agent that knew only the setup guide. Every record that the agent entered agreed with the papers. What was missing was what it had not asked: it had no question about equipment that no paper names, left four systems empty, listed a fuel filter for one engine only, and wrote some doubts into notes without asking about them.

**Question.** When is the interview over?

- A. When everything in the papers is entered, with a list of what is still missing. (until now, as the agent read the guide)
- **B. When the owner has gone through the boat with the agent and has heard every open question.** (chosen)

Papers show what broke or was paid for. Equipment that has worked quietly for years is in none of them, and neither is a life raft that expires next month.

**Decision.** The setup skill has these as steps, and not only as advice:

- **Go through the boat, system by system,** once the equipment from the papers is in. The skill lists what boats usually have. The owner can skip a system, but one that is empty has to be asked about.
- **Think in pairs.** What the papers name on one side is asked about on the other.
- **Use the owner's names** for spaces and units, and not those of an invoice.
- **Ask every open question before the report,** also a doubt that is written in a note. “Still missing” is for what the owner didn't know or skipped.
- **Say what a photo shows, and ask what it is.** The agent took a leak of transmission fluid for sea water and warned about it more than once. A possible danger is asked about first and at once, but as a question.

An agent still asks one question at a time, and takes “don't know” for an answer. A setup takes longer this way. The owner preferred that to records that look complete and are not.

**A second trial, on the same day,** with the same papers and another agent that knew only the new guide, took 37 minutes instead of 33. It recorded 121 units instead of 34, and no system was left empty. The records of signalk-wiring led it to an electrical fault that the first agent never heard of. Four smaller things were settled after it:

- **A unit is entered once it is known what it is.** The owner had confirmed a whole list at once, and the agent entered “Stove or Grill” from it.
- **Messages are compared with every invoice** before the owner is asked about dates. One agent noticed that a message spoke of the work weeks before the invoice was written. The other did not.
- **A replaced unit is kept if something else is recorded about it.** The two agents had done this differently.
- **A fault that was put right without a known cause is an incident to watch.** It can come back, and a repair alone says nothing about that.

## D128 · Documents of one unit (accepted)

Asked for by the owner on December 27, 2026. A document could be linked to a model, a recommendation, a task or an incident, and not to a unit. A note on which bolt goes where on one windlass had no place. The owner also said what the list of a unit is for: most often someone chooses a unit to open its user's manual.

**Question.** Where does a document go that is about one unit?

- A. On its model, which every unit can have to itself. (rejected)
- B. On a task for the unit. (rejected)
- **C. On the unit, in one list with the manuals of its model.** (chosen)

With A the note shows on every twin, or equipment types are made up only to hold a paper. B needs work that nobody has to do.

**Decision.** Any document can be linked to any unit, also to one without a model or one that is retired, and to as many units as it is about. The rest was settled during implementation, by the closest rule there was:

- **The [list of a unit](webapp.md#documents-of-tasks-and-equipment-d89) starts with the manuals of its model.** Its own documents come next, then those of its work, and those of its parts last. Within each kind they go by title. No type of document has a rule of its own.
- **Each row says why it is there.** A document that is linked in several ways is one row. It names up to three reasons, and says how many more there are. The list removes only the links of the unit itself. The others belong to the model, the part or the work.
- **When a unit is replaced or retired, its documents stay with it,** as its notes do (D110). A photo of a label, a certificate or a quirk is about that very unit, and could mislead on another. Links to Signal K are offered for the new one because they mostly say where a unit is. The guide says how many documents stay. One that holds for the new unit too can be linked to both, so nothing has to be copied or moved. The manuals come with the model.
- **A unit can't be deleted while it has documents of its own,** and a document can't while a unit has it. The link is all that says which unit a note is about, and it must not go unnoticed.
- **A link does not change the revision of the unit,** as with the manuals of a model. Someone who is editing the unit at that moment is not interrupted.
- **Adding works the same way on units, tasks, services and incidents:** a file or reference, a text written there, or a document that exists. The text is new on all of them. The manuals of a model and the sources of a recommendation are still chosen from the documents that exist.
- **Agents use the tools they have,** with the owner kind `component`. The short row of a document names up to three units that it is linked to. Otherwise an agent that finds a note by a word in it could not tell which unit it is about.
- **Exports stay as they are.** They hold the documents of the services in them (D75), and a document of a unit supports no service. The panel beside the chart shows no documents (D126).
- **The setup toolkit** takes `documents` on a component. Additions on both sides are combined. That holds for the first list that an existing unit gets too, which every workspace from before gives late: it adds to what the crew linked, and says what it left.
- **Schema version 11** adds the unit to the table of links and keeps every link as it is. An older ShipKeeper refuses a database of a newer version, so going back needs a copy from before.

## D129 · Buttons that say what they open (accepted)

Asked for by the owner on December 30, 2026. Every document that can be viewed in the app had the same **View Document**, also a photo, and a text was started with **Write a document**. People think of such a text as a note.

**Decision.** The menus that add a document say **Write a note**, and so does the dialog. What was **Add a document** is **Add a file** in the menus, in its dialog and where a task is completed, because it adds images just as well. The button on a document has one of three names:

- **View Image,** for whatever the viewer shows as an image. An image that this browser cannot show keeps **Open file**.
- **View Note,** for a text that ShipKeeper keeps (D112), with `sourceKind` `memo`. That is every Markdown document, also one that was uploaded or is read only (D113). It is the same kind of record in the same viewer, whichever way it came in. A Markdown file that is too large to be kept, or is not UTF-8, stays a file and has the name below.
- **View Document,** for everything else, such as a PDF.

The type that someone gave a document makes no difference, because anyone can spell it as they like. **Open file** and **Open link** stay, and so does **View** in the preview (D117), which has the document right above it. In a list all these buttons have the width of the longest name. Otherwise their edges would not line up, and on a narrow screen a short name would fit beside its document where a long one goes below. Only names changed: in the API and for agents a note is still a document.

## Review status

The product interview closed at D79. D80 and D81 settle two gaps found when implementation started. D82 and D83 change the webapp's layout after the owner tried it. D84 and D85, with the amendment to D17, link meters to equipment and list schedules by rule. D86 and D87 make tasks ask for meter readings, and D88 fills in what Signal K shows. D89 brings the documents of tasks to the equipment, and D90 says what severity and priority mean. D91 keeps the headings in view, D92 moves the theme to Settings and makes Dark the default, D93 lets a document link to records and show uploaded images, D94 replaces the pages of every list, D95 shows PDFs in the app, D96 filters the documents by type, D97 shows steps under their job in History, D98 says who a document is from, D99 shows check boxes in History only while services are picked for an export, D100 makes every search work by word, D101 shortens the MCP tool list, D102 sends lists over MCP in pages of short rows, D103 adds one search over everything and an overview of one unit, D104 reads the text of stored documents, D105 keeps only the everyday tools in the MCP tool list, D106 lists work by system and location, D107 has agents help the owner assess severity and then set the priority, D108 searches inside text files, D109 shows pictures to an agent, D110 adds notes and links to equipment, D111 finds units by their links and names signalk-wiring as a place to trace a circuit, D112 keeps every version of a text that can be edited, D113 lets a Markdown document be edited unless it is read only, D114 chooses the editor, D115 adds incidents, D116 says what an agent may write about them without asking, D117 previews texts and images on the page of their document, D118 lets the sections that list records be closed and leaves the retired subcomponents of a unit out until asked, D119 makes sure that nothing assumes the owner has wiring records, D120 names what the IDs in a record stand for and gives all notes of an incident at once, D121 has counts and totals say what they leave out, D122 lets the owner correct what finished work was for, D123 puts scheduled and one-off tasks under roots of their own, D124 brings automatic tasks back to the Settings page and lets Run Now work while they are off, D125 raises the priority of serious scheduled work that stays overdue, D126 puts tasks and incidents beside the chart, D127 has an agent go through the boat with the owner during a setup, D128 links documents to one unit, and D129 names the button of a document after what it opens. Each [acceptance scenario](../REQUIREMENTS.md#acceptance-scenarios) identifies the decisions it exercises. The [boundary cases](../REQUIREMENTS.md#boundary-cases) cover what falls between them.
