import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { describe, expect, it } from 'vitest'
import { buildOpenApi } from '../../src/api/openapi.js'
import { mcpReference, restReference } from '../../src/api/reference.js'
import { COLLECTIONS } from '../../src/api/operations.js'
import { BRIEF_SCHEMAS, SCHEMAS } from '../../src/api/schema.js'
import { instructionsFor } from '../../src/mcp/server.js'
import { DESCRIBE, RUNNERS, onDemand } from '../../src/mcp/on-demand.js'
import { TOOLS, standalone } from '../../src/mcp/tools.js'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const document = buildOpenApi(version) as any

it('offers exactly the tools the contract maps, at the same access level (D45)', () => {
  const mapped = Object.values<any>(document.paths)
    .flatMap((methods) => Object.values<any>(methods))
    .map((o) => `${o['x-mcp'].name} ${o['x-mcp'].access} ${o.operationId}`)
  expect(TOOLS.map((t) => `${t.name} ${t.access} ${t.operationId}`).sort()).toEqual(mapped.sort())
})

it('keeps apart what deletes or overwrites, so that a client can ask before it (D105)', () => {
  // A deliberate list. An operation that joins it, or leaves it, changes what an owner is asked about.
  expect(TOOLS.filter((t) => t.destructive).map((t) => t.name).sort()).toEqual([
    'change_component_model', 'change_recommendation', 'change_schedule', 'correct_service', 'delete_service_entry', 'dismiss_held_readings',
    'remove_incident_note', 'remove_recommendation', 'remove_record', 'retire_component', 'undo_completion'
  ])
  expect(TOOLS.filter((t) => t.destructive && t.access !== 'write')).toEqual([])
})

it('gives every tool self-contained schemas that compile as JSON Schema 2020-12', () => {
  for (const tool of TOOLS) {
    for (const schema of [tool.input, tool.output]) {
      if (!schema) continue
      const ajv = new Ajv2020({ strict: false, validateFormats: false })
      const json = standalone(schema)
      expect(json.type, tool.name).toBe('object')
      ajv.compile(json)
    }
  }
})

it('speaks to agents in tool names, not REST operation names', () => {
  const ids = TOOLS.map((t) => t.operationId)
  for (const t of TOOLS) {
    const words = `${t.summary} ${t.description ?? ''}`.match(/\b[a-z]+[A-Z]\w*\b/g) ?? []
    expect(words.filter((w) => ids.includes(w)), t.name).toEqual([])
    const fields = JSON.stringify(standalone(t.input)).match(/\b[a-z]+[A-Z]\w*\b/g) ?? []
    expect(fields.filter((w) => ids.includes(w)), t.name).toEqual([])
  }
})

it('offers only the fields of a record that an agent can set, and still takes back a whole one (D101)', () => {
  for (const { schema, one, managed = [] } of Object.values(COLLECTIONS)) {
    const all = SCHEMAS[schema]!.properties!
    const { properties, additionalProperties } = TOOLS.find((t) => t.operationId === `put${one}`)!.input.properties!.record!
    expect(additionalProperties, one).toBeUndefined()
    expect([...Object.keys(properties!), 'id', ...managed].sort(), one).toEqual(Object.keys(all).sort())
    // The contract says which those are, field by field.
    const said = Object.entries(all).filter(([, field]) => /^(Managed|Derived)\b/.test(field.description ?? '')).map(([name]) => name)
    expect(managed, one).toEqual(expect.arrayContaining(said))
  }
})

it('keeps the published references in step with the contract', () => {
  const read = (name: string) => readFileSync(join('docs/reference', name), 'utf8')
  const hint = 'Run npm run docs:api'
  expect(read('openapi.json') === `${JSON.stringify(document, null, 2)}\n`, hint).toBe(true)
  expect(read('rest.md') === restReference(version), hint).toBe(true)
  expect(read('mcp.md') === mcpReference(), hint).toBe(true)
})

it('sends every list that can grow in pages, and names the rest (D102)', () => {
  const holds = (schema: any): boolean => {
    const name = (schema.$ref ?? schema.allOf?.[0]?.$ref)?.split('/').at(-1)
    return schema.type === 'array' || (name ? holds(SCHEMAS[name]) : Object.values(schema.properties ?? {}).some(holds))
  }
  const whole = TOOLS.filter((t) => t.output && !t.pages && holds(t.output)).map((t) => t.name)
  // Lists that cannot grow long, that say how many there are in all, or that a decision has to cover from end to end.
  expect(whole.sort()).toEqual([
    'find_equipment_by_link', 'find_in_document', 'get_component', 'get_dashboard', 'get_equipment_overview', 'get_forecast', 'get_generation_status', 'get_incident', 'get_model', 'get_recommendation', 'get_schedule', 'get_task', 'get_task_item', 'preview_meter_review',
    'preview_retirement', 'read_document', 'read_incident_notes', 'retire_component', 'review_model_change', 'review_recommendation_change', 'review_recommendation_removal',
    'review_retirement', 'review_schedule_change', 'search_everything'
  ])
  for (const tool of TOOLS.filter((t) => t.name.startsWith('list_') || t.name.startsWith('explore_'))) expect(tool.pages, tool.name).toBe('items')
})

it('keeps the revision out of short rows, so that nobody writes a record they have not read (D102)', () => {
  for (const name of Object.values(BRIEF_SCHEMAS)) {
    expect(Object.keys(SCHEMAS[name]!.properties!), name).not.toContain('revision')
    expect(SCHEMAS[name]!.description, name).toMatch(/short row|with its name/)
  }
})

it('tells an agent that cannot load skills how to look into a problem, with tools that exist', () => {
  const names = new Set([...TOOLS.filter((t) => t.access === 'read').map((t) => t.name), DESCRIBE, ...RUNNERS])
  const named = instructionsFor(true).match(/\b[a-z]+_[a-z_]+\b/g)!.filter((word) => word !== 'get_')
  expect(named.filter((word) => !names.has(word))).toEqual([])
  expect(named).toEqual(expect.arrayContaining(['search_everything', 'get_equipment_overview', 'get_task']))
})

it('D111, D119: tells every agent to trace a circuit in the wiring records, if any, and requires no plugin for it', () => {
  for (const write of [true, false]) expect(instructionsFor(write)).toMatch(/electrical fault.* wiring records, if any, such as signalk-wiring .*find_equipment_by_link/)
  const { signalk, dependencies, peerDependencies = {} } = JSON.parse(readFileSync('package.json', 'utf8'))
  expect(signalk.recommends).toEqual(['signalk-wiring'])
  expect(signalk).not.toHaveProperty('requires')
  expect(Object.keys({ ...dependencies, ...peerDependencies })).not.toContain('signalk-wiring')
})

it('names only tools that exist in the docs', () => {
  const names = new Set([...TOOLS.map((t) => t.name), DESCRIBE, ...RUNNERS])
  const verbs = new Set([...names].map((name) => name.split('_')[0]!))
  for (const file of ['README.md', 'docs/mcp.md', 'docs/ai-setup.md', 'docs/setup-toolkit.md', 'docs/decisions.md']) {
    const named = [...readFileSync(file, 'utf8').matchAll(/`([a-z]+)(_[a-z_]+)`/g)].filter(([, verb]) => verbs.has(verb!)).map(([, verb, rest]) => verb! + rest!)
    expect(named.filter((name) => !names.has(name)), file).toEqual([])
  }
})

describe.each(readdirSync('skills'))('the skill %s', (name) => {
  const root = join('skills', name)
  const references = join(root, 'references')
  const files = ['SKILL.md', ...(existsSync(references) ? readdirSync(references).map((f) => `references/${f}`) : [])]
  const text = files.map((f) => [f, readFileSync(join(root, f), 'utf8')] as const)

  it('is named after its folder, and the server points to it', () => {
    expect(text[0]![1]).toMatch(new RegExp(`^---\nname: ${name}\ndescription: .{40,}\n---\n`))
    expect(instructionsFor(true)).toContain(`${name} skill`)
  })
  it('names only tools that exist', () => {
    const names = new Set([...TOOLS.map((t) => t.name), DESCRIBE, ...RUNNERS])
    const prefixes = new Set(['put_', 'list_', 'get_'])
    for (const [file, content] of text) {
      for (const [, word] of content.matchAll(/`([a-z]+_[a-z_]*)`/g)) {
        expect(names.has(word!) || prefixes.has(word!), `${file}: ${word}`).toBe(true)
      }
    }
  })
  it('gathers the tools that are not in the list where an agent looks them up (D105)', () => {
    const used = onDemand(true).map((t) => t.name).filter((tool) => text.some(([, content]) => content.includes(`\`${tool}\``)))
    const entry = text[0]![1]
    expect(used.filter((tool) => !entry.includes(`\`${tool}\``))).toEqual([])
    if (used.length) expect(entry).toContain(`\`${DESCRIBE}\``)
  })
  it('links only to files it ships, and reaches every one of them', () => {
    // An address in the app, as in the example of a photo in a transcript, is no file.
    const linked = text.flatMap(([, c]) => [...c.matchAll(/\]\((?!#\/)([^)]+)\)/g)].map((m) => m[1]!))
    expect(new Set(linked)).toEqual(new Set(files.slice(1)))
  })
})
