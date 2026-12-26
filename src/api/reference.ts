// Renders the offline REST and MCP references from the contract.
import { DESCRIBE, RUN_TEXT, RUNNERS, describeInput, runInput, runnerOf } from '../mcp/on-demand.js'
import { TOOLS } from '../mcp/tools.js'
import { buildOpenApi } from './openapi.js'
import { OPERATIONS } from './operations.js'
import { NAMES, SCHEMAS, type Schema, ref } from './schema.js'

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ')

function typeOf(schema: Schema): string {
  const base = schema.$ref
    ? `[${schema.$ref.split('/').at(-1)}](#${schema.$ref.split('/').at(-1)!.toLowerCase()})`
    : schema.allOf
      ? schema.allOf.map(typeOf).join(' and ')
      : schema.type === 'array'
        ? `list of ${typeOf(schema.items!)}`
        : schema.enum
          ? schema.enum.filter((v) => v !== null).map((v) => `\`${v}\``).join(', ')
          : schema.type === 'object' && schema.properties
            ? `{ ${Object.entries(schema.properties).map(([k, v]) => `${k}: ${typeOf(v)}`).join('; ')} }`
            : typeof schema.additionalProperties === 'object' && schema.additionalProperties.$ref
              ? `object with a ${typeOf(schema.additionalProperties)} for each ID`
              : [schema.type, schema.format && `(${schema.format})`].filter(Boolean).join(' ')
  return schema.nullable ? `${base} or null` : base
}
function fields(schema: Schema): string {
  const rows = Object.entries(schema.properties ?? {}).map(
    ([name, s]) => `| \`${name}\` | ${cell(typeOf(s))} | ${schema.required?.includes(name) ? 'Yes' : ''} | ${cell(s.description ?? '')} |`
  )
  return rows.length ? ['| Name | Type | Required | Notes |', '|---|---|---|---|', ...rows].join('\n') : 'None.'
}
const GENERATED = 'Generated from the API contract by `npm run docs:api`. Do not edit.'
const shapes = (schemas: Record<string, Schema> = SCHEMAS) => ['## Shapes', ...Object.entries(schemas).map(([name, s]) => `### ${name}\n\n${s.description ? `${s.description}\n\n` : ''}${fields(s)}`)]

export function restReference(version: string): string {
  const { paths, info } = buildOpenApi(version) as any
  const sections = Object.entries<any>(paths).flatMap(([path, methods]) =>
    Object.entries<any>(methods).map(([method, o]) => {
      const body = Object.entries<any>(o.requestBody?.content ?? {})[0]
      const [type, ok] = Object.entries<any>(o.responses[200].content ?? {})[0] ?? []
      const parameters: Schema = {
        properties: Object.fromEntries(o.parameters.map((p: any) => [p.name, { ...p.schema, description: p.description }])),
        required: o.parameters.filter((p: any) => p.required).map((p: any) => p.name)
      }
      return [
        `### ${o.operationId}`,
        `\`${method.toUpperCase()} ${path}\``,
        [o.summary, o.description].filter(Boolean).join(' '),
        `Access: ${o['x-mcp'].access}. MCP tool: \`${o['x-mcp'].name}\`.`,
        ...(o.parameters.length ? ['Parameters', fields(parameters)] : []),
        ...(body ? [`Body, \`${body[0]}\``, body[1].schema.properties ? fields(body[1].schema) : typeOf(body[1].schema)] : []),
        ...(ok ? [`Returns \`${type}\`: ${typeOf(ok.schema)}`] : [])
      ].join('\n\n')
    })
  )
  return `${[
    '# ShipKeeper REST reference',
    GENERATED,
    info.description,
    'Errors are JSON with a stable `code`, a `message` for people, and `fields` for problems with single inputs. Signal K answers a refused resource write itself, without the reason. Call validateRecord to get it.',
    '## Operations',
    ...sections,
    ...shapes()
  ].join('\n\n')}\n`
}

/** The shapes without the fields that no tool gives. */
function agentShapes(): Record<string, Schema> {
  const schemas = { ...SCHEMAS }
  for (const { agent, response } of OPERATIONS) {
    const name = response.$ref?.split('/').at(-1)
    if (!agent?.without || !name) continue
    const { [agent.without]: _left, ...properties } = SCHEMAS[name]!.properties!
    schemas[name] = { ...SCHEMAS[name]!, properties }
  }
  return schemas
}

export function mcpReference(): string {
  const sections = TOOLS.map((t) =>
    [
      `### ${t.name}`,
      [t.summary, t.description].filter(Boolean).join(' '),
      `Access: ${t.access}. ${t.everyday ? 'In the tool list.' : `On demand, with \`${runnerOf(t)}\`.`} REST operation: ${t.operationId}.`,
      fields(t.input),
      t.named ? `Returns ${typeOf(ref(t.named))}, and beside its fields \`names\`, an ${typeOf(NAMES)}. ${NAMES.description}` : t.output ? `Returns ${typeOf(t.output)}` : t.operationId === 'viewDocument' ? 'Returns text that says what is shown, and the picture as MCP image content.' : 'Returns the file as an embedded resource.'
    ].join('\n\n')
  )
  return `${[
    '# ShipKeeper MCP reference',
    GENERATED,
    'Endpoint: `/plugins/signalk-shipkeeper/mcp` on the Signal K server, over Streamable HTTP. Send a Signal K access token as a bearer token. Tools that write are offered only to accounts that may write. With Signal K security turned off, anyone who can reach the server can use every tool.',
    'A refused call returns an error result whose text is JSON with `code`, `message` and, where they apply, `fields` and `details`.',
    `The tool list holds the tools for everyday work and the four below. Every other tool is reached on demand: \`${DESCRIBE}\` gives its description and its arguments, and one of the other three runs it. The run tools take the arguments of the tool they run, and return what it returns. Which one runs a tool depends on what the tool does. The wrong one is refused with the code \`wrongTool\` and the name of the right one, and so is a call to a tool that is not in the list by its own name.`,
    '## Tools for the other tools',
    `### ${DESCRIBE}`,
    'Describe the tools that are not in the tool list. Its own description names all of them. Without names, it returns one line about each, by the tool that runs them. With names, it returns the description, the arguments as a JSON Schema and the tool that runs each.',
    fields(describeInput),
    ...RUNNERS.flatMap((runner) => [`### ${runner}`, RUN_TEXT[runner], fields(runInput)]),
    '## Tools',
    ...sections,
    ...shapes(agentShapes())
  ].join('\n\n')}\n`
}
