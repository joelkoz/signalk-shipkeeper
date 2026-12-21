// Every transfer must survive losing the connection, or the toolkit itself, at any
// moment. Each of these is cut short around every one of its writes in turn and
// run again until it is done. The vessel must then hold what it holds after an
// undisturbed run: nothing missing, nothing twice and nothing else changed.
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { type LightVessel, startLightVessel } from './light-vessel.js'
import { sandboxOf } from './toolkit-boat.js'
import { Api, HOUR, Workspace, cleanUp, scratch, surprises } from './toolkit-helpers.js'

const vessels: LightVessel[] = []
afterAll(async () => {
  for (const v of vessels) await v.close()
  await cleanUp()
})
const ship = { kind: 'vessel' }
const on = (id: string) => ({ kind: 'component', id })
const quantity = { kind: 'runtime' }
const monthly = { kind: 'elapsed', interval: 1, unit: 'month' }
const NOW = Date.now()
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const done = (serviceDate: string, more = {}) => ({ serviceDate, dateQuality: 'actual', ...more })

class Crew extends Api {
  revision = async (type: string, id: string) => (await this.get(type, id)).revision
  schedule = (title: string, calendar: unknown = monthly, more = {}) => this.create('Definitions', { target: ship, ownProcedure: { title, calendar, ...more } })
  past = async (definitionId: string, completion: object) => (await this.call('recordService', { definitionId, completion })).task.id as string
  next = async (definitionId: string, more = {}) => (await this.call('createNextOccurrence', { definitionId, ...more })).task.id as string
  act = async (id: string, key: string, type: string, record: string, more = {}) => this.call(id, { [key]: record, expectedRevision: await this.revision(type, record), ...more })
  correct = (taskId: string, change: object) => this.act('correctService', 'taskId', 'Tasks', taskId, change)
  read = (meterId: string, hours: number, minutes: number) => this.call('recordReading', { meterId, physicalReading: hours * HOUR, observedAt: ago(minutes) })
  replaced = (meterId: string, final: number, minutes: number) =>
    this.act('confirmMeterReset', 'meterId', 'Meters', meterId, { kind: 'replacement', effectiveAt: ago(minutes), reason: 'New counter', finalCumulative: final * HOUR, initialPhysical: 0 })
  link = (ownerId: string, documentId: string) => this.call('linkDocument', { ownerKind: 'task', ownerId, documentId })
  paper = (title: string) => this.create('Documents', { title, type: 'invoice', sourceKind: 'external', locator: 'Binder' })
}
type Ids = Record<string, string>
interface Transfer {
  /** What was aboard when the sandbox was copied. Without it, this is a first installation. */
  aboard?(crew: Crew, ids: Ids): Promise<void>
  /** What the owner changes in the sandbox. */
  edit(sandbox: Crew, ids: Ids): Promise<void>
  /** What the crew does after the copy. */
  meanwhile?(crew: Crew, ids: Ids): Promise<void>
  answers: Record<string, string>
}

const transfers: Record<string, Transfer> = {
  'a first installation, with a unit whose model was corrected twice': {
    async edit(sandbox, ids) {
      const [system, place] = [await sandbox.create('Systems', { name: 'Deck' }), await sandbox.create('Locations', { name: 'Bow' })]
      ids.meter = await sandbox.create('Meters', { componentId: await sandbox.unit(), displayName: 'Hours', quantity, sourceMode: 'manual' })
      for (const m of ['W1', 'W2', 'W3']) {
        ids[m] = await sandbox.create('Models', { manufacturer: 'Acme', modelNumber: m })
        await sandbox.create('Templates', { modelId: ids[m], procedure: { title: `Oil ${m}`, calendar: monthly, usage: { quantity, interval: 100 * HOUR } } })
      }
      ids.winch = await sandbox.create('Components', { displayName: 'Winch', modelId: ids.W1, systemIds: [system], locationId: place })
      for (const [m, date, hours] of [['W1', '2026-01-10', 100], ['W2', '2026-03-10', 200], ['W3', '2026-05-10', 300]] as const) {
        if (m !== 'W1') await sandbox.act('changeComponentModel', 'componentId', 'Components', ids.winch!, { modelId: ids[m] })
        const { id } = (await sandbox.scheduleOf('Winch', `Oil ${m}`))!
        await sandbox.edit('Definitions', id, { meterId: ids.meter, severity: 'major' })
        await sandbox.past(id, done(date, { reading: { meterId: ids.meter, quality: 'actual', physicalReading: hours * HOUR } }))
      }
      await sandbox.read(ids.meter, 320, 10)
    },
    answers: {}
  },
  'service history that meets open work': {
    async aboard(crew, ids) {
      ids.paper = await crew.paper('Invoice')
      // A correction that moves open work, two services that make it obsolete, and one that completes it.
      for (const name of ['Wax', 'Grease', 'Flush']) ids[name] = await crew.schedule(name)
      ids.waxed = await crew.past(ids.Wax!, done('2026-06-01'))
      for (const name of ['Grease', 'Flush']) await crew.past(ids[name]!, done('2026-01-01'))
      ids.survey = await crew.schedule('Survey', { kind: 'fixedAnnual', firstDate: '2024-05-01' })
      ids.inspect = await crew.schedule('Inspect')
      await crew.past(ids.inspect, done('2026-08-01'))
    },
    async meanwhile(crew, ids) {
      for (const name of ['Wax', 'Grease', 'Flush']) await crew.next(ids[name]!)
    },
    async edit(sandbox, ids) {
      await sandbox.correct(ids.waxed!, { serviceDate: '2026-06-15' })
      for (const date of ['2026-05-01', '2026-06-01']) await sandbox.past(ids.Grease!, done(date))
      await sandbox.past(ids.Flush!, done('2026-05-01', { documentIds: [ids.paper] }))
      // Early work that satisfies none of the fixed dates, which takes a second request.
      await sandbox.correct(await sandbox.past(ids.survey!, done('2025-06-01')), { fixedDate: null })
      const task = await sandbox.next(ids.inspect!)
      await sandbox.edit('Tasks', task, { priority: 'high', notes: 'Bring a torch' })
      await sandbox.link(task, ids.paper!)
    },
    answers: { Wax: 'reschedule', Grease: 'cancelObsolete', Flush: 'completeExisting' }
  },
  'a replaced hour meter and the work it measures': {
    async aboard(crew, ids) {
      ids.meter = await crew.create('Meters', { componentId: await crew.unit(), displayName: 'Hours', quantity, sourceMode: 'manual' })
      await crew.read(ids.meter, 950, 90)
      ids.oil = await crew.create('Definitions', { target: ship, meterId: ids.meter, ownProcedure: { title: 'Oil', usage: { quantity, interval: 100 * HOUR } } })
      await crew.past(ids.oil, done('2026-06-01', { reading: { meterId: ids.meter, quality: 'actual', physicalReading: 900 * HOUR } }))
      await crew.call('updateGenerationSettings', { expectedRevision: (await crew.settings()).revision, enabled: true })
    },
    // A reading of the new counter that waits aboard.
    meanwhile: async (crew, ids) => void (await crew.read(ids.meter!, 1, 40)),
    async edit(sandbox, ids) {
      await sandbox.past(ids.oil!, done('2026-12-01', { reading: { meterId: ids.meter, quality: 'actual', physicalReading: 948 * HOUR } }))
      await sandbox.replaced(ids.meter!, 960, 60)
      await sandbox.read(ids.meter!, 60, 10)
      const other = await sandbox.create('Meters', { componentId: await sandbox.unit(), displayName: 'Generator', quantity, sourceMode: 'manual' })
      await sandbox.read(other, 5, 20)
    },
    answers: {}
  },
  'changes to units, jobs and terms': {
    async aboard(crew, ids) {
      const [system, place] = [await crew.create('Systems', { name: 'Deck' }), await crew.create('Locations', { name: 'Bow' })]
      const unit = { systemIds: [system], locationId: place }
      for (const m of ['W1', 'W2']) ids[m] = await crew.create('Models', { manufacturer: 'Acme', modelNumber: m })
      ids.template = await crew.create('Templates', { modelId: ids.W1, procedure: { title: 'Grease winch', calendar: monthly } })
      ids.winch = await crew.create('Components', { displayName: 'Winch', modelId: ids.W1, ...unit })
      ids.pump = await crew.create('Components', { displayName: 'Pump', modelId: null, ...unit })
      ids.seal = await crew.create('Components', { displayName: 'Seal', modelId: null, parentComponentId: ids.pump, ...unit })
      ids.move = await crew.create('Tasks', { title: 'Replace hose', target: on(ids.pump) })
      ids.drop = await crew.create('Tasks', { title: 'Tighten clamp', target: on(ids.pump) })
      ;[ids.quote, ids.bill] = [await crew.paper('Quote'), await crew.paper('Bill')]
      for (const title of ['Splice', 'Sew']) ids[title] = await crew.create('Tasks', { title, target: ship })
      await crew.link(ids.Splice!, ids.quote!)
      for (const name of ['Paused', 'Terms']) {
        ids[name] = await crew.schedule(name)
        await crew.past(ids[name]!, done('2026-01-01'))
      }
    },
    async meanwhile(crew, ids) {
      const winch = (await crew.scheduleOf('Winch', 'Grease winch')).id
      await crew.past(winch, done('2026-01-01'))
      for (const id of [winch, ids.Paused!, ids.Terms!]) await crew.next(id)
    },
    async edit(sandbox, ids) {
      await sandbox.act('changeComponentModel', 'componentId', 'Components', ids.winch!, { modelId: ids.W2 })
      const tasks = await Promise.all([[ids.move!, 'transfer'], [ids.drop!, 'cancel']].map(async ([taskId, action]) => ({ taskId, action, revision: await sandbox.revision('Tasks', taskId!) })))
      const { systemIds, locationId } = await sandbox.get('Components', ids.pump!)
      await sandbox.act('retireComponent', 'componentId', 'Components', ids.pump!, {
        removedOn: '2026-09-01', tasks, children: [{ componentId: ids.seal, revision: await sandbox.revision('Components', ids.seal!), action: 'transfer' }],
        replacement: { displayName: 'New pump', serialNumber: 'P2', systemIds, locationId }
      })
      await sandbox.act('completeTask', 'taskId', 'Tasks', ids.Splice!, { completion: done('2026-07-01', { documentIds: [ids.bill], cost: '12.50', currency: 'EUR' }) })
      await sandbox.act('cancelTask', 'taskId', 'Tasks', ids.Sew!, { reason: 'Not needed' })
      await sandbox.act('suspendSchedule', 'definitionId', 'Definitions', ids.Paused!)
      await sandbox.edit('Definitions', ids.Terms!, { ownProcedure: { title: 'Terms', calendar: { ...monthly, interval: 3 } } })
      const party = await sandbox.create('Parties', { kind: 'person', displayName: 'Pat' })
      await sandbox.call('recordService', { target: ship, title: 'Rigging check', completion: done('2026-03-01', { performerId: party, documentIds: [ids.quote] }) })
    },
    answers: { Winch: 'cancelTasks', Paused: 'cancelTask', Terms: 'apply' }
  }
}

/**
 * Everything aboard, without what differs between two runs of the same plan: the
 * moment of each write, and the IDs that the vessel made up itself.
 */
function essence(all: Awaited<ReturnType<Api['everything']>>, known: string) {
  const MOMENTS = /^(recordedAt|decidedAt|detectedAt|canceledAt|createdAt|dueNowAt|evaluatedAt)$/
  const UUID = /[0-9a-f]{8}-[0-9a-f-]{27}/g
  const own = new Set(known.match(UUID))
  const plain = (record: unknown) => JSON.stringify(record, (key, v) => (v !== null && MOMENTS.test(key) ? 'then' : v)).replace(UUID, (id) => (own.has(id) ? id : 'made aboard'))
  return Object.fromEntries(Object.entries(all.records).map(([type, records]) => [type, Object.values(records).map(plain).sort()]))
}

describe('an interruption around any write', () => {
  it.each(Object.entries(transfers))('loses and repeats nothing: %s', async (_, transfer) => {
    const vessel = await startLightVessel()
    vessels.push(vessel)
    const crew = new Crew(vessel.origin)
    const w = new Workspace(null)
    const ids: Ids = {}
    await transfer.aboard?.(crew, ids)
    if (transfer.aboard) await w.ok('pull', '--from', vessel.origin)
    const sandbox = new Crew((await sandboxOf(w)).origin)
    if (transfer.aboard) expect(await w.ok('populate', '--baseline')).toMatchObject({ failed: [], differences: [] })
    await transfer.meanwhile?.(crew, ids)
    await transfer.edit(sandbox, ids)
    const plan = async () => (await w.run('plan', '--to', vessel.origin)).out
    const asked = (await plan()).conflicts
    const file = existsSync(join(w.dir, 'decisions.json')) ? w.read('decisions.json') : { format: 2, decisions: {} }
    for (const c of asked) file.decisions[c.id].choose = transfer.answers[Object.keys(transfer.answers).find((name) => c.name.startsWith(name))!]
    for (const d of Object.values<any>(file.decisions)) if (d.choices.join() === 'vessel,sandbox' && !d.choose) d.choose = 'sandbox'
    w.write('decisions.json', file)
    const { id, unresolved, conflicts, destination } = await plan()
    expect([unresolved, conflicts.filter((c: any) => !c.decision)]).toEqual([0, []])

    const restore = vessel.save()
    const state = join(w.dir, '.shipkeeper/destinations')
    const journal = join(scratch('journal'), 'kept')
    const reset = () => {
      restore()
      rmSync(state, { recursive: true, force: true })
      if (existsSync(journal)) cpSync(journal, state, { recursive: true })
    }
    if (existsSync(state)) cpSync(state, journal, { recursive: true })
    const before = await crew.everything()
    const saved = w.read(`.shipkeeper/plans/${id}/plan.json`)
    const known = JSON.stringify([before, saved])
    const apply = () => w.run('apply', '--to', vessel.origin, '--plan', id, '--confirm', destination.id)
    const result = async (run: Awaited<ReturnType<typeof apply>>) => ({ code: run.code, failed: run.out?.failed, problems: run.out?.verification?.problems ?? run.out?.error ?? run.out?.state, aboard: essence(await crew.everything(), known) })

    vessel.disturb(null)
    const undisturbed = await result(await apply())
    const writes = [...vessel.writes]
    expect([undisturbed.code, undisturbed.failed, undisturbed.problems, surprises(before, await crew.everything(), saved)]).toEqual([0, [], [], []])
    expect(writes.length).toBeGreaterThan(3)

    for (const [index, write] of writes.entries()) {
      for (const how of ['killed before', 'killed after', 'cut off after'] as const) {
        reset()
        vessel.disturb({ at: index + 1, when: how.endsWith('before') ? 'before' : 'after', then: how.startsWith('killed') ? () => void w.running!.kill('SIGKILL') : undefined })
        let run = await apply()
        expect(vessel.isDisturbed()).toBe(false)
        expect(run.code === null, `${how} ${write}`).toBe(how.startsWith('killed'))
        for (let again = 0; run.code !== 0 && again < 2; again++) run = await apply()
        expect({ where: `${how} ${index + 1}: ${write}`, ...(await result(run)) }).toEqual({ where: expect.any(String), ...undisturbed })
      }
    }
    // A weak link, on which no command gets through without losing some reads.
    reset()
    vessel.disturb(null)
    vessel.dropReads(6)
    let run = await apply()
    for (let again = 0; run.code !== 0 && again < 2; again++) run = await apply()
    vessel.dropReads(0)
    expect(await result(run)).toEqual(undisturbed)
    expect(vessel.errors).toEqual([])
    expect(readFileSync(join(w.dir, 'decisions.json'), 'utf8')).not.toContain('vessel/missing')
  }, 240_000)
})
