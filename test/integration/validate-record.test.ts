import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PLUGIN_BASE, RESOURCE_BASE } from '../../src/api/openapi.js'
import { type TestServer, startServer } from './server.js'

let server: TestServer
beforeAll(async () => void (server = await startServer()))
afterAll(() => server?.dispose())

it.each([
  ['a field the contract does not have', { kind: 'vessel', systemId: randomUUID() }],
  ['two IDs', { kind: 'component', id: [randomUUID(), randomUUID()] }]
])('validateRecord gives the reason for a write that is refused: a target with %s (D09, D44)', async (_, target) => {
  const [id, record] = [randomUUID(), { title: 'Change oil', target }]
  const put = await server.request(`${RESOURCE_BASE}/shipkeeperTasks/${id}`, { as: 'writer', method: 'PUT', body: record })
  expect(put.status).toBeGreaterThanOrEqual(400)
  const { status, body } = await server.request(`${PLUGIN_BASE}/validate/shipkeeperTasks/${id}`, { as: 'writer', method: 'POST', body: { record } })
  expect([status, body]).toMatchObject([200, { valid: false, error: { code: 'invalidInput', fields: expect.anything() } }])
})
