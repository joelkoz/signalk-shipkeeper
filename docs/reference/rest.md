# ShipKeeper REST reference

Generated from the API contract by `npm run docs:api`. Do not edit.

Equipment, maintenance schedules, tasks and service history for this vessel. Ordinary records use the Signal K resources API. Everything else is a plugin route. The resources API also accepts POST, which assigns the ID itself. It is left out on purpose, because a lost response cannot be retried safely. Values are in storage units: running time in seconds, distance in metres, volume in m3. Dates are in the server time zone.

Errors are JSON with a stable `code`, a `message` for people, and `fields` for problems with single inputs. Signal K answers a refused resource write itself, without the reason. Call validateRecord to get it.

## Operations

### listSystems

`GET /signalk/v2/api/resources/shipkeeperSystems`

List systems, keyed by ID.

Access: read. MCP tool: `list_systems`.

Returns `application/json`: object

### getSystem

`GET /signalk/v2/api/resources/shipkeeperSystems/{id}`

Read one system.

Access: read. MCP tool: `get_system`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Returns `application/json`: [System](#system)

### putSystem

`PUT /signalk/v2/api/resources/shipkeeperSystems/{id}`

Create or edit one system. Name and parent. To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.

Access: write. MCP tool: `put_system`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) |  | Stable ID. |
| `revision` | integer |  | Omit or send 0 to create. |
| `name` | string |  |  |
| `parentSystemId` | string (uuid) or null |  | Parent system. |

### listLocations

`GET /signalk/v2/api/resources/shipkeeperLocations`

List locations, keyed by ID.

Access: read. MCP tool: `list_locations`.

Returns `application/json`: object

### getLocation

`GET /signalk/v2/api/resources/shipkeeperLocations/{id}`

Read one location.

Access: read. MCP tool: `get_location`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Returns `application/json`: [Location](#location)

### putLocation

`PUT /signalk/v2/api/resources/shipkeeperLocations/{id}`

Create or edit one location. Name and parent. To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.

Access: write. MCP tool: `put_location`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) |  | Stable ID. |
| `revision` | integer |  | Omit or send 0 to create. |
| `name` | string |  |  |
| `parentLocationId` | string (uuid) or null |  | Parent location. |

### listParties

`GET /signalk/v2/api/resources/shipkeeperParties`

List parties, keyed by ID.

Access: read. MCP tool: `list_parties`.

Returns `application/json`: object

### getParty

`GET /signalk/v2/api/resources/shipkeeperParties/{id}`

Read one party.

Access: read. MCP tool: `get_party`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Returns `application/json`: [Party](#party)

### putParty

`PUT /signalk/v2/api/resources/shipkeeperParties/{id}`

Create or edit one party. People and organizations. To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.

Access: write. MCP tool: `put_party`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) |  | Stable ID. |
| `revision` | integer |  | Omit or send 0 to create. |
| `kind` | `person`, `organization` |  |  |
| `displayName` | string |  |  |

### listModels

`GET /signalk/v2/api/resources/shipkeeperModels`

List models, keyed by ID.

Access: read. MCP tool: `list_models`.

Returns `application/json`: object

### getModel

`GET /signalk/v2/api/resources/shipkeeperModels/{id}`

Read one model.

Access: read. MCP tool: `get_model`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Returns `application/json`: [ComponentModel](#componentmodel)

### putModel

`PUT /signalk/v2/api/resources/shipkeeperModels/{id}`

Create or edit one model. Manufacturer, model number and variant. To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.

Access: write. MCP tool: `put_model`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) |  | Stable ID. |
| `revision` | integer |  | Omit or send 0 to create. |
| `manufacturer` | string |  |  |
| `modelNumber` | string |  |  |
| `variant` | string or null |  | Your label for a variant. Each variant is its own model. |
| `manualIds` | list of string (uuid) |  | Derived. Linked manuals. |
| `templateIds` | list of string (uuid) |  | Derived. Its recommendations. |

### listComponents

`GET /signalk/v2/api/resources/shipkeeperComponents`

List components, keyed by ID.

Access: read. MCP tool: `list_components`.

Returns `application/json`: object

### getComponent

`GET /signalk/v2/api/resources/shipkeeperComponents/{id}`

Read one component.

Access: read. MCP tool: `get_component`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Returns `application/json`: [ComponentInstance](#componentinstance)

### putComponent

`PUT /signalk/v2/api/resources/shipkeeperComponents/{id}`

Create or edit one component. Registering needs a name, a location and at least one system. To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.

Access: write. MCP tool: `put_component`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) |  | Stable ID. |
| `revision` | integer |  | Omit or send 0 to create. |
| `displayName` | string |  |  |
| `modelId` | string (uuid) or null |  | Can be set while empty. Use the model change operation after that. |
| `parentComponentId` | string (uuid) or null |  | The unit this is physically part of. |
| `locationId` | string (uuid) or null |  | Required while installed. |
| `systemIds` | list of string (uuid) |  | Direct memberships. At least one while installed. |
| `serialNumber` | string or null |  |  |
| `installedOn` | string (date) or null |  |  |
| `removedOn` | string (date) or null |  | Set by retirement. Can be corrected on a retired unit. |
| `status` | `installed`, `retired` |  | Managed by retirement. |
| `replacesId` | string (uuid) or null |  | Managed. The unit this one replaced. |
| `manufacturer` | string or null |  | Derived from the model. |
| `modelNumber` | string or null |  | Derived from the model. |
| `variant` | string or null |  | Derived from the model. |

### listRecommendations

`GET /signalk/v2/api/resources/shipkeeperTemplates`

List recommendations, keyed by ID.

Access: read. MCP tool: `list_recommendations`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `modelId` | string (uuid) |  |  |

Returns `application/json`: object

### getRecommendation

`GET /signalk/v2/api/resources/shipkeeperTemplates/{id}`

Read one recommendation.

Access: read. MCP tool: `get_recommendation`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Returns `application/json`: [ScheduleTemplate](#scheduletemplate)

### putRecommendation

`PUT /signalk/v2/api/resources/shipkeeperTemplates/{id}`

Create or edit one recommendation. New terms that affect outstanding tasks need changeRecommendation. To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.

Access: write. MCP tool: `put_recommendation`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) |  | Stable ID. |
| `revision` | integer |  | Omit or send 0 to create. |
| `modelId` | string (uuid) |  |  |
| `procedure` | [Procedure](#procedure) |  |  |
| `sourceDocumentIds` | list of string (uuid) |  | Derived. |

### listDocuments

`GET /signalk/v2/api/resources/shipkeeperDocuments`

List documents, keyed by ID.

Access: read. MCP tool: `list_documents`.

Returns `application/json`: object

### getDocument

`GET /signalk/v2/api/resources/shipkeeperDocuments/{id}`

Read one document.

Access: read. MCP tool: `get_document`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Returns `application/json`: [Document](#document)

### putDocument

`PUT /signalk/v2/api/resources/shipkeeperDocuments/{id}`

Create or edit one document. Creates external references and edits descriptions. To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.

Access: write. MCP tool: `put_document`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) |  | Stable ID. |
| `revision` | integer |  | Omit or send 0 to create. |
| `title` | string |  |  |
| `type` | string |  | For example manual, invoice or report. |
| `documentRevision` | string or null |  | Edition printed on the document. |
| `sourceKind` | `upload`, `external` |  |  |
| `locator` | string or null |  | Where an external document is. ShipKeeper never opens it. |
| `originalFilename` | string or null |  |  |
| `mediaType` | string or null |  |  |
| `byteLength` | integer or null |  |  |
| `contentDigest` | string or null |  | SHA-256 of an upload. |
| `available` | boolean or null |  | Derived. False when the stored file is missing. Null for external documents. |

### listMeters

`GET /signalk/v2/api/resources/shipkeeperMeters`

List meters, keyed by ID.

Access: read. MCP tool: `list_meters`.

Returns `application/json`: object

### getMeter

`GET /signalk/v2/api/resources/shipkeeperMeters/{id}`

Read one meter.

Access: read. MCP tool: `get_meter`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Returns `application/json`: [Meter](#meter)

### putMeter

`PUT /signalk/v2/api/resources/shipkeeperMeters/{id}`

Create or edit one meter. Configuration only. Readings and offsets have their own operations. To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.

Access: write. MCP tool: `put_meter`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) |  | Stable ID. |
| `revision` | integer |  | Omit or send 0 to create. |
| `displayName` | string |  |  |
| `componentId` | string (uuid) |  | The equipment it measures. A component has at most one meter of each quantity, and its schedules and those of its parts use it. |
| `quantity` | [QuantityInput](#quantityinput) |  |  |
| `sourceMode` | `manual`, `signalk`, `signalkWithFallback` |  | signalk is read only. |
| `path` | string or null |  | Signal K path on this vessel, for connected modes. |
| `maxAgeSeconds` | integer or null |  | Readings older than this are stale. Null means no limit. |
| `currentObservationId` | string (uuid) or null |  | Derived. |
| `currentOffset` | number |  | Derived. Change it with the offset operations. |
| `physicalReading` | number or null |  | Derived. |
| `cumulativeReading` | number or null |  | Derived. Physical reading plus offset. |
| `observedAt` | string (date-time) or null |  | Derived. |
| `source` | `manual`, `signalk` or null |  | Derived. |
| `freshness` | `missing`, `stale`, `current` |  | Derived. |
| `reviewPending` | boolean |  | Derived. A lower reading is waiting for review. |

### listSchedules

`GET /signalk/v2/api/resources/shipkeeperDefinitions`

List schedules, keyed by ID.

Access: read. MCP tool: `list_schedules`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentId` | string (uuid) |  |  |
| `status` | `active`, `suspended`, `retired` |  |  |

Returns `application/json`: object

### getSchedule

`GET /signalk/v2/api/resources/shipkeeperDefinitions/{id}`

Read one schedule.

Access: read. MCP tool: `get_schedule`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Returns `application/json`: [TaskDefinition](#taskdefinition)

### putSchedule

`PUT /signalk/v2/api/resources/shipkeeperDefinitions/{id}`

Create or edit one schedule. Your own schedules, plus the meter, lead times and defaults of any schedule. To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.

Access: write. MCP tool: `put_schedule`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) |  | Stable ID. |
| `revision` | integer |  | Omit or send 0 to create. |
| `target` | [TaskTarget](#tasktarget) |  |  |
| `templateId` | string (uuid) or null |  | Managed. Set when the schedule comes from a model. |
| `ownProcedure` | [Procedure](#procedure) or null |  |  |
| `procedure` | [Procedure](#procedure) |  |  |
| `meterId` | string (uuid) or null |  | The meter for a usage interval. |
| `calendarLeadDays` | integer |  | Create the task this many days early. |
| `usageLead` | number |  | Create the task this much usage early. |
| `category` | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative` or null |  | Kind of task. Null is unclassified. |
| `severity` | `cosmetic`, `minor`, `major`, `critical` or null |  | Consequence of leaving it unresolved. Null is unassessed. |
| `priority` | `low`, `normal`, `high`, `urgent` |  | How urgently to act. |
| `status` | `active`, `suspended`, `retired` |  | Managed. |
| `schedule` | [ScheduleState](#schedulestate) |  |  |

### listTasks

`GET /signalk/v2/api/resources/shipkeeperTasks`

List tasks, keyed by ID.

Access: read. MCP tool: `list_tasks`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `state` | `pending`, `returned`, `completed`, `canceled` |  |  |
| `definitionId` | string (uuid) |  |  |
| `parentTaskId` | string (uuid) |  |  |

Returns `application/json`: object

### getTask

`GET /signalk/v2/api/resources/shipkeeperTasks/{id}`

Read one task.

Access: read. MCP tool: `get_task`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Returns `application/json`: [TaskInstance](#taskinstance)

### putTask

`PUT /signalk/v2/api/resources/shipkeeperTasks/{id}`

Create or edit one task. Creates one-off tasks and edits ordinary fields. It cannot complete or cancel. To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.

Access: write. MCP tool: `put_task`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) |  | Stable ID. |
| `revision` | integer |  | Omit or send 0 to create. |
| `title` | string |  |  |
| `description` | string or null |  |  |
| `target` | [TaskTarget](#tasktarget) |  |  |
| `definitionId` | string (uuid) or null |  | Managed. The schedule this task belongs to. |
| `occurrenceId` | string (uuid) or null |  | Managed. |
| `parentTaskId` | string (uuid) or null |  | The job this is a step of. |
| `followUpOfTaskId` | string (uuid) or null |  | Managed. The earlier attempt. |
| `state` | `pending`, `returned`, `completed`, `canceled` |  | Managed. Use the task operations. |
| `category` | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative` or null |  | Kind of task. Null is unclassified. |
| `severity` | `cosmetic`, `minor`, `major`, `critical` or null |  | Consequence of leaving it unresolved. Null is unassessed. |
| `priority` | `low`, `normal`, `high`, `urgent` |  | How urgently to act. |
| `assigneeId` | string (uuid) or null |  | Who is responsible. |
| `notes` | string or null |  |  |
| `due` | [TaskDeadline](#taskdeadline) or null |  |  |
| `backfilled` | boolean |  | Managed. Entered directly as a past service. |
| `completion` | [CompletionDetails](#completiondetails) or null |  |  |
| `cancellation` | [CancellationDetails](#cancellationdetails) or null |  |  |
| `documentIds` | list of string (uuid) |  | Derived. Every linked document. |
| `evidenceIds` | list of string (uuid) |  | Derived. Those linked as evidence of the completion. Undoing it removes these links and keeps the others. |
| `childCount` | integer |  | Derived. |
| `completedChildCount` | integer |  | Derived. |
| `canceledChildCount` | integer |  | Derived. |

### getStatus

`GET /plugins/signalk-shipkeeper/status`

Check that ShipKeeper is running, and which version.

Access: read. MCP tool: `get_status`.

Returns `application/json`: { running: boolean; version: string }

### getDashboard

`GET /plugins/signalk-shipkeeper/dashboard`

Summarize what is overdue, due, critical and coming up, with recent services and meter status.

Access: read. MCP tool: `get_dashboard`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `limit` | integer |  | Rows in each section. |

Returns `application/json`: [Dashboard](#dashboard)

### exploreEquipment

`GET /plugins/signalk-shipkeeper/equipment`

Find equipment by system, location, assembly and text. Filters combine, and each unit appears once.

Access: read. MCP tool: `explore_equipment`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `systemId` | string (uuid) |  | Includes systems beneath it. |
| `locationId` | string (uuid) |  | Includes locations beneath it. |
| `assemblyId` | string (uuid) |  | A unit and all of its parts. |
| `search` | string |  | Part of a name, manufacturer, model number, variant or serial number. |
| `status` | `installed`, `retired`, `all` |  | Defaults to installed. |
| `page` | integer |  | From 1. |
| `pageSize` | integer |  |  |

Returns `application/json`: [ComponentPage](#componentpage)

### getMaintenanceSummaries

`GET /plugins/signalk-shipkeeper/equipment/summaries`

Count overdue, due, critical and uncertain tasks on each unit.

Access: read. MCP tool: `get_maintenance_summaries`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentIds` | list of string (uuid) |  | Every unit when left out. |

Returns `application/json`: list of [MaintenanceSummary](#maintenancesummary)

### reviewModelChange

`POST /plugins/signalk-shipkeeper/components/{componentId}/model/review`

Show which schedules a model change would retire, and which the new model supplies.

Access: read. MCP tool: `review_model_change`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `modelId` | string (uuid) or null | Yes |  |

Returns `application/json`: [ModelChangeReview](#modelchangereview)

### changeComponentModel

`POST /plugins/signalk-shipkeeper/components/{componentId}/model`

Change or clear a unit's model. Its old schedules retire with their history. Match an old schedule to a recommendation of the new model to carry its last service over as the starting point. Outstanding tasks on retiring schedules are canceled, and each must be listed.

Access: write. MCP tool: `change_component_model`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `modelId` | string (uuid) or null | Yes |  |
| `matches` | list of { definitionId: string (uuid); templateId: string (uuid) } |  |  |
| `tasks` | list of { taskId: string (uuid); revision: integer; action: `cancel` } |  | Every outstanding task shown in the review. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### reviewRetirement

`GET /plugins/signalk-shipkeeper/components/{componentId}/retirement`

List the parts, outstanding tasks and schedules to decide on before retiring or replacing a unit.

Access: read. MCP tool: `review_retirement`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentId` | string (uuid) | Yes |  |

Returns `application/json`: [RetirementReview](#retirementreview)

### previewRetirement

`POST /plugins/signalk-shipkeeper/components/{componentId}/retirement/preview`

Show the resulting assemblies without saving anything.

Access: read. MCP tool: `preview_retirement`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `expectedRevision` | integer | Yes | The revision you read. |
| `removedOn` | string (date) or null |  | Removal date, if known. |
| `children` | list of { componentId: string (uuid); revision: integer; action: `transfer`, `retire`, `detach` } |  | One entry for each part attached to a unit being retired. A part that moves keeps its own parts. |
| `tasks` | list of { taskId: string (uuid); revision: integer; action: `cancel`, `transfer` } |  | One entry for each outstanding task on the units being retired. |
| `replacement` | [ReplacementUnit](#replacementunit) |  |  |

Returns `application/json`: [RetirementResult](#retirementresult)

### retireComponent

`POST /plugins/signalk-shipkeeper/components/{componentId}/retire`

Retire a unit, optionally registering its replacement in the same step. The retired unit keeps its ID and history. A replacement gets a new ID and fresh schedules. Transferred tasks become one-off tasks on the replacement and earn no service credit on the old unit.

Access: write. MCP tool: `retire_component`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `removedOn` | string (date) or null |  | Removal date, if known. |
| `children` | list of { componentId: string (uuid); revision: integer; action: `transfer`, `retire`, `detach` } |  | One entry for each part attached to a unit being retired. A part that moves keeps its own parts. |
| `tasks` | list of { taskId: string (uuid); revision: integer; action: `cancel`, `transfer` } |  | One entry for each outstanding task on the units being retired. |
| `replacement` | [ReplacementUnit](#replacementunit) |  |  |

Returns `application/json`: [RetirementResult](#retirementresult)

### removeRecord

`POST /plugins/signalk-shipkeeper/records/{type}/{id}/remove`

Delete a record that nothing refers to. Retire equipment that was really aboard.

Access: write. MCP tool: `remove_record`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `type` | `systems`, `locations`, `parties`, `models`, `components`, `documents`, `meters`, `schedules` | Yes |  |
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |

Returns `application/json`: { removed: boolean }

### reviewRecommendationChange

`POST /plugins/signalk-shipkeeper/templates/{templateId}/review`

Show how new terms for a recommendation would affect every schedule that uses it.

Access: read. MCP tool: `review_recommendation_change`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `templateId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `procedure` | [Procedure](#procedure) | Yes |  |

Returns `application/json`: list of [ProcedureImpact](#procedureimpact)

### changeRecommendation

`POST /plugins/signalk-shipkeeper/templates/{templateId}/procedure`

Save new terms for a recommendation, deciding for each outstanding task whether they apply to it.

Access: write. MCP tool: `change_recommendation`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `templateId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `procedure` | [Procedure](#procedure) | Yes |  |
| `tasks` | list of { taskId: string (uuid); revision: integer; action: `apply`, `keep` } |  | Every outstanding task shown in the review. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### reviewRecommendationRemoval

`GET /plugins/signalk-shipkeeper/templates/{templateId}/removal`

List the schedules and outstanding tasks that removing a recommendation would affect.

Access: read. MCP tool: `review_recommendation_removal`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `templateId` | string (uuid) | Yes |  |

Returns `application/json`: [TemplateRemovalReview](#templateremovalreview)

### removeRecommendation

`POST /plugins/signalk-shipkeeper/templates/{templateId}/remove`

Remove a recommendation and retire its schedules, keeping their history.

Access: write. MCP tool: `remove_recommendation`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `templateId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `tasks` | list of { taskId: string (uuid); revision: integer; action: `cancel` } |  | Every outstanding task shown in the review. |

Returns `application/json`: { removed: boolean }

### reviewScheduleChange

`POST /plugins/signalk-shipkeeper/schedules/{definitionId}/review`

Show how new terms for your own schedule would affect it.

Access: read. MCP tool: `review_schedule_change`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `definitionId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `procedure` | [Procedure](#procedure) | Yes |  |

Returns `application/json`: list of [ProcedureImpact](#procedureimpact)

### changeSchedule

`POST /plugins/signalk-shipkeeper/schedules/{definitionId}/procedure`

Save new terms for your own schedule, deciding whether they apply to its outstanding task.

Access: write. MCP tool: `change_schedule`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `definitionId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `procedure` | [Procedure](#procedure) | Yes |  |
| `tasks` | list of { taskId: string (uuid); revision: integer; action: `apply`, `keep` } |  | The outstanding task, if there is one. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### setScheduleBaseline

`POST /plugins/signalk-shipkeeper/schedules/{definitionId}/baseline`

Choose where a schedule starts when there is no service history: due now, a date or reading, or undecided. Only record what the owner states. This never creates a service record. A later service replaces it.

Access: write. MCP tool: `set_schedule_baseline`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `definitionId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `choice` | `unresolved`, `dueNow`, `baseline` | Yes |  |
| `date` | string (date) or null |  | Starting date for an elapsed interval. |
| `dateQuality` | `actual`, `estimated` |  | Defaults to actual. |
| `cumulativeReading` | number or null |  | Starting cumulative usage in the meter unit. |
| `usageQuality` | `actual`, `estimated` |  | Defaults to actual. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### suspendSchedule

`POST /plugins/signalk-shipkeeper/schedules/{definitionId}/suspend`

Pause a schedule that has no outstanding task.

Access: write. MCP tool: `suspend_schedule`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `definitionId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### resumeSchedule

`POST /plugins/signalk-shipkeeper/schedules/{definitionId}/resume`

Resume a paused schedule. A task still due comes back unless service has been recorded since.

Access: write. MCP tool: `resume_schedule`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `definitionId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### createNextOccurrence

`POST /plugins/signalk-shipkeeper/schedules/{definitionId}/next`

Create the next scheduled task now, or return the one that already exists.

Access: write. MCP tool: `create_next_occurrence`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `definitionId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `assigneeId` | string (uuid) or null |  |  |
| `notes` | string or null |  |  |
| `parentTaskId` | string (uuid) or null |  | Add it as a step of this job. |

Returns `application/json`: { created: boolean; task: [ResourceVersion](#resourceversion) }

### resolveScheduleConflict

`POST /plugins/signalk-shipkeeper/schedules/{definitionId}/resolve`

Settle an outstanding task that newer service evidence contradicts. reschedule keeps the task with new due points. cancelObsolete cancels it and needs a reason. completeExisting records the evidence as the completion of the task, and applies only to new evidence.

Access: write. MCP tool: `resolve_schedule_conflict`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `definitionId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `taskRevision` | integer | Yes | Revision of the outstanding task. |
| `resolution` | `reschedule`, `cancelObsolete`, `completeExisting` | Yes |  |
| `reason` | string |  |  |

Returns `application/json`: { task: [ResourceVersion](#resourceversion); serviceTaskId: string (uuid) or null }

### getForecast

`GET /plugins/signalk-shipkeeper/schedules/{definitionId}/forecast`

Say when one schedule is next due, and what is missing if that is unclear.

Access: read. MCP tool: `get_forecast`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `definitionId` | string (uuid) | Yes |  |

Returns `application/json`: [Forecast](#forecast)

### listUpcoming

`GET /plugins/signalk-shipkeeper/upcoming`

List the next occurrence of every active schedule, except tasks already due.

Access: read. MCP tool: `list_upcoming`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentId` | string (uuid) |  |  |
| `includeSubcomponents` | boolean |  |  |
| `status` | `overdue`, `due`, `uncertain`, `upcoming`, `undated` |  |  |

Returns `application/json`: list of [UpcomingItem](#upcomingitem)

### recordReading

`POST /plugins/signalk-shipkeeper/meters/{meterId}/readings`

Enter a current reading by hand. A lower reading is held for review. Refused for a meter that is read only from Signal K. For a past service, give the reading with the service instead.

Access: write. MCP tool: `record_reading`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `meterId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `physicalReading` | number | Yes | The number on the counter, in the meter unit. Running time is in seconds. |
| `observedAt` | string (date-time) | Yes | When it was read. |

Returns `application/json`: { observationId: string (uuid); status: `accepted`, `held`; current: boolean; offsetId: string (uuid) or null; meter: [ResourceVersion](#resourceversion) }

### listReadings

`GET /plugins/signalk-shipkeeper/meters/{meterId}/readings`

List stored readings, newest first, including any held for review.

Access: read. MCP tool: `list_readings`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `meterId` | string (uuid) | Yes |  |
| `limit` | integer |  |  |

Returns `application/json`: list of [MeterObservation](#meterobservation)

### listMeterOffsets

`GET /plugins/signalk-shipkeeper/meters/{meterId}/offsets`

List the adjustments, resets and replacements of a meter.

Access: read. MCP tool: `list_meter_offsets`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `meterId` | string (uuid) | Yes |  |

Returns `application/json`: list of [MeterOffset](#meteroffset)

### adjustMeterOffset

`POST /plugins/signalk-shipkeeper/meters/{meterId}/offset`

Correct cumulative usage without changing the reading or any service record.

Access: write. MCP tool: `adjust_meter_offset`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `meterId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `offset` | number | Yes | The whole offset, not the change to it. May be negative. |
| `reason` | string | Yes |  |
| `effectiveAt` | string (date-time) |  | Defaults to now. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### confirmMeterReset

`POST /plugins/signalk-shipkeeper/meters/{meterId}/reset`

Confirm that a counter was reset or replaced, so cumulative usage continues.

Access: write. MCP tool: `confirm_meter_reset`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `meterId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `kind` | `reset`, `replacement` | Yes |  |
| `effectiveAt` | string (date-time) | Yes |  |
| `reason` | string | Yes |  |
| `finalCumulative` | number | Yes | Cumulative usage just before the change. |
| `initialPhysical` | number | Yes | What the counter showed just after it. |
| `reviewedIds` | list of string (uuid) |  | The waiting readings you showed the person. Refused if someone has entered another by hand since. New samples from Signal K do not count. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### previewMeterReview

`POST /plugins/signalk-shipkeeper/meters/{meterId}/review/preview`

Show what confirming a reset, or discarding readings, would do to each reading waiting for review. Saves nothing. Give either reset or discard, with the values you would send to confirmMeterReset or dismissHeldReadings.

Access: read. MCP tool: `preview_meter_review`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `meterId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `expectedRevision` | integer | Yes | The revision you read. |
| `reset` | [MeterResetInput](#meterresetinput) |  |  |
| `discard` | `held`, `lastAccepted` |  |  |
| `observationId` | string (uuid) |  | Required for lastAccepted: the reading you saw. |
| `reviewedIds` | list of string (uuid) |  | The waiting readings you showed the person. Refused if someone has entered another by hand since. New samples from Signal K do not count. |

Returns `application/json`: [MeterReviewPreview](#meterreviewpreview)

### dismissHeldReadings

`POST /plugins/signalk-shipkeeper/meters/{meterId}/dismiss`

Discard readings that were wrong: the held ones, or the last accepted one if that was the mistake. Held readings that fit the remaining ones are accepted. A service completed with a discarded reading loses its usage credit until it is corrected.

Access: write. MCP tool: `dismiss_held_readings`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `meterId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `discard` | `held`, `lastAccepted` |  | Defaults to held. |
| `observationId` | string (uuid) |  | Required for lastAccepted: the reading you saw. Refused if a newer one has arrived. |
| `reviewedIds` | list of string (uuid) |  | The waiting readings you showed the person. Refused if someone has entered another by hand since. New samples from Signal K do not count. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### listOutstandingTasks

`GET /plugins/signalk-shipkeeper/tasks/outstanding`

List outstanding tasks that match every filter given.

Access: read. MCP tool: `list_outstanding_tasks`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `category` | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative`, `none` |  | Kind of task. |
| `severity` | `cosmetic`, `minor`, `major`, `critical`, `none` |  | Consequence of leaving it. |
| `priority` | `low`, `normal`, `high`, `urgent` |  |  |
| `assigneeId` | string |  | Responsible party. Use none for records without one. |
| `status` | `overdue`, `due`, `uncertain`, `upcoming`, `undated` |  |  |
| `targetKind` | `component`, `system`, `location`, `vessel` |  |  |
| `targetId` | string (uuid) |  | Required with a target kind other than vessel. |
| `includeSubcomponents` | boolean |  | Include parts of a component target. |
| `sort` | `priority`, `due`, `severity` |  | Defaults to priority, then due status. |
| `view` | `hierarchy`, `flat` |  | Defaults to hierarchy, which adds parent jobs for context. |
| `page` | integer |  | From 1. |
| `pageSize` | integer |  |  |

Returns `application/json`: [TaskPage](#taskpage)

### listCanceledTasks

`GET /plugins/signalk-shipkeeper/tasks/canceled`

List canceled tasks with their reasons, newest first. They are in no other list.

Access: read. MCP tool: `list_canceled_tasks`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `category` | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative`, `none` |  | Kind of task. |
| `severity` | `cosmetic`, `minor`, `major`, `critical`, `none` |  | Consequence of leaving it. |
| `priority` | `low`, `normal`, `high`, `urgent` |  |  |
| `assigneeId` | string |  | Responsible party. Use none for records without one. |
| `targetKind` | `component`, `system`, `location`, `vessel` |  |  |
| `targetId` | string (uuid) |  | Required with a target kind other than vessel. |
| `includeSubcomponents` | boolean |  | Include parts of a component target. |
| `search` | string |  | Part of a title, reason or target name. |
| `page` | integer |  | From 1. |
| `pageSize` | integer |  |  |

Returns `application/json`: [CanceledPage](#canceledpage)

### getTaskItem

`GET /plugins/signalk-shipkeeper/tasks/{taskId}/evaluation`

Read one task with its current due status.

Access: read. MCP tool: `get_task_item`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `taskId` | string (uuid) | Yes |  |

Returns `application/json`: [TaskItem](#taskitem)

### completeTask

`POST /plugins/signalk-shipkeeper/tasks/{taskId}/complete`

Record that an outstanding task was done. A job with open steps cannot be completed.

Access: write. MCP tool: `complete_task`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `taskId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `completion` | [CompletionInput](#completioninput) | Yes |  |

Returns `application/json`: { task: [ResourceVersion](#resourceversion); observation: { observationId: string (uuid); status: `accepted`, `held`; current: boolean } or null }

### cancelTask

`POST /plugins/signalk-shipkeeper/tasks/{taskId}/cancel`

Cancel a pending task. A scheduled task needs a reason and a choice of skip or suspend. skip moves past this occurrence only, and only once it is due. suspend pauses the schedule. Neither counts as service.

Access: write. MCP tool: `cancel_task`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `taskId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `action` | `skip`, `suspend` |  |  |
| `reason` | string or null |  |  |

Returns `application/json`: [ResourceVersion](#resourceversion)

### returnTaskToForecast

`POST /plugins/signalk-shipkeeper/tasks/{taskId}/return`

Take a scheduled task created early off the active list until it is due.

Access: write. MCP tool: `return_task_to_forecast`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `taskId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### createFollowUp

`POST /plugins/signalk-shipkeeper/tasks/{taskId}/follow-up`

Create a new task for a problem that a completed task did not solve.

Access: write. MCP tool: `create_follow_up`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `taskId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `id` | string (uuid) |  | Choose it yourself so a retry finds the same record. |
| `title` | string | Yes |  |
| `description` | string or null |  |  |
| `target` | [TaskTarget](#tasktarget) |  |  |
| `parentTaskId` | string (uuid) or null |  |  |
| `category` | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative` or null |  |  |
| `severity` | `cosmetic`, `minor`, `major`, `critical` or null |  |  |
| `priority` | `low`, `normal`, `high`, `urgent` |  |  |
| `assigneeId` | string (uuid) or null |  |  |
| `notes` | string or null |  |  |
| `due` | [TaskDeadline](#taskdeadline) or null |  |  |

Returns `application/json`: [ResourceVersion](#resourceversion)

### listServiceHistory

`GET /plugins/signalk-shipkeeper/history`

List completed services that match every filter, with totals for all of them.

Access: read. MCP tool: `list_service_history`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentId` | string (uuid) |  | Scope to one unit. |
| `includeSubcomponents` | boolean |  | Include its current parts. |
| `category` | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative`, `none` |  | Kind of task. |
| `assigneeId` | string |  | Responsible party. Use none for records without one. |
| `performerId` | string |  | Party that did the task. Use none for records without one. |
| `search` | string |  | Part of a title or target name. |
| `from` | string (date) |  | First service date, inclusive. |
| `through` | string (date) |  | Last service date, inclusive. |
| `includeUndated` | boolean |  | With a date range, also include services without a date. |
| `sort` | `service`, `recorded` |  | By service date, or newest entry first. |
| `page` | integer |  | From 1. |
| `pageSize` | integer |  |  |

Returns `application/json`: [HistoryPage](#historypage)

### recordService

`POST /plugins/signalk-shipkeeper/history`

Enter one past service. Search the history first, so it is not entered twice. Name the schedule it counts toward, or give a title and target. Leave dates and readings unknown unless the evidence states them. If the service contradicts an outstanding task, the outcome is reviewRequired: nothing is recorded until resolveScheduleConflict.

Access: write. MCP tool: `record_service`.

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `id` | string (uuid) |  | Choose it yourself so a retry finds the same record. |
| `title` | string |  |  |
| `description` | string or null |  |  |
| `target` | [TaskTarget](#tasktarget) |  |  |
| `parentTaskId` | string (uuid) or null |  |  |
| `category` | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative` or null |  |  |
| `severity` | `cosmetic`, `minor`, `major`, `critical` or null |  |  |
| `priority` | `low`, `normal`, `high`, `urgent` |  |  |
| `assigneeId` | string (uuid) or null |  |  |
| `notes` | string or null |  |  |
| `definitionId` | string (uuid) or null |  | Schedule that gets the service credit. |
| `fixedDate` | string (date) or null |  | The fixed occurrence it satisfied, if not the next one. |
| `completion` | [CompletionInput](#completioninput) | Yes |  |

Returns `application/json`: { outcome: `recorded`, `reviewRequired`; task: [ResourceVersion](#resourceversion); definitionId: string (uuid); taskId: string (uuid) }

### correctService

`POST /plugins/signalk-shipkeeper/tasks/{taskId}/correct`

Correct details of a completed service in place. Fields left out stay as they are.

Access: write. MCP tool: `correct_service`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `taskId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `serviceDate` | string (date) or null |  |  |
| `dateQuality` | `actual`, `estimated`, `unknown` |  |  |
| `observationId` | string (uuid) or null |  |  |
| `reading` | [ReadingInput](#readinginput) or null |  |  |
| `performerId` | string (uuid) or null |  |  |
| `notes` | string or null |  |  |
| `cost` | string or null |  |  |
| `currency` | string or null |  |  |
| `documentIds` | list of string (uuid) |  | Replaces the linked evidence. |
| `fixedDate` | string (date) or null |  | For a past service on a fixed schedule: the date it satisfied, or null for none. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### undoCompletion

`POST /plugins/signalk-shipkeeper/tasks/{taskId}/undo`

Return a task completed by mistake to pending. If the task was done but failed, create a follow-up instead.

Access: write. MCP tool: `undo_completion`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `taskId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |
| `successor` | { taskId: string (uuid); revision: integer } |  | The next occurrence, if it already exists and should be canceled. |

Returns `application/json`: [ResourceVersion](#resourceversion)

### deleteServiceEntry

`POST /plugins/signalk-shipkeeper/tasks/{taskId}/delete-entry`

Delete a past service that was entered by mistake. Linked documents stay.

Access: write. MCP tool: `delete_service_entry`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `taskId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `expectedRevision` | integer | Yes | The revision you read. |

Returns `application/json`: { removed: boolean }

### listDocumentLinks

`GET /plugins/signalk-shipkeeper/links/{ownerKind}/{ownerId}`

List the documents linked to a model, recommendation or task.

Access: read. MCP tool: `list_document_links`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `ownerKind` | `model`, `template`, `task` | Yes |  |
| `ownerId` | string (uuid) | Yes |  |

Returns `application/json`: list of [DocumentLink](#documentlink)

### linkDocument

`POST /plugins/signalk-shipkeeper/links/{ownerKind}/{ownerId}`

Link an indexed document. Link one invoice to every service it covers.

Access: write. MCP tool: `link_document`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `ownerKind` | `model`, `template`, `task` | Yes |  |
| `ownerId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `documentId` | string (uuid) | Yes |  |
| `section` | string or null |  | Page or section. Recommendations only. |

Returns `application/json`: { linked: boolean }

### unlinkDocument

`POST /plugins/signalk-shipkeeper/links/{ownerKind}/{ownerId}/remove`

Remove one link. The document and its other links stay.

Access: write. MCP tool: `unlink_document`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `ownerKind` | `model`, `template`, `task` | Yes |  |
| `ownerId` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `requestId` | string (uuid) | Yes | New for each intent. Send the same one again to retry safely. |
| `documentId` | string (uuid) | Yes |  |
| `section` | string or null |  |  |

Returns `application/json`: { linked: boolean }

### uploadDocument

`POST /plugins/signalk-shipkeeper/documents/{documentId}/content`

Store a file and index it as a new document. At most 250 MB. Choose a new UUID for the document. Sending the same file to the same ID again is safe. To index something kept elsewhere, use putDocument.

Access: write. MCP tool: `upload_document`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `documentId` | string (uuid) | Yes |  |
| `title` | string | Yes |  |
| `type` | string | Yes | For example manual, invoice or report. |
| `originalFilename` | string | Yes |  |
| `mediaType` | string | Yes | For example application/pdf. |
| `documentRevision` | string |  | Edition printed on the document. |

Body, `application/octet-stream`

string (binary)

Returns `application/json`: [Document](#document)

### downloadDocument

`GET /plugins/signalk-shipkeeper/documents/{documentId}/content`

Read the stored file of an uploaded document.

Access: read. MCP tool: `download_document`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `documentId` | string (uuid) | Yes |  |

Returns `application/octet-stream`: string (binary)

### previewHistoryExport

`POST /plugins/signalk-shipkeeper/history/export/preview`

Count the services an export would cover, and list the documents that support them.

Access: read. MCP tool: `preview_history_export`.

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `export` | [ExportRequest](#exportrequest) | Yes |  |

Returns `application/json`: [ExportPreview](#exportpreview)

### exportHistory

`POST /plugins/signalk-shipkeeper/history/export`

Export service history as CSV or PDF, alone or in a ZIP with its supporting documents. In a CSV, text that a spreadsheet would run as a formula starts with an apostrophe.

Access: read. MCP tool: `export_history`.

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `export` | [ExportRequest](#exportrequest) | Yes |  |

Returns `text/csv`: string (binary)

### getGenerationStatus

`GET /plugins/signalk-shipkeeper/generation`

Read the settings, the last successful run and any unresolved failure.

Access: read. MCP tool: `get_generation_status`.

Returns `application/json`: [GenerationStatus](#generationstatus)

### updateGenerationSettings

`POST /plugins/signalk-shipkeeper/generation/settings`

Change generation settings. Turning generation on evaluates every schedule at once. Turn generation on only when the owner asks. It confirms that past services have been entered.

Access: write. MCP tool: `update_generation_settings`.

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `expectedRevision` | integer | Yes | The revision you read. |
| `enabled` | boolean |  |  |
| `retentionDays` | integer |  | Days to keep run summaries. |
| `mcpEnabled` | boolean |  |  |

Returns `application/json`: { settings: [GenerationSettings](#generationsettings); run: [GenerationRun](#generationrun) or null }

### previewGeneration

`GET /plugins/signalk-shipkeeper/generation/preview`

Show what generation would do now, even while it is off. Saves nothing.

Access: read. MCP tool: `preview_generation`.

Returns `application/json`: [GenerationPreview](#generationpreview)

### runGeneration

`POST /plugins/signalk-shipkeeper/generation/run`

Evaluate every schedule now. Refused while generation is off. Safe to repeat.

Access: write. MCP tool: `run_generation`.

Returns `application/json`: [GenerationRun](#generationrun)

### listGenerationRuns

`GET /plugins/signalk-shipkeeper/generation/runs`

List past runs, newest first.

Access: read. MCP tool: `list_generation_runs`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `page` | integer |  | From 1. |
| `pageSize` | integer |  |  |

Returns `application/json`: [GenerationRunPage](#generationrunpage)

### getGenerationRun

`GET /plugins/signalk-shipkeeper/generation/runs/{runId}`

Read one run with its result for every schedule.

Access: read. MCP tool: `get_generation_run`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `runId` | string (uuid) | Yes |  |

Returns `application/json`: [GenerationRun](#generationrun)

### validateRecord

`POST /plugins/signalk-shipkeeper/validate/{collection}/{id}`

Check a record before writing it, or find out why a write was refused. Saves nothing.

Access: read. MCP tool: `validate_record`.

Parameters

| Name | Type | Required | Notes |
|---|---|---|---|
| `collection` | `shipkeeperSystems`, `shipkeeperLocations`, `shipkeeperParties`, `shipkeeperModels`, `shipkeeperComponents`, `shipkeeperTemplates`, `shipkeeperDocuments`, `shipkeeperMeters`, `shipkeeperDefinitions`, `shipkeeperTasks` | Yes |  |
| `id` | string (uuid) | Yes |  |

Body, `application/json`

| Name | Type | Required | Notes |
|---|---|---|---|
| `record` | object | Yes |  |

Returns `application/json`: { valid: boolean; error: [Error](#error) or null }

## Shapes

### Error

| Name | Type | Required | Notes |
|---|---|---|---|
| `code` | string | Yes | Stable identifier for the problem. |
| `message` | string | Yes | Explanation for a person. |
| `fields` | object |  | Problems by input field. |
| `details` | object |  | Values needed to recover, by code. |

### ResourceVersion

| Name | Type | Required | Notes |
|---|---|---|---|
| `type` | string | Yes | Collection of the record. |
| `id` | string (uuid) |  |  |
| `revision` | integer | Yes | Increases on each edit. Send the value you read when editing. |

### Quantity

| Name | Type | Required | Notes |
|---|---|---|---|
| `kind` | `runtime`, `distance`, `cycles`, `volume`, `custom` | Yes |  |
| `unit` | string | Yes | Storage unit: s, m, count or m3, or your own for custom. |
| `name` | string or null | Yes | Custom quantities only. |

### QuantityInput

| Name | Type | Required | Notes |
|---|---|---|---|
| `kind` | `runtime`, `distance`, `cycles`, `volume`, `custom` | Yes |  |
| `unit` | string |  | Required for custom. Otherwise the standard unit. |
| `name` | string or null |  | Required for custom. |

### TaskTarget

What the task or schedule is for. Exactly one.

| Name | Type | Required | Notes |
|---|---|---|---|
| `kind` | `component`, `system`, `location`, `vessel` | Yes |  |
| `id` | string (uuid) |  | Required unless the target is the vessel. |

### CalendarRule

| Name | Type | Required | Notes |
|---|---|---|---|
| `kind` | `elapsed`, `fixedMonthly`, `fixedAnnual` | Yes |  |
| `interval` | integer or null |  | Elapsed rules only. |
| `unit` | `day`, `week`, `month`, `year` or null |  | Elapsed rules only. |
| `firstDate` | string (date) or null |  | Fixed rules only. The first occurrence. |

### UsageInterval

| Name | Type | Required | Notes |
|---|---|---|---|
| `quantity` | [QuantityInput](#quantityinput) | Yes |  |
| `interval` | number | Yes | In storage units. 100 hours is 360000 seconds. |

### Procedure

Task instructions and how often it recurs. Give at least one interval. Whichever is reached first applies.

| Name | Type | Required | Notes |
|---|---|---|---|
| `title` | string | Yes |  |
| `description` | string or null |  |  |
| `calendar` | [CalendarRule](#calendarrule) or null |  |  |
| `usage` | [UsageInterval](#usageinterval) or null |  |  |

### DuePoints

| Name | Type | Required | Notes |
|---|---|---|---|
| `date` | string (date) or null | Yes |  |
| `dateQuality` | `actual`, `estimated`, `unknown` | Yes |  |
| `meterId` | string (uuid) or null | Yes |  |
| `usage` | number or null | Yes | Cumulative threshold in the meter unit. |
| `usageQuality` | `actual`, `estimated`, `unknown` | Yes |  |
| `dueNowAt` | string (date-time) or null | Yes | When the owner chose due now. |

### ServiceReading

| Name | Type | Required | Notes |
|---|---|---|---|
| `meterId` | string (uuid) | Yes |  |
| `quality` | `actual`, `estimated`, `unknown` | Yes |  |
| `unit` | string | Yes |  |
| `physicalReading` | number or null | Yes | The number on the counter. |
| `offset` | number or null | Yes | Offset in effect at the time. Null while the reading awaits review on the meter, or once it is discarded. |
| `cumulativeReading` | number or null | Yes | Physical reading plus offset. Null whenever the offset is. |
| `observationId` | string (uuid) or null | Yes |  |

### ReadingInput

| Name | Type | Required | Notes |
|---|---|---|---|
| `meterId` | string (uuid) | Yes |  |
| `quality` | `actual`, `estimated`, `unknown` | Yes |  |
| `physicalReading` | number or null |  | The number on the counter, in the meter unit. |
| `observedAt` | string (date-time) or null |  | When it was read. Required to update the meter. |
| `offsetId` | string (uuid) or null |  | Which counter it came from, if the meter was changed. Null is the original counter. |

### System

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `revision` | integer | Yes | Increases on each edit. Send the value you read when editing. |
| `name` | string | Yes |  |
| `parentSystemId` | string (uuid) or null | Yes | Parent system. |

### Location

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `revision` | integer | Yes | Increases on each edit. Send the value you read when editing. |
| `name` | string | Yes |  |
| `parentLocationId` | string (uuid) or null | Yes | Parent location. |

### Party

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `revision` | integer | Yes | Increases on each edit. Send the value you read when editing. |
| `kind` | `person`, `organization` | Yes |  |
| `displayName` | string | Yes |  |

### ComponentModel

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `revision` | integer | Yes | Increases on each edit. Send the value you read when editing. |
| `manufacturer` | string | Yes |  |
| `modelNumber` | string | Yes |  |
| `variant` | string or null | Yes | Your label for a variant. Each variant is its own model. |
| `manualIds` | list of string (uuid) | Yes | Derived. Linked manuals. |
| `templateIds` | list of string (uuid) | Yes | Derived. Its recommendations. |

### ComponentInstance

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `revision` | integer | Yes | Increases on each edit. Send the value you read when editing. |
| `displayName` | string | Yes |  |
| `modelId` | string (uuid) or null | Yes | Can be set while empty. Use the model change operation after that. |
| `parentComponentId` | string (uuid) or null | Yes | The unit this is physically part of. |
| `locationId` | string (uuid) or null | Yes | Required while installed. |
| `systemIds` | list of string (uuid) | Yes | Direct memberships. At least one while installed. |
| `serialNumber` | string or null | Yes |  |
| `installedOn` | string (date) or null | Yes |  |
| `removedOn` | string (date) or null | Yes | Set by retirement. Can be corrected on a retired unit. |
| `status` | `installed`, `retired` | Yes | Managed by retirement. |
| `replacesId` | string (uuid) or null | Yes | Managed. The unit this one replaced. |
| `manufacturer` | string or null | Yes | Derived from the model. |
| `modelNumber` | string or null | Yes | Derived from the model. |
| `variant` | string or null | Yes | Derived from the model. |

### ScheduleTemplate

A maintenance recommendation of one model. Every installed unit of it gets a schedule.

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `revision` | integer | Yes | Increases on each edit. Send the value you read when editing. |
| `modelId` | string (uuid) | Yes |  |
| `procedure` | [Procedure](#procedure) | Yes |  |
| `sourceDocumentIds` | list of string (uuid) | Yes | Derived. |

### Document

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `revision` | integer | Yes | Increases on each edit. Send the value you read when editing. |
| `title` | string | Yes |  |
| `type` | string | Yes | For example manual, invoice or report. |
| `documentRevision` | string or null | Yes | Edition printed on the document. |
| `sourceKind` | `upload`, `external` | Yes |  |
| `locator` | string or null | Yes | Where an external document is. ShipKeeper never opens it. |
| `originalFilename` | string or null | Yes |  |
| `mediaType` | string or null | Yes |  |
| `byteLength` | integer or null | Yes |  |
| `contentDigest` | string or null | Yes | SHA-256 of an upload. |
| `available` | boolean or null | Yes | Derived. False when the stored file is missing. Null for external documents. |

### DocumentLink

| Name | Type | Required | Notes |
|---|---|---|---|
| `ownerKind` | `model`, `template`, `task` | Yes |  |
| `ownerId` | string (uuid) | Yes |  |
| `documentId` | string (uuid) | Yes |  |
| `section` | string or null | Yes | Page or section, for a recommendation. |

### Meter

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `revision` | integer | Yes | Increases on each edit. Send the value you read when editing. |
| `displayName` | string | Yes |  |
| `componentId` | string (uuid) | Yes | The equipment it measures. A component has at most one meter of each quantity, and its schedules and those of its parts use it. |
| `quantity` | [QuantityInput](#quantityinput) | Yes |  |
| `sourceMode` | `manual`, `signalk`, `signalkWithFallback` | Yes | signalk is read only. |
| `path` | string or null | Yes | Signal K path on this vessel, for connected modes. |
| `maxAgeSeconds` | integer or null | Yes | Readings older than this are stale. Null means no limit. |
| `currentObservationId` | string (uuid) or null | Yes | Derived. |
| `currentOffset` | number | Yes | Derived. Change it with the offset operations. |
| `physicalReading` | number or null | Yes | Derived. |
| `cumulativeReading` | number or null | Yes | Derived. Physical reading plus offset. |
| `observedAt` | string (date-time) or null | Yes | Derived. |
| `source` | `manual`, `signalk` or null | Yes | Derived. |
| `freshness` | `missing`, `stale`, `current` | Yes | Derived. |
| `reviewPending` | boolean | Yes | Derived. A lower reading is waiting for review. |

### MeterObservation

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `meterId` | string (uuid) | Yes |  |
| `physicalReading` | number | Yes |  |
| `source` | `manual`, `signalk` | Yes |  |
| `sourcePath` | string or null | Yes |  |
| `observedAt` | string (date-time) | Yes |  |
| `recordedAt` | string (date-time) | Yes |  |
| `recorderId` | string or null | Yes |  |
| `status` | `accepted`, `held`, `dismissed` | Yes |  |
| `offsetId` | string (uuid) or null | Yes |  |
| `cumulativeReading` | number or null | Yes |  |

### MeterOffset

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `meterId` | string (uuid) | Yes |  |
| `kind` | `adjustment`, `reset`, `replacement` | Yes |  |
| `effectiveAt` | string (date-time) | Yes |  |
| `reason` | string | Yes |  |
| `recorderId` | string or null | Yes |  |
| `recordedAt` | string (date-time) | Yes |  |
| `previousOffset` | number | Yes |  |
| `finalCumulative` | number or null | Yes |  |
| `initialPhysical` | number or null | Yes |  |
| `offset` | number | Yes |  |

### MeterResetInput

| Name | Type | Required | Notes |
|---|---|---|---|
| `kind` | `reset`, `replacement` | Yes |  |
| `effectiveAt` | string (date-time) | Yes |  |
| `finalCumulative` | number | Yes | Cumulative usage just before the change. |
| `initialPhysical` | number | Yes | What the counter showed just after it. |

### MeterReviewPreview

| Name | Type | Required | Notes |
|---|---|---|---|
| `physicalReading` | number or null | Yes | On the counter afterwards. |
| `cumulativeReading` | number or null | Yes | Physical reading plus offset. |
| `currentOffset` | number | Yes |  |
| `readings` | list of { observationId: string (uuid); physicalReading: number; observedAt: string (date-time); outcome: `accepted`, `dismissed`, `held`; cumulativeReading: number or null } | Yes | The readings waiting now, oldest first. |

### InitialBaseline

| Name | Type | Required | Notes |
|---|---|---|---|
| `choice` | `unresolved`, `dueNow`, `baseline` | Yes |  |
| `decidedAt` | string (date-time) or null | Yes |  |
| `date` | string (date) or null | Yes |  |
| `dateQuality` | `actual`, `estimated`, `unknown` | Yes |  |
| `meterId` | string (uuid) or null | Yes |  |
| `cumulativeReading` | number or null | Yes |  |
| `usageQuality` | `actual`, `estimated`, `unknown` | Yes |  |

### ProposedService

A past service waiting for a decision. It has no service credit yet.

| Name | Type | Required | Notes |
|---|---|---|---|
| `input` | { id: string (uuid); definitionId: string (uuid) or null; title: string; description: string or null; target: [TaskTarget](#tasktarget); parentTaskId: string (uuid) or null; category: `maintenance`, `repair`, `inspection`, `upgrade`, `administrative` or null; severity: `cosmetic`, `minor`, `major`, `critical` or null; priority: `low`, `normal`, `high`, `urgent`; assigneeId: string (uuid) or null; notes: string or null; fixedDate: string (date) or null; completion: [CompletionInput](#completioninput) } | Yes | As it was entered. |
| `recorderId` | string or null | Yes | Who entered it. |
| `details` | { serviceDate: string (date) or null; dateQuality: `actual`, `estimated`, `unknown`; reading: [ServiceReading](#servicereading) or null; performerId: string (uuid) or null; notes: string or null; cost: string or null; currency: string or null } | Yes | What will be recorded. |
| `fixedDate` | string (date) or null | Yes | The fixed occurrence it satisfies. |

### ScheduleConflict

| Name | Type | Required | Notes |
|---|---|---|---|
| `taskId` | string (uuid) | Yes | The outstanding task affected. |
| `taskRevision` | integer | Yes |  |
| `cause` | `backfill`, `correction`, `deletion`, `undo` | Yes |  |
| `serviceTaskId` | string (uuid) or null | Yes | The corrected service, or after an undo the later one that already covers this task. |
| `proposedService` | [ProposedService](#proposedservice) or null | Yes |  |
| `currentDue` | [DuePoints](#duepoints) | Yes |  |
| `proposedDue` | [DuePoints](#duepoints) | Yes |  |
| `detectedAt` | string (date-time) | Yes |  |

### ScheduleState

| Name | Type | Required | Notes |
|---|---|---|---|
| `initial` | [InitialBaseline](#initialbaseline) | Yes |  |
| `calendarServiceId` | string (uuid) or null | Yes |  |
| `usageServiceId` | string (uuid) or null | Yes |  |
| `nextFixedDate` | string (date) or null | Yes |  |
| `calendarAfterSkip` | string (date) or null | Yes |  |
| `usageAfterSkip` | number or null | Yes |  |
| `openOccurrenceId` | string (uuid) or null | Yes |  |
| `conflict` | [ScheduleConflict](#scheduleconflict) or null | Yes |  |

### TaskDefinition

A schedule: a recurring task for one target. Schedules from a model keep its procedure.

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `revision` | integer | Yes | Increases on each edit. Send the value you read when editing. |
| `target` | [TaskTarget](#tasktarget) | Yes |  |
| `templateId` | string (uuid) or null | Yes | Managed. Set when the schedule comes from a model. |
| `ownProcedure` | [Procedure](#procedure) or null | Yes |  |
| `procedure` | [Procedure](#procedure) | Yes |  |
| `meterId` | string (uuid) or null | Yes | The meter for a usage interval. |
| `calendarLeadDays` | integer | Yes | Create the task this many days early. |
| `usageLead` | number | Yes | Create the task this much usage early. |
| `category` | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative` or null | Yes | Kind of task. Null is unclassified. |
| `severity` | `cosmetic`, `minor`, `major`, `critical` or null | Yes | Consequence of leaving it unresolved. Null is unassessed. |
| `priority` | `low`, `normal`, `high`, `urgent` | Yes | How urgently to act. |
| `status` | `active`, `suspended`, `retired` | Yes | Managed. |
| `schedule` | [ScheduleState](#schedulestate) | Yes |  |

### CompletionDetails

| Name | Type | Required | Notes |
|---|---|---|---|
| `serviceDate` | string (date) or null | Yes |  |
| `dateQuality` | `actual`, `estimated`, `unknown` | Yes |  |
| `reading` | [ServiceReading](#servicereading) or null | Yes |  |
| `performerId` | string (uuid) or null | Yes | Who did the task. |
| `recordedAt` | string (date-time) | Yes |  |
| `recorderId` | string or null | Yes | Signed-in user who entered it. |
| `notes` | string or null | Yes |  |
| `cost` | string or null | Yes | Exact decimal text. |
| `currency` | string or null | Yes |  |
| `missedCount` | integer or null | Yes |  |
| `fixedDate` | string (date) or null | Yes | The fixed occurrence this satisfied. |

### CancellationDetails

| Name | Type | Required | Notes |
|---|---|---|---|
| `reason` | string or null | Yes |  |
| `action` | `skip`, `suspend`, `retirement`, `obsolete`, `oneOff` | Yes |  |
| `canceledAt` | string (date-time) | Yes |  |
| `before` | [DuePoints](#duepoints) or null | Yes |  |
| `after` | [DuePoints](#duepoints) or null | Yes |  |

### TaskDeadline

| Name | Type | Required | Notes |
|---|---|---|---|
| `date` | string (date) or null |  |  |
| `meterId` | string (uuid) or null |  |  |
| `usage` | number or null |  | Cumulative usage in the meter unit. |
| `physicalUsage` | number or null |  | Input only. The number on the counter in use now, instead of usage. |
| `dateQuality` | `actual`, `estimated`, `unknown` |  |  |
| `usageQuality` | `actual`, `estimated`, `unknown` |  |  |
| `dueNowAt` | string (date-time) or null |  |  |

### TaskInstance

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes | Stable ID. |
| `revision` | integer | Yes | Increases on each edit. Send the value you read when editing. |
| `title` | string | Yes |  |
| `description` | string or null | Yes |  |
| `target` | [TaskTarget](#tasktarget) | Yes |  |
| `definitionId` | string (uuid) or null | Yes | Managed. The schedule this task belongs to. |
| `occurrenceId` | string (uuid) or null | Yes | Managed. |
| `parentTaskId` | string (uuid) or null | Yes | The job this is a step of. |
| `followUpOfTaskId` | string (uuid) or null | Yes | Managed. The earlier attempt. |
| `state` | `pending`, `returned`, `completed`, `canceled` | Yes | Managed. Use the task operations. |
| `category` | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative` or null | Yes | Kind of task. Null is unclassified. |
| `severity` | `cosmetic`, `minor`, `major`, `critical` or null | Yes | Consequence of leaving it unresolved. Null is unassessed. |
| `priority` | `low`, `normal`, `high`, `urgent` | Yes | How urgently to act. |
| `assigneeId` | string (uuid) or null | Yes | Who is responsible. |
| `notes` | string or null | Yes |  |
| `due` | [TaskDeadline](#taskdeadline) or null | Yes |  |
| `backfilled` | boolean | Yes | Managed. Entered directly as a past service. |
| `completion` | [CompletionDetails](#completiondetails) or null | Yes |  |
| `cancellation` | [CancellationDetails](#cancellationdetails) or null | Yes |  |
| `documentIds` | list of string (uuid) | Yes | Derived. Every linked document. |
| `evidenceIds` | list of string (uuid) | Yes | Derived. Those linked as evidence of the completion. Undoing it removes these links and keeps the others. |
| `childCount` | integer | Yes | Derived. |
| `completedChildCount` | integer | Yes | Derived. |
| `canceledChildCount` | integer | Yes | Derived. |

### CompletionInput

| Name | Type | Required | Notes |
|---|---|---|---|
| `serviceDate` | string (date) or null |  | Required unless the date is unknown. |
| `dateQuality` | `actual`, `estimated`, `unknown` | Yes | Never guess. Use unknown if the evidence gives no date. |
| `observationId` | string (uuid) or null |  | An existing accepted reading, instead of reading. |
| `observationTotal` | number |  | The cumulative usage you showed with that reading. Refused if the offset has changed since. |
| `reading` | [ReadingInput](#readinginput) or null |  |  |
| `performerId` | string (uuid) or null |  |  |
| `notes` | string or null |  |  |
| `cost` | string or null |  | Decimal text such as 250.00. Zero means free. Omit if unknown. |
| `currency` | string or null |  | ISO 4217 code. Required with a cost. |
| `documentIds` | list of string (uuid) |  | Evidence to link. |
| `updateCurrentMeter` | boolean |  | Also record the reading on the meter. Only for today's actual reading. |

### DueEvaluation

| Name | Type | Required | Notes |
|---|---|---|---|
| `dateStatus` | `notApplicable`, `unknown`, `upcoming`, `due`, `overdue` | Yes |  |
| `usageStatus` | `notApplicable`, `unknown`, `stale`, `upcoming`, `due`, `overdue` | Yes |  |
| `status` | `overdue`, `due`, `uncertain`, `upcoming`, `undated` | Yes |  |
| `remainingUsage` | number or null | Yes | Usage left in the meter unit. Negative is overdue. |
| `physicalDue` | number or null | Yes | Reading on the physical counter when due. Null outside its range. |
| `observedAt` | string (date-time) or null | Yes | When the meter was last read. |
| `stale` | boolean | Yes | The reading is older than the meter allows. |
| `missedCount` | integer | Yes | Further fixed dates that have passed. |

### Forecast

| Name | Type | Required | Notes |
|---|---|---|---|
| `dateStatus` | `notApplicable`, `unknown`, `upcoming`, `due`, `overdue` | Yes |  |
| `usageStatus` | `notApplicable`, `unknown`, `stale`, `upcoming`, `due`, `overdue` | Yes |  |
| `status` | `overdue`, `due`, `uncertain`, `upcoming`, `undated` | Yes |  |
| `remainingUsage` | number or null | Yes | Usage left in the meter unit. Negative is overdue. |
| `physicalDue` | number or null | Yes | Reading on the physical counter when due. Null outside its range. |
| `observedAt` | string (date-time) or null | Yes | When the meter was last read. |
| `stale` | boolean | Yes | The reading is older than the meter allows. |
| `missedCount` | integer | Yes | Further fixed dates that have passed. |
| `definitionId` | string (uuid) | Yes |  |
| `occurrenceId` | string (uuid) or null | Yes |  |
| `taskId` | string (uuid) or null | Yes |  |
| `evaluatedAt` | string (date-time) | Yes |  |
| `due` | [DuePoints](#duepoints) | Yes |  |
| `reasons` | list of `missingCalendarBaseline`, `missingUsageBaseline`, `latestServiceHasNoReading`, `serviceReadingUnderReview`, `serviceReadingDismissed`, `ambiguousServiceOrder`, `missingMeterBinding`, `missingReading`, `staleReading`, `meterUnderReview`, `conflictUnresolved`, `suspended`, `retired`, `generationDisabled` | Yes | Why the forecast is incomplete. |

### UpcomingItem

| Name | Type | Required | Notes |
|---|---|---|---|
| `forecast` | [Forecast](#forecast) | Yes |  |
| `procedure` | [Procedure](#procedure) | Yes |  |
| `target` | [TaskTarget](#tasktarget) | Yes |  |
| `targetName` | string | Yes |  |
| `taskState` | `pending`, `returned` or null | Yes |  |

### TaskItem

| Name | Type | Required | Notes |
|---|---|---|---|
| `task` | [TaskInstance](#taskinstance) | Yes |  |
| `targetName` | string | Yes |  |
| `evaluation` | [DueEvaluation](#dueevaluation) | Yes |  |
| `matches` | boolean | Yes | False for a job shown only to give a match its context. |

### TaskPage

| Name | Type | Required | Notes |
|---|---|---|---|
| `items` | list of [TaskItem](#taskitem) | Yes |  |
| `total` | integer | Yes | Matching records on all pages. |
| `page` | integer | Yes |  |
| `pageSize` | integer | Yes |  |
| `evaluatedAt` | string (date-time) | Yes |  |

### CanceledItem

| Name | Type | Required | Notes |
|---|---|---|---|
| `task` | [TaskInstance](#taskinstance) | Yes |  |
| `targetName` | string | Yes |  |

### CanceledPage

| Name | Type | Required | Notes |
|---|---|---|---|
| `items` | list of [CanceledItem](#canceleditem) | Yes |  |
| `total` | integer | Yes | Matching records on all pages. |
| `page` | integer | Yes |  |
| `pageSize` | integer | Yes |  |

### HistoryItem

| Name | Type | Required | Notes |
|---|---|---|---|
| `task` | [TaskInstance](#taskinstance) | Yes |  |
| `targetName` | string | Yes |  |

### HistoryPage

| Name | Type | Required | Notes |
|---|---|---|---|
| `items` | list of [HistoryItem](#historyitem) | Yes |  |
| `total` | integer | Yes | Matching records on all pages. |
| `page` | integer | Yes |  |
| `pageSize` | integer | Yes |  |
| `undated` | integer | Yes | Matching services without a date. |
| `costs` | object | Yes | Totals by currency for all matches. |
| `missingCosts` | integer | Yes | Matches with no recorded cost. |

### ComponentPage

| Name | Type | Required | Notes |
|---|---|---|---|
| `items` | list of [ComponentInstance](#componentinstance) | Yes |  |
| `total` | integer | Yes | Matching records on all pages. |
| `page` | integer | Yes |  |
| `pageSize` | integer | Yes |  |

### MaintenanceSummary

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentId` | string (uuid) | Yes |  |
| `overdue` | integer | Yes |  |
| `due` | integer | Yes |  |
| `critical` | integer | Yes |  |
| `uncertain` | integer | Yes |  |

### Dashboard

| Name | Type | Required | Notes |
|---|---|---|---|
| `evaluatedAt` | string (date-time) | Yes |  |
| `vesselDate` | string (date) | Yes |  |
| `outstanding` | integer | Yes |  |
| `overdue` | { total: integer; items: list of [TaskItem](#taskitem) } | Yes |  |
| `due` | { total: integer; items: list of [TaskItem](#taskitem) } | Yes |  |
| `critical` | { total: integer; items: list of [TaskItem](#taskitem) } | Yes |  |
| `upcoming` | { total: integer; items: list of [UpcomingItem](#upcomingitem) } | Yes |  |
| `dueWithoutTask` | { total: integer; items: list of [UpcomingItem](#upcomingitem) } | Yes |  |
| `uncertain` | { total: integer; items: list of [UpcomingItem](#upcomingitem) } | Yes |  |
| `conflicts` | list of string (uuid) | Yes | Schedules waiting for review. |
| `recent` | { total: integer; items: list of [HistoryItem](#historyitem) } | Yes |  |
| `meters` | list of [Meter](#meter) | Yes |  |
| `empty` | boolean | Yes | Nothing has been set up yet. |

### OutstandingTask

| Name | Type | Required | Notes |
|---|---|---|---|
| `taskId` | string (uuid) | Yes |  |
| `revision` | integer | Yes |  |
| `title` | string | Yes |  |
| `state` | `pending`, `returned` | Yes |  |
| `target` | [TaskTarget](#tasktarget) | Yes |  |
| `definitionId` | string (uuid) or null | Yes |  |
| `assigneeId` | string (uuid) or null | Yes |  |
| `notes` | string or null | Yes |  |
| `due` | [DuePoints](#duepoints) or null | Yes |  |

### ProcedureImpact

| Name | Type | Required | Notes |
|---|---|---|---|
| `definitionId` | string (uuid) | Yes |  |
| `target` | [TaskTarget](#tasktarget) | Yes |  |
| `currentProcedure` | [Procedure](#procedure) | Yes |  |
| `currentDue` | [DuePoints](#duepoints) | Yes |  |
| `proposedDue` | [DuePoints](#duepoints) | Yes |  |
| `isDue` | boolean | Yes | Whether it is due now, under the current terms. |
| `wouldBeDue` | boolean | Yes | Whether it would be due now, under the new terms. |
| `losesMeter` | boolean | Yes |  |
| `task` | [OutstandingTask](#outstandingtask) or null | Yes |  |

### ModelChangeReview

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentId` | string (uuid) | Yes |  |
| `revision` | integer | Yes |  |
| `retiring` | list of { definitionId: string (uuid); procedure: [Procedure](#procedure); serviceDate: string (date) or null; cumulativeReading: number or null; meterId: string (uuid) or null; task: [OutstandingTask](#outstandingtask) or null; matches: list of { templateId: string (uuid); date: string (date) or null; dateQuality: `actual`, `estimated`, `unknown`; cumulativeReading: number or null; usageQuality: `actual`, `estimated`, `unknown`; due: [DuePoints](#duepoints) } } | Yes |  |
| `incoming` | list of { templateId: string (uuid); procedure: [Procedure](#procedure); reactivates: string (uuid) or null; status: `active`, `suspended`; due: [DuePoints](#duepoints) } | Yes | due applies without a match. |

### TemplateRemovalReview

| Name | Type | Required | Notes |
|---|---|---|---|
| `revision` | integer | Yes |  |
| `definitions` | list of string (uuid) | Yes |  |
| `tasks` | list of [OutstandingTask](#outstandingtask) | Yes |  |

### RetirementReview

| Name | Type | Required | Notes |
|---|---|---|---|
| `component` | [ComponentInstance](#componentinstance) | Yes |  |
| `descendants` | list of [ComponentInstance](#componentinstance) | Yes |  |
| `tasks` | list of [OutstandingTask](#outstandingtask) | Yes |  |
| `schedules` | list of { definitionId: string (uuid); componentId: string (uuid); title: string } | Yes |  |

### RetirementResult

| Name | Type | Required | Notes |
|---|---|---|---|
| `retired` | list of string (uuid) | Yes |  |
| `replacementId` | string (uuid) or null | Yes |  |
| `units` | list of [ResourceVersion](#resourceversion) | Yes |  |
| `components` | list of [ComponentInstance](#componentinstance) |  | The resulting assemblies, in a preview. |

### ReplacementUnit

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) |  |  |
| `displayName` | string |  |  |
| `modelId` | string (uuid) or null |  |  |
| `serialNumber` | string or null |  |  |
| `installedOn` | string (date) or null |  |  |
| `locationId` | string (uuid) |  |  |
| `systemIds` | list of string (uuid) |  |  |

### ExportRequest

| Name | Type | Required | Notes |
|---|---|---|---|
| `format` | `csv`, `pdf` | Yes |  |
| `scope` | `all`, `filtered`, `selected` | Yes | All history, everything matching filters, or the listed services. |
| `filters` | [HistoryFilters](#historyfilters) |  |  |
| `taskIds` | list of string (uuid) |  | Required for selected, and only then. |
| `archive` | boolean |  | Package the report with supporting documents in a ZIP. |
| `documentIds` | list of string (uuid) |  | Documents to name in the report, and to include in an archive. Omit for all, or send an empty list for none. |
| `servicesVersion` | string |  | From the preview. Refused with servicesOutdated if the services have changed since. |
| `exclude` | list of `costs`, `notes`, `assignees`, `performers` |  |  |

### HistoryFilters

The same filters as the history. Null selects records without a value. Required for filtered, and only then.

| Name | Type | Required | Notes |
|---|---|---|---|
| `componentId` | string (uuid) |  |  |
| `includeSubcomponents` | boolean |  |  |
| `category` | `maintenance`, `repair`, `inspection`, `upgrade`, `administrative` or null |  | Kind of task. Null is unclassified. |
| `assigneeId` | string (uuid) or null |  |  |
| `performerId` | string (uuid) or null |  |  |
| `search` | string |  |  |
| `from` | string (date) |  |  |
| `through` | string (date) |  |  |
| `includeUndated` | boolean |  |  |

### ExportPreview

| Name | Type | Required | Notes |
|---|---|---|---|
| `total` | integer | Yes | Services in the export. |
| `servicesVersion` | string | Yes | Send it with the export, so the file covers exactly these services. |
| `costs` | object |  |  |
| `missingCosts` | integer |  |  |
| `documents` | list of { documentId: string (uuid); title: string; type: string; sourceKind: `upload`, `external`; locator: string or null; originalFilename: string or null; byteLength: integer or null; available: boolean; serviceIds: list of string (uuid) } | Yes |  |

### GenerationSettings

| Name | Type | Required | Notes |
|---|---|---|---|
| `revision` | integer | Yes |  |
| `installationId` | string (uuid) | Yes |  |
| `enabled` | boolean | Yes | Automatic task generation. |
| `retentionDays` | integer | Yes | Days to keep run summaries. |
| `serverTimeZone` | string | Yes |  |
| `vesselDate` | string (date) | Yes |  |
| `nightlyTime` | string | Yes |  |
| `mcpEnabled` | boolean | Yes |  |

### RunDetail

| Name | Type | Required | Notes |
|---|---|---|---|
| `definitionId` | string (uuid) | Yes |  |
| `outcome` | `created`, `reactivated`, `reused`, `forecast`, `skipped`, `failed` | Yes |  |
| `taskId` | string (uuid) or null | Yes |  |
| `due` | [DuePoints](#duepoints) or null | Yes |  |
| `reasons` | list of string | Yes |  |

### GenerationRun

| Name | Type | Required | Notes |
|---|---|---|---|
| `id` | string (uuid) | Yes |  |
| `trigger` | `enable`, `startup`, `nightly`, `meter`, `manual`, `retry`, `change` | Yes |  |
| `startedAt` | string (date-time) | Yes |  |
| `finishedAt` | string (date-time) or null | Yes |  |
| `outcome` | `running`, `succeeded`, `partial`, `failed` | Yes |  |
| `originRunId` | string (uuid) or null | Yes |  |
| `attempt` | integer | Yes |  |
| `error` | string or null | Yes |  |
| `createdCount` | integer | Yes |  |
| `reactivatedCount` | integer | Yes |  |
| `reusedCount` | integer | Yes |  |
| `forecastCount` | integer | Yes |  |
| `skippedCount` | integer | Yes |  |
| `failedCount` | integer | Yes |  |
| `details` | list of [RunDetail](#rundetail) |  |  |

### GenerationPreview

| Name | Type | Required | Notes |
|---|---|---|---|
| `evaluatedAt` | string (date-time) | Yes |  |
| `createdCount` | integer | Yes |  |
| `reactivatedCount` | integer | Yes |  |
| `reusedCount` | integer | Yes |  |
| `forecastCount` | integer | Yes |  |
| `skippedCount` | integer | Yes |  |
| `failedCount` | integer | Yes |  |
| `details` | list of [RunDetail](#rundetail) | Yes |  |

### GenerationRunPage

| Name | Type | Required | Notes |
|---|---|---|---|
| `items` | list of [GenerationRun](#generationrun) | Yes |  |
| `total` | integer | Yes | Matching records on all pages. |
| `page` | integer | Yes |  |
| `pageSize` | integer | Yes |  |

### GenerationStatus

| Name | Type | Required | Notes |
|---|---|---|---|
| `settings` | [GenerationSettings](#generationsettings) | Yes |  |
| `lastSuccessAt` | string (date-time) or null | Yes |  |
| `failure` | { failedAt: string (date-time); runId: string (uuid); vesselWide: boolean; definitionIds: list of string (uuid); message: string } or null | Yes |  |
| `retry` | { originRunId: string (uuid); attemptsUsed: integer; nextRetryAt: string (date-time) or null; nextAttempt: integer or null } or null | Yes |  |
