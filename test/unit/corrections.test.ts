// The steps in skills/shipkeeper-setup/references/corrections.md, done over MCP as an agent would (D116).
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Boat, vessel } from './acceptance-boat.js'
import { type Agent, startAgent } from './mcp-agent.js'

let boat: Boat
let agent: Agent
beforeEach(async () => {
  boat = new Boat('2027-03-05T12:00:00Z')
  agent = await startAgent(() => boat.services)
})
afterEach(async () => {
  expect(agent.errors).toEqual([])
  await agent.close()
  boat.services.texts.stop()
  boat.dispose()
})
const once = (args: object) => ({ requestId: randomUUID(), ...args })
const write = (tool: string, args: object) => agent.call('run_write_tool', { tool, arguments: once(args) })
const destroy = (tool: string, args: object) => agent.call('run_destructive_tool', { tool, arguments: once(args) })
const read = (id: string) => agent.call('get_task', { id })
const edit = async (id: string, change: object) => agent.call('put_task', { id, record: { revision: (await read(id)).revision, ...change } })
const paper = (title: string) => boat.create('shipkeeperDocuments', { title, type: 'photo', locator: 'Phone' })
const incident = (record: object) => {
  const id = randomUUID()
  return agent.call('put_incident', { id, record: { revision: 0, ...record } }).then(() => id)
}
const reported = { serviceDate: '2027-02-01', dateQuality: 'actual', notes: 'The deckhand says the strainer leaks' } as const

describe('a service in which nothing was done', () => {
  it('goes once an incident has all that it held', async () => {
    const photo = paper('Leak')
    const entry = boat.past({ ...reported, documentIds: [photo] } as never, { title: 'Strainer leaks', target: vessel } as never)
    const other = await incident({ title: 'Water in the bilge', taskIds: [entry] })
    const old = await read(entry)
    expect(old).toMatchObject({ backfilled: true, documentIds: [photo], completion: { notes: reported.notes } })
    expect((await agent.call('list_incidents', { taskId: entry })).items.map((i: any) => i.id)).toEqual([other])
    const id = await incident({ title: old.title, startedOn: old.completion.serviceDate, summary: old.completion.notes, documentIds: old.documentIds })
    await destroy('delete_service_entry', { taskId: entry, expectedRevision: old.revision })
    expect(await agent.call('get_incident', { id })).toMatchObject({ summary: reported.notes, documentIds: [photo], status: 'open' })
  })

  it('becomes the open task again that it was, with what undoing drops put back', async () => {
    const [before, after] = [paper('Before'), paper('After')]
    const task = boat.create('shipkeeperTasks', { title: 'Strainer leaks', target: vessel, documentIds: [before] })
    await agent.call('complete_task', once({ taskId: task, expectedRevision: 1, completion: reported }))
    await agent.call('link_document', once({ ownerKind: 'task', ownerId: task, documentId: after }))
    const id = await incident({ title: 'Strainer leaks', taskIds: [task] })
    const old = await read(task)
    await destroy('undo_completion', { taskId: task, expectedRevision: old.revision })
    expect(await read(task)).toMatchObject({ state: 'pending', completion: null, documentIds: [before] })
    await edit(task, { notes: old.completion.notes })
    await agent.call('link_document', once({ ownerKind: 'task', ownerId: task, documentId: after }))
    expect(await read(task)).toMatchObject({ notes: reported.notes, documentIds: [before, after].sort() })
    expect((await agent.call('get_incident', { id })).taskIds).toEqual([task])
  })

  it('stays when a repair refers to it, with a title that says what it was', async () => {
    const entry = boat.past(reported as never, { title: 'Strainer repaired', target: vessel } as never)
    const repair = randomUUID()
    await agent.call('create_follow_up', once({ taskId: entry, id: repair, title: 'New gasket' }))
    await expect(destroy('delete_service_entry', { taskId: entry, expectedRevision: (await read(entry)).revision })).rejects.toThrow()
    await edit(entry, { title: 'Leak reported, no work done' })
    const id = await incident({ title: 'Strainer leaks', taskIds: [entry, repair] })
    expect((await agent.call('get_incident', { id })).taskIds).toHaveLength(2)
    expect(await read(entry)).toMatchObject({ title: 'Leak reported, no work done', state: 'completed' })
  })
})

describe('one that counted for a schedule', () => {
  const schedule = () => boat.schedule({ title: 'Clean the strainer', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } as never)
  const revision = async (id: string) => (await agent.call('run_read_tool', { tool: 'get_schedule', arguments: { id } })).revision
  const remove = async (id: string) => destroy('delete_service_entry', { taskId: id, expectedRevision: (await read(id)).revision })
  const next = (definitionId: string) => write('create_next_occurrence', { definitionId, notes: reported.notes })

  it.each([true, false])('goes, and the schedule brings the task with the old text, with an earlier service: %s', async (earlier) => {
    const id = schedule()
    if (earlier) boat.past({ serviceDate: '2025-01-10', dateQuality: 'actual' } as never, { definitionId: id })
    const entry = boat.past(reported as never, { definitionId: id })
    await remove(entry)
    if (!earlier) await write('set_schedule_baseline', { definitionId: id, expectedRevision: await revision(id), choice: 'dueNow' })
    const { created, task } = await next(id)
    expect([created, (await read(task.id)).notes]).toEqual([true, reported.notes])
  })

  it.each([true, false])('is settled with the task that is open already, with an earlier service: %s', async (earlier) => {
    const id = schedule()
    if (earlier) boat.past({ serviceDate: '2025-01-10', dateQuality: 'actual' } as never, { definitionId: id })
    const entry = boat.past(reported as never, { definitionId: id })
    const open = (await write('create_next_occurrence', { definitionId: id, notes: 'Bring the big wrench' })).task
    await remove(entry)
    const settle = (more: object) => read(open.id).then(async (t) => write('resolve_schedule_conflict', { definitionId: id, expectedRevision: await revision(id), taskRevision: t.revision, ...more }))
    if (earlier) {
      await settle({ resolution: 'reschedule' })
      const { created, task } = await next(id)
      expect([created, task.id]).toEqual([false, open.id])
      expect((await read(open.id)).notes).toBe('Bring the big wrench')
      await edit(open.id, { notes: `Bring the big wrench\n${reported.notes}` })
      expect((await read(open.id)).notes).toContain(reported.notes)
    } else {
      await settle({ resolution: 'cancelObsolete', reason: 'The service it followed was only a report' })
      await write('set_schedule_baseline', { definitionId: id, expectedRevision: await revision(id), choice: 'dueNow' })
      expect((await next(id)).created).toBe(true)
    }
  })
})
