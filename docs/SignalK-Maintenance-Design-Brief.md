# ShipKeeper for Signal K

> **Historical.** This is the first brainstorm for ShipKeeper, written before the design interview, and kept as the project's starting point. [REQUIREMENTS.md](../REQUIREMENTS.md) and the [decision log](decisions.md) supersede its proposals wherever they differ.

## Requirements and design session brief

Draft 0.8 · December 18, 2026 · Based on the March 12 discussion and December 18 clarifications

**Session goal** — Agree on the smallest resource model and API that can take a vessel from setup through a maintenance cycle, preserve its history, and support independent clients. Start with the data model. Design screens after the contract is clear.

**Scope of evidence** — Sections 1 and 2 capture recovered user direction. They do not establish release commitments. Section 3 explains the reasoning with illustrative examples. Sections 4–6 propose a starting design, test cases and decisions for review. No approved schema or exhaustive transcript was available.

## 1. Product and architecture

Give the owner one place to answer three questions. What needs doing? What could prevent departure? What was done, by whom, and when?

- Operate locally aboard the vessel without internet access. Keep essential record entry, scheduling, checklists and history usable offline.
- Build a custom Signal K resource provider first. Expose the same maintenance data to the first-party UI and community applications. Support change notifications over Signal K WebSockets.
- Let clients present the same tasks as work lists, checklists, component-specific views and history.
- Keep the UI, AI, Model Context Protocol (MCP) integration and other services separate from the provider. Defer advanced AI to v2. Easy setup from existing records remains a product goal.
- Maintain one versioned OpenAPI contract for every ShipKeeper REST endpoint. Generate both REST and MCP reference documentation from that contract and distribute the contract and references for offline use.

## 2. Requirements

| ID | Capability | Required behavior |
|---|---|---|
| R1 | Equipment | Distinguish a manufacturer’s model from each physical component instance. Maintain independent system and location trees. Each installed unit has one current location and can belong to multiple systems. Share model manuals and maintenance recommendations while keeping each unit’s identity and service history independent. |
| R2 | Work | Support maintenance, upgrades, inspections and pre-departure checks. Category describes the kind of work. Severity describes the consequence of deferring it. Evaluate departure restrictions for the intended trip. Show all applicable unresolved blockers together, regardless of category. |
| R3 | Multi-step jobs | Allow a task to have a parent. A transmission leak can involve finding a repairer, booking an appointment and arranging a haulout. Standalone tasks remain valid. |
| R4 | Scheduling | Define recurring work once per installed unit and procedure. Calculate due points from that definition’s completed task instances and the unit’s meter or calendar. Preserve the service date and relevant meter reading when entering past work. |
| R5 | Responsibility | Represent people and service providers. Track the assignee separately from the person who performed the work, even when a management company arranged it. |
| R6 | History | Pending and completed work share one task instance model. Completed instances form the maintenance log. Retain completion or check timestamps, support backfilling and allow history export. Avoid entering the same work twice. |
| R7 | Documents and backfill | Index external documents by type and locator. Link manuals to models and invoice evidence to specific task instances. Reconcile historical work for each task definition before generating pending work from it. |
| R8 | Inventory | Track spare parts and consumables. Support a monthly stock check and an ordering workflow. General household supplies were considered. Decide how far to extend coverage. |
| R9 | OpenAPI and generated documentation | Describe every ShipKeeper REST method and path in OpenAPI. Generate the complete REST reference and the MCP tool reference from the same contract. Identify how each operation maps to MCP or why it is REST-only. |
| R10 | Automatic task generation | Keep generation off during initial backfill. Let the owner enable it explicitly. Evaluate eligible definitions against completed work and current readings on enablement and periodically thereafter. Create each due occurrence at most once. |

## 3. Discussion

The March discussion started with an owner’s question, “What needs doing?” The owner might notice a leak, have a service interval coming up and need to prepare for departure, all on the same morning. A single task list lets the owner capture work as it arises and decide what matters for this trip. The examples below illustrate the reasoning. Questions marked **Open** still need a design decision.

### R1 · Which unit was serviced, where is it and what systems does it serve?

#### Models and installed units

A **manufacturer’s model** identifies a product by manufacturer, model number and, when relevant, variant. Its record links to the applicable owner’s manual, service manual and recommended maintenance schedule. Enter those recommendations once so every unit of that model can use them.

A **component instance** identifies one physical unit aboard the vessel. It has a stable ID, an installation location and its own service history. Serial number, installation date and Signal K meter path belong here when known. Several instances can reference the same model.

The owner’s two engines and three HVAC evaporators illustrate why both identities matter. The evaporator letters below are placeholders.

| Manufacturer’s model | Physical instances | Shared information | Tracked independently |
|---|---|---|---|
| Caterpillar 3406E | Port engine, starboard engine | Engine manual and service intervals | Running hours, service dates, open repairs |
| Evaporator A | Evaporators 1 and 2 | Model A manual and schedule | Location, inspections, cleaning history |
| Evaporator B | Evaporator 3 | Model B manual and schedule | Location, inspections, cleaning history |

These five units need three model records and five instance records. Looking up all evaporators should find three units. Looking up units covered by model A’s maintenance instructions should find only two.

#### Two independent ways to find the same equipment

**System** answers “What does this unit do?” A system can include many instances, and an instance can participate in several systems. Each salon inverter belongs to both Electrical → DC Systems and Electrical → AC Systems. Membership belongs to the installed unit so owners can classify identical models differently according to how they are used. These categories describe equipment functions. R2 categories describe the work performed.

**Location** answers “Where can I find it?” A location can contain many instances. Each installed instance has exactly one current location. Assign a unit to the most specific known location. A converter assigned to Forward is discoverable through Engine Room and Vessel because they are its ancestors. It needs only one location assignment.

| Installed equipment | System memberships under Electrical | Current location |
|---|---|---|
| Victron inverter 1 | DC Systems and AC Systems | Vessel → Salon |
| Victron inverter 2, same model | DC Systems and AC Systems | Vessel → Salon |
| Each DC-to-DC converter | DC Systems | Vessel → Engine Room → Forward |
| Each battery | DC Systems | Vessel → Engine Room |

The batteries are assigned to Engine Room because their position within that room is unspecified. Browsing Forward finds the converters. Browsing Engine Room includes both directly assigned batteries and converters in Forward. Browsing DC Systems finds all three equipment types across the vessel.

**Proposed query behavior** — Include descendants when browsing either tree. Combine system and location filters by intersection. For example, DC Systems within Salon returns both inverters. When listing or counting everything under Electrical, deduplicate by instance ID before pagination. Each inverter appears once in that result even though both system branches reference it. Deduplicating by model would incorrectly hide one inverter.

Moving a unit changes its location while preserving its identity, system memberships, schedules and service history. Removing a system membership leaves its location and other memberships intact. Replacing it with another unit of the same model creates a new identity so the old service history stays with the removed unit.

**Open** — What minimum information should an owner enter before identifying a model? How should ShipKeeper determine which manual revision applies when a manufacturer changes instructions for a particular serial-number range?

### R2 · What kind of work is it, and can it wait?

**Category** describes the purpose of the work. Maintenance, upgrade, inspection and pre-departure check are examples. Categories help an owner find related work, such as all the upgrades planned for the winter. The owner should be able to record a problem immediately without first choosing the right category or list.

**Severity** describes the consequences of leaving an issue unresolved. **Departure impact** answers a different question. Given the intended trip, does the owner require this issue to be resolved before leaving?

The owner reported engine issues that allow local cruising under the owner’s operating criteria but rule out an extended offshore crossing to the Bahamas. The engine condition stays the same when the destination changes. What changes is the owner’s willingness to undertake that particular passage with the issue outstanding. A single yes/no blocker flag on the task would either overstate the restriction locally or hide it when planning the crossing.

| Open task | Category | Local cruise | Offshore crossing to the Bahamas |
|---|---|---|---|
| Resolve the reported engine issue | Maintenance | Keep visible, no block | Block departure |
| Replace a broken salon cabinet pull | Maintenance | No block | No block |
| Complete an inspection the owner requires before every departure | Inspection | Block departure | Block departure |

The last two rows are illustrative. The first two rows show why filtering by category cannot identify blockers. The first and third show why a departure view must include both existing repairs and new checks.

**Required behavior** — Keep one open repair and one service history. Changing the intended trip must reevaluate the applicable restrictions without changing severity, closing the repair or creating another task. Show the reason for each block. ShipKeeper reports the owner’s recorded restrictions. An empty blocker list does not certify that a passage is safe.

**Proposed design** — Let owners define reusable trip profiles such as “Local cruise” and “Offshore crossing.” A task can block all departures, selected profiles or none. If the profile is missing or a restriction has yet to be assessed for a new profile, flag the uncertainty for review. Profiles need not form a severity scale. For example, a generator issue might matter for several nights at anchor even on a local trip.

**Due** describes when work is expected. **Priority**, if modeled separately, describes what to tackle first. An overdue cabinet repair can still wait. Phoning a yard before it closes might be today’s first action even though the transmission leak is the underlying blocker.

**Open** — Should owners select a named profile, specify trip characteristics such as offshore exposure and nights at anchor, or combine both? How should a one-time trip exception be recorded? Decide how many severity levels are useful and whether priority needs its own field.

### R3 · How do individual steps contribute to a larger job?

A **child task** is an actionable step with its own progress. The parent link is optional so the owner can log a simple repair in one step. A **checklist** presents tasks that matter in a particular context. A **parent task** describes an outcome that can take several steps to achieve. The distinction matters because viewing a repair on a departure checklist should never create a second repair record.

Take the transmission leak. The owner can create a parent task to resolve it, then add steps to find a repairer, book an appointment and arrange a haulout. Those steps make progress visible. Even when all three are complete, the leak may still need repair and verification. The component instance identifies the transmission. The task hierarchy describes the work.

On the next departure, the owner needs fresh checks and the original unresolved repair. Yesterday’s completed inspection keeps its timestamp. If that inspection revealed the leak, the inspection can be complete while the repair remains open. This is why an owner needs to see outstanding blockers even after checking every item on today’s list.

**Open** — What starts a new set of checks? Does the owner close a parent explicitly? Should a failed inspection link directly to a follow-up repair? Decide whether “pre-departure” is stored as a category, a checklist membership or both.

### R4 · When does the next service come due?

A calendar interval measures elapsed time since service. A usage interval measures how much the specific equipment has run since service. During a month at anchor, the generator may accumulate many hours while the propulsion engines barely run. A single vessel-wide interval would give the owner a misleading picture.

A **schedule template** records one manufacturer recommendation for a model, including the procedure, interval and source manual. A model’s templates together describe its recommended maintenance schedule. A **task definition** applies that recommendation to one installed unit or specifies owner-defined work. Its recurrence rule describes when to repeat the procedure. Each completed **task instance** records one actual performance of that work.

For example, assume an illustrative 100-hour interval. If the port engine was serviced at 920 hours and the starboard engine at 960, their next thresholds are 1,020 and 1,060 hours respectively. Recording port service at 1,020 advances its threshold to 1,120. The starboard threshold remains 1,060. The shared interval stays at 100 hours.

A **forecast** reports the next expected service date or meter threshold. It can appear in upcoming work before a pending task exists. With automatic generation enabled, the first evaluation at or beyond the threshold creates a pending instance if the history is reconciled and that occurrence is still outstanding (R10). An unexpected leak can be entered as a standalone task instance without a recurring definition.

For example, suppose a generator service is recorded at 920 hours and the illustrative interval is 100 hours. The next threshold is 1,020 hours. At 995 hours the owner can see that 25 hours remain and decide whether to service it before a longer trip. The date the invoice was entered has no bearing on those 25 hours.

**Open** — How should owners review revised manufacturer intervals and retain any unit-specific overrides? When a manual specifies both elapsed time and usage, should the first threshold reached always govern? How should the owner see an estimate when the latest meter reading is stale or the service reading is missing?

### R5 · Who is responsible for the work?

The owner might assign work to a management company that hires a technician. **Assigned to** answers whom to contact while the job is open. **Performed by** answers who actually did the work. The owner entering the invoice may be a third person. Retaining these distinctions makes the record useful when a problem recurs.

A **party** is a person or organization that can participate in a job. For example, the same independent mechanic might accept and complete a job. The two roles can then refer to one person. If the mechanic changes midway through a job, the owner still needs to know who ultimately performed it.

**Open** — How should the owner record incomplete evidence, such as an invoice naming the yard but omitting the technician? Can more than one person perform the same task?


### R6 · What belongs in the service history?

**Performed time** records when work or a check took place. **Recorded time** captures when someone entered the information. Keeping both lets the owner reconstruct the vessel’s history even when paperwork arrives late.

**Proposed representation** — Use one `TaskInstance` record for the full lifecycle. For work with known dates, `completedAt = null` means pending and a populated `completedAt` means completed. Completing a pending item updates the same ID. Backfilling can create a completed instance directly. The history view selects completed instances. The work list selects pending ones. Due and overdue describe timing, independently of completion.

A missing date on evidence of completed work is ambiguous. Keep that evidence under review until it can be resolved. If undated completions or cancellations must be represented as task instances, add an explicit lifecycle state so a missing timestamp cannot accidentally put them on the work list.

The service log draws directly from these records. The owner should be able to export the work, actual service date, performer, applicable meter reading and supporting evidence without transcribing the task into a second logbook. A check also has historical value, even when no repair follows.

**Backfilling** means entering work that already happened. An invoice entered in December for work performed in October belongs in October’s service history. If a newer service is already recorded, importing the older invoice should preserve both events and leave the newer baseline intact.

For example, a new owner reviewing generator service should find the same October event in the generator view and the exported log. Correcting the meter reading should not create a second service or count the same work twice.

**Open** — How should corrections appear in an export? What should the log show for a check with an unknown date or a task reopened after an unsuccessful repair?


### R7 · How does an owner start with years of paperwork?

A service manual describes what should happen. An invoice or receipt can establish what actually happened. The owner needs both to answer “What’s due next?” Requiring a full vessel catalog and every historical entry before showing useful work would make initial setup burdensome.

#### One oil-change definition, seven completed instances

“Change this generator’s engine oil every 100 running hours” is a **task definition**. It describes the recurring obligation and can exist before ShipKeeper knows whether any work has occurred. The owner’s seven past oil changes are seven **task instances** linked to that definition. Only an instance can be completed. The definition remains active after every service.

An invoice is evidence of work. One invoice may cover both engines or several procedures. Conversely, a yard invoice and a technician’s service report may document the same oil change. Link both documents to that occurrence. Count distinct services, not documents. The shared engine manual stays attached to the manufacturer’s model.

#### Establish the baseline before generating work

1. **Enter history with generation disabled.** During initial setup the vessel-wide switch is off. Manual tasks, historical entries and provisional forecasts remain available. For later imports, the proposed design pauses only the affected definitions.
2. **Match each service.** Identify the physical unit and procedure. Link the evidence to an existing occurrence or create a completed instance with the actual service date, meter reading when available, performer and evidence references. Flag ambiguous matches for review.
3. **Reconcile the history.** Once the relevant invoices are accounted for, identify the latest actual completion by service chronology, regardless of import order. If the latest oil change lacks a reliable reading or the current meter cannot be trusted, show that the due status is unknown. Do not silently substitute an older reading or assume zero hours.
4. **Enable task generation after backfill.** The first run evaluates eligible definitions immediately. For a rolling interval, add 100 hours to the last confirmed service reading and compare with the current meter. Reuse any matching pending instance. Repeating the import or evaluation must leave the same history and pending count.

Suppose the sixth service occurred at 600 hours and the seventh at 720. The current meter reads 805. Importing the sixth invoice first could make service appear 105 hours overdue. After all seven services are reconciled, the next threshold is 820 hours and **15 hours remain**. The number of invoices cannot establish the next due point.

| Reading at evaluation | Result for the same definition | Completed instances | Pending instances |
|---|---|---|---|
| 805 h | Forecast at 820 h | 7 | 0 |
| 820 h | Due now | 7 | 1 |
| 835 h, before service | Same occurrence, 15 h overdue | 7 | 1 |
| 835 h, after service | Eighth instance completed, next forecast at 935 h | 8 | 0 |

Each row assumes an evaluation at the stated reading. The meter can cross the threshold between runs. Whether an owner can request earlier creation for planning is open. A later invoice that changes the baseline should trigger reevaluation of any pending work. Preserve assignments and notes and flag conflicts for review.

A **locator** tells a client where to retrieve an external document. A locally available index can show which invoice supports a service even when the file itself is ashore. The provider must support manual entry offline so that setup and recordkeeping remain usable without an AI service.

**Open** — How does the owner confirm that a definition’s backfill is complete? Which documents should be cached aboard? When automatic extraction is added, which dates, readings and intervals need owner confirmation before they affect schedules?

### R8 · What does a stock check accomplish?

A **stock item** identifies a spare or supply. **On hand** is the count physically aboard. **Target quantity** is the amount the owner wants to carry.

The monthly count is recurring work. Its result describes what is physically aboard. If the owner wants two spare generator filters and counts one, the count is complete even though one filter still needs to be purchased. Ordering that filter and receiving it are separate events. Treating an order as stock would overstate the spares available for the trip.

The discussion also considered everyday supplies such as toilet paper. They fit the same count-and-replenish workflow even though they have no associated machinery. This is the reason to consider making an equipment link optional.

**Open** — Does the first release produce a shopping list or track orders through receipt? Should recording service automatically deduct a spare, or should the owner confirm that it came from onboard stock?

### R9 · How do REST clients and MCP users get the same answer?

Suppose an owner asks which generator tasks are due in the next 25 **running hours**. A REST client and an assistant both need to know which meter to use, what the interval means and how to interpret a missing reading. If these details live in two hand-written references, one can silently fall behind when the behavior changes.

**OpenAPI is the authoritative description of the HTTP API.** Cover every ShipKeeper operation, including those served through Signal K resource routes. Give each method and path a stable, unique `operationId`. Describe its purpose, parameters, units, request and response schemas, permissions, side effects, error responses and examples as applicable. Reuse shared schemas so terms such as service date and meter reading retain the same meaning across operations. Document Signal K WebSocket events separately and link them to the operations that produce them.

**Generate two references from one release of the contract.**

| Reference | What the reader needs |
|---|---|
| REST | All operations, grouped by resource, with the method, path, authentication requirements, parameters, payloads, status codes and worked HTTP examples. |
| MCP | Each available tool’s name, when to use it, arguments, result, errors, side effects, example invocation and underlying OpenAPI operation IDs. Identify any differences from the HTTP representation. |

**Proposed mapping** — Store MCP-specific metadata in an `x-mcp` extension in the OpenAPI document. Reuse the operation’s descriptions, constraints and examples. Record only the additional mapping details, such as tool names, argument transformations or the reason an operation is REST-only. If a tool combines multiple operations, identify each by `operationId`. The same mapping can later drive an adapter. Generating documentation does not require deploying an MCP server.

For example, the following names and paths illustrate the mapping. They are provisional pending the Signal K routing decision.

| Contract element | Illustrative value |
|---|---|
| Operation | `listUpcomingTasks` |
| REST example | `GET /tasks/upcoming?componentId=generator&withinHours=25` |
| MCP example | `list_upcoming_tasks({"componentId":"generator","withinHours":25})` |
| Shared meaning | Include a service due at 1,020 hours when the generator reads 995 hours. The 25-hour boundary is inclusive in this example. |

The example uses one definition of the interval for both outputs. If the system cannot determine the remaining hours, document the agreed behavior in the contract and generate the corresponding example in both references. The stale-meter policy remains open under R4.

**Open** — Should every operation become a tool, or should ShipKeeper select a smaller set of tools for common tasks? For example, viewing upcoming service and recording completion have different consequences. Decide which writes to offer and how to authorize them. Also choose the OpenAPI version, authoring workflow, generator and local discovery URL. A client should be able to retrieve the contract and read both references aboard the vessel without internet access.

### R10 · When does a forecast become a pending task?

**The service interval determines when work is due. The scheduler determines when ShipKeeper creates the task.** An oil change due at 820 hours remains due at 820 even if the first run that sees it occurs at 835.

**Proposed operating sequence**

1. **Backfill.** Leave automatic generation off while entering definitions, invoices and prior work. Preserve this setting across restarts. Adding a definition alone must never imply that its first service is overdue.
2. **Enable.** When the owner turns on task generation, run an initial evaluation immediately. Report what was created, what is already pending and which definitions need more history or a reliable reading. A missing generator reading should not prevent a calendar inspection from being evaluated.
3. **Run nightly aboard the vessel.** Evaluate each active, reconciled definition using the latest actual completion and the current date or applicable meter. Keep future work in the forecast. For due work, create or reuse the pending instance. Preserve its original due point, assignment and notes.
4. **Recover after downtime.** If the Signal K server was off overnight, run a catch-up evaluation on startup when enabled. Evaluate the current situation once. Replaying every missed night could produce redundant work. Recheck unresolved meter-based work when a reliable reading arrives.

**Example** — At the first run the generator reads 805 hours. The last oil change was at 720 hours, so the 100-hour service is 15 hours away. The generator runs another 30 hours before the next successful evaluation. The job creates one pending instance due at 820 hours and shows it as 15 hours overdue. If the owner already recorded an oil change at 830 hours before that run, the job instead forecasts 930 hours and creates no overdue task.

**Proposed safeguards** — Use the same evaluation logic for initial, scheduled and catch-up runs. Check for intervening completions before saving. Enforce uniqueness for the definition and service cycle so retries or overlapping runs cannot create duplicates. Expose the last successful run, next scheduled run and skipped definitions with reasons. Disabling generation stops new automatic work and leaves existing records intact.

**Open** — Choose the nightly run time and time zone. Should a fresh Signal K reading that crosses a threshold trigger immediate evaluation during the day? A nightly schedule alone can delay a task until the following day. Decide separately whether owners can request advance creation before a threshold.

### Why the provider comes first

A community client preparing a departure checklist and the ShipKeeper UI reviewing a transmission should agree about the same open repair. When the repair is completed, both need the updated status and the same service record. This is the reason for putting shared behavior behind the Signal K resource API and using notifications to tell connected clients when to refresh. A future assistant can use that same API to answer questions about upcoming work.

## 4. Candidate resource model for discussion

A model can supply many schedule templates. Each template can seed a separate `TaskDefinition` for each installed unit. Each definition has zero or more `TaskInstance` records. The recurrence rule belongs to the definition. Its service baseline comes from completed instances. A one-off task can omit the definition reference. Attach invoice evidence to the specific occurrences it supports.

| Record | Candidate fields and relationships |
|---|---|
| Manufacturer model | ID, manufacturer, model number, variant, manual references |
| Schedule template | ID, model ID, procedure, calendar or usage interval and units, source document, revision and section |
| System | ID, name, optional parent system ID. Keep the system tree acyclic. |
| Location | ID, name, parent location ID except at the Vessel root. Keep the location tree acyclic. |
| System membership | Unique pair of system ID and component instance ID. Each pair records one direct membership. |
| Component instance | Stable ID, model ID when known, one current location ID while installed, optional parent instance ID for physical assemblies, display name, serial number, installation and removal dates, optional Signal K meter path and unit |
| Generation settings | Vessel-wide enabled flag, nightly schedule and time zone, last successful evaluation time and run summary |
| Task definition | ID, procedure, target component instance for equipment work, optional schedule template ID, recurrence rule, task defaults, active flag and backfill status |
| Task instance | ID, optional definition ID, occurrence key for generated work, optional parent instance ID, component references, description, category, severity, assignee, due date or reading, nullable `completedAt` and completion details. Enforce uniqueness of generated occurrences per definition and occurrence key. |
| Trip profile | ID and owner-defined name for a type of trip |
| Departure restriction | Task reference, scope (all, selected profiles or none), applicable profile IDs and reason. Derive the current result from the open task and trip context. |
| Completion details | Embedded on the task instance. Actual performer, meter reading at service, recorded time, notes and evidence links. The instance’s `completedAt` records when the work or check occurred. |
| Party | ID, name, person or organization, optional affiliation |
| Document | ID, type, locator, revision, model and component references where applicable, many-to-many evidence links to task instances |
| Stock item | ID, description, unit, quantity on hand and optional component links. Consider reorder level and quantity on order. |

**Candidate API exercise** — Describe each step in a small OpenAPI example with a request and response. Generate both references for one query and review the proposed mapping for one write. Create one engine model, link its manual and schedule template, then register both engine instances. Create one task definition per engine from the template and reconcile their service histories. Enable generation and inspect the first run summary. Query upcoming work by instance ID, complete the port task and retrieve both histories from another client. Identify each durable write and the change event a second client needs. Verify Signal K provider and notification capabilities before fixing paths or payloads.

## 5. Walkthroughs and proposed acceptance checks

1. **Backfill a service invoice** (R1, R4–R7). The owner enters a service performed at 920 hours last month. With an illustrative 100-hour interval, the next threshold is 1,020 hours. The log shows the service date, technician and invoice. Entry today must not reset the interval. Repeat with an unknown reading and decide what the UI should show.
2. **Run two departures offline** (R2, R6). Complete the first checklist. Start another departure and verify that the first set of timestamps survives. An unresolved repair stays visible on the second departure. Reevaluate its restriction for that trip. Decide how a departure starts.
3. **Resolve a transmission leak** (R2, R3, R5–R7). Assign the repair to a management company. Record the technician and invoice when the job finishes. Booking the haulout alone must not mark the leak fixed. Verify that the history export identifies both parties.
4. **Count spares** (R8). A monthly check finds one filter where two are desired. Walk through ordering one, receiving it and updating stock. Decide whether v1 needs to track the order or only produce a shopping list.
5. **Reconnect a second client** (R4, R6). Two clients see the same due task. One completes it while the other is disconnected. Verify that a refresh or retry leaves one completed instance and one next forecast, without duplicating pending work.
6. **Check coverage and documentation drift** (R9). In CI, compare the implemented ShipKeeper method/path pairs with the OpenAPI operations in both directions. Reject undocumented routes, missing implementations, duplicate operation IDs, unresolved references and missing MCP mapping decisions. Regenerate both references and fail if published artifacts are stale. When an adapter is available, compare the documented tools and argument schemas with `tools/list` for the same permissions.
7. **Verify a change offline** (R4, R9). Change the description of a shared usage parameter once. Rebuild and verify that both references show the change and their examples validate against the contract. Disconnect from the internet and open the packaged contract and both references on the vessel’s network.
8. **Change the trip, keep the repair** (R2, R6, R9). Open one engine repair restricted to offshore crossings. Switch from a local cruise to a Bahamas crossing and back. Verify that the repair appears as a blocker only for the crossing, with its reason. Its ID, severity and history stay unchanged. Verify that an all-trip blocker remains in both views. Complete the repair once and confirm it clears from both open lists. Document the trip input and evaluated result in OpenAPI.
9. **Share instructions across five units** (R1, R4, R6, R7, R9). Register the five units in R1. Verify that both engines resolve the same manual and that only the two model A evaporators resolve its schedule. Apply the R4 example and confirm that only the port threshold advances. Verify that the port invoice appears only in port history. Replace one model A evaporator with a new model A unit. Its manual should be available immediately and its history should start empty. The removed unit’s history must remain accessible.
10. **Browse the electrical installation** (R1, R9). Use the R1 example with two inverters, two converters and two batteries for this test. Expect six distinct instances under Electrical, six under DC Systems, two under AC Systems, four under Engine Room and two under Forward. Filter DC Systems by Forward and verify the two converter IDs. Move one converter to Salon. Verify that it leaves Forward, stays in DC Systems and retains its service history. Reject duplicate membership pairs, simultaneous locations and cycles in either tree. Describe the filters and counting behavior in OpenAPI.
11. **Reconcile seven generator oil changes** (R4, R6, R7, R9). At 805 hours, import the R7 services out of order with the 720-hour service last. Check that no pending instance appears during backfill. Reimport an invoice and attach a second document for one service. Confirm one definition, seven completed instances and no pending work after reconciliation. Enable generation and run the R7 table in order, retrying each evaluation. Verify the eighth ID stays constant from due through completion. Repeat with a missing last service reading and verify that the result is unknown.
12. **Exercise the scheduler offline** (R4, R7, R9, R10). Restart during backfill and verify generation stays off. Enable at 805 hours and verify an immediate forecast. Miss a nightly run, restart at 835 hours and verify one task due at 820. Retry the run and confirm the same task ID. Repeat with service recorded at 830 before restart and expect only a forecast at 930. With missing meter data, verify that the summary explains the skipped definition and unrelated calendar tasks still run.

## 6. Decisions to record in the first session

| Priority | Decision | Suggested starting point |
|---|---|---|
| 1 | Which records need independent resource IDs? | Begin with manufacturer model, schedule template, component instance, task definition, task instance, party and document. Test embedded completion against corrections and backfills. |
| 2 | How are tasks generated and closed? | Choose a stable occurrence key and decide whether to create pending work before the due threshold. Decide how to handle missed intervals, reopening, parent closure and repeating checklists. |
| 3 | How do schedules combine? | Test whichever comes first for combined date/hour rules. Specify behavior for stale meters, resets and older invoices entered out of order. |
| 4 | What does a client observe? | Define queries, update conflicts, retry behavior, notification payloads and reconnect recovery. Choose persistence and backup after identifying atomic operations. |
| 5 | What ships first? | Consider a first slice covering manual setup, one recurring job, completion, history and export. Explicitly place inventory, ordering, departure checks and document extraction on the release plan. |
| 6 | What remains available offline? | Decide which external documents need local copies, how to flag unavailable files and which import steps need owner review. |
| 7 | How will the OpenAPI contract drive both references? | Compare contract-first and code-first authoring. Test the operation-to-tool mapping on a query and a write, including permissions and errors. |
| 8 | How should the owner describe a trip? | Test named profiles against the engine and generator examples. Define how clients display missing context and unassessed restrictions. |
| 9 | How should revised model schedules reach installed units? | Compare automatic updates with owner review. Test a serial-number exception and a unit-specific override while preserving completed work. |
| 10 | How should clients browse the two trees? | Confirm descendant inclusion, direct-only queries and combined filters. Decide how to reassign installed units before deleting a location. |
| 11 | How does backfill end for one definition? | Decide how to confirm history, handle undated work, and reconcile a late invoice with an assigned pending instance. |
| 12 | When should the scheduler run? | Select a nightly schedule and decide whether meter crossings or an owner-requested refresh should also trigger evaluation. |

**Session outputs** — A relationship diagram, one task lifecycle, a sample OpenAPI contract with generated REST and MCP examples, sample change events, a v1 scope list, and a decision log. For each unresolved item record an owner and the evidence needed to close it.
