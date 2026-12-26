# Signal K integration

D44 establishes a hybrid API. Keep a single provider implementation for validation, scheduling, persistence and change reporting across all interfaces.

## Server capabilities verified for the design

Source baseline is SignalK/signalk-server commit `c8f0dddf76c64c1c6ace083a40a34db839817850`. This identifies the inspected implementation, not a minimum supported version.

| Server interface | Implication |
|---|---|
| [Resource provider types](https://github.com/SignalK/signalk-server/blob/c8f0dddf76c64c1c6ace083a40a34db839817850/packages/server-api/src/resourcesapi.ts) | Register custom types. Provide all four callbacks even for a read-only collection. List receives query parameters. Get receives an ID and optional property. Set receives an ID and payload. Delete receives an ID. None receives the HTTP request. |
| [Resource dispatch](https://github.com/SignalK/signalk-server/blob/c8f0dddf76c64c1c6ace083a40a34db839817850/src/api/resources/index.ts) | Generic routes live under `/signalk/v2/api/resources/{type}`. The server assigns IDs on custom resource POST and controls error responses. Successful built-in writes publish resource deltas. |
| [Plugin routing](https://github.com/SignalK/signalk-server/blob/c8f0dddf76c64c1c6ace083a40a34db839817850/src/interfaces/plugins.ts) | Use `registerWithRouter` for plugin-specific HTTP operations under `/plugins/{pluginId}`. Handlers have access to request context and can return operation-specific responses. |

## Field mapping

The contract, `SCHEMAS` in `src/api/schema.ts`, defines every input and projection, and the [REST reference](reference/rest.md) prints it. Resource identities use UUIDs. Client requests can supply an expected revision, never the resulting revision or recorder identity. A completion command targets the task in the path. Its observation reference resolves to a [service reading](reference/rest.md#servicereading) and the provider creates [completion details](reference/rest.md#completiondetails). History rows project the task ID and completed fields. Do not expose storage keys or internal write receipts through generic resource reads.

## Design constraints

- Generic resource callbacks cannot inspect request headers for version checks or retry keys. They cannot verify a client-supplied recorder name against the authenticated request. Preserve the distinction between server-observed identity and the performer chosen by the user.
- All committed changes must be observable by independent clients. For a mutation outside built-in resource dispatch, including scheduled generation, publish a v2 delta through `app.handleMessage` after commit. Use the path `resources.{type}.{id}` with the public resource value, or null for deletion. Avoid duplicate publication when the server already emits the change. Never stream uploaded file bytes.
- Signal K sends every new subscriber the last value of every path that changed since the server started. An answer to a request sent after the subscription, such as `{"requestId": …, "query": true}`, normally comes after all of these, so what came before it is not a new change. On a slow link the server can hold back part of a long series until after the answer. A client then takes old values for changes and reads once more, which does no harm.
- A disconnected client can miss deltas. On reconnect, refresh the authoritative resources. Treat a delta as a reason to refresh affected views. Repeated messages must not create records.
- A task entered from an invoice and a task created by a third-party client must follow the same rules. Verify that retrying a successful save after a lost response leaves one task linked to the correct documents.

## Browser session and API choice

[Freeboard-SK PR #1602](https://github.com/SignalK/freeboard-sk/pull/1602) is the reference for the ShipKeeper browser session. Freeboard's [resource service](https://github.com/SignalK/freeboard-sk/blob/f39a8536c895f373368f0c58ac9adfce0f414f76/src/app/modules/skresources/resources.service.ts) writes standard resources through the Resources API. Its [custom resource service](https://github.com/SignalK/freeboard-sk/blob/f39a8536c895f373368f0c58ac9adfce0f414f76/src/app/modules/skresources/custom-resources-service.ts) uses a plugin route to configure a collection. Both paths can share the browser's server session.

### Browser behavior

- Serve the bundled UI from the Signal K origin. Rely on the browser to send the server's HttpOnly session cookie on REST and WebSocket connections. Keep no separate token in ShipKeeper cookies, browser storage or URLs. The cross-server and token-link exceptions in Freeboard are outside the v1 UI.
- Proxy REST, plugin paths and WebSocket upgrades through the same development origin. Preserve server certificate validation.
- Use Signal K login status to determine the signed-in user. A change to the readable `skLoginInfo` cookie can signal a recheck. Never use that cookie as authorization or proof of authorship.
- After a confirmed change of identity, pause outstanding edits, reconnect the stream and refetch authorized data. Require confirmation before resubmitting a draft under another identity. A failed status request alone does not prove logout. Signing out of Signal K affects other apps sharing the session.
- Independent clients use the authentication methods supported by their Signal K server. No ShipKeeper credentials are issued.

### Authorization and attribution

The [server authentication middleware](https://github.com/SignalK/signalk-server/blob/c8f0dddf76c64c1c6ace083a40a34db839817850/src/tokensecurity.ts) establishes the request principal. The Resources API checks write access through `shouldAllowPut` on `vessels.self` and `resources` before invoking provider methods. A provider can rely on that gate for HTTP writes but cannot obtain the request principal from the callback arguments.

For plugin routes, the inspected server supports `router.access('readonly')` and `router.access('readwrite')`. Unscoped routes default to admin when security is enabled. Respect server access controls, including applicable resource write restrictions. Derive recorder identity only from the authenticated request when available. Without an authenticated identity, record attribution as unavailable. Never infer the recording user from the most recent browser session or the assigned party.

### Integration checks

1. Sign in via the Admin UI. Open ShipKeeper without entering a second credential. Verify an authorized write and a resource delta, including through the development proxy.
2. Repeat with read-only access. Verify denied mutations leave no partial changes or success events.
3. Switch users in the Admin UI while a draft is open. Verify the stream reconnects and the earlier draft is not silently submitted under the new account.
4. With security disabled, verify shared access without creating a fictitious named recorder. With two authenticated clients, verify each attributed write uses its own request principal.

## Reading meters (D19, D21, D88)

Connected meters are read once a day, as the first step of the nightly run at 00:05 (D69). `src/api/telemetry.ts` reads them one after another. A new reading then evaluates the schedules that use the meter, and the nightly run evaluates all of them.

For each meter:

1. Ask one provider, the default one chosen in the Signal K server, of the [History API](https://github.com/SignalK/signalk-server/blob/master/packages/server-api/src/history.ts), through `app.getHistoryApi`, for the last value since the newest sample already known, at most two years back. The search starts with the last day and goes back 30 days at a time. Providers answer in time buckets, date each by its edge and may average long ones. So a query over a long range only shows where the last value is, and the value itself comes from a query in buckets of one second.
2. Otherwise use the last value received from the subscription to the path, which ShipKeeper keeps in memory only. This applies without a provider, when it fails or has nothing new, when it is too slow (see below), and when it is more than 10 minutes behind the value received, because it is then not recording the path. A server with several history plugins needs the one that records the engines as its default.
3. Check the unit, then record the value with the time it was reported. If the number equals the current reading, only set `confirmedAt` on that reading. If it is lower, hold it for review (D20). Ignore a sample that is no newer than the newest one known, including one the owner discarded.

A slow history must not hold up the other meters. Each meter first gets 3 seconds. If its history has not answered by then, or failed, and there is no new value from the subscription either, it is tried again after all the others, for up to 30 seconds. All of them together get 5 minutes. A meter that was just added is read by itself with the longer limit, and a reading of all meters waits for it.

A meter is also read when it is added or given another path.

If a meter had nothing new when it was read, the next value received is recorded when it arrives. Without this, a server that is off at night and has no history provider would never record the hours run during the day. The next value is usually the number already known, so it adds no reading. For the same reason, the last values received are recorded when the plugin stops.

A retry of a failed nightly run (D73) reads them first too.

If the server was off at 00:05, or stopped before the readings were finished, the startup evaluation uses the stored readings. The meters are read two minutes later, so that history plugins have started, and new readings evaluate their schedules. Several missed nights are made up for once. Readings already made that day are not repeated, unless a connected meter has no reading at all. All of them are then read, as after a missed night. This happens after a copy of the records moves to a server that has the history. They are also read then if someone asked for a reading in those two minutes and a history failed, was too slow or had not started.

Run Now and turning generation on read the meters in the same way before they evaluate the schedules (D70). They wait up to 20 seconds and leave the rest of the reading to finish by itself. `readMeters` only reads them, and works while generation is off. While it is on, each new reading evaluates its schedules as usual. The webapp calls it before the preview whose numbers it shows when it asks whether to turn generation on, or to run it while it is off. Only one reading of all meters is ever under way. These three share it with each other and with a nightly run. A nightly run that falls due while they read the meters waits and then reads them again.

### The current value (D88)

A form that asks for a reading calls `getCurrentReading`. For a meter with a path it asks the same two sources in the same way, with these differences:

- It waits at most 3 seconds for the history, and does not wait for a nightly reading that is under way. A failure goes to the debug log only.
- It starts looking a day before the newest sample known. If the history or the path has nothing newer, the latest stored reading is still the current value, whatever its age.
- It stores nothing. It keeps the sample in memory under a new observation ID. `completeTask`, `recordService` and `correctService` accept that ID as `observationId`, and store the sample with the service. The IDs are forgotten when the plugin stops.

## Write boundary (D44)

The [signalk-wiring](https://github.com/BoatHacks/signalk-wiring) implementation (version 0.9.5) provides a precedent for exposing both interfaces over one store. ShipKeeper recommends that plugin in the App Store and names it to agents as one place where a circuit can be traced, but never calls it (D111) and never assumes that it is there (D119).

| Evidence in signalk-wiring | Application to ShipKeeper |
|---|---|
| `index.js` registers several custom types. `src/resources.js` allows ordinary writes while restricting derived circuit fields. | Register named resource collections. Restrict which fields and transitions a generic write can change. |
| `public/app.js` uses same-origin fetch for resource PUT and DELETE, attachments and zone merges. | Use the same browser session for ordinary resource edits and specialized plugin operations. |
| `src/store.js` records ordinary changes without a recorder column. The switch handler in `src/liveRoutes.js` reads the request principal for that action. | Capture the recorder for service entries through a dedicated operation, without requiring recorder attribution on every catalog edit. |
| `src/openapi.js` assembles both surfaces. The plugin exposes the result through `getOpenApi()`. | Publish a unified document at `/skServer/openapi/plugins/signalk-shipkeeper` with server URL `/` and full paths. Test route coverage in both directions. Map every supported ShipKeeper operation to MCP, including administrative operations. |

### Operation split

- Use Signal K v2 resources for listing and reading records and for straightforward writes such as editing a party, renaming a location or updating a pending task’s description or assignee. Generic writes do not get a verified recorder. Use an expected revision in the payload for edits. Follow the [write recovery rules](#write-recovery) for uncertain outcomes.
- Use ShipKeeper plugin routes for completion, historical entry, correction, reopening, cancellation, manual meter readings, replacements, schedule impact reviews, conflict resolution, file transfers and generation controls. Capture the server-provided principal on service entries when available. Record the performing party independently.
- Enforce the boundary inside the provider. Generic writes cannot insert a completed task, mutate completion data, spoof recorder identity, reset a meter or bypass a guarded transition by deleting and recreating a record. No second implementation of the business rules.
- Enforce D19 in the provider for REST and MCP. Expose each meter’s source mode. A read-only Signal K meter rejects manual observations and completion requests that attempt to update the meter, with no partial completion. Accept a completion referencing the observed value and allow historical service readings without mutating the live feed. Handle offset adjustments through a dedicated operation. Verify no operation writes to the underlying Signal K path.
- Test both paths with a third-party client. A generic attempt to complete a task must leave the task and baseline untouched. A permitted completion through the plugin route must update that same resource, advance its baseline exactly once and publish the change to a second client.

### Write recovery

For retryable creation of ordinary resources, allocate and persist a UUID before the first PUT to the resource ID. Use expected revision zero for create-only and a matching positive revision for updates. After a lost response, read that ID and compare the normalized record with the intended write. Accept an equivalent result, retry a confirmed missing creation with the same ID or surface a conflict. Generic POST allocates a server ID. Avoid replaying it blindly after an uncertain result.

For specialized writes carry a client-generated request ID and the expected revisions of affected records. Authorize each attempt. Resolve the request ID before checking revisions on a retry. Return the original committed identities for an identical retry. Reject a changed request under the same ID. Persist the receipt in the mutation transaction. Publish changes only for the original commit. Compare-and-write checks include the target and any dependencies used in an impact review. Recover a stale plan by refreshing it.

Use plugin actions for removals requiring revision checks. A generic delete callback cannot accept an expected revision. On specialized routes distinguish invalid input (400), denied access (403), missing records (404) and conflicts (409). Use a stable error code and field details where available. Generic resource routes retain the server’s response format. Re-read the resource after an ambiguous failure.

### Manual reconciliation (D70)

Expose separate plugin operations for read-only Preview and mutating Run Now. Apply the corresponding read and write permissions to REST and MCP. Run Now does not depend on the generation switch, nor does the evaluation of a meter that answers it late (D124). Distinguish projected and committed results in the shared response contract. A preview emits no resource changes and reads no meters. Run Now, `readMeters` and turning generation on answer after at most 20 seconds of reading meters, plus the time to evaluate the schedules. `metersPending` in the answer says that some meters are missing: their history was too slow or failed and Signal K had nothing new, or they have never had a reading. In the first two minutes after a startup, a missing history provider counts too. If the plugin stops first, they answer 503 with the code `stopped`, and generation stays off if it was.

Announce a change of generation settings or a finished run with a v2 delta at `resources.shipkeeperGeneration.status`. It carries only the time. Clients read the status again through getGenerationStatus.

The server also accepts POST on each collection and assigns the ID. Leave it out of the published contract on purpose, because a client cannot retry it safely after a lost response.

### Routing rules for implementers

Use the plugin ID `signalk-shipkeeper`. Serve custom collections under `/signalk/v2/api/resources/{type}` and specialized operations under `/plugins/signalk-shipkeeper`. Use the same resource IDs on both surfaces. Each mutation has one public write path.

| Record | Generic resource operations | Specialized API operations |
|---|---|---|
| Systems, locations and parties | List, read, create and edit descriptive fields | Reassign references before removal |
| Models and equipment | List, read, register and edit ordinary attributes | Change model association, review template impacts, replace or retire equipment |
| Schedules and meters | List, read, create and edit standalone configuration | Record observations, resolve resets, manage generation and resolve scheduling conflicts |
| Tasks | List, read, create one-off pending work and edit ordinary pending fields | Create recurring occurrences, return to forecast, cancel, complete, backfill, correct, reopen and follow up |
| Documents | List and read metadata, create external references, edit descriptions, say who one is from (D98) | Upload or retrieve bytes and manage evidence links |
| Derived views | Read single resources by ID for refresh | Forecasts, generation summaries and CSV and PDF history exports (D74) |

Standard resource creation must still enforce all invariants. For example, registering an installed component creates its inherited definitions in the same transaction. Signal K emits the primary resource change. Publish the additional committed changes separately. An API error or rollback must publish no success events.

Describe standalone reports as `text/csv` and `application/pdf` and the optional D75 archive as `application/zip` in OpenAPI. Expose the format, archive option and D76 document selection through the export tool mapping. An omitted selection includes all eligible documents. An explicit list includes only the specified eligible IDs, and an empty list includes none. Enforce the same selection for archive files, index entries and report references. Apply the same document permissions as individual retrieval. Resolve files through authorized document IDs and generate unique, safe relative archive paths. Never open an external locator as a local file. Keep ordinary JSON history queries available.

Apply D79 through a shared History query for REST, MCP and filtered exports. Use optional inclusive service dates `from` and `through` and a boolean `includeUndated` defaulting to false. Ignore this flag when both bounds are absent. Reject reversed bounds. Group the date alternatives together before intersecting them with the other filters, including component scope.

Use an explicit D78 export scope in OpenAPI and MCP. Accept one of `all`, `filtered` with the History filter criteria, or `selected` with a nonempty list of completed task IDs. Ignore pagination when resolving filters. Reject conflicting scopes or invalid selections. Resolve distinct authorized tasks before applying the D76 document selection and D77 field exclusions.

Expose D77 exclusions through OpenAPI and the MCP export tool as an optional set of field groups (`costs`, `notes`, `assignees`, `performers`). Reject unknown groups. Apply exclusions in the provider before rendering any report or archive index. Never modify the underlying service records or attachment contents.

### Contract publication

Expose the versioned contract through `getOpenApi()`. Use explicit root-relative server URL `/` to cover both path prefixes. Compare registered plugin routes and supported resource methods with the contract in both directions during CI. Fail for duplicate operation IDs, broken references, undocumented supported operations, unsupported advertised operations, missing MCP mapping decisions or stale generated references. The [v1 MCP adapter](mcp.md) and generated reference must agree on the operations available to the same caller.

## Embedded MCP endpoint (D46)

Mount [MCP](mcp.md) at `/plugins/signalk-shipkeeper/mcp` alongside the specialized routes. Dispatch to the same authorized operations without making privileged loopback requests. Document the transport separately from the REST operation inventory. The MCP endpoint itself is not a business operation and must not become a recursive tool.

## User application data (D61)

Use Signal K’s existing `GET` and `POST` operations at `/signalk/v1/applicationData/user/signalk-shipkeeper/<version>` for signed-in Work preferences. The version identifies the settings format. The server derives the account from the session. Keep these settings in ShipKeeper’s own namespace, separate from Freeboard and global application data. Use the existing server permissions and handle rejected writes explicitly.

This is a Signal K webapp facility. No additional ShipKeeper resource, plugin route or identity mapping is needed. Only view preferences belong here. Keep tasks, assignments and service attribution in the provider.

## Chart plotters (D126)

ShipKeeper is an extension in terms of the [Plotter Extensions API](https://github.com/SignalK/freeboard-sk/blob/master/docs/api/plotter-extensions-api.md), of which Freeboard-SK is the reference host. `src/api/plotter.ts` registers a read-only provider for the resource type `plotterExtensions`, whose only record says what a plotter can show. Without a plotter nobody reads it. The provider answers with nothing while the plugin is stopped. The keyword `signalk-category-plotter-extensions` lists the package among such extensions in the App Store.

| Contribution | Page in `web/` | Purpose |
|---|---|---|
| Button `open`, Material icon `build` | | Opens and closes the panel |
| Panel `panel`, kept alive | `panel.html` | [The panel](webapp.md#beside-the-chart-d126) |
| Panel `app` | `panel-window.html` | Only for windows. Shows the full app in a frame, at the address in the window's parameters |
| Background runtime `count` | `panel-count.html` | Puts the number of critical tasks on the button |

- **Required of a plotter** are only panels and buttons. All else is used if it is there: decorations of the button and a background runtime for the number, the state of the panel, the theme and the night mode, windows, and messages between the pages.
- **The pages are served with the webapp,** where anyone can load them. They hold no data. What they show comes from ShipKeeper's own routes with the session of the browser, as in the webapp, and never through the plotter.
- **The window is hidden and not closed** by its own button (`userClose`), so that entries in it are not lost. The page unloads the app in it meanwhile, unless there are any.
- **The number is asked for once a minute** while the plotter's tab is visible, and at once when the panel hears that a task changed. It has no stream of its own, because the server takes 30 from one address. The panel gives up its own while it is hidden.
- **Three topics on the plotter's bus** connect the pages, each only within ShipKeeper: `signalk-shipkeeper.changed` for the number, `signalk-shipkeeper.show` with an address for a window that is open already, and `signalk-shipkeeper.ready` from a window that has loaded, which is then told the address once more. Any other extension could send them. An address is therefore only followed within the app, and does nothing but show a page.

The client side is `signalk-plotterext-bus`, bundled at build time.

## Generation notification (D72)

Publish a self-vessel delta through `app.handleMessage` with source `signalk-shipkeeper` and the stable path `notifications.shipkeeper.taskGeneration`. Use state `warn`, method `["visual"]` and a short message directing the owner to ShipKeeper run history. Keep detailed errors in ShipKeeper. Repeated failures update the same condition. Preserve unresolved status across restarts and restore the warning if still active.

On recovery publish `state: "normal"` and `method: []` with the same source, context and path. Verify the transition with a subscribed client, including when server notification management is disabled. Acknowledging or silencing a notification does not change the scheduler’s failure state.
