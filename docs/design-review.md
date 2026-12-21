# ShipKeeper v1 design review and implementation handoff

**The product interview is complete.** The [79 decisions](decisions.md) are reflected in the [requirements and acceptance scenarios](../REQUIREMENTS.md#acceptance-scenarios). Development can begin with the provider and the two-engine example below when authorized. This review covers the design. No application code, production migration or running integration was tested.

## Field reference

Use the [v1 data dictionary](data-dictionary.md) alongside the [relationship diagrams](domain-model.md) and [logical schema](storage.md#logical-schema). The dictionary supplies proposed property names and types, required and conditional values, defaults, relationships and constraints. Use the decision log for approved behavior. Check the full OpenAPI schemas and migrations against these fields during implementation.

## What the review changed

| Area | Resolution | Check |
|---|---|---|
| Corrections and late invoices | A corrected service already has an ID. Reconcile pending tasks without recording that service again. The three D25 choices remain available for new evidence. | Correct a service, cancel the obsolete successor and replay the request. Count one service. |
| Initial baselines | A fixed first date can trigger work without a prior completion. An undated service can establish a usage baseline without supplying a calendar date. | At 920 h with a 100 h interval and no date, forecast 1,020 h and leave the elapsed date unknown. |
| Live readings | Enforce the configured source mode in the provider. A service reading and a current observation are separate facts. | Reject an attempted current update on a read-only meter. Keep its observation unchanged during historical entry. |
| Recovery after a lost response | Allocate stable IDs for repeatable resource creation. Keep specialized write receipts in the same transaction as their results. | Read back a lost creation, retry completion and verify one task, one completion and one schedule advance. |
| History and sharing | Apply the date rule inside the other filters. Resolve the authorized service set before calculating totals or selecting evidence. | The January fixture gives 2, 3 and 4 port records as filters change, and 5 vessel records overall. |
| Backup boundary | Keep provider data together. User preferences follow D61 and external documents remain at their original locations. | Restore the provider directory into a separate test server. Check uploaded bytes and references independently. |

## First working maintenance cycle

Use a synthetic vessel with two engines of one model. Use the [walkthrough and example contract](api-example.md) for the data and expected results. A developer should be able to reproduce the following without a browser.

1. Create a model and template, register two physical engines and verify independent inherited definitions and meters.
2. Record two services against one invoice while generation is off. Apply a new reading to each engine. Preview should propose only port work.
3. Enable generation. Race a meter evaluation with a manual run. Expect one pending port instance. Complete it and repeat the same request after simulating a lost response.
4. Fetch history and forecasts from a second client. Verify that the port threshold moved once, the starboard threshold stayed put and the invoice was stored once.
5. Restart the server, reconnect the second client and verify the same IDs, baselines and document links.

## Engineering defaults

These are design choices for implementation. They are separate from the owner’s recorded decisions.

- Use strict TypeScript for the provider and shared contracts. Keep scheduling and eligibility computations independent of transport, time source and SQLite. Supply the evaluation instant and server time zone explicitly. Use an isolated temporary database and a controllable clock for tests.
- Use the [logical schema](storage.md#logical-schema) and serialize mutations. Choose a SQLite driver compatible with the supported Signal K runtime and verify installation on the target Raspberry Pi architecture before depending on it. Keep the driver behind the repository interface.
- Use OpenAPI 3.0.3 with the existing plugin discovery route. Maintain one versioned contract, grouped by operation, that produces the served document, TypeScript client types and offline references. Generate REST and MCP Markdown from the same parameters, examples, responses and `x-mcp` metadata. Validate the bundled document with Swagger Parser. The [two-operation sample](api-example.md#sample-openapi-contract) is a design fixture, not the release contract.
- For plugin actions, validate the request against the same operation schema at the boundary. Keep authorization, revision checks and domain validation in the shared service. Follow [Signal K integration](signal-k-integration.md) for the difference between generic and specialized writes.
- Use the 30-day starting value proposed in D71 for configurable run history. Keep the unresolved warning and last successful evaluation outside that retention window.

## Boundary cases for implementation

| Situation | Design interpretation |
|---|---|
| Two pieces of historical evidence lack sufficient ordering information | Retain both. Use only a defensible baseline for each dimension. If a choice would change service credit and cannot be established, expose the ambiguity for resolution. Never sort by entry time to invent service chronology. |
| A historical reading could belong to either side of a meter replacement | Ask which counter was in use or leave the reading unknown. Do not apply today's offset silently. |
| An inherited usage recommendation has no meter binding yet | Create its linked definition and report the missing binding until a meter of its kind exists on the unit or a unit above it, which binds it at once (D84). Evaluate any independent calendar rule. Do not fabricate a zero observation. |
| A parent job and its child target retiring equipment | Apply the replacement plan atomically. Validate the resulting task tree before commit. Retiring a parent cannot silently close a job with active children. Show unresolved transfers before confirmation. |
| A returned task belongs to a retiring definition | Include it in outstanding tasks review. Do not let the retired definition reactivate it. Preserve the original service records and never transfer a retired unit’s baseline. |
| An advance task is still below both thresholds of a combined rule | Offer Return to forecast. A skip cannot consume a threshold that has not been reached under D13. |
| A stale reading is below the due threshold but inside the lead window | Keep D21 uncertainty visible. A stale reading alone cannot initiate advance work. Evaluate a usable calendar threshold separately. |
| An owner signs out while the active history selection changes | Invalidate the export selection and recheck authorization. Derive evidence from the final authorized task IDs and honor exclusions in every output. |

## Delivery and verification

| Order | Scope | Evidence to collect |
|---|---|---|
| 1 | [Domain](domain-model.md), [persistence](storage.md) and scheduler | Migration and rollback tests, offset history, duplicate prevention, child closure, concurrent evaluation, retries and restart recovery. |
| 2 | [Provider and public contracts](signal-k-integration.md) | Integrate with an isolated Signal K server. Verify create, revision conflict, read-only caller, subscription, reconnect, deletion, notifications and actual error shapes. Expand the sample to the complete operation inventory. |
| 3 | [Web application](webapp.md) and exports | Test each layout, server-local dates, anonymous and signed-in preferences, all export scopes, all 16 privacy combinations and disconnected internet access. |
| 4 | [Setup toolkit](setup-toolkit.md) | Exercise an initial transfer and a round trip with live edits, interrupted requests, shared evidence and a different destination installation. |
| 5 | [Embedded MCP](mcp.md) | Confirm the specified SDK and Skills extension against the selected package. Compare tool discovery and permissions with the contract. Repeat setup without a browser and verify history independently through REST. |

The release boundary remains D04 as amended. Inventory, trip restrictions, checklists and built-in document extraction stay deferred. The implementation must still demonstrate the 93 acceptance scenarios and the focused checks in each design document. The review did not establish runtime compatibility or test coverage.
