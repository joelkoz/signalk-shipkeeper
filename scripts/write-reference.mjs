// Writes the OpenAPI document and the offline references. Run after build:server.
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const require = createRequire(import.meta.url)
const { version } = require('../package.json')
const { buildOpenApi } = require('../dist/api/openapi.js')
const { mcpReference, restReference } = require('../dist/api/reference.js')
const out = new URL('../docs/reference/', import.meta.url)
writeFileSync(new URL('openapi.json', out), `${JSON.stringify(buildOpenApi(version), null, 2)}\n`)
writeFileSync(new URL('rest.md', out), restReference(version))
writeFileSync(new URL('mcp.md', out), mcpReference())
