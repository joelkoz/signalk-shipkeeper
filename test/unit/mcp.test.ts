import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { describe, expect, it } from 'vitest'
import { buildOpenApi } from '../../src/api/openapi.js'
import { mcpReference, restReference } from '../../src/api/reference.js'
import { TOOLS, standalone } from '../../src/mcp/tools.js'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const document = buildOpenApi(version) as any

it('offers exactly the tools the contract maps, at the same access level (D45)', () => {
  const mapped = Object.values<any>(document.paths)
    .flatMap((methods) => Object.values<any>(methods))
    .map((o) => `${o['x-mcp'].name} ${o['x-mcp'].access} ${o.operationId}`)
  expect(TOOLS.map((t) => `${t.name} ${t.access} ${t.operationId}`).sort()).toEqual(mapped.sort())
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
  }
})

it('keeps the published references in step with the contract', () => {
  const read = (name: string) => readFileSync(join('docs/reference', name), 'utf8')
  const hint = 'Run npm run docs:api'
  expect(read('openapi.json') === `${JSON.stringify(document, null, 2)}\n`, hint).toBe(true)
  expect(read('rest.md') === restReference(version), hint).toBe(true)
  expect(read('mcp.md') === mcpReference(), hint).toBe(true)
})

describe('the setup skill', () => {
  const root = 'skills/shipkeeper-setup'
  const files = ['SKILL.md', ...readdirSync(join(root, 'references')).map((f) => `references/${f}`)]
  const text = files.map((f) => [f, readFileSync(join(root, f), 'utf8')] as const)

  it('names only tools that exist', () => {
    const names = new Set(TOOLS.map((t) => t.name))
    const prefixes = new Set(['put_', 'list_'])
    for (const [file, content] of text) {
      for (const [, word] of content.matchAll(/`([a-z]+_[a-z_]*)`/g)) {
        expect(names.has(word!) || prefixes.has(word!), `${file}: ${word}`).toBe(true)
      }
    }
  })
  it('links only to files it ships, and reaches every one of them', () => {
    // An address in the app, as in the example of a photo in a transcript, is no file.
    const linked = text.flatMap(([, c]) => [...c.matchAll(/\]\((?!#\/)([^)]+)\)/g)].map((m) => m[1]!))
    expect(new Set(linked)).toEqual(new Set(files.slice(1)))
  })
})
