# ShipKeeper contract example

This design example exercises one query and one write. It models an actual, dated completion using an existing meter observation. The full contract must also support the other choices in D15, D42 and D64–D65. Endpoints and names below are proposed for implementation. No server is required to read this example.

## Two-engine walkthrough

All IDs in the walkthrough stand for stable resource IDs. Use the vessel’s self context, a zero meter offset and zero lead. The example uses hours for the reader and seconds on the wire.

| Step | Request | Stored result and client refresh |
|---|---|---|
| 1 | Register a model and upload its manual. Add an oil service template with a 360,000 second interval. | One model, document, link and template. Refresh the changed catalog records. |
| 2 | Register port and starboard under Propulsion in Engine Room, and give each engine its own running time meter. | Two components, two meters, and two linked definitions that each found their own engine's meter (D84). A second client sees the component and derived definition changes. |
| 3 | With generation off, backfill port at 920 h and starboard at 960 h. Link the same invoice to both. | Two completed tasks and one invoice. Next thresholds are 1,020 and 1,060 h. Refresh history, forecasts and evidence links. |
| 4 | Observe both engines at 1,025 h. Preview, then explicitly enable generation. | Preview has no durable effect. Activation records the switch, run summary and one pending port task. Starboard has 35 h remaining. |
| 5 | Query the port schedule, then complete its pending task against the observed 3,690,000 seconds. | Preserve the port task ID. Its new threshold is 4,050,000 seconds (1,125 h). Starboard remains at 1,060 h. Publish the changed task after commit. |
| 6 | Read History from a second client. Repeat the completion request with the same request ID. | Port has two services, starboard one. A replay returns the first result without new service credit. A disconnected client obtains the same state by refetching. |

## Sample OpenAPI contract

The example assumes an authorized caller under [D44](signal-k-integration.md). The client supplies the operation data only. The server obtains the principal from the request. The resource IDs below are illustrative. Short names such as `port` and `oil-port` stand for UUIDs in the [data dictionary](data-dictionary.md). The history response flattens fields from the task and its completion. The completion request uses the existing-observation variant of [CompletionInput](data-dictionary.md#completioninput).

```yaml
openapi: 3.0.3
info:
  title: ShipKeeper design example
  version: 0.1.0
servers:
  - url: /
paths:
  /plugins/signalk-shipkeeper/history:
    get:
      operationId: listServiceHistory
      summary: List completed services matching a component and service dates.
      x-mcp:
        name: list_service_history
        access: read
        arguments: query
      parameters:
        - {name: componentId, in: query, schema: {type: string}, example: port}
        - {name: from, in: query, schema: {type: string, format: date}, example: '2027-01-01'}
        - {name: through, in: query, schema: {type: string, format: date}, example: '2027-01-31'}
        - name: includeUndated
          in: query
          description: Add unknown service dates inside the same component scope when either date bound is present.
          schema: {type: boolean, default: false}
          example: true
      responses:
        '200':
          description: Matching services in a compact example projection.
          content:
            application/json:
              schema:
                type: array
                items:
                  type: object
                  required: [taskId, serviceDate, dateQuality]
                  properties:
                    taskId: {type: string}
                    serviceDate: {type: string, format: date, nullable: true}
                    dateQuality: {type: string, enum: [actual, estimated, unknown]}
              example:
                - {taskId: oil-port, serviceDate: '2027-01-15', dateQuality: actual}
                - {taskId: old-repair, serviceDate: null, dateQuality: unknown}
        '400': {description: Invalid or reversed date range.}
        '403': {description: Read access denied.}
  /plugins/signalk-shipkeeper/tasks/{taskId}/complete:
    post:
      operationId: completeTask
      summary: Complete an outstanding task once using its reviewed meter observation.
      x-mcp:
        name: complete_task
        access: write
        arguments: path-and-body
      parameters:
        - {name: taskId, in: path, required: true, schema: {type: string}, example: oil-port}
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [requestId, expectedRevision, serviceDate, dateQuality, observationId]
              properties:
                requestId: {type: string, format: uuid}
                expectedRevision: {type: integer, minimum: 1}
                serviceDate: {type: string, format: date}
                dateQuality: {type: string, enum: [actual]}
                observationId: {type: string}
            example:
              requestId: 615bf714-3c2a-4118-9695-5d5a2add376a
              expectedRevision: 3
              serviceDate: '2027-01-15'
              dateQuality: actual
              observationId: port-1025
      responses:
        '200':
          description: Completion receipt. An identical authorized retry returns the same receipt.
          content:
            application/json:
              schema:
                type: object
                required: [taskId, revision, state]
                properties:
                  taskId: {type: string}
                  revision: {type: integer}
                  state: {type: string, enum: [completed]}
              example: {taskId: oil-port, revision: 4, state: completed}
        '400': {description: Invalid service data or observation for the bound meter.}
        '403': {description: Write access denied.}
        '404': {description: Task not found.}
        '409': {description: 'Stale revision, conflicting retry or blocked task transition.'}
```

## Change event

This is a shortened view of a v2 resource delta for step 5. Publish the public resource representation on the actual stream. Notify other changed resources separately, without re-emitting changes already published by the server. A deletion carries a null value. The client reads the affected history, work and forecast views again. Event delivery order does not establish transaction order.

```json
{
  "updates": [
    {
      "values": [
        {
          "path": "resources.shipkeeperTasks.oil-port",
          "value": {"id":"oil-port","revision":4,"state":"completed"}
        }
      ]
    }
  ]
}
```

## Reference examples

The history query below uses a separate date-filter fixture with an additional undated port repair. The completion example uses step 5 above.

### listServiceHistory

List completed services matching a component and service dates. Requires read access.

```http
GET /plugins/signalk-shipkeeper/history?componentId=port&from=2027-01-01&through=2027-01-31&includeUndated=true HTTP/1.1
Host: vessel.example
```

The corresponding MCP call uses `list_service_history` with these arguments.

```json
{
  "componentId": "port",
  "from": "2027-01-01",
  "through": "2027-01-31",
  "includeUndated": true
}
```

Both return the same result on success.

```json
[
  {
    "taskId": "oil-port",
    "serviceDate": "2027-01-15",
    "dateQuality": "actual"
  },
  {
    "taskId": "old-repair",
    "serviceDate": null,
    "dateQuality": "unknown"
  }
]
```

- **400** Invalid or reversed date range.
- **403** Read access denied.

### completeTask

Complete an outstanding task once using its reviewed meter observation. Requires write access.

```http
POST /plugins/signalk-shipkeeper/tasks/oil-port/complete HTTP/1.1
Host: vessel.example
Content-Type: application/json

{
  "requestId": "615bf714-3c2a-4118-9695-5d5a2add376a",
  "expectedRevision": 3,
  "serviceDate": "2027-01-15",
  "dateQuality": "actual",
  "observationId": "port-1025"
}
```

The corresponding MCP call uses `complete_task` with these arguments.

```json
{
  "taskId": "oil-port",
  "requestId": "615bf714-3c2a-4118-9695-5d5a2add376a",
  "expectedRevision": 3,
  "serviceDate": "2027-01-15",
  "dateQuality": "actual",
  "observationId": "port-1025"
}
```

Both return the same result on success.

```json
{
  "taskId": "oil-port",
  "revision": 4,
  "state": "completed"
}
```

- **400** Invalid service data or observation for the bound meter.
- **403** Write access denied.
- **404** Task not found.
- **409** Stale revision, conflicting retry or blocked task transition.
