// The MCP endpoint over real HTTP with the SDK's own client, but without a Signal K
// server, so it starts at once. Access rules are tested in test/integration/mcp.test.ts.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import express from 'express'
import type { HttpHost } from '../../src/api/http.js'
import { McpEndpoint } from '../../src/mcp/server.js'
import type { Services } from '../../src/service/services.js'

export async function startAgent(services: () => Services, { write = true } = {}) {
  const errors: unknown[] = []
  const host = { services, security: () => ({ shouldAllowPut: () => write }), logError: (error: unknown) => errors.push(error) } as unknown as HttpHost
  const app = express()
  app.use(express.json({ limit: '20mb' }))
  const endpoint = new McpEndpoint(host, '0.0.0')
  await endpoint.loadSkills()
  endpoint.register(app)
  const server = createServer(app)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const client = new Client({ name: 'test-agent', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`)))
  const raw = (name: string, args: Record<string, unknown> = {}): Promise<any> => client.callTool({ name, arguments: args })
  return {
    client,
    errors,
    raw,
    async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
      const result = await raw(name, args)
      if (result.isError) throw new Error(`${name}: ${result.content[0].text}`)
      return JSON.parse(result.content[0].text)
    },
    async refusal(name: string, args: Record<string, unknown> = {}): Promise<any> {
      const result = await raw(name, args)
      if (!result.isError) throw new Error(`${name} was not refused`)
      return JSON.parse(result.content[0].text)
    },
    async close() {
      await client.close()
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    }
  }
}
export type Agent = Awaited<ReturnType<typeof startAgent>>
