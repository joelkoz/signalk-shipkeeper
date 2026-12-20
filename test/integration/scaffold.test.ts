import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type TestServer, startServer } from './server.js'

describe('plugin on a secured Signal K server', () => {
  let server: TestServer
  beforeAll(async () => {
    server = await startServer()
  })
  afterAll(() => server?.dispose())

  it('starts by default and answers a read-only user', async () => {
    const { status, body } = await server.request('/plugins/signalk-shipkeeper/status', { as: 'reader' })
    expect(status).toBe(200)
    expect(body).toMatchObject({ running: true })
  })

  it('refuses a caller without credentials', async () => {
    const { status } = await server.request('/plugins/signalk-shipkeeper/status')
    expect(status).toBe(401)
  })

  it('serves the webapp under its package name', async () => {
    const { status, body } = await server.request('/signalk-shipkeeper/')
    expect(status).toBe(200)
    expect(body).toContain('<title>ShipKeeper</title>')
  })
})
