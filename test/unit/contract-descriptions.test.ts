// Every shape and operation in the contract, and every field in them, says what
// it means. The contract is where fields are defined: REST clients, MCP agents,
// the webapp's types and docs/reference all read these descriptions. Only path
// parameters go without: each is the ID its path names.
import { expect, it } from 'vitest'
import { COLLECTIONS, OPERATIONS } from '../../src/api/operations.js'
import { SCHEMAS, type Schema, obj } from '../../src/api/schema.js'

/** Everything the contract describes, by name. Shapes these refer to are checked on their own. */
const PARTS: Array<[string, Schema]> = [
  ...Object.entries(SCHEMAS),
  ...OPERATIONS.flatMap(({ id, query, body, response }): Array<[string, Schema]> => [
    ...(query ? [[`${id} query`, obj(query)] as [string, Schema]] : []),
    ...(body ? [[`${id} body`, obj(body)] as [string, Schema]] : []),
    [`${id} response`, response]
  ]),
  ...Object.entries(COLLECTIONS).flatMap(([type, { query }]): Array<[string, Schema]> => (query ? [[`${type} query`, obj(query)]] : []))
]

/** Every field at any depth, with its description. */
function fields(schema: Schema, path: string): Array<[string, string]> {
  return [
    ...(schema.items ? fields(schema.items, `${path}[]`) : []),
    ...(schema.allOf ?? []).flatMap((part) => fields(part, path)),
    ...(typeof schema.additionalProperties === 'object' ? fields(schema.additionalProperties, `${path}{}`) : []),
    ...Object.entries(schema.properties ?? {}).flatMap(([name, field]): Array<[string, string]> => [
      [`${path}.${name}`, field.description?.trim() ?? ''],
      ...fields(field, `${path}.${name}`)
    ])
  ]
}
const FIELDS = PARTS.flatMap(([name, schema]) => fields(schema, name))
const TOPS: Array<[string, string]> = [
  ...Object.entries(SCHEMAS).map(([name, s]): [string, string] => [name, s.description?.trim() ?? '']),
  ...OPERATIONS.map((o): [string, string] => [o.id, o.summary.trim()])
]

it('describes every shape and operation', () => {
  expect(TOPS.filter(([, text]) => !text).map(([at]) => at)).toEqual([])
})

it('describes every field, at any depth', () => {
  expect(FIELDS.length).toBeGreaterThan(500)
  expect(FIELDS.filter(([, text]) => !text).map(([at]) => at)).toEqual([])
})

it('ends each description with a full stop, as the references print them', () => {
  expect([...TOPS, ...FIELDS].filter(([, text]) => text && !/[.)]$/.test(text)).map(([at]) => at)).toEqual([])
})
