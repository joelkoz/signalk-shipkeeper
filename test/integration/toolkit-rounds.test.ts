// What happens after the first transfer: later rounds in one workspace, plans
// that are out of date, interruptions followed by a different command, and
// changes the owner never saw.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Api, HOUR, Workspace } from './toolkit-helpers.js'
import { type Boat, cleanUpBoats, correct, done, killOn, newBoat, open, outcome, sandboxOf, toolsFor } from './toolkit-boat.js'

afterAll(cleanUpBoats)

describe('two rounds in one workspace', () => {
  let b: Boat
  let w: Workspace
  let sandbox: Api
  let tools: ReturnType<typeof toolsFor>
  let firstPlan: string
  beforeAll(async () => {
    b = await newBoat()
    w = new Workspace(b.server.token('writer'), { example: true })
    tools = toolsFor(w, b)
    sandbox = await sandboxOf(w)
    await w.ok('populate')
    const { out } = await tools.plan()
    firstPlan = out.id
    expect(outcome(await tools.apply(out.id))).toEqual(done)
  })

  it('keeps corrections made aboard when the same setup.json is applied again', async () => {
    const port = await b.vessel.named('Components', 'Port Engine')
    const raft = await b.vessel.named('Documents', 'Life raft certificate')
    await b.vessel.edit('Components', port.id, { serialNumber: 'P-ABOARD' })
    await w.ok('pull', '--from', b.proxy.origin)
    sandbox = await sandboxOf(w, 'rebuild')
    await w.ok('populate', '--baseline')
    expect((await tools.plan()).out).toMatchObject({ changes: 0, conflicts: [] })

    const again = await w.run('populate')
    expect(again.code).toBe(2)
    expect(again.out.written).toBe(0)
    expect(again.out.conflicts).toEqual([expect.objectContaining({ key: 'engine-port', group: 'serialNumber', vessel: 'P-ABOARD', sandbox: 'NL-1001' })])
    expect((await sandbox.get('Components', port.id)).serialNumber).toBe('P-ABOARD')
    // A change to the input since then still goes through.
    w.edit((i) => {
      i.components[0].serialNumber = 'P-ABOARD'
      i.documents.find((d: any) => d.key === 'doc-raft-certificate').locator = 'Red binder'
    })
    expect(await w.ok('populate')).toMatchObject({ written: 1, conflicts: [] })
    expect((await sandbox.get('Documents', raft.id)).locator).toBe('Red binder')
  })

  it('judges new edits against the newer pull, not the first transfer', async () => {
    const port = await b.vessel.named('Components', 'Port Engine')
    const starboard = await b.vessel.named('Components', 'Starboard Engine')
    // The sandbox returns to the value of the first round. That is an edit, not an old agreement.
    await sandbox.edit('Components', port.id, { serialNumber: 'NL-1001' })
    await b.vessel.edit('Components', starboard.id, { serialNumber: 'S-ABOARD' })
    const plan = await tools.plan()
    expect(open(plan)).toEqual([])
    expect(w.read(`.shipkeeper/plans/${plan.out.id}/plan.json`).changes.find((c: any) => c.name === 'Port Engine').values.serialNumber).toEqual({ from: 'P-ABOARD', to: 'NL-1001' })
    expect(plan.out.kept).toContainEqual(expect.objectContaining({ name: 'Starboard Engine', vessel: 'S-ABOARD' }))
    expect(outcome(await tools.apply(plan.out.id))).toEqual(done)
    expect((await b.vessel.get('Components', starboard.id)).serialNumber).toBe('S-ABOARD')
  })

  it('refuses a plan from an earlier round, or older than the last one started', async () => {
    const before = await b.vessel.everything()
    const old = await tools.apply(firstPlan)
    expect([old.code, old.out.error]).toEqual([1, expect.stringMatching(/out of date|another sandbox/)])
    const yard = await sandbox.named('Parties', 'Example Harbor Yard')
    await sandbox.edit('Parties', yard.id, { displayName: 'Name One' })
    const one = (await tools.plan()).out.id
    await sandbox.edit('Parties', yard.id, { displayName: 'Name Two' })
    const two = (await tools.plan()).out.id
    expect(await b.vessel.everything()).toEqual(before)
    expect(outcome(await tools.apply(two))).toEqual(done)
    await sandbox.edit('Parties', yard.id, { displayName: 'Name One' })
    const refused = await tools.apply(one)
    expect([refused.code, refused.out.error]).toEqual([1, expect.stringContaining('out of date')])
    expect((await b.vessel.get('Parties', yard.id)).displayName).toBe('Name Two')
  })

  it('refuses a plan when the reviewed sandbox changed, stopped or was rebuilt', async () => {
    const yard = await sandbox.named('Parties', 'Name One')
    const { out } = await tools.plan()
    await sandbox.edit('Parties', yard.id, { displayName: 'Name Three' })
    const before = await b.vessel.everything()
    expect((await tools.apply(out.id)).out.error).toContain('sandbox changed')
    await w.ok('sandbox', 'stop')
    expect((await tools.apply(out.id)).out.error).toContain('not running')
    await w.ok('sandbox', 'rebuild')
    expect((await tools.apply(out.id)).out.error).toContain('another sandbox')
    expect(await b.vessel.everything()).toEqual(before)
  })

  it('keeps a record removed aboard from coming back through setup.json', async () => {
    const id = w.read('.shipkeeper/keys.json').keys['sched-raft'].id
    const service = Object.values(await b.vessel.list('Tasks')).find((t) => t.definitionId === id)
    await b.vessel.call('deleteServiceEntry', { taskId: service.id, expectedRevision: service.revision })
    await b.vessel.call('removeRecord', { type: 'schedules', id, expectedRevision: (await b.vessel.get('Definitions', id)).revision })
    // Only the owner knows whether the crew deleted them.
    expect((await w.run('pull', '--from', b.proxy.origin)).out.details.join()).toContain('vessel/missing')
    w.decide({ 'vessel/missing': { choose: 'deleted' } })
    await w.ok('pull', '--from', b.proxy.origin)
    sandbox = await sandboxOf(w, 'rebuild')
    await w.ok('populate', '--baseline')
    const result = await w.run('populate')
    expect(result.out.conflicts.map((c: any) => [c.key, c.label])).toEqual(expect.arrayContaining([['sched-raft', 'removed'], ['svc-raft-2026', 'removed']]))
    expect((await sandbox.list('Definitions'))[id]).toBeUndefined()
  })
})

describe('an interruption followed by something else', () => {
  let b: Boat
  let w: Workspace
  let sandbox: Api
  let tools: ReturnType<typeof toolsFor>
  let pump: string
  beforeAll(async () => {
    b = await newBoat()
    w = new Workspace(b.server.token('writer'), { example: true })
    tools = toolsFor(w, b)
    sandbox = await sandboxOf(w)
    await w.ok('populate')
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    pump = (await sandbox.call('listServiceHistory', { search: 'raw water pump' })).items[0].task.id
  })

  it('writes the approved value, not the one from the interrupted plan', async () => {
    await correct(sandbox, pump, { cost: '111.00', currency: 'USD' })
    const first = await tools.plan()
    killOn(w, b, '/correct')
    expect((await tools.apply(first.out.id)).code).toBe(null)
    expect((await b.vessel.get('Tasks', pump)).completion.cost).toBe('640.00')

    // Both commands say that something was left over.
    const doubt = await tools.verify()
    expect([doubt.code, doubt.out.plan]).toEqual([2, first.out.id])
    expect(doubt.out.problems).toContainEqual(expect.stringContaining('no answer was received'))
    await correct(sandbox, pump, { cost: '222.00', currency: 'USD' })
    const second = await tools.plan()
    expect([second.code, second.out.interrupted.length]).toEqual([2, 1])
    expect(outcome(await tools.apply(second.out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', pump)).completion.cost).toBe('222.00')
    expect((await tools.verify()).code).toBe(0)
    expect((await tools.plan()).code).toBe(0)
  })

  it('does not use an answer in the wrong form', async () => {
    await correct(sandbox, pump, { cost: '300.00' })
    await correct(b.vessel, pump, { cost: '333.00' })
    await tools.plan()
    const id = `shipkeeperTasks/${pump}/cost`
    w.decide({ [id]: { choose: 'value', value: '444.00' } })
    const bad = await tools.plan()
    expect([bad.code, bad.out.unresolved]).toEqual([2, 1])
    expect(open(bad)[0].badAnswer).toContain("can't be used")
    expect(w.read('decisions.json').decisions[id]).toMatchObject({ choose: 'value', value: '444.00', problem: expect.any(String) })
    expect((await tools.apply(bad.out.id, '--partial')).out.done).toBe(0)
    expect((await b.vessel.get('Tasks', pump)).completion).toMatchObject({ cost: '333.00', currency: 'USD' })
    w.decide({ [id]: { choose: 'value', value: { amount: '444.00', currency: 'USD' } } })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', pump)).completion.cost).toBe('444.00')
  })

  it('applies the decision on outstanding work after stopping halfway', async () => {
    const own = await sandbox.create('Definitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Grease', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
    await sandbox.call('recordService', { definitionId: own, completion: { serviceDate: '2026-01-01', dateQuality: 'actual' } })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    const { task } = await b.vessel.call('createNextOccurrence', { definitionId: own })
    const decide = async () => {
      await tools.plan()
      w.decide({ [`shipkeeperDefinitions/${own}/outstanding`]: { choose: 'reschedule' } })
      const { code, out } = await tools.plan()
      expect([code, out.unresolved]).toEqual([0, 0])
      return out.id
    }
    // New evidence, then a correction to it. Each is recorded before its review is settled.
    const { task: late } = await sandbox.call('recordService', { definitionId: own, completion: { serviceDate: '2026-05-01', dateQuality: 'actual' } })
    for (const due of ['2026-06-01', '2026-06-15']) {
      if (due === '2026-06-15') await correct(sandbox, late.id, { serviceDate: '2026-05-15' })
      const plan = await decide()
      killOn(w, b, '/resolve')
      expect((await tools.apply(plan)).code).toBe(null)
      expect((await b.vessel.get('Definitions', own)).schedule.conflict).not.toBeNull()
      expect((await tools.verify()).code).toBe(2)
      expect(outcome(await tools.apply(plan))).toEqual(done)
      expect((await b.vessel.get('Definitions', own)).schedule.conflict).toBeNull()
      expect(await b.vessel.get('Tasks', task.id)).toMatchObject({ state: 'pending', due: { date: due } })
    }
  })

  it('asks about work that appears just before a correction', async () => {
    const own = await sandbox.create('Definitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Flush', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
    const { task } = await sandbox.call('recordService', { definitionId: own, completion: { serviceDate: '2026-01-01', dateQuality: 'actual' } })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    await correct(sandbox, task.id, { serviceDate: '2026-02-01' })
    const { out } = await tools.plan()
    // It lands after the comparison, while the toolkit looks at the schedule once more.
    b.proxy.once({ match: (method, path) => method === 'GET' && path.includes(`definitionId=${own}`), before: async () => void tools.meanwhile.push(`Tasks/${(await b.vessel.call('createNextOccurrence', { definitionId: own })).task.id}`) })
    const stopped = await tools.apply(out.id)
    expect([stopped.code, stopped.out.state]).toEqual([2, 'replanned'])
    expect(b.proxy.pending()).toBe(0)
    expect((await b.vessel.get('Definitions', own)).schedule.conflict).toBeNull()
    expect((await b.vessel.get('Tasks', task.id)).completion.serviceDate).toBe('2026-01-01')
    w.decide({ [`shipkeeperDefinitions/${own}/outstanding`]: { choose: 'reschedule' } })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
  })

  it('leaves out skipped work, and is done after it', async () => {
    const own = await sandbox.create('Definitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Polish', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
    await sandbox.call('recordService', { definitionId: own, completion: { serviceDate: '2026-01-01', dateQuality: 'actual' } })
    const { task } = await sandbox.call('createNextOccurrence', { definitionId: own })
    await sandbox.call('cancelTask', { taskId: task.id, expectedRevision: task.revision, action: 'skip', reason: 'Not needed' })
    const { out } = await tools.plan()
    expect(out.limits).toEqual([expect.stringContaining('Polish')])
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect((await tools.plan()).out.changes).toBe(0)
  })

  it('resumes a schedule suspended and resumed in the sandbox, even after stopping in between', async () => {
    const own = await b.vessel.create('Definitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Varnish', calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
    await b.vessel.call('recordService', { definitionId: own, completion: { serviceDate: '2026-01-01', dateQuality: 'actual' } })
    await b.vessel.call('createNextOccurrence', { definitionId: own })
    await w.ok('pull', '--from', b.proxy.origin)
    sandbox = await sandboxOf(w, 'rebuild')
    await w.ok('populate', '--baseline')
    const task = Object.values(await sandbox.list('Tasks')).find((t) => t.definitionId === own && t.state === 'pending')
    await sandbox.call('cancelTask', { taskId: task.id, expectedRevision: task.revision, action: 'suspend', reason: 'Wrong season' })
    await sandbox.call('resumeSchedule', { definitionId: own, expectedRevision: (await sandbox.get('Definitions', own)).revision })
    const { out } = await tools.plan()
    expect(readFileSync(out.path, 'utf8')).toContain('paused → active')
    killOn(w, b, '/resume')
    expect((await tools.apply(out.id)).code).toBe(null)
    expect((await b.vessel.get('Definitions', own)).status).toBe('suspended')
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect((await b.vessel.get('Definitions', own)).status).toBe('active')
  })

  it('says what the server answered when it keeps failing', async () => {
    await sandbox.edit('Parties', (await sandbox.named('Parties', 'Sam Example')).id, { displayName: 'Sam Changed' })
    const { out } = await tools.plan()
    b.proxy.fail((method, path) => method === 'PUT' && path.includes('Parties'), 500)
    const failed = await tools.apply(out.id)
    b.proxy.fail(null)
    expect([failed.code, failed.out.error]).toEqual([1, expect.stringContaining('HTTP 500')])
    expect(failed.out.error).not.toMatch(/connection .* was lost/)
    expect(outcome(await tools.apply(out.id))).toEqual(done)
  })
})

describe('retiring a unit that the crew is working on', () => {
  it('stops and asks when work appears aboard after the plan', async () => {
    const b = await newBoat()
    const w = new Workspace(b.server.token('writer'), { example: true })
    const tools = toolsFor(w, b)
    let sandbox = await sandboxOf(w)
    await w.ok('populate')
    const alternator = await sandbox.named('Components', 'Port Alternator')
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    const pending = Object.values(await sandbox.list('Tasks')).filter((t) => t.target.id === alternator.id && t.state === 'pending')
    await sandbox.call('retireComponent', { componentId: alternator.id, expectedRevision: alternator.revision, removedOn: '2026-08-01', tasks: pending.map((t) => ({ taskId: t.id, revision: t.revision, action: 'cancel' })) })
    const { out } = await tools.plan()
    expect(readFileSync(out.path, 'utf8')).toContain('also cancels: Read the alternator nameplate')
    let repair = ''
    b.proxy.once({
      match: (method, path) => method === 'GET' && path.endsWith('/retirement'),
      before: async () => void tools.meanwhile.push(`Tasks/${(repair = await b.vessel.create('Tasks', { title: 'Crew repair', target: { kind: 'component', id: alternator.id } }))}`)
    })
    const stopped = await tools.apply(out.id)
    tools.meanwhile.length = 0
    expect([stopped.code, stopped.out.state]).toEqual([2, 'replanned'])
    expect((await b.vessel.get('Tasks', repair)).state).toBe('pending')
    expect((await b.vessel.get('Components', alternator.id)).status).toBe('installed')
    w.decide({ [`shipkeeperComponents/${alternator.id}/lifecycle-retiring`]: { choose: 'sandbox' } })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect((await b.vessel.get('Tasks', repair)).state).toBe('canceled')

    // A unit retired with canceled jobs copies whole, and its removal date can still be corrected.
    await w.ok('pull', '--from', b.proxy.origin)
    sandbox = await sandboxOf(w, 'rebuild')
    expect(await w.ok('populate', '--baseline')).toMatchObject({ failed: [], differences: [] })
    expect((await sandbox.get('Tasks', repair)).state).toBe('canceled')
    expect((await tools.plan()).out.changes).toBe(0)
    await sandbox.edit('Components', alternator.id, { removedOn: '2026-08-15' })
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    expect((await b.vessel.get('Components', alternator.id)).removedOn).toBe('2026-08-15')
  })

  it('keeps reporting what a copy is missing', async () => {
    const b = await newBoat()
    const system = await b.vessel.create('Systems', { name: 'Deck' })
    await b.vessel.create('Systems', { name: 'Lost', parentSystemId: system })
    const w = new Workspace(b.server.token('writer'))
    await w.ok('pull', '--from', b.proxy.origin)
    // Something the sandbox refuses.
    const { id } = await w.ok('pull', '--from', b.proxy.origin)
    const file = `.shipkeeper/baselines/${id}.json`
    const baseline = w.read(file)
    baseline.dataset.records.shipkeeperSystems[system].values.name = ''
    w.write(file, baseline)
    await w.ok('sandbox', 'start')
    for (const already of [false, true]) {
      const { code, out } = await w.run('populate', '--baseline')
      expect({ code, already: out.already, failed: out.failed.length, skipped: out.skipped.length }).toEqual({ code: 2, already, failed: 1, skipped: 1 })
    }
  })
})

describe('history on a meter the schedule used before', () => {
  it('is entered without touching the schedule or creating false work', async () => {
    const b = await newBoat()
    const quantity = { kind: 'runtime' }
    const [old, now] = [await b.vessel.create('Meters', { componentId: await b.vessel.unit(), displayName: 'Old log', quantity, sourceMode: 'manual' }), await b.vessel.create('Meters', { componentId: await b.vessel.unit(), displayName: 'New meter', quantity, sourceMode: 'manual' })]
    const observedAt = new Date(Date.now() - HOUR * 1000).toISOString()
    await b.vessel.call('recordReading', { meterId: old, physicalReading: 5000 * HOUR, observedAt })
    await b.vessel.call('recordReading', { meterId: now, physicalReading: 50 * HOUR, observedAt })
    const schedule = await b.vessel.create('Definitions', { target: { kind: 'vessel' }, ownProcedure: { title: 'Oil', usage: { quantity, interval: 100 * HOUR } }, meterId: now })
    await b.vessel.call('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', cumulativeReading: 20 * HOUR })
    await b.vessel.call('updateGenerationSettings', { expectedRevision: (await b.vessel.settings()).revision, enabled: true })
    const w = new Workspace(b.server.token('writer'))
    const tools = toolsFor(w, b)
    await w.ok('pull', '--from', b.proxy.origin)
    const sandbox = await sandboxOf(w)
    await w.ok('populate', '--baseline')
    await sandbox.call('recordService', { definitionId: schedule, completion: { serviceDate: '2025-07-01', dateQuality: 'actual', reading: { meterId: old, quality: 'actual', physicalReading: 4000 * HOUR } } })
    const { out } = await tools.plan()
    b.proxy.writes.length = 0
    expect(outcome(await tools.apply(out.id))).toEqual(done)
    expect(b.proxy.writes).toHaveLength(1)
    expect((await b.vessel.get('Definitions', schedule)).meterId).toBe(now)
    const tasks = Object.values(await b.vessel.list('Tasks')).filter((t) => t.definitionId === schedule)
    expect(tasks.map((t) => [t.state, t.completion?.reading.meterId])).toEqual([['completed', old]])
  })
})
