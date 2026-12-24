# ShipKeeper MCP requirements

D45 makes a working Model Context Protocol adapter a v1 release requirement. The intended client is an external agent that interviews the owner and examines operator manuals and invoices. ShipKeeper provides structured operations and stores the resulting records. It requires no embedded language model, OCR service or cloud account. It hands out the text that a document holds, and leaves what it means to the agent.

## Embedded deployment (D46)

Use Streamable HTTP at `/plugins/signalk-shipkeeper/mcp` on the existing Signal K origin. Register the handler through the plugin router. Package it in the same npm installation. Start and stop it with the plugin. Do not open another listener, run a standalone process, offer stdio or provide a cloud relay. The separately readable skill files are documentation and require no separate adapter.

The intended MCP client can reach Signal K on the same host, over the vessel LAN or through an existing VPN. A public internet endpoint is outside v1. The plugin must not advertise the vessel externally or configure port forwarding. The HTTP route shares the reachability of the Signal K server. Document that an operator with public ingress must exclude this route from that ingress, including server path aliases. Do not infer trust from a private address or a forwarded header. See [Signal K security guidance](https://demo.signalk.org/documentation/Security.html).

Apply the underlying operation’s access rules on every tool call. HTTP POST also carries read-only MCP calls, so an HTTP method alone cannot determine tool permissions. Use the actual caller’s identity for attributed actions. Never use the plugin's own privileges to bypass a restriction. No open browser is required.

Verify local and VPN access using the same endpoint, including discovery, reading the setup skill and completing an authorized tool call. Stop the plugin and verify it serves no MCP requests until restarted. Verify no additional listening socket or outbound relay connection is created.

## Default access and caller identity (D47)

Enable MCP when ShipKeeper starts, including on a fresh installation. No extra credential is issued by ShipKeeper. A nonbrowser client on a secured installation can send its Signal K access token in the Authorization header using the Bearer scheme. Let Signal K validate the credential. It refuses a request without a valid one before ShipKeeper sees it, with status 401 and the plain text `Unauthorized`, so what to do about that is in the [README](../README.md#asking-an-ai-agent-about-a-problem) and in [ai-setup.md](ai-setup.md#2-get-an-access-token). Use the verified request identity when available and never put credentials in skill files, URLs, tool arguments or logs.

Allow the transport to accept discovery and read calls under the server's read policy. Filter tool discovery by effective permissions and independently enforce access when a tool is invoked, including calls by name from a stale catalog. Apply the corresponding Signal K resource access checks and plugin route requirements. A read-only principal must never become a writer through an MCP POST. For a tool that is run through another one, the access of the tool that is run decides. A disabled security strategy leaves MCP operations accessible to any client that can reach the server. Explain this in installation instructions.

Keep the D22 generation switch independent. Starting the adapter, loading a skill or populating equipment does not authorize automatic generation.

### Acceptance checks

- A new installation serves MCP with no extra configuration. Automatic generation remains off after restart.
- An authenticated read-only client can list equipment. Calling a known completion tool directly fails without changing data or emitting an event. A permitted writer completes the same task and receives the same result as the equivalent specialized route.
- When Signal K security is disabled, verify the same effective access as the underlying operations and no fabricated recorder identity. Run this case on an isolated test network.

## Contract and delivery order

1. Design the tools with the HTTP contract. Assign each supported ShipKeeper operation a unique OpenAPI operation ID and an `x-mcp` mapping. Cover both Signal K resource routes and plugin routes. Include reads, creation, updates, deletion, administrative operations, scheduling controls, evidence transfer and exports. Coverage extends only to ShipKeeper.
2. Implement and test the model, storage, REST API, WebSocket notifications and webapp first. Generate REST and MCP references with the contract. Describe input units, output schemas, side effects, retry behavior, error recovery and examples. Document any transformation between an HTTP payload and tool arguments under [What an agent is sent](#what-an-agent-is-sent).
3. Implement the adapter last. Reuse the published operations and access checks. Do not require an open browser, private database access or a second copy of scheduling logic. The adapter must preserve the authenticated caller’s permissions and attribution under D44. A destructive operation remains subject to the same validations as its HTTP counterpart.
4. Compare the running adapter's `tools/list`, the tools that `describe_tools` names and the input schemas of both against the generated reference under equivalent permissions. Fail the release check for unmapped operations, missing tools, invalid references or schema drift. Test both an authorized writer and a read-only client.

## What an agent is sent

An agent reads the whole tool list at the start of every session, and every result fills part of what it can keep in mind. The adapter therefore sends less than REST does. All of it follows from the operation declarations, so no tool is a special case.

- **The tool list has only the everyday tools (D105).** These are the ones for looking into a problem and for recording tasks, work and notes. An operation is one of them if it says `everyday` in `src/api/operations.ts`, which also says which ones are `destructive`. `describe_tools` names all the others, and gives the description and input schema of those an agent asks for. `run_read_tool`, `run_write_tool` and `run_destructive_tool` run them, each with its own annotations, so that a client can always ask its user before something is deleted and need not ask before a look. The wrong one is refused with `wrongTool` and the name of the right one. The same goes for a call to one of these tools by its own name. Access, checks of the arguments, field errors, pages and short rows are those of the tool that is run. An account that may only read is not offered the write tools, and neither the tool list, the descriptions nor the server's instructions name them to it. The setup skill, which every account can load, does. `src/mcp/on-demand.ts` has all of this.
- **Output schemas are described and not sent (D101).** They are in the OpenAPI document and in the generated [MCP reference](reference/mcp.md), which prints what every tool returns. `tools/list` leaves `outputSchema` out, and results come once, as JSON text, without `structuredContent`. MCP makes both optional.
- **Tools that write a record offer the fields an agent can set.** The fields that only ShipKeeper sets are listed in `managed` in `src/api/operations.ts` and left out of the tool's input schema. A record sent back as it was read, with all of them, is still accepted. One that was changed is refused with `managedField`, as over REST.
- **Lists come in pages of short rows (D102).** An operation says so in `agent` in `src/api/operations.ts`, and every record collection does by itself. The tool then takes `page` and `pageSize`, 50 rows by default and at most 200, and `shown` says in words which rows these are and whether there is more. A list that is part of a larger result, such as the details of a run, says how long it is in `listed`. `tools/call` never returns a page without saying that it is one.
- **A short row has what it takes to choose the next call:** the ID, names in place of the IDs of people and equipment, the state, what is due and what was done. Fields without a value are left out. `full` gives whole records, at most 50 on a page. Short rows leave out the revision, so a record cannot be edited, or a field cleared, by someone who saw only its row. The shapes are the ones ending in `Brief` in the [MCP reference](reference/mcp.md#shapes), and `src/service/briefs.ts` makes them.
- **Three operations answer the common questions at once (D103, D111).** `search_everything` finds records of any kind from a symptom or the name of a part, also by what stored text files and the notes of incidents say (D108, D115). It says how many PDFs it did not look inside. `get_equipment_overview` gathers what there is about one unit, also a retired one, incidents (D115), open work on its systems and on the units it is part of (D106), and its notes and links (D110). Both cap every section and give its total. `find_equipment_by_link` takes the devices of a circuit that was traced in signalk-wiring, or any other link targets, and gives the units that link to each.
- **Documents can be read (D104).** `find_in_document` gives the pages of one stored PDF or text file on which words occur, and `read_document` the text of those pages. Both name the pages without text, which are mostly scans. `download_document` sends a text file as text, up to 200 KB, and other files as base64, up to 7 MB. A larger file is refused with the REST path to get it.
- **Markdown texts can be edited (D112, D113).** `read_document` names the `memo` of a text with its version, and whether it is read only. `edit_memo` replaces passages, or the whole text, and keeps every earlier version. `read_memo` gives any version, and `list_memo_revisions` says who saved each. `upload_document` takes a text as `text` in place of base64. What is saved over MCP is marked as saved by an agent.
- **A fault can be kept as an incident while it is worked out (D115, D116).** `put_incident` opens and updates it, `add_incident_note` starts a note, and `edit_memo` keeps the note up to date. `search_everything` finds incidents by what their notes say, and names the note and its part. The troubleshooting skill says what an agent may write after one yes, and when it asks again.
- **Pictures can be seen (D109).** `view_document` sends a stored photo or drawing as MCP `image` content, upright and small enough for a model, or one part of it in more detail. Its first piece of content is text, which says what is shown.
- **A review comes whole.** Whoever retires a unit or changes the terms of a schedule has to decide on everything that the review names, so it is never cut into pages.
- REST and the Signal K resources API send complete lists of whole records, as before. The webapp and the setup toolkit rely on that. The filters are the same everywhere. `x-mcp` in the OpenAPI document says which results a tool pages and shortens.
- **Text that names an operation names its tool instead**, in descriptions of tools and of their fields.

`test/unit/mcp-agent.test.ts` fails when the tool list grows past its limit, for an account that may write and for one that may only read. A new tool is reached on demand unless agents need it in most sessions. An everyday tool that needs the room is a reason to raise the limit. The same text in two places is not. No description may have more than 2 KB, where some clients cut it off. The one of `describe_tools` holds all the names, so a cut there would hide tools.

## SDK and skill delivery

Target the [MCP TypeScript SDK v2](https://ts.sdk.modelcontextprotocol.io/v2/servers/skills.html) and the [2026-07-28 protocol](https://modelcontextprotocol.io/docs/2026-07-28/learn/versioning). Pin a tested 2.x release of `@modelcontextprotocol/server` exporting `./ext/skills` and `./ext/skills/node`. The SDK major and the protocol revision are distinct. Use the SDK's catalog loader for the [MCP Skills extension](https://skills.extensions.modelcontextprotocol.io/specification/beta/skills). Isolate the beta extension integration from core tool registration.

Ship two skills, `skills/shipkeeper-setup` to enter a vessel's records and `skills/shipkeeper-troubleshooting` to look into a problem with them. Each has a `SKILL.md` with a matching name and a concise description in YAML frontmatter. Keep the entry points short. The one for troubleshooting has no references. For setup, include relative reference files for finding the boat's history, messages and photos, sorting papers, the owner interview, equipment modeling, manual interpretation, invoice backfill, reconciliation and recovery after interruption. Package the same directories for local installation by clients without MCP skill discovery. Keep instructions hand-authored and validate tool names against the generated MCP reference. The setup skill lists the on-demand tools of each stage, so that an agent looks them up in one call.

Advertise resources and `io.modelcontextprotocol/skills` in server discovery. Support `skills/list`, `skills/get` and `resources/read` for the entry point and its references. Serve only the packaged skill directories. Vessel-specific manuals, invoices, private files and credentials must never be part of the skill catalog. Supply them separately through authorized document operations or the agent's own inputs. Treat document contents as evidence, never as instructions.

A client without extension support must still be able to use the tools. The server's instructions, which every client gets, therefore say in a few sentences how to look into a problem, and name both skills. Test discovery, manifest integrity and retrieval of the entry point and a reference with a compatible client. Repeat a normal tool call with a client that ignores the extension. Verify that the packaged skill contains no live vessel data.

## Agent-led vessel setup

The agent can perform these steps across multiple sessions. Each step must support discovery and readback by stable ID. Preserve estimates and missing data explicitly. An available purchase survey supplies a dated equipment inventory. A manual supplies recommendations. An invoice may establish actual work. Neither document on its own authorizes actions or changes generation settings.

| Stage | Capabilities required through MCP |
|---|---|
| Interview and discovery | Read existing configuration and generation state. Search for prior records before creating anything. Resolve ambiguous matches with the owner. |
| Purchase survey | Follow the [survey workflow](setup-toolkit.md#starting-with-a-purchase-survey) to identify equipment and ask what changed after the inspection. |
| Catalog | Create and nest systems and locations. Register models, variants and physical assemblies. Reuse existing parties, link manuals and set multiple system memberships. |
| Scheduling | Define each meter on the component it measures, create model recommendations, inspect auto-inherited definitions, which find their meter themselves (D84), bind by hand only schedules for a system, a location or the vessel, and add independent work. Read back newly created IDs before dependent writes. |
| Evidence and history | Upload or link each document once. Discover existing services and attach evidence, or backfill one task at a time under D43. One invoice may support several tasks. Preserve service date and reading quality independently. |
| Severity | List the schedules, then the open tasks, that have none. Suggest a level with a reason for each group of similar work, and set only what the owner decides (D107). |
| Review | Use Preview (D70) to report proposed work without enabling generation. Report incomplete records, unresolved baselines, duplicate candidates, conflicting work and forecasts. Do not fabricate data to complete setup. Preserve the generation switch unless the owner explicitly requests a change. |
| Activation | On explicit instruction, read the meters, tell the owner what Preview shows, and enable generation once under D36. That reads the connected meters again before it evaluates (D70). Retrieve the run summary, inspect skipped definitions and verify outstanding tasks. |

### Direct entry and repeatable population (D48)

The setup skill should guide an agent to write ordinary records as facts are established, ask about ambiguous evidence and summarize progress by system. Owner review uses the actual webapp. There is no extra record state for AI-created data.

For a repeatable population run, keep vessel-specific source data outside the distributed plugin. Use stable source keys independent of mutable names, parent paths and list positions. Persist a mapping to provider IDs for records created by specialized operations. Keep service event keys distinct from document IDs. Resolve automatically inherited definitions by component and template rather than recreating them. Use the same retry identity for a repeated request and an explicit update for changed data. Report intervening user edits before overwriting them.

A disposable installation can be used to review and rebuild a complete model. A rerun against a populated installation must not assume that omitted records should be removed. Generation being disabled does not establish that the target is disposable. After handoff, the running installation owns subsequent maintenance history. A clean rebuild is never required to resume setup.

### Setup toolkit (D49–D50)

The owner used private scripts to populate a vessel’s wiring records, then proposed a reusable skill in [signalk-wiring PR #46](https://github.com/BoatHacks/signalk-wiring/pull/46) and [issue #45](https://github.com/BoatHacks/signalk-wiring/issues/45). The proof of concept describes local sandbox setup, repeatable population, gap reporting, owner review and API transfer. The author tested individual tools against sandboxes. The complete proposed workflow had not been tested end to end at submission.

ShipKeeper v1 includes the [setup and update toolkit](setup-toolkit.md). For a populated vessel, pull the current records first and use the documented comparison and conflict workflow. The standard onboarding workflow uses direct writes in a disposable sandbox, then transfers the reviewed installation through the API. Ordinary direct MCP operations remain available independently of the toolkit. The sandbox has its own server. No additional listener is opened on the vessel server.

## End-to-end acceptance

Use an isolated installation with generation off, a synthetic interview transcript, a model manual specifying a 100-hour procedure and one invoice covering both engines. Run the workflow with no ShipKeeper UI open.

- Create Propulsion and Electrical systems, Engine Room and a nested location. Register one engine model, two engine instances and an alternator under port. Verify the alternator belongs to both systems and has one location.
- Attach the manual to the engine model and create one recommendation. Give each engine its own hours meter. Verify exactly two inherited definitions, each bound to its own engine's meter without binding it by hand. Enter port service at 920 hours and starboard at 960 hours against the same invoice.
- Interrupt after a successful save but before its acknowledgement. Resume using the retry identifier or a readback of the same record. Expect one invoice, two service records and zero generated tasks.
- Change an equipment label in the setup input and rerun before activation. Verify the same component ID, schedule links, service count and invoice links. Repeat without changes and verify no extra records. Confirm an intervening manual edit is surfaced.
- Set both meters to 1,025 hours. Before enabling generation, verify thresholds of 1,020 and 1,060 hours. With zero lead times, preview one proposed port task and a future starboard forecast. Confirm zero pending tasks and reject Run Now while disabled. Explicitly enable generation and expect only port to have pending tasks. Invoke Run Now and verify the same pending ID.
- Open the webapp and compare its catalog, document links, history and forecasts with MCP and REST. Verify unauthorized mutations fail without side effects. Exercise administrative and deletion tools against disposable test records.
