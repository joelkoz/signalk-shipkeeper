# ShipKeeper setup and update toolkit

D49 and D50 include both initial setup and updates to existing installations in v1. Its purpose is to let an owner and agent refine a vessel model in the real webapp before installing it on the boat. Use the [MCP setup skill](mcp.md) for the interview and the same public ShipKeeper operations for every write.

## Delivery and boundaries

Version the setup skill, reference guides, Node.js utilities, input schema and synthetic example with ShipKeeper. Make the toolkit available for local use on the owner's computer. The server distributes the skill. It never executes owner-supplied programs or exposes remote shell, sandbox management or database reset tools. The utilities are ordinary API clients. No standalone MCP server is required.

Store the vessel input, interview notes, scans, invoices, attachments and run records in a private working directory outside the repository. Keep credentials separate from all input and transfer files. Use a Signal K access request on a secured target or an existing authorized credential. Never ask the owner to paste a password into the interview.

## Initial installation

1. **Prepare a sandbox.** Start a local Signal K instance with ShipKeeper on loopback, its own port and a dedicated configuration directory. Disable network discovery, external data feeds and automatic generation. Provide start, status and stop commands. Reuse only the sandbox identified in the workspace. Do not modify any existing server. Support a clean rebuild by creating a fresh sandbox directory while preserving the previous one.
2. **Gather evidence.** Start with the purchase survey when available. Review the vessel profile, equipment lists, nameplates, manuals, invoices and available Signal K paths. Ask one question at a time about material gaps, starting with ambiguities that affect multiple records. Confirm each meter’s source mode under D19, and the component it measures under D17. A missing engine feed permits manual setup. Do not infer manual fallback from an outage or absent sandbox telemetry. Keep recommendations separate from evidence of completed tasks.
3. **Validate and populate.** Maintain an editable, schema-validated JSON input with stable keys and relative attachment paths. A validation-only run checks required values, unique keys, references, cycles, measurement units and file availability before any write. Apply changes directly to the sandbox in dependency order. Capture returned IDs and revisions. Reuse inherited definitions and shared documents. Follow D43 for individual service entries.
4. **Review gaps and iterate.** Report incomplete equipment identification, conflicting evidence, duplicate candidates, missing baselines, unresolved meter bindings and broken document links. Give one line with the number of active schedules and open tasks without a severity, as something to ask the owner and not as an error (D107). Distinguish missing live telemetry in a sandbox from a missing meter definition. Revise the input and repeat. Preserve direct webapp edits on the reviewed instance. Detect conflicting edits before reseeding. Never silently treat an omitted input record as a deletion.
5. **Review the actual installation.** Give the owner the sandbox webapp URL, counts by record type, changes since the last run and remaining gaps. The owner can edit the installation in the UI. Read the final transfer dataset from the reviewed sandbox so it includes those changes. Do not replay an older input file as the transfer. The plan therefore names what the last `populate` refused, held back or left out, and says if the input changed since. A document marked private stays in the workspace until the input lists it without that mark.
6. **Transfer through the API.** Show the source, destination, compatibility, intended changes, attachment totals and conflicts in a dry run. Obtain the owner's go-ahead for this destination and dataset. If the reviewed data changes, refresh the plan. Transfer records, relationships and uploaded documents. Preserve external locators. Exclude credentials, sandbox settings, simulated readings and test data. Leave task generation off during initial installation.
7. **Verify and hand over.** Read back the result. Verify links, service dates, readings, costs, forecast inputs and attachment contents as well as counts. Report any unresolved bindings or differences. After successful handoff, use the vessel server as the authoritative installation. That usually finishes the setup: advise the owner to make later changes there (D50). Enable automatic generation only on explicit instruction under D36.

## Starting with a purchase survey

Use a marine survey as a dated equipment inventory. The external agent reads the report in the owner’s workspace. The same workflow works without a survey. Do not require a survey upload or embed a report parser in the plugin.

1. Capture the inspection date and source page or section with each observation in the private setup input. Use the report’s equipment tables, narrative, photos and captions. Distinguish observed details from proposed system classifications. Leave unreadable serial or model numbers unknown.
2. Consolidate repeated mentions of the same unit across sections. Use serial number, position, location and parent assembly to distinguish physical units. Two engines sharing a model need separate component IDs. A parts list in a manual alone does not establish that each part is installed.
3. Propose the system and location trees and physical assemblies. Use a known broad location when appropriate. Surface gaps in required fields under D08 before registering a unit. Keep ambiguous observations in the setup workspace for clarification.
4. Compare the dated inventory with later invoices, owner statements and any existing vessel records. Ask first about replacements, removals, moves and additions since purchase. A verified replacement retains a separate identity from the old unit. Do not overwrite newer vessel facts from an older survey.
5. Treat a surveyed hour reading as an observation on the inspection date. It establishes neither a service baseline nor today’s reading. A survey recommendation alone proves neither completed maintenance nor an outstanding problem today. Flag its status for review. The same holds for a fault in a message: it is no service (D116).
6. Show the owner the equipment list grouped by system and location, with unresolved matches and source references. Retain private source notes locally. Only transfer a survey document if the owner has selected it for indexing or upload.

## Retry and identity

Keep a durable mapping from each stable input key to the sandbox ID and from each reviewed sandbox ID to the destination ID. Preserve identity when the API supports a supplied ID. Otherwise remap every dependent reference. A rename must not create a replacement unit. Match inherited definitions by component and template. A document covering multiple services needs one document key and separate event keys.

The text of a Markdown document that can be edited is one value, compared by its digest (D113). Write a newer one as a new version, and ask when both sides changed it. Never replace the text of a document that is read only. `readOnly` left out says nothing, and a new document is then read only.

A document can name who it is from, as `party` with the key of a person or organization (D98). Carry it as any other reference: create the person first, compare it by itself, and ask when both sides changed it. Left out, it says nothing, so an older `setup.json` works as before and never clears a person. An explicit null clears one. Never fill it in from the performer of a service. A copy of a vessel made before the field existed counts as naming nobody. If the vessel removed the person since, ask, and then send the document without naming anyone, or leave who it is from as it is there. Never hold back the document or its other edits for it, because services may rest on it. Both servers have to run a version that has the field. The error about a server that leaves it out says to update it.

A unit can carry `notes` and `links` (D110). Compare the notes as one value and the links as one list. Left out, they say nothing, so an older `setup.json` never clears them. Null clears the notes, and an empty list the links. A unit that replaces another gets only what is written for it: neither is copied from the old one.

A unit can list `documents` that are about it (D128). They are a set, so additions on both sides are combined. Left out, the list says nothing. A shorter or empty one unlinks only what the list had before. For the first list of a unit that is aboard already, take what both sides have as the common origin, so that nothing the crew linked is removed, and report what stays. Link a document after the unit and the document exist, and before the unit is retired. If the vessel removed the document, ask, and then send the unit without that link. A saved copy from before the list existed counts as having none, and both servers have to run a version that has it. Neither the list nor a link is copied to a unit that replaces another.

An incident (D115) is a record like any other, and each of its notes is one of its own. Compare a cause with its certainty as one value, and the moment or the day it started as another. What it involves, its tasks and its documents are sets, so additions on both sides are combined. The text of a note is one value, compared by its digest, as for a document that can be edited (D113). The toolkit chooses the ID of each note, so a note whose answer was lost is found again, and is the same note in the sandbox and aboard. Send notes of one day one after the other, because their order is the order in which they were entered. Send an incident after everything it names. Leave out a link to a task that isn't sent, say so each time, and make it once the task is there. If the vessel removed an incident and any of its notes were added or changed since, ask once about the incident, and send it back with all its notes if the owner wants that. Never replace the text of a note that was written in ShipKeeper with the first text that the input gives for it. Refuse a note with the text of a private document. If the vessel removed something that it names, ask, and then send the incident without that link. Taking a note or an incident out of the input or the sandbox never deletes it aboard. A saved copy from a toolkit that did not know incidents counts as having none.

Record enough progress to resume an interrupted transfer against the same destination and reviewed input. On uncertain outcomes reconcile by identity before retrying. Never use counts alone to infer success or assume a partially populated target belongs to the current transfer. For a populated destination, use the round-trip workflow below.

## Updating an existing installation (D50)

This is for a vessel that has records from before the setup, or for a major mistake that is found soon after it. It is not the common way to change a vessel that was set up with the toolkit: advise its owner to make later changes in the webapp aboard or with an agent over MCP.

A round trip is an explicit pull, review and apply operation. The boat remains authoritative and usable throughout. There is no background replication between servers.

1. **Pull.** Identify the vessel installation and API version. Obtain a consistent baseline through authorized API reads, including record IDs, revisions, relationships and document metadata. Verify attachment contents by digest. An interrupted, incomplete or permission-filtered read must never be interpreted as a deletion. Preserve the baseline in the private workspace separately from the editable sandbox. This working copy is not a server-side revision log (D26).
2. **Populate the sandbox.** Recreate the baseline with stable identity mappings and generation disabled locally. Preserve historical facts. Exclude credentials, runtime sessions and scheduler jobs. Never change the vessel's generation switch during a pull or transfer. The owner and agent can now use the regular editing and gap review workflow.
3. **Compare before writing.** Read the current vessel state. Compare each record to the original baseline on both sides, normalizing mapped identifiers. Compare business values and relationships, excluding local timestamps, computed forecasts and simulated inputs. Check ancestor changes, retirement, schedule changes and other dependencies before proposing dependent writes.
4. **Review.** Show only proposed changes, conflicts and dependencies in the dry run. A conflict must be visible with the original, current vessel and proposed sandbox values. Never silently overwrite a conflicting change or let the last timestamp determine the winner. Preserve D25 and D34 reviews for schedule impacts.
5. **Apply and verify.** Tie the plan to the reviewed installation and dataset. Submit changes in dependency order using the same permission and lifecycle checks as ordinary edits. Check expected vessel revisions within the transaction for each write. Replan affected changes if the vessel has changed since review. Reuse the transfer journal when resuming and verify committed results by readback. Start subsequent independent work from a fresh pull.

### Field-level comparison (D51)

Compare the original pull, current vessel and reviewed sandbox for each editable field or coupled group. Begin with the current vessel record and apply only the independent sandbox changes. Include those automatic merges in the dry run. No per-field approval is required for independent edits. Identical changes are a no-op. A missing field in a partial response is unknown, never an instruction to clear it.

Treat these related values as single decisions during comparison.

- Money consists of amount and currency. A task target consists of kind and ID. That of finished one-off work is corrected like a service detail (D122).
- A priority that ShipKeeper raised by itself (D125) counts as `normal`, because nobody edited it. It is never set back, and any other priority from the sandbox replaces it. If `high` is wanted, it is there already.
- A service date includes its quality. A service reading includes its meter, value, units and quality. Normalize compatible units before comparing values. Never combine a change of meter identity on one side with a reading for the old meter on the other.
- A recurrence rule includes its kind, intervals, units and fixed-date anchor. Apply model impact review when required. Treat a lifecycle transition and its required details as one operation.
- Compare system memberships and evidence links by stable link identity. Validate the resulting set and all hierarchy constraints. Escalate deletion versus modification, retirement versus new tasks and invalid combined relationships for review.

For conflicting values, present all three versions. The owner can retain the vessel value, adopt the sandbox value or supply a corrected value. Never commit an unresolved record or its dependent writes. Revalidate the merged record through the provider, using the current vessel revision as the write precondition. If that revision changes, recompute the comparison before retrying. Preserve D25, D34 and all service-history constraints.

| Comparison with baseline | Transfer behavior |
|---|---|
| Only the vessel changed | Keep the vessel version, including new service records. |
| Only the sandbox changed | Propose only that change, subject to validation and current dependencies. |
| Both sides reached the same result | Already satisfied. Issue no write. |
| Both sides changed different independent fields | Combine both changes automatically and show the result in the transfer plan. |
| Both sides changed the same value differently | Flag a conflict for review. |
| Records were independently added with overlapping identities | Verify the match before linking or creating a duplicate. |
| A record is missing from the sandbox | Never infer a vessel deletion from absence alone. |

## Release checks

- Use a synthetic survey listing twin engines of the same model, a repeated mention of the port engine, a historical hour reading and a pump later replaced on an invoice. Expect two engine instances, one model, distinct pump identities and no inferred service or current meter reading from the survey. A rerun must not duplicate records.
- Run the [two-engine example](mcp.md) on a sandbox and a separate simulated destination. Validate without writing. Populate twice, rename an engine, then rebuild in a fresh sandbox. Confirm equivalent equipment, relationships, histories and document links without duplicate service credit.
- Correct a performer directly in the sandbox UI. Verify a conflicting reseed flags the change. Transfer the reviewed UI correction and confirm it survives.
- Include an uploaded manual, a shared invoice and an external document. Confirm the dry run changes nothing. Interrupt transfer after an acknowledged write and after a lost response. Resume and compare record relationships and uploaded bytes.
- Confirm source credentials and simulated readings do not reach the destination. Leave generation off until explicit activation. Prove stopping the sandbox leaves the destination running.
- Pull an existing catalog. While the agent adds an alternator in the sandbox, record a generator service on the boat. Transfer the addition. Verify the service, its baseline and the live generation setting survive unchanged.
- Edit the same serial number differently in both installations. Verify the conflict report contains all three values. Change a destination record after dry run and verify a stale write cannot overwrite it.
- Interrupt an update after a successful upload. Resume against the same target and confirm one file, one document record and the expected links. Reject replay against a different vessel installation.
- Correct a port engine serial number aboard and its installation date in the sandbox. Verify both survive one merged update. Repeat the transfer and verify no additional write.
- Change a cost amount on the vessel and its currency in the sandbox. Require review rather than silently changing the denomination. Repeat for a changed meter binding and an independently corrected reading.
- Load two incidents with several notes each, some on one day and one with a table, and send them to another installation. Lose the answer to each note in turn, and expect each note once, in order. Edit a text on each side and on both.
- Move two locations under one another on different installations. Reject the resulting cycle even though the edits touch different records.
