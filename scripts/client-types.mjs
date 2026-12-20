#!/usr/bin/env node
// Writes the webapp's view of the API from docs/reference/openapi.json: the
// types, and the method and path of each operation. Run `npm run docs:api`
// first if the API changed. With --check it only compares, and fails when the
// committed files are out of date. A unit test keeps openapi.json itself current.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import openapiTS, { astToString } from 'openapi-typescript'
import { packageRoot } from './sandbox-lib.mjs'

const contract = JSON.parse(readFileSync(join(packageRoot, 'docs/reference/openapi.json'), 'utf8'))
const BASE = '/plugins/signalk-shipkeeper'

const banner = '// Generated from the API contract by `npm run client-types`. Do not edit.\n'
const types = astToString(await openapiTS(contract, { alphabetize: false }))
const routes = Object.entries(contract.paths)
  .filter(([path]) => path.startsWith(BASE))
  .flatMap(([path, methods]) => Object.entries(methods).map(([method, operation]) => ({ path, method, operation })))
  // File uploads and downloads are not JSON, so the shared client cannot call them.
  .filter(({ operation: o }) => o.responses[200].content['application/json'] && !o.requestBody?.content['application/octet-stream'])
  .map(({ path, method, operation: o }) => {
    const once = 'requestId' in (o.requestBody?.content['application/json'].schema.properties ?? {})
    return `  ${o.operationId}: { method: '${method}', path: '${path.slice(BASE.length)}', access: '${o['x-mcp'].access}', once: ${once} }`
  })
const files = {
  'web/src/api/contract.ts': `${banner}${types}`,
  'web/src/api/routes.ts': `${banner}\nexport const ROUTES = {\n${routes.join(',\n')}\n} as const\n`
}

let stale = false
for (const [name, text] of Object.entries(files)) {
  const path = join(packageRoot, name)
  if (!process.argv.includes('--check')) {
    writeFileSync(path, text)
    continue
  }
  let current = ''
  try {
    current = readFileSync(path, 'utf8')
  } catch {
    // Missing counts as out of date.
  }
  if (current !== text) {
    stale = true
    console.error(`${name} does not match the API. Run npm run client-types.`)
  }
}
if (stale) process.exitCode = 1
