// Validates requests against the contract. The schemas use the OpenAPI 3.0
// dialect, which plain JSON Schema tools misread, so they are converted first.
import { Ajv, type ValidateFunction } from 'ajv'
import addFormats from 'ajv-formats'
import { ServiceError, invalid } from '../service/errors.js'
import { COLLECTIONS, type Operation, bodySchema, pathParameters } from './operations.js'
import { recordInput } from './openapi.js'
import { MAX_ITEMS, SCHEMAS, type Schema, obj } from './schema.js'

type Json = Record<string, unknown>

/** Converts OpenAPI 3.0 `nullable` and boolean `exclusiveMinimum` to JSON Schema. */
export function toJsonSchema(schema: Schema, refBase = '#/$defs/'): Json {
  const { nullable, exclusiveMinimum, minimum, $ref, properties, items, allOf, oneOf, additionalProperties, ...rest } = schema
  if ($ref) return { $ref: refBase + $ref.split('/').at(-1)! }
  const convert = (s: Schema) => toJsonSchema(s, refBase)
  if (nullable && allOf) return { anyOf: [...allOf.map(convert), { type: 'null' }] }
  const result: Json = { ...rest }
  if (nullable) result.type = [schema.type, 'null']
  if (minimum !== undefined) result[exclusiveMinimum ? 'exclusiveMinimum' : 'minimum'] = minimum
  if (items) result.items = convert(items)
  if (allOf) result.allOf = allOf.map(convert)
  if (oneOf) result.oneOf = oneOf.map(convert)
  if (properties) {
    result.properties = Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, convert(v)]))
  }
  if (additionalProperties !== undefined) {
    result.additionalProperties = typeof additionalProperties === 'object' ? convert(additionalProperties) : additionalProperties
  }
  return result
}

export const definitions = (refBase?: string): Record<string, Json> =>
  Object.fromEntries(Object.entries(SCHEMAS).map(([name, schema]) => [name, toJsonSchema(schema, refBase)]))

function createAjv(coerce: boolean) {
  const ajv = new Ajv({ allErrors: true, strict: false, coerceTypes: coerce ? 'array' : false })
  ;(addFormats as unknown as (a: Ajv) => void)(ajv)
  // One spelling per record, so an ID can never match twice.
  ajv.addFormat('uuid', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  ajv.addSchema({ $id: 'api', $defs: definitions('api#/$defs/') })
  return ajv
}
const bodies = createAjv(false)
/** Query strings arrive as text, so numbers, booleans and single-item lists are converted. */
const queries = createAjv(true)

/** A form can't use more, and one bad value repeated thousands of times would stall the server. */
const MAX_REPORTED = 50

/** Refuses an oversized list before checking every item in it. */
function refuseHugeLists(value: unknown, path = '') {
  if (Array.isArray(value) && value.length > MAX_ITEMS) {
    throw invalid(path || 'body', `At most ${MAX_ITEMS} items are allowed`)
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) refuseHugeLists(item, path ? `${path}.${key}` : key)
  }
}

const compiled = new Map<string, ValidateFunction>()
function check(ajv: Ajv, key: string, schema: () => Schema, value: unknown, prefix = '') {
  let validate = compiled.get(key)
  if (!validate) compiled.set(key, (validate = ajv.compile(toJsonSchema(schema(), 'api#/$defs/'))))
  refuseHugeLists(value, prefix)
  if (validate(value)) return
  const fields: Record<string, string> = {}
  for (const e of validate.errors ?? []) {
    if (e.keyword === 'anyOf' || e.keyword === 'if') continue
    if (Object.keys(fields).length >= MAX_REPORTED) break
    const path = e.instancePath.slice(1).replaceAll('/', '.')
    const extra = e.params.missingProperty ?? e.params.additionalProperty
    const field = [prefix, path, extra].filter(Boolean).join('.') || 'body'
    fields[field] ??=
      e.keyword === 'required'
        ? 'This is required'
        : e.keyword === 'additionalProperties'
          ? 'Unknown field'
          : e.keyword === 'enum'
            ? `Must be one of ${e.params.allowedValues.filter((v: unknown) => v !== null).join(', ')}`
            : `This ${e.message}`
  }
  throw new ServiceError(400, 'invalidInput', 'Some of the values are not valid', fields)
}

/** Checks path, query and body, and returns them as one set of arguments. */
export function parseArguments(operation: Operation, path: Json, query: Json, body: unknown): Json {
  check(bodies, `${operation.id}:path`, () => obj(pathParameters(operation)), path)
  const q: Json = { ...query }
  for (const [name, schema] of Object.entries(operation.query ?? {})) {
    if (schema.type === 'array' && typeof q[name] === 'string') q[name] = (q[name] as string).split(',')
  }
  check(queries, `${operation.id}:query`, () => obj(operation.query ?? {}), q)
  const schema = bodySchema(operation)
  if (schema) check(bodies, `${operation.id}:body`, () => schema, body ?? {})
  return { ...q, ...(schema ? (body as Json) : {}), ...path }
}

/** Checks arguments that already carry their types, as MCP sends them. */
export function checkArguments(operation: Operation, args: Json) {
  check(bodies, `${operation.id}:arguments`, () => argumentSchema(operation), args)
}
export function argumentSchema(operation: Operation): Schema {
  const body = bodySchema(operation)
  const query = obj(operation.query ?? {})
  const path = obj(pathParameters(operation))
  const parts = [path, query, ...(body ? [body] : [])]
  const required = parts.flatMap((p) => p.required ?? [])
  return {
    type: 'object',
    properties: Object.assign({}, ...parts.map((p) => p.properties)),
    ...(required.length ? { required } : {}),
    additionalProperties: false
  }
}

/** Checks a record sent to the resources API. Omitted fields keep their values. */
export function checkRecord(type: keyof typeof COLLECTIONS, record: unknown) {
  check(bodies, `${type}:record`, () => recordInput(COLLECTIONS[type].schema), record)
}

/** The record in a resources API write, checked against the contract. */
export function resourceInput(type: keyof typeof COLLECTIONS, value: Record<string, unknown>): Json {
  // The server adds these to what a client sent.
  const { $source: _source, timestamp: _timestamp, ...record } = value
  checkRecord(type, record)
  return record
}

/**
 * The filters in the address of a resources API list. Anything else there is
 * passed over, as Signal K does. A filter that does not fit is refused, because
 * a complete list would look like the answer.
 */
export function listQuery(type: keyof typeof COLLECTIONS, given: Json): Json {
  const known = COLLECTIONS[type].query ?? {}
  const query = Object.fromEntries(Object.entries(given).filter(([name, value]) => name in known && value !== ''))
  check(bodies, `${type}:query`, () => obj(known), query)
  return query
}

/** Checks any value against a schema from the contract. */
export function checkValue(key: string, schema: Schema, value: unknown) {
  check(bodies, key, () => schema, value)
}

/** For tests: proves that a response matches the published contract. */
export function checkResponse(operation: Operation, response: unknown) {
  check(bodies, `${operation.id}:response`, () => operation.response, response)
}
