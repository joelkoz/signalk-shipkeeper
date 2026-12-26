// A task that ShipKeeper raised aboard, seen by other clients and by the setup toolkit (D125).
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type Boat, cleanUpBoats, done, newBoat, open, outcome, sandboxOf, toolsFor } from './toolkit-boat.js'
import { type Api, Workspace } from './toolkit-helpers.js'

let b: Boat
beforeAll(async () => {
  b = await newBoat({ TZ: 'Etc/UTC' })
})
afterAll(cleanUpBoats)

const yearly = (title: string) => ({ target: { kind: 'vessel' }, severity: 'major', ownProcedure: { title, calendar: { kind: 'fixedAnnual', firstDate: '2020-05-01' } } })
const taskOf = async (api: Api, definitionId: string) => {
  const { id } = Object.values(await api.list('Tasks')).find((t) => t.definitionId === definitionId)!
  return api.get('Tasks', id)
}
/** As if every task had been on the list for so many days. */
async function age(days: number) {
  await b.server.stop()
  const db = new DatabaseSync(join(b.server.configDir, 'plugin-config-data', 'signalk-shipkeeper', 'shipkeeper.sqlite'))
  db.prepare('UPDATE tasks SET created_at = ?').run(new Date(Date.now() - days * 86_400_000).toISOString())
  db.close()
  await b.server.start()
}

it('D125: raises aboard, and the next rounds of the toolkit neither set it back nor ask about it', async () => {
  const { vessel } = b
  const [kept, chosen] = [await vessel.create('Definitions', yearly('Inspect the rudder')), await vessel.create('Definitions', yearly('Service the seacocks'))]
  expect(await vessel.call('runGeneration')).toMatchObject({ createdCount: 2, raisedCount: 0 })
  const w = new Workspace(b.server.token('writer'))
  const tools = toolsFor(w, b)
  await w.ok('pull', '--from', b.proxy.origin)
  let sandbox = await sandboxOf(w)
  await w.ok('populate', '--baseline')

  await age(31)
  expect(await vessel.call('previewGeneration')).toMatchObject({ raisedCount: 2 })
  expect(await vessel.call('runGeneration')).toMatchObject({ raisedCount: 2, reusedCount: 0 })
  const raised = await taskOf(vessel, kept)
  expect(raised).toMatchObject({ priority: 'high', priorityRaised: { afterDays: 30 } })
  // The copy is older, and has nothing to say about it.
  expect((await tools.plan()).out).toMatchObject({ changes: 0, conflicts: [], kept: [] })

  // A copy from afterwards shows what the owner chose. Its own edits go aboard as ever.
  await w.ok('pull', '--from', b.proxy.origin)
  sandbox = await sandboxOf(w, 'rebuild')
  expect(await w.ok('populate', '--baseline')).toMatchObject({ failed: [], differences: [] })
  expect((await sandbox.settings()).raisePriorityAfterDays).toBe(30)
  expect(await taskOf(sandbox, kept)).toMatchObject({ priority: 'normal', priorityRaised: null })
  expect((await tools.plan()).out).toMatchObject({ changes: 0, conflicts: [], kept: [] })
  await sandbox.edit('Tasks', (await taskOf(sandbox, kept)).id, { notes: 'Ask the yard first' })
  await sandbox.edit('Tasks', (await taskOf(sandbox, chosen)).id, { priority: 'urgent' })
  const plan = await tools.plan()
  expect(open(plan)).toEqual([])
  // Their own choice replaces the raised priority, so the mark goes with it.
  tools.meanwhile.push(`Tasks/${(await taskOf(vessel, chosen)).id}`)
  expect(outcome(await tools.apply(plan.out.id))).toEqual(done)
  expect(await taskOf(vessel, kept)).toMatchObject({ notes: 'Ask the yard first', priority: 'high', priorityRaised: raised.priorityRaised })
  expect(await taskOf(vessel, chosen)).toMatchObject({ priority: 'urgent', priorityRaised: null })
  expect((await tools.plan()).out).toMatchObject({ changes: 0, conflicts: [], kept: [] })
})
