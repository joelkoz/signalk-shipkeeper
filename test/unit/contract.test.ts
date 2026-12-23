import SwaggerParser from '@apidevtools/swagger-parser'
import type { IRouter } from 'express'
import { describe, expect, it } from 'vitest'
import { registerRoutes } from '../../src/api/http.js'
import { COLLECTIONS, OPERATIONS } from '../../src/api/operations.js'
import { PLUGIN_BASE, RESOURCE_BASE, buildOpenApi } from '../../src/api/openapi.js'
import { checkRecord, parseArguments } from '../../src/api/validate.js'

const document = buildOpenApi('1.2.3') as any
const described = Object.entries<any>(document.paths).flatMap(([path, methods]) =>
  Object.entries<any>(methods).map(([method, o]) => ({ path, method, ...o }))
)
const operation = (id: string) => OPERATIONS.find((o) => o.id === id)!
const ID = '615bf714-3c2a-4118-9695-5d5a2add376a'

it('is a valid OpenAPI 3.0.3 document with resolvable references', async () => {
  await SwaggerParser.validate(structuredClone(document))
})

it('gives every operation a unique ID, a unique tool name and an access level', () => {
  for (const key of [(o: any) => o.operationId, (o: any) => o['x-mcp'].name]) {
    expect(new Set(described.map(key)).size).toBe(described.length)
  }
  for (const o of described) expect(['read', 'write']).toContain(o['x-mcp'].access)
})

it('documents exactly the routes the plugin registers, at the same access level', () => {
  const registered: string[] = []
  const access = (level: string) => {
    const add = (method: string) => (path: string) =>
      registered.push(`${method} ${PLUGIN_BASE}${path.replace(/:(\w+)/g, '{$1}')} ${level}`)
    return { get: add('get'), post: add('post') }
  }
  registerRoutes({ access } as unknown as IRouter, {} as never)
  const published = described
    .filter((o) => o.path.startsWith(PLUGIN_BASE))
    .map((o) => `${o.method} ${o.path} ${o['x-mcp'].access === 'read' ? 'readonly' : 'readwrite'}`)
  expect(registered.sort()).toEqual(published.sort())
  for (const type of Object.keys(COLLECTIONS)) expect(document.paths[`${RESOURCE_BASE}/${type}`]).toBeDefined()
})

it('makes every write repeatable by request ID, except those guarded another way', () => {
  expect(OPERATIONS.filter((o) => o.access === 'write' && !o.once).map((o) => o.id)).toEqual([
    'readMeters',
    'uploadDocument',
    'updateGenerationSettings',
    'runGeneration'
  ])
})

describe('request validation', () => {
  const problem = (run: () => unknown) => {
    try {
      run()
    } catch (e) {
      return (e as { fields: Record<string, string> }).fields
    }
    throw new Error('Expected a refusal')
  }
  it('names each invalid field by its path', () => {
    const body = { requestId: ID, expectedRevision: 1, completion: { dateQuality: 'guess', cost: 'lots', extra: 1 } }
    expect(Object.keys(problem(() => parseArguments(operation('completeTask'), { taskId: ID }, {}, body))).sort()).toEqual([
      'completion.cost', 'completion.dateQuality', 'completion.extra'
    ])
    expect(problem(() => parseArguments(operation('completeTask'), { taskId: 'x' }, {}, body))).toHaveProperty('taskId')
  })
  it('accepts null only where the contract says so', () => {
    const body = { requestId: ID, expectedRevision: 1, completion: { dateQuality: 'unknown', reading: null, performerId: null } }
    parseArguments(operation('completeTask'), { taskId: ID }, {}, body)
    const missing = { ...body, completion: { dateQuality: null } }
    expect(problem(() => parseArguments(operation('completeTask'), { taskId: ID }, {}, missing))).toHaveProperty('completion.dateQuality')
  })
  it('converts query text to its type, and lists from commas', () => {
    expect(parseArguments(operation('listOutstandingTasks'), {}, { page: '2', includeSubcomponents: 'false' }, undefined)).toEqual({
      page: 2, includeSubcomponents: false
    })
    expect(parseArguments(operation('getMaintenanceSummaries'), {}, { componentIds: `${ID},${ID}` }, undefined)).toEqual({
      componentIds: [ID, ID]
    })
    expect(problem(() => parseArguments(operation('listOutstandingTasks'), {}, { page: 'two' }, undefined))).toHaveProperty('page')
  })
  it('checks resource records, allowing a create without a revision', () => {
    checkRecord('shipkeeperSystems', { name: 'Electrical' })
    checkRecord('shipkeeperSystems', { revision: 0, name: 'Electrical', parentSystemId: null })
    expect(problem(() => checkRecord('shipkeeperSystems', { name: 5, color: 'red' }))).toEqual({
      name: expect.any(String), color: 'Unknown field'
    })
  })
  it('refuses oversized text and lists without checking every item', () => {
    const { properties } = document.components.schemas.TaskInstance
    expect(properties.notes.maxLength).toBe(20_000)
    expect(problem(() => checkRecord('shipkeeperTasks', { notes: 'x'.repeat(20_001) }))).toHaveProperty('notes')
    const taskIds = Array.from({ length: 200_000 }, () => 'bad')
    const body = { export: { format: 'csv', scope: 'selected', taskIds } }
    const fields = problem(() => parseArguments(operation('exportHistory'), {}, {}, body))
    expect(fields).toEqual({ 'export.taskIds': expect.stringContaining('10000') })
    body.export.taskIds = taskIds.slice(0, 5000)
    expect(Object.keys(problem(() => parseArguments(operation('exportHistory'), {}, {}, body))).length).toBeLessThanOrEqual(50)
  })
})
