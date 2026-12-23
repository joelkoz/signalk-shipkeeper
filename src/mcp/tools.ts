// Derives the MCP tools from the operation list, so REST and MCP offer the same
// things under the same rules (D45).
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import type { Download } from '../export/export.js'
import { COLLECTIONS, OPERATIONS, type Operation } from '../api/operations.js'
import { recordInput, toolName } from '../api/openapi.js'
import { perform } from '../api/http.js'
import { SCHEMAS, type Schema, list, obj, ref, str, uuid } from '../api/schema.js'
import { argumentSchema, checkArguments, checkRecord, checkValue, toJsonSchema } from '../api/validate.js'
import type { Caller, ResourceType } from '../service/core.js'
import { ServiceError, invalid } from '../service/errors.js'
import type { Services } from '../service/services.js'

type Json = Record<string, unknown>
export interface Tool {
  name: string
  operationId: string
  access: 'read' | 'write'
  summary: string
  description?: string
  input: Schema
  output: Schema | null
  /** Deletes or overwrites something that can't simply be entered again. */
  destructive: boolean
  run(services: Services, caller: Caller, args: Json): Promise<Json | Download> | Json
}

/** Larger files go through REST. JSON would hold several copies in memory. */
const MAX_INLINE_BYTES = 7 * 1024 * 1024
const DESTRUCTIVE = new Set([
  'removeRecord',
  'removeRecommendation',
  'changeRecommendation',
  'changeSchedule',
  'changeComponentModel',
  'retireComponent',
  'deleteServiceEntry',
  'correctService',
  'undoCompletion',
  'dismissHeldReadings'
])

/** Tool results are objects, so a list is returned as `items`. */
const wraps = (schema: Schema) => schema.type === 'array'

function operationTool(op: Operation): Tool {
  const input = argumentSchema(op)
  if (op.upload) {
    input.properties = { ...input.properties, contentBase64: str('The file, up to about 7 MB. Send larger files over REST.', { maxLength: 10_000_000 }) }
    input.required = [...(input.required ?? []), 'contentBase64']
  }
  return {
    name: toolName(op.id),
    operationId: op.id,
    access: op.access,
    summary: op.summary,
    description: op.description,
    input,
    output: op.download ? null : wraps(op.response) ? obj({ items: op.response }) : op.response,
    destructive: DESTRUCTIVE.has(op.id),
    async run(services, caller, args) {
      let content: AsyncIterable<Uint8Array> | undefined
      if (op.upload) {
        const { contentBase64, ...rest } = args
        if (typeof contentBase64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(contentBase64) || contentBase64.length % 4) {
          throw invalid('contentBase64', 'Send the file as base64')
        }
        content = Readable.from([Buffer.from(contentBase64, 'base64')])
        args = rest
      }
      checkArguments(op, args)
      const result = await perform(op, services, caller, args, content)
      return (wraps(op.response) ? { items: result } : result) as Json | Download
    }
  }
}

/**
 * The fields of a record that an agent can set (D101). Those that only ShipKeeper
 * sets would be most of it. A record sent back as it was read, with all of them,
 * is still accepted, so the schema must not make a client refuse it.
 */
function offeredRecord(type: ResourceType): Schema {
  const { schema, managed = [] } = COLLECTIONS[type]
  const { properties, additionalProperties: _closed, ...input } = recordInput(schema)
  const offered = Object.entries(properties!).filter(([name]) => name !== 'id' && !managed.includes(name))
  return {
    ...input,
    description: 'The fields to set. Those that get returns and this leaves out are kept by ShipKeeper. They may be sent back unchanged. No other field is accepted.',
    properties: Object.fromEntries(offered)
  }
}

function collectionTools(type: ResourceType): Tool[] {
  const c = COLLECTIONS[type]
  const record = ref(c.schema)
  const query = obj(c.query ?? {})
  const get = obj({ id: uuid() })
  const put = obj({ id: uuid('A new UUID to create, or the ID of the record to edit.'), record: offeredRecord(type) })
  return [
    {
      name: toolName(`list${c.many}`),
      operationId: `list${c.many}`,
      access: 'read',
      summary: `List ${c.many.toLowerCase()}.`,
      input: query,
      output: obj({ items: list(record) }),
      destructive: false,
      run(services, _caller, args) {
        checkValue(`${type}:list`, query, args)
        return { items: services.list(type, args) }
      }
    },
    {
      name: toolName(`get${c.one}`),
      operationId: `get${c.one}`,
      access: 'read',
      summary: `Read one ${c.one.toLowerCase()}.`,
      input: get,
      output: record,
      destructive: false,
      run(services, _caller, args) {
        checkValue(`${type}:get`, get, args)
        return services.get(type, args.id as string) as Json
      }
    },
    {
      name: toolName(`put${c.one}`),
      operationId: `put${c.one}`,
      access: 'write',
      summary: `Create or edit one ${c.one.toLowerCase()}. ${c.writes}`,
      description:
        'To create, choose a new UUID and leave out the revision or send 0. To edit, send the revision you read. Fields left out keep their values. If the response is lost, read the ID back before trying again.',
      input: put,
      output: ref('ResourceVersion'),
      destructive: false,
      run(services, _caller, args) {
        checkValue(`${type}:put`, obj({ id: uuid(), record: { type: 'object', additionalProperties: true } }), args)
        checkRecord(type, args.record)
        return services.core.write(() => services.put(type, args.id as string, args.record)) as unknown as Json
      }
    }
  ]
}

const ALL: Tool[] = [
  ...OPERATIONS.map(operationTool),
  ...(Object.keys(COLLECTIONS) as ResourceType[]).flatMap(collectionTools)
]
/** The contract names REST operations. An agent only knows the tools. */
const mentions = new RegExp(`\\b(${ALL.map((t) => t.operationId).filter((id) => /[A-Z]/.test(id)).join('|')})\\b`, 'g')
const forAgents = (text: string) => text.replace(mentions, toolName)
export const TOOLS: Tool[] = ALL.map((t) => ({
  ...t,
  summary: forAgents(t.summary),
  ...(t.description ? { description: forAgents(t.description) } : {})
}))

/** A standalone JSON Schema that carries only the definitions it uses, and names tools instead of REST operations. */
export function standalone(schema: Schema): Json {
  const $defs: Record<string, Json> = {}
  const visit = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') {
      const name = (value as { $ref?: string }).$ref?.split('/').at(-1)
      if (name && !(name in $defs)) {
        $defs[name] = toJsonSchema(SCHEMAS[name]!)
        visit($defs[name])
      }
      Object.values(value).forEach(visit)
    }
  }
  let root = toJsonSchema(schema)
  // Clients expect a plain object at the top.
  if (root.$ref) root = toJsonSchema(SCHEMAS[(root.$ref as string).split('/').at(-1)!]!)
  visit(root)
  const complete = Object.keys($defs).length ? { ...root, $defs } : root
  return JSON.parse(JSON.stringify(complete, (key, value) => (key === 'description' && typeof value === 'string' ? forAgents(value) : value)))
}

export const isDownload = (value: object): value is Download => 'mediaType' in value && 'filename' in value && 'content' in value

export async function inlineFile({ filename, mediaType, content }: Download) {
  const limited = async function* (source: AsyncIterable<Uint8Array>) {
    let size = 0
    for await (const chunk of source) {
      if ((size += chunk.length) > MAX_INLINE_BYTES) {
        throw new ServiceError(409, 'fileTooLarge', 'This file is too large for MCP. Use the same operation over REST.')
      }
      yield chunk
    }
  }
  const source = Buffer.isBuffer(content) ? Readable.from([content]) : content
  return { filename, mediaType, bytes: await buffer(limited(source)) }
}
