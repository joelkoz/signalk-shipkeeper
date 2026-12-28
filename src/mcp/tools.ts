// Derives the MCP tools from the operation list, so REST and MCP offer the same
// things under the same rules (D45).
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import type { Download } from '../export/export.js'
import { type AgentView, COLLECTIONS, OPERATIONS, type Operation, collectionView } from '../api/operations.js'
import { PLUGIN_BASE, recordInput, toolName } from '../api/openapi.js'
import { perform } from '../api/http.js'
import { BRIEF_SCHEMAS, MAX_ITEMS, MAX_TEXT, NAMES, SCHEMAS, type Schema, bool, int, list, obj, opt, ref, str, uuid } from '../api/schema.js'
import { argumentSchema, checkArguments, checkRecord, checkValue, toJsonSchema } from '../api/validate.js'
import { MAX_MEMO_BYTES, decodeText, isText } from '../files/text.js'
import { Briefs } from '../service/briefs.js'
import type { Caller, ResourceType } from '../service/core.js'
import { ServiceError, invalid } from '../service/errors.js'
import { isNamed, namesIn } from '../service/names.js'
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
  /** Where REST has the same thing, for a file that is too large for MCP. */
  rest?: { method: string; path: string }
  /** The shape of the record that it returns, with what the IDs in it stand for beside its fields (D120). */
  named?: string
  /** The field whose rows come in pages, if any. */
  pages?: string
  /** Deletes or overwrites something that can't simply be entered again. */
  destructive: boolean
  /** In the tool list itself. The others are reached through src/mcp/on-demand.ts (D105). */
  everyday: boolean
  run(services: Services, caller: Caller, args: Json): Promise<Json | Download> | Json
}

/** Larger files go through REST. JSON would hold several copies in memory. */
const MAX_INLINE_BYTES = 7 * 1024 * 1024
/** A text goes straight into what an agent has in mind, so less of it is too much. */
const MAX_INLINE_TEXT = 200 * 1024

/** Rows on one page, and whole records on one page, which are several times as long. */
const MAX_ROWS = 200
const MAX_WHOLE = 50
const PAGE_ROWS = 50

/** Tool results are objects, so a list is returned as `items`. */
const wraps = (schema: Schema) => schema.type === 'array'

/** Replaces what a path of fields leads to, and leaves the rest as it was. Nothing happens where it leads nowhere. */
function replaceAt(whole: Json, path: string, change: (value: unknown) => unknown): Json {
  const [field, ...more] = path.split('.') as [string, ...string[]]
  const value = whole[field]
  if (value === null || value === undefined) return whole
  return { ...whole, [field]: more.length ? replaceAt(value as Json, more.join('.'), change) : change(value) }
}
const at = (whole: Json, path: string) => path.split('.').reduce<unknown>((value, field) => (value as Json | null | undefined)?.[field], whole)

/** Says in words what part of a list this is. Nobody should take a page for all there is. */
function shownText(total: number, page: number, pageSize: number, rest: string | undefined): string {
  if (total === 0) return 'Nothing to list.'
  const [first, last] = [(page - 1) * pageSize + 1, Math.min(total, page * pageSize)]
  if (first > total) return `Page ${page} is past the end. There are only ${total}.`
  if (first === 1 && last === total) return `All ${total}.`
  return `${first} to ${last} of ${total}. ${last === total ? 'This is the last page.' : rest ? `Use ${toolName(rest)} for the rest.` : `There is more: ask for page ${page + 1}.`}`
}

/** Sends the rows of a result in pages, and short ones unless whole ones are asked for (D102). */
function forReading(tool: Tool, { page: paged, brief, rest, all, aside, without }: AgentView): Tool {
  const { page: _page, pageSize: own, ...given } = tool.input.properties ?? {}
  const options = {
    ...(brief ? { full: opt(bool(`Whole records in place of short rows.${paged && !rest ? ` At most ${MAX_WHOLE} on a page.` : ''}`)) } : {}),
    ...(paged && !rest
      ? { page: opt(int('From 1.', { minimum: 1 })), pageSize: opt(int(`Rows on a page. Defaults to ${PAGE_ROWS}.`, { minimum: 1, maximum: MAX_ROWS })) }
      : {})
  }
  const checked = obj(options)
  const names = Object.keys(options)
  const input = { ...tool.input, properties: { ...Object.fromEntries(Object.entries(given).filter(([name]) => !(all && name in all) && name !== without)), ...checked.properties } }
  return {
    ...tool,
    input,
    output: outputOf(tool.output!, { page: paged, brief, aside, without }, own !== undefined),
    ...(paged ? { pages: paged } : {}),
    async run(services, caller, args) {
      const chosen = Object.fromEntries(names.filter((name) => args[name] !== undefined).map((name) => [name, args[name]]))
      checkValue(`${tool.name}:rows`, checked, chosen)
      const { full = false, page = 1, pageSize = PAGE_ROWS } = chosen as { full?: boolean; page?: number; pageSize?: number }
      if (full && pageSize > MAX_WHOLE) throw invalid('pageSize', `At most ${MAX_WHOLE} whole records fit on a page`)
      const others = Object.fromEntries(Object.entries(args).filter(([name]) => !names.includes(name)))
      for (const name of Object.keys(all ?? {})) if (name in others) throw invalid(name, 'Use page and pageSize')
      if (without && without in others) throw invalid(without, 'Unknown field')
      let result = (await tool.run(services, caller, { ...others, ...all, ...(own && paged ? { page, pageSize } : {}) })) as Json
      const rows = paged && (at(result, paged) as unknown[] | null | undefined)
      let head: Json = {}
      if (rows) {
        const total = own ? (result.total as number) : rows.length
        const place = { total, page, pageSize }
        head = { shown: [shownText(total, page, pageSize, rest), aside?.(result)].filter(Boolean).join(' '), ...(own ? {} : paged === 'items' ? place : { listed: place }) }
        if (!own) result = replaceAt(result, paged, () => rows.slice((page - 1) * pageSize, page * pageSize))
      } else {
        const said = paged ? null : aside?.(result)
        if (said) head = { about: said }
      }
      if (brief && !full) {
        const briefs = new Briefs(services)
        // Short rows look things up, and a schedule works out when it is due.
        services.schedules.reading(() => {
          for (const [field, name] of Object.entries(brief)) {
            // Given the row alone, as `map` would pass its place in the list too.
            const shorten = (value: unknown[]) => value.map((row) => (briefs[name] as (row: unknown) => Json)(row))
            result = replaceAt(result, field, (value) => (Array.isArray(value) ? shorten(value) : { ...(value as Json), items: shorten((value as { items: unknown[] }).items) }))
          }
        })
      }
      // The rows last, after everything there is to say about them.
      const { items, ...about } = result
      return { ...head, ...about, ...(items === undefined ? {} : { items }) }
    }
  }
}

/** A record as an agent gets it (D120). */
function withNames(schema: string): Schema {
  const { properties, ...whole } = SCHEMAS[schema]!
  return { ...whole, properties: { ...properties, ...obj({ names: opt(NAMES) }).properties } }
}

/** What a tool returns by default, for the reference. */
function outputOf(output: Schema, { page, brief, aside, without }: AgentView, own: boolean): Schema {
  const open = (schema: Schema): Schema => {
    const name = schema.$ref ?? (schema.allOf?.length === 1 ? schema.allOf[0]!.$ref : undefined)
    return name ? { ...SCHEMAS[name.split('/').at(-1)!]!, ...(schema.nullable ? { nullable: true } : {}) } : schema
  }
  const change = (schema: Schema, path: string[], name: keyof typeof BRIEF_SCHEMAS): Schema => {
    const whole = open(schema)
    if (whole.type === 'array') return { ...whole, items: ref(BRIEF_SCHEMAS[name]) }
    const field = path[0] ?? 'items'
    return { ...whole, properties: { ...whole.properties, [field]: change(whole.properties![field]!, path.slice(1), name) } }
  }
  let result = open(output)
  for (const [field, name] of Object.entries(brief ?? {})) result = change(result, field.split('.'), name)
  if (without) result = { ...result, properties: Object.fromEntries(Object.entries(result.properties!).filter(([name]) => name !== without)) }
  if (!page) return aside ? { ...result, properties: { about: str('What the numbers below leave out, in words. Left out itself when that is nothing.'), ...result.properties } } : result
  const place = {
    total: int('Matching rows on all pages.'),
    page: int('This page, from 1.'),
    pageSize: int('Rows on a page.')
  }
  const head: Schema = obj({
    shown: page.includes('.') ? opt(str(SHOWN)) : str(SHOWN),
    ...(own ? {} : page === 'items' ? place : { listed: page.includes('.') ? opt(obj(place, 'The rows that this lists.')) : obj(place, 'The rows that this lists.') })
  })
  return { ...result, properties: { ...head.properties, ...result.properties }, required: [...(head.required ?? []), ...(result.required ?? [])] }
}
const SHOWN = 'Which rows these are, and whether there are more.'

const viewed = (tool: Tool, view: AgentView | undefined): Tool => (view ? forReading(tool, view) : tool)

function operationTool(op: Operation): Tool {
  const input = argumentSchema(op)
  if (op.upload) {
    input.properties = {
      ...input.properties,
      contentBase64: str('The file, up to about 7 MB. Send larger files over REST.', { maxLength: 10_000_000 }),
      text: str('In place of contentBase64, for a text such as Markdown.', { maxLength: MAX_MEMO_BYTES })
    }
  }
  const tool: Tool = {
    name: toolName(op.id),
    operationId: op.id,
    access: op.access,
    summary: op.summary,
    description: op.description,
    input,
    ...(op.download ? { rest: { method: op.method.toUpperCase(), path: PLUGIN_BASE + op.path } } : {}),
    output: op.download ? null : wraps(op.response) ? obj({ items: op.response }) : op.response,
    destructive: op.destructive ?? false,
    everyday: op.everyday ?? false,
    async run(services, caller, args) {
      let content: AsyncIterable<Uint8Array> | undefined
      if (op.upload) {
        const { contentBase64, text, ...rest } = args
        const asText = typeof text === 'string' && contentBase64 === undefined
        if (text !== undefined && !asText) throw invalid('text', 'Send either text or contentBase64')
        if (!asText && (typeof contentBase64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(contentBase64) || contentBase64.length % 4)) {
          throw invalid('contentBase64', 'Send the file as base64')
        }
        content = Readable.from([asText ? Buffer.from(text) : Buffer.from(contentBase64 as string, 'base64')])
        args = rest
      }
      if (op.id === 'validateRecord' && isNamed(args.collection as ResourceType)) args = { ...args, record: withoutNames(args.record) }
      // A limit that is lifted to read every row is past what a caller may ask for.
      checkArguments(op, Object.fromEntries(Object.entries(args).filter(([name]) => !(op.agent?.all && name in op.agent.all))))
      const result = await perform(op, services, caller, args, content)
      return (wraps(op.response) ? { items: result } : result) as Json | Download
    }
  }
  return viewed(tool, op.agent)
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
    description: `The fields to set. Those that get returns and this leaves out are kept by ShipKeeper. They may be sent back unchanged${isNamed(type) ? ', and names is ignored' : ''}. No other field is accepted.`,
    properties: Object.fromEntries(offered)
  }
}

/** An agent can send a record back as it got it, with the names beside the IDs, which are no part of it (D120). */
function withoutNames(record: unknown): unknown {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return record
  const { names: _names, ...rest } = record as Json
  return rest
}

function collectionTools(type: ResourceType): Tool[] {
  const c = COLLECTIONS[type]
  const everyday = (which: 'list' | 'get' | 'put') => c.everyday?.includes(which) ?? false
  const record = ref(c.schema)
  const named = isNamed(type)
  const query = obj(c.query ?? {})
  const get = obj({ id: uuid() })
  const put = obj({ id: uuid('A new UUID to create, or the ID of the record to edit.'), record: offeredRecord(type) })
  return [
    viewed({
      name: toolName(`list${c.many}`),
      operationId: `list${c.many}`,
      access: 'read',
      summary: `List ${c.many.toLowerCase()}.`,
      description: c.lists,
      input: query,
      output: obj({ items: list(record) }),
      destructive: false,
      everyday: everyday('list'),
      run(services, _caller, args) {
        checkValue(`${type}:list`, query, args)
        return { items: services.list(type, args) }
      }
    }, collectionView(c)),
    {
      name: toolName(`get${c.one}`),
      operationId: `get${c.one}`,
      access: 'read',
      summary: `Read one ${c.one.toLowerCase()}.`,
      description: [c.reads, named && 'names says what the IDs in it stand for.'].filter(Boolean).join(' ') || undefined,
      input: get,
      output: named ? withNames(c.schema) : record,
      ...(named ? { named: c.schema } : {}),
      destructive: false,
      everyday: everyday('get'),
      run(services, _caller, args) {
        checkValue(`${type}:get`, get, args)
        const found = services.get(type, args.id as string) as Json
        const names = named && namesIn(services, found)
        return names ? { ...found, names } : found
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
      everyday: everyday('put'),
      run(services, _caller, args) {
        checkValue(`${type}:put`, obj({ id: uuid(), record: { type: 'object', additionalProperties: true } }), args)
        const given = named ? withoutNames(args.record) : args.record
        checkRecord(type, given)
        return services.core.write(() => services.put(type, args.id as string, given)) as unknown as Json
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
  return JSON.parse(
    JSON.stringify(complete, (key, value) => {
      // Every text and every list has this limit, so saying it a hundred times helps nobody.
      if ((key === 'maxLength' && value === MAX_TEXT) || (key === 'maxItems' && value === MAX_ITEMS)) return undefined
      return key === 'description' && typeof value === 'string' ? forAgents(value) : value
    })
  )
}

export const isDownload = (value: object): value is Download => 'mediaType' in value && 'filename' in value && 'content' in value

/** A file as MCP sends it: text as text, and anything else as base64. */
export async function inlineFile({ filename, mediaType, content }: Download, rest: Tool['rest'], args: Json) {
  const text = isText(mediaType, filename)
  const limit = text ? MAX_INLINE_TEXT : MAX_INLINE_BYTES
  const limited = async function* (source: AsyncIterable<Uint8Array>) {
    let size = 0
    for await (const chunk of source) {
      if ((size += chunk.length) > limit) {
        const path = rest?.path.replace(/\{(\w+)\}/g, (_, name) => String(args[name]))
        throw new ServiceError(
          409,
          'fileTooLarge',
          `This file is too large for MCP. Get it over REST with ${rest?.method} ${path} on the Signal K server, with the same access token.${'documentId' in args ? ' For what a PDF or a text says, use read_document or find_in_document.' : ' The body is the arguments of the export itself.'}`,
          undefined,
          { ...rest, path }
        )
      }
      yield chunk
    }
  }
  const source = Buffer.isBuffer(content) ? Readable.from([content]) : content
  const bytes = await buffer(limited(source))
  const uri = `shipkeeper://download/${encodeURIComponent(filename)}`
  return text ? { uri, mimeType: mediaType, text: decodeText(bytes) } : { uri, mimeType: mediaType, blob: bytes.toString('base64') }
}
