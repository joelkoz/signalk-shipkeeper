// What an agent gets over MCP: a tool list and results it can afford to read (D101).
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Boat, vessel } from './acceptance-boat.js'
import { type Agent, startAgent } from './mcp-agent.js'

let boat: Boat
let agent: Agent
beforeEach(async () => {
  boat = new Boat('2027-01-15T12:00:00Z')
  agent = await startAgent(() => boat.services)
})
afterEach(async () => {
  await agent.close()
  boat.dispose()
  expect([...agent.errors, ...boat.errors]).toEqual([])
})

it('sends a tool list that leaves room for the work', async () => {
  const size = async (a: Agent) => {
    const { tools } = await a.client.listTools()
    expect(tools.filter((t) => t.outputSchema)).toEqual([])
    return Buffer.byteLength(JSON.stringify({ tools }))
  }
  const reader = await startAgent(() => boat.services, { write: false })
  // Every session of an agent reads this list before it can do anything. If a new tool goes past
  // the limit, first look for text that is there twice. Raise it rather than cut what an agent needs.
  expect(await size(agent)).toBeLessThan(125_000)
  expect(await size(reader)).toBeLessThan(45_000)
  await reader.close()
})

it('sends each result once, as text', async () => {
  const result = await agent.raw('get_status')
  expect(result).not.toHaveProperty('structuredContent')
  expect(result.content).toHaveLength(1)
  expect(JSON.parse(result.content[0].text)).toMatchObject({ running: true })
})

it('takes back a record with the fields an agent is not offered, unless they were changed', async () => {
  const id = randomUUID()
  await agent.call('put_task', { id, record: { title: 'Wash the deck', target: vessel } })
  const task = await agent.call('get_task', { id })
  await agent.call('put_task', { id, record: { ...task, title: 'Wash the hull' } })
  expect(await agent.call('get_task', { id })).toMatchObject({ title: 'Wash the hull', state: 'pending' })
  const { revision } = await agent.call('get_task', { id })
  expect((await agent.refusal('put_task', { id, record: { revision, state: 'completed' } })).code).toBe('managedField')
  expect((await agent.refusal('put_task', { id, record: { revision, colour: 'red' } })).fields).toEqual({ colour: 'Unknown field' })
})
