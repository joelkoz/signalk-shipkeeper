// Builds the published OpenAPI document from the operation list.
import { type AgentView, COLLECTIONS, OPERATIONS, type Operation, bodySchema, collectionView, pathParameters } from './operations.js'
import { BRIEF_SCHEMAS, SCHEMAS, type Schema, partial, ref } from './schema.js'

export const PLUGIN_ID = 'signalk-shipkeeper'
export const PLUGIN_BASE = `/plugins/${PLUGIN_ID}`
export const RESOURCE_BASE = '/signalk/v2/api/resources'

/** completeTask becomes complete_task. */
export const toolName = (id: string) => id.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)

/** The tool for an operation, whether every agent has it in its list (D105), and what it does to the result: which rows come in pages, and which are short (D102). */
const mcp = (id: string, access: string, everyday = false, view: AgentView = {}) => ({
  name: toolName(id),
  access,
  everyday,
  ...(view.page ? { pages: view.page } : {}),
  ...(view.brief ? { brief: Object.fromEntries(Object.entries(view.brief).map(([field, name]) => [field, BRIEF_SCHEMAS[name]])) } : {})
})

const json = (schema: Schema) => ({ 'application/json': { schema } })
const ERRORS: Record<string, string> = {
  400: 'The request is not valid.',
  401: 'Sign in first.',
  403: 'You do not have permission.',
  404: 'A record does not exist.',
  409: 'The request conflicts with the current state. Refresh and review.'
}
const errors = (...codes: number[]) =>
  Object.fromEntries(codes.map((c) => [c, { description: ERRORS[c]!, ...(c === 401 ? {} : { content: json(ref('Error')) }) }]))

function parameters(where: 'path' | 'query', properties: Record<string, Schema & { optional?: true }>) {
  return Object.entries(properties).map(([name, { optional, description, ...schema }]) => ({
    name,
    in: where,
    required: where === 'path' || !optional,
    ...(description ? { description } : {}),
    schema,
    ...(schema.type === 'array' ? { style: 'form', explode: false } : {})
  }))
}

function describe(op: Operation) {
  const body = bodySchema(op)
  return {
    operationId: op.id,
    tags: [op.tag],
    summary: op.summary,
    ...(op.description ? { description: op.description } : {}),
    'x-mcp': mcp(op.id, op.access, op.everyday, op.agent),
    parameters: [...parameters('path', pathParameters(op)), ...parameters('query', op.query ?? {})],
    ...(body ? { requestBody: { required: true, content: json(body) } } : {}),
    ...(op.upload
      ? { requestBody: { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } } }
      : {}),
    responses: {
      200: {
        description: 'Success.',
        content: op.download ? Object.fromEntries(op.download.map((type) => [type, { schema: op.response }])) : json(op.response)
      },
      ...errors(400, 401, 403, 404, 409)
    }
  }
}

function resourcePaths() {
  const paths: Record<string, unknown> = {}
  for (const [type, c] of Object.entries(COLLECTIONS)) {
    const id = parameters('path', { id: { type: 'string', format: 'uuid' } })
    const operation = (which: 'list' | 'get' | 'put', summary: string, description?: string, view?: AgentView) => ({
      operationId: `${which}${which === 'list' ? c.many : c.one}`,
      tags: [c.tag],
      summary,
      ...(description ? { description } : {}),
      'x-mcp': mcp(`${which}${which === 'list' ? c.many : c.one}`, which === 'put' ? 'write' : 'read', c.everyday?.includes(which), view)
    })
    const refused = { description: 'The write was refused. Use validateRecord to find out why.' }
    paths[`${RESOURCE_BASE}/${type}`] = {
      get: {
        ...operation('list', `List ${c.many.toLowerCase()}, keyed by ID.`, c.lists, collectionView(c)),
        parameters: parameters('query', c.query ?? {}),
        responses: {
          200: {
            description: 'Success.',
            content: json({ type: 'object', additionalProperties: ref(c.schema) })
          },
          ...errors(401)
        }
      }
    }
    paths[`${RESOURCE_BASE}/${type}/{id}`] = {
      get: {
        ...operation('get', `Read one ${c.one.toLowerCase()}.`),
        parameters: id,
        responses: { 200: { description: 'Success.', content: json(ref(c.schema)) }, ...errors(401), 404: { description: ERRORS[404] } }
      },
      put: {
        ...operation(
          'put',
          `Create or edit one ${c.one.toLowerCase()}. ${c.writes}`,
          'To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. After a lost response, read the ID back before trying again.'
        ),
        parameters: id,
        requestBody: { required: true, content: json(recordInput(c.schema)) },
        responses: { 200: { description: 'Saved.' }, 404: refused, ...errors(401, 403) }
      }
    }
  }
  return paths
}

/** A record as a write accepts it: nothing is required, and revision 0 means create. */
export function recordInput(name: string): Schema {
  const schema = partial(SCHEMAS[name]!)
  return {
    ...schema,
    properties: { ...schema.properties, revision: { type: 'integer', minimum: 0, description: 'Omit or send 0 to create.' } }
  }
}

export function buildOpenApi(version: string) {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const op of OPERATIONS) (paths[PLUGIN_BASE + op.path] ??= {})[op.method] = describe(op)
  return {
    openapi: '3.0.3',
    info: {
      title: 'ShipKeeper',
      version,
      description:
        'Equipment, maintenance schedules, tasks and service history for this vessel. Ordinary records use the Signal K resources API. Everything else is a plugin route. The resources API also accepts POST, which assigns the ID itself. It is left out on purpose, because a lost response cannot be retried safely. Values are in storage units: running time in seconds, distance in metres, volume in m3. Dates are in the server time zone.',
      license: { name: 'Apache-2.0' }
    },
    servers: [{ url: '/' }],
    tags: [...new Set([...OPERATIONS.map((o) => o.tag), ...Object.values(COLLECTIONS).map((c) => c.tag)])].map((name) => ({ name })),
    paths: { ...resourcePaths(), ...paths },
    components: { schemas: SCHEMAS }
  }
}
export type OpenApiDocument = ReturnType<typeof buildOpenApi>
