// Whatever the toolkit tells a person to do has to work. Each of these provokes a
// message, does what it says, and checks that the problem is gone.
import { readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanUpBoats, done, newBoat, outcome, sandboxOf, toolsFor } from './toolkit-boat.js'
import { type Api, HOUR, Workspace } from './toolkit-helpers.js'

afterAll(cleanUpBoats)
const vessel = { kind: 'vessel' }
const runtime = { kind: 'runtime' }
const hours = (value: number) => ({ value, unit: 'h' })
const monthly = { kind: 'elapsed', interval: 1, unit: 'month' }
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const revision = async (api: Api, type: string, id: string) => (await api.get(type, id)).revision
const act = async (api: Api, operation: string, key: string, type: string, id: string, more = {}) => api.call(operation, { [key]: id, expectedRevision: await revision(api, type, id), ...more })
const remove = async (api: Api, type: string, collection: string, id: string) => api.call('removeRecord', { type: collection, id, expectedRevision: await revision(api, type, id) })
const replaced = (api: Api, meterId: string, at: string, final: number) => act(api, 'confirmMeterReset', 'meterId', 'Meters', meterId, { kind: 'replacement', effectiveAt: at, reason: 'New', finalCumulative: final * HOUR, initialPhysical: 0 })
const enter = (api: Api, meterId: string, value: number, at: string) => api.call('recordReading', { meterId, physicalReading: value * HOUR, observedAt: at })

describe('what populate says about a difference', () => {
  let w: Workspace
  let sandbox: Api
  const input: any = { format: 1, systems: [{ key: 'deck', name: 'Deck' }, { key: 'hull', name: 'Hull' }], locations: [{ key: 'bow', name: 'Bow' }] }
  const entry = (list: string, key: string) => (input[list] ??= []).find((r: any) => r.key === key)
  const add = (list: string, record: any) => ((input[list] ??= []).push(record), record)
  const drop = (list: string, key: string) => (input[list] = input[list].filter((r: any) => r.key !== key))
  const id = (key: string) => w.read('.shipkeeper/keys.json').keys[key].id as string
  const actual = async (key: string) => {
    const [, unit, template] = id(key).split(':')
    return template ? (Object.values(await sandbox.list('Definitions')) as any[]).find((d) => d.target.id === unit && d.templateId === template).id : id(key)
  }
  const populate = async () => {
    w.write('setup.json', input)
    return w.run('populate')
  }
  const fine = async () => {
    const { code, out, text } = await populate()
    expect({ code, conflicts: out?.conflicts, failed: out?.failed, held: out?.held, text }).toEqual({ code: 0, conflicts: [], failed: [], held: [], text })
  }
  /** Expects exactly one question, with this advice. */
  const told = async (advice: string) => {
    const { code, out } = await populate()
    expect([code, out.conflicts.map((c: any) => c.reason)]).toEqual([2, [expect.stringContaining(advice)]])
    return out.conflicts[0]
  }
  const unit = (key: string, more = {}) => add('components', { key, name: key, location: 'bow', systems: ['deck'], ...more })
  const own = (key: string, more = {}) => add('schedules', { key, target: vessel, title: key, calendar: monthly, ...more })
  const next = async (key: string) => (await sandbox.call('createNextOccurrence', { definitionId: await actual(key) })).task
  const did = (key: string, schedule: string, serviceDate = '2026-01-01', more = {}) => add('services', { key, schedule, serviceDate, dateQuality: 'actual', ...more })

  beforeAll(async () => {
    w = new Workspace(null)
    w.write('setup.json', input)
    sandbox = await sandboxOf(w)
    await fine()
  })

  it('a value changed in both: make them agree', async () => {
    const pat = add('parties', { key: 'pat', kind: 'person', name: 'Pat' })
    await fine()
    pat.name = 'Pat A'
    await sandbox.edit('Parties', id('pat'), { displayName: 'Pat B' })
    await told('Make the two agree')
    pat.name = 'Pat B'
    await fine()
  })
  it('a value changed in the webapp: leave the field out', async () => {
    const winch = unit('winch', { serialNumber: 'A' })
    await fine()
    await sandbox.edit('Components', id('winch'), { serialNumber: 'B' })
    await told('Leaving the field out')
    delete winch.serialNumber
    await fine()
    expect((await sandbox.get('Components', id('winch'))).serialNumber).toBe('B')
  })
  it('a record removed in the webapp: take it out, or give it a new key', async () => {
    for (const key of ['sam', 'kim']) add('parties', { key, kind: 'person', name: key })
    await fine()
    for (const key of ['sam', 'kim']) await remove(sandbox, 'Parties', 'parties', id(key))
    expect((await populate()).out.conflicts.map((c: any) => c.reason)).toEqual(Array(2).fill(expect.stringContaining('give it a new key')))
    drop('parties', 'sam')
    entry('parties', 'kim').key = 'kim-2'
    await fine()
  })
  it('a record like one made in the webapp: add its ID, or tell them apart', async () => {
    const made = await sandbox.create('Parties', { kind: 'person', displayName: 'Alex' })
    const alex = add('parties', { key: 'alex', kind: 'person', name: 'Alex' })
    expect((await told('"id":')).reason).toContain(made)
    alex.name = 'Alex the second'
    await fine()
    const other = await sandbox.create('Parties', { kind: 'person', displayName: 'Robin' })
    const robin = add('parties', { key: 'robin', kind: 'organization', name: 'Robin' })
    await told(other)
    robin.id = other
    await fine()
    expect((await sandbox.get('Parties', other)).kind).toBe('organization')
  })
  it('another file for a document: a new key and title', async () => {
    writeFileSync(join(w.dir, 'a.txt'), 'first')
    writeFileSync(join(w.dir, 'b.txt'), 'second')
    const manual = add('documents', { key: 'manual', title: 'Manual', type: 'manual', file: 'a.txt' })
    await fine()
    manual.file = 'b.txt'
    await told('a new key and another title')
    Object.assign(manual, { key: 'manual-2', title: 'Manual, second edition' })
    await fine()
  })
  it('a service of another schedule, or that follows another one: delete it and use a new key', async () => {
    for (const key of ['port', 'starboard']) own(key)
    const service = did('oil', 'port')
    const job = add('services', { key: 'job', target: vessel, title: 'Job', serviceDate: '2026-02-01', dateQuality: 'actual' })
    add('services', { key: 'first', target: vessel, title: 'First', serviceDate: '2026-01-01', dateQuality: 'actual' })
    await fine()
    for (const [entry, change, key] of [[service, { schedule: 'starboard' }, 'oil-2'], [job, { followUpOf: 'first' }, 'job-2']] as const) {
      Object.assign(entry, change)
      await told('a new key')
      await act(sandbox, 'deleteServiceEntry', 'taskId', 'Tasks', id(entry.key))
      entry.key = key
      await fine()
    }
    expect((await sandbox.get('Tasks', id('job-2'))).followUpOfTaskId).toBe(id('first'))
  })
  it('hour meters: list the change, leave it out, or settle what waits', async () => {
    const meter = (key: string) => add('meters', { key, name: key, component: unit(`${key}-unit`).key, quantity: runtime, sourceMode: 'manual', currentReading: { ...hours(1000), observedAt: ago(900) } })
    const change = (at: string, final: number) => ({ kind: 'replacement', effectiveAt: at, reason: 'New', finalCumulative: hours(final), initialPhysical: hours(0) })
    const [low, listed, left, waiting, order] = ['low', 'listed', 'left', 'waiting', 'order'].map(meter)
    const at = ago(800)
    for (const m of [listed, left]) m.changes = [change(ago(850), 1000)]
    await fine()
    // A meter stays with its equipment (D17).
    low.component = unit('spare').key
    await told('only a replacement moves it')
    low.component = 'low-unit'
    await fine()

    low.currentReading = { ...hours(5), observedAt: ago(700) }
    await told('list that under changes')
    low.changes = [change(at, 1001)]
    await fine()
    expect((await sandbox.get('Meters', id('low'))).cumulativeReading).toBe(1006 * HOUR)

    for (const m of [listed, left]) {
      await replaced(sandbox, id(m.key), at, 1010)
      m.currentReading = { ...hours(7), observedAt: ago(600) }
      await told('List that change under changes, or leave changes out')
      if (m === listed) m.changes.push(change(at, 1010))
      else delete m.changes
      await fine()
      expect((await sandbox.get('Meters', id(m.key))).cumulativeReading).toBe(1017 * HOUR)
    }

    expect((await enter(sandbox, id('waiting'), 3, ago(500))).status).toBe('held')
    waiting.currentReading = { ...hours(1001), observedAt: ago(400) }
    await told('Settle it in the webapp')
    await act(sandbox, 'dismissHeldReadings', 'meterId', 'Meters', id('waiting'))
    await fine()

    await replaced(sandbox, id('order'), ago(300), 1010)
    order.changes = [change(ago(350), 1005)]
    await told("Leave changes out to keep the sandbox's")
    delete order.changes
    await fine()
  })
  it('a reading without a total: settle it, or leave it out', async () => {
    add('meters', { key: 'gen', name: 'gen', component: unit('gen-unit').key, quantity: runtime, sourceMode: 'manual', currentReading: { ...hours(600), observedAt: ago(90) } })
    const job = add('tasks', { key: 'gen-job', title: 'Change filter', target: vessel })
    await fine()
    const at = ago(10)
    // The sandbox keeps this machine's calendar, so the date is a local one.
    const day = new Date(at).toLocaleDateString('sv')
    await act(sandbox, 'completeTask', 'taskId', 'Tasks', id('gen-job'), { completion: { serviceDate: day, dateQuality: 'actual', reading: { meterId: id('gen'), quality: 'actual', physicalReading: 5 * HOUR, observedAt: at }, updateCurrentMeter: true } })
    drop('tasks', 'gen-job')
    const service = add('services', { key: 'gen-done', id: id('gen-job'), title: job.title, target: vessel, serviceDate: day, dateQuality: 'actual', reading: { meter: 'gen', quality: 'actual', ...hours(5) } })
    await told('leave the reading out')
    delete service.reading
    await fine()
  })
  it('open work: make the change in the webapp', async () => {
    for (const key of ['terms', 'paused', 'evidence', 'bound']) own(key, key === 'bound' ? { calendar: undefined, usage: { quantity: runtime, interval: hours(100) }, meter: 'low' } : {})
    for (const key of ['terms', 'paused', 'evidence']) did(`${key}-1`, key)
    did('bound-1', 'bound', '2026-01-01', { reading: { quality: 'actual', ...hours(10), counter: 'original' } })
    await fine()
    for (const key of ['terms', 'paused', 'evidence', 'bound']) await next(key)

    // New wording alone needs no decision about the open task, which takes the new wording (D34).
    entry('schedules', 'terms').title = 'New terms'
    await fine()
    expect((await sandbox.get('Definitions', id('terms'))).procedure.title).toBe('New terms')
    // A new interval does.
    const every2 = { kind: 'elapsed', interval: 2, unit: 'month' }
    entry('schedules', 'terms').calendar = every2
    await told('Make this change in the sandbox')
    const { procedure, revision: at } = await sandbox.get('Definitions', id('terms'))
    const [affected] = await sandbox.call('reviewScheduleChange', { definitionId: id('terms'), procedure: { ...procedure, calendar: every2 } })
    await sandbox.call('changeSchedule', { definitionId: id('terms'), expectedRevision: at, procedure: { ...procedure, calendar: every2 }, tasks: [{ taskId: affected.task.taskId, revision: affected.task.revision, action: 'keep' }] })
    await fine()

    entry('schedules', 'paused').paused = true
    await told('Make this change in the sandbox')
    const task = (Object.values(await sandbox.list('Tasks')) as any[]).find((t) => t.definitionId === id('paused') && t.state === 'pending')
    await act(sandbox, 'cancelTask', 'taskId', 'Tasks', task.id, { action: 'suspend', reason: 'Winter' })
    await fine()

    did('evidence-2', 'evidence', '2026-05-01')
    await told('take it out of setup.json')
    const { outcome: waits } = await sandbox.call('recordService', { definitionId: id('evidence'), completion: { serviceDate: '2026-05-01', dateQuality: 'actual' } })
    expect(waits).toBe('reviewRequired')
    drop('services', 'evidence-2')
    await fine()
    // That review is still open, and more evidence has to wait for it.
    did('evidence-3', 'evidence', '2026-06-01')
    await told('waits for a decision')
    const waiting = await sandbox.get('Definitions', id('evidence'))
    await sandbox.call('resolveScheduleConflict', { definitionId: id('evidence'), expectedRevision: waiting.revision, taskRevision: await revision(sandbox, 'Tasks', waiting.schedule.conflict.taskId), resolution: 'cancelObsolete', reason: 'Done' })
    await fine()

    entry('schedules', 'bound').meter = 'left'
    delete entry('services', 'bound-1').reading
    await told('Finish or cancel that task')
    const bound = (Object.values(await sandbox.list('Tasks')) as any[]).find((t) => t.definitionId === id('bound') && t.state === 'pending')
    await act(sandbox, 'cancelTask', 'taskId', 'Tasks', bound.id, { action: 'skip', reason: 'x' })
    await fine()
  })
  it('a schedule on another meter in the sandbox: use that meter', async () => {
    const usage = { quantity: runtime, interval: hours(100) }
    own('rebound', { calendar: undefined, usage, meter: 'order' })
    await fine()
    await sandbox.edit('Definitions', id('rebound'), { meterId: id('waiting') })
    const service = did('rebound-1', 'rebound', '2026-01-01', { reading: { quality: 'actual', ...hours(10), counter: 'original' } })
    const { out } = await populate()
    expect(out.conflicts.map((c: any) => c.reason)).toContainEqual(expect.stringContaining('Use that meter for it in setup.json too'))
    entry('schedules', 'rebound').meter = 'waiting'
    delete service.reading.counter
    await fine()
  })
  it('units: retire them, or change their model, in the webapp', async () => {
    for (const key of ['m1', 'm2']) add('models', { key, manufacturer: 'Acme', modelNumber: key })
    add('recommendations', { key: 'grease', model: 'm1', title: 'Grease', calendar: monthly })
    for (const key of ['going', 'changing', 'kept']) unit(key, { model: 'm1' })
    for (const key of ['changing', 'kept']) add('schedules', { key: `${key}-grease`, component: key, recommendation: 'grease' })
    did('changing-1', 'changing-grease')
    await fine()
    const repair = await sandbox.create('Tasks', { title: 'Repair', target: { kind: 'component', id: id('going') } })
    entry('components', 'going').retired = { on: '2026-06-01' }
    await told('Make this change in the sandbox')
    await act(sandbox, 'retireComponent', 'componentId', 'Components', id('going'), { removedOn: '2026-06-01', children: [], tasks: [{ taskId: repair, revision: 1, action: 'cancel' }] })
    await fine()

    const task = await next('changing-grease')
    entry('components', 'changing').model = 'm2'
    drop('schedules', 'changing-grease')
    drop('services', 'changing-1')
    await told('Make this change in the sandbox')
    await act(sandbox, 'changeComponentModel', 'componentId', 'Components', id('changing'), { modelId: id('m2'), tasks: [{ taskId: task.id, revision: task.revision, action: 'cancel' }] })
    await fine()

    await act(sandbox, 'changeComponentModel', 'componentId', 'Components', id('kept'), { modelId: id('m2') })
    delete entry('components', 'kept').model
    const schedule = entry('schedules', 'kept-grease')
    Object.assign(schedule, { priority: 'high' })
    entry('components', 'kept').model = 'm1'
    const { out } = await populate()
    expect(out.conflicts.map((c: any) => c.reason)).toEqual(expect.arrayContaining([expect.stringContaining('take the change out'), expect.stringContaining('Make the two agree')]))
    delete schedule.priority
    drop('schedules', 'kept-grease')
    entry('components', 'kept').model = 'm2'
    await fine()
  })
  it('places: give a removed one a new key, and untangle a circle', async () => {
    for (const key of ['shed', 'aft', 'fore']) add('locations', { key, name: key })
    await fine()
    await remove(sandbox, 'Locations', 'locations', id('shed'))
    unit('box', { location: 'shed' })
    const { out } = await populate()
    expect(out.conflicts.map((c: any) => c.reason)).toContainEqual(expect.stringContaining('give the removed record a new key'))
    entry('locations', 'shed').key = 'shed-2'
    entry('components', 'box').location = 'shed-2'
    await fine()

    entry('locations', 'aft').parent = 'fore'
    await sandbox.edit('Locations', id('fore'), { parentLocationId: id('aft') })
    await told('Leave this field out')
    delete entry('locations', 'aft').parent
    await fine()
  })
  it('a unit left without a system: make the two agree', async () => {
    const tank = unit('tank', { systems: ['deck', 'hull'] })
    await fine()
    tank.systems = ['hull']
    await sandbox.edit('Components', id('tank'), { systemIds: [id('deck')] })
    await told('Make the two agree')
    await sandbox.edit('Components', id('tank'), { systemIds: [id('hull')] })
    await fine()
  })
  it('links that only a new sandbox can record: rebuild it', async () => {
    unit('old', { retired: {} })
    own('aimed')
    const advice = () => populate().then(({ code, out }) => [code, out.conflicts.map((c: any) => [c.key, c.reason])])
    await fine()
    unit('new', { replaces: 'old' })
    add('components', { key: 'part', name: 'part', parent: 'new', location: 'bow', systems: ['deck'] })
    // Asked before the unit is entered without its link, and what belongs to it waits.
    expect(await advice()).toEqual([2, [['new', expect.stringContaining('run sandbox rebuild, then populate')]]])
    expect(Object.values(await sandbox.list('Components')).some((c: any) => ['new', 'part'].includes(c.displayName))).toBe(false)
    entry('schedules', 'aimed').target = { kind: 'system', key: 'deck' }
    Object.assign(entry('recommendations', 'grease'), { model: 'm2' })
    for (const s of [...input.schedules]) if (s.recommendation === 'grease') drop('schedules', s.key)
    expect(await advice()).toEqual([2, expect.arrayContaining(['new', 'aimed', 'grease'].map((key) => [key, expect.stringContaining('run sandbox rebuild, then populate')]))])
    sandbox = await sandboxOf(w, 'rebuild')
    await fine()
    await fine()
    expect((await sandbox.get('Components', id('new'))).replacesId).toBe(id('old'))
  })
})

describe('what populate says about a copy of the vessel', () => {
  it('keeps every field that setup.json leaves out, and corrects links where the vessel has them', async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const v = b.vessel
    const [system, place] = [await v.create('Systems', { name: 'Cooling' }), await v.create('Locations', { name: 'Engine room' })]
    const unit = { systemIds: [system], locationId: place }
    const old = await v.create('Components', { displayName: 'Pump', serialNumber: 'A', ...unit })
    const { replacementId } = await v.call('retireComponent', { componentId: old, expectedRevision: 1, removedOn: '2026-06-01', replacement: { serialNumber: 'B' } })
    const gone = await v.create('Components', { displayName: 'Heater', ...unit })
    await act(v, 'retireComponent', 'componentId', 'Components', gone, { removedOn: '2026-05-01' })
    const manual = await v.create('Documents', { title: 'Manual', type: 'manual', sourceKind: 'external', locator: 'Shelf' })
    const [m1, m2] = [await v.create('Models', { manufacturer: 'Acme', modelNumber: 'M1' }), await v.create('Models', { manufacturer: 'Acme', modelNumber: 'M2' })]
    const usage = { quantity: runtime, interval: 100 * HOUR }
    const advice = await v.create('Templates', { modelId: m1, procedure: { title: 'Oil', calendar: monthly, usage } })
    await v.call('linkDocument', { ownerKind: 'template', ownerId: advice, documentId: manual, section: '4.2' })
    const meter = await v.create('Meters', { componentId: replacementId, displayName: 'Hours', quantity: runtime, sourceMode: 'manual' })
    await enter(v, meter, 1000, ago(90))
    await replaced(v, meter, ago(60), 1000)
    const own = await v.create('Definitions', { target: vessel, meterId: meter, ownProcedure: { title: 'Filter', calendar: monthly, usage } })
    await act(v, 'setScheduleBaseline', 'definitionId', 'Definitions', own, { choice: 'baseline', date: '2026-01-01', dateQuality: 'estimated', cumulativeReading: 10 * HOUR, usageQuality: 'estimated' })
    const today = new Date().toISOString().slice(0, 10)
    const [{ id: offsetId }] = await v.call('listMeterOffsets', { meterId: meter })
    const { task } = await v.call('recordService', { definitionId: own, completion: { serviceDate: today, dateQuality: 'actual', reading: { meterId: meter, quality: 'actual', physicalReading: 2 * HOUR, offsetId } } })
    const due = { date: '2027-01-01', meterId: meter, usage: 2000 * HOUR }
    const job = await v.create('Tasks', { title: 'Repaint', target: vessel, due })

    const w = new Workspace(b.server.token('writer'))
    const tools = toolsFor(w, b)
    await w.ok('pull', '--from', b.proxy.origin)
    const sandbox = await sandboxOf(w)
    await w.ok('populate', '--baseline')
    const before = await sandbox.everything()
    // Names each record by its ID, and gives no more than the form of setup.json asks for.
    const input: any = {
      format: 1, systems: [{ key: 's', id: system, name: 'Cooling' }], locations: [{ key: 'l', id: place, name: 'Engine room' }],
      documents: [{ key: 'doc', id: manual, title: 'Manual', type: 'manual', locator: 'Shelf' }],
      models: [{ key: 'm1', id: m1, manufacturer: 'Acme', modelNumber: 'M1' }, { key: 'm2', id: m2, manufacturer: 'Acme', modelNumber: 'M2' }],
      recommendations: [{ key: 'rec', id: advice, model: 'm1', title: 'Oil', calendar: monthly, sources: [{ document: 'doc' }] }],
      meters: [{ key: 'm', id: meter, name: 'Hours', component: 'pump', quantity: runtime, sourceMode: 'manual' }],
      components: [{ key: 'pump', id: replacementId, name: 'Pump', location: 'l', systems: ['s'] }, { key: 'heater', id: gone, name: 'Heater', location: 'l', systems: ['s'], retired: {} }],
      schedules: [{ key: 'own', id: own, target: vessel, title: 'Filter', usage: { quantity: runtime, interval: hours(100) }, baseline: { choice: 'baseline', date: '2026-01-01' } }],
      services: [{ key: 'filter', id: task.id, title: 'Filter', target: vessel, serviceDate: today, dateQuality: 'actual', reading: { meter: 'm', quality: 'actual', ...hours(2) } }],
      tasks: [{ key: 'job', id: job, title: 'Repaint', target: vessel, due: { date: '2027-01-01' } }]
    }
    const populate = async () => (w.write('setup.json', input), w.run('populate'))
    const first = await populate()
    expect([first.code, first.out.conflicts, first.out.requests, first.out.error, first.out.details]).toEqual([0, [], 0, undefined, undefined])
    expect(await sandbox.everything()).toEqual(before)
    // An edit changes only what it names, and null clears.
    input.components[0].name = 'Raw water pump'
    input.tasks[0].due = { date: null }
    input.components[1].retired = { on: null }
    expect((await populate()).out).toMatchObject({ conflicts: [], failed: [], written: 3 })
    expect((await sandbox.get('Tasks', job)).due).toMatchObject({ usage: 2000 * HOUR })
    expect((await sandbox.get('Tasks', job)).due.date ?? null).toBeNull()
    expect(await sandbox.get('Components', replacementId)).toMatchObject({ displayName: 'Raw water pump', replacesId: old, serialNumber: 'B' })

    // What the vessel has already is corrected there, or left as it is.
    const reasons = async () => (await populate()).out.conflicts.map((c: any) => [c.key, c.reason])
    input.components.push({ key: 'heater-2', name: 'Heater 2', location: 'l', systems: ['s'], replaces: 'heater' })
    expect(await reasons()).toEqual([['heater-2', expect.stringContaining('Leave replaces out')]])
    delete input.components[2].replaces
    input.components[0].replaces = 'heater'
    expect(await reasons()).toEqual([['pump', expect.stringContaining('Leave replaces out')]])
    delete input.components[0].replaces
    input.recommendations[0].model = 'm2'
    input.schedules[0].target = { kind: 'system', key: 's' }
    expect(await reasons()).toEqual(expect.arrayContaining([['rec', expect.stringContaining('Put the old model back')], ['own', expect.stringContaining('Put the old target back')]]))
    input.recommendations[0].model = 'm1'
    input.schedules[0].target = vessel
    input.recommendations.push({ key: 'rec-2', model: 'm2', title: 'Oil', calendar: monthly })
    input.schedules.push({ key: 'own-2', target: { kind: 'system', key: 's' }, title: 'Filter', calendar: monthly })
    expect((await populate()).code).toBe(0)

    // A service that counts toward the wrong schedule is entered again, aboard and here.
    const filter = input.services[0]
    Object.assign(filter, { schedule: 'own-2', target: undefined, reading: undefined })
    expect(await reasons()).toEqual([['filter', expect.stringContaining('Delete it there')]])
    await act(v, 'deleteServiceEntry', 'taskId', 'Tasks', task.id)
    delete filter.id
    filter.key = 'filter-2'
    await w.ok('pull', '--from', b.proxy.origin)
    await w.ok('sandbox', 'rebuild')
    await w.ok('populate', '--baseline')
    const again = await populate()
    expect([again.code, again.out.conflicts]).toEqual([0, []])
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
  })

  it('asks for the counter of a service if the date leaves it open, and takes the answer', async () => {
    const b = await newBoat({ TZ: 'Etc/UTC' })
    const [systemId, locationId] = [await b.vessel.create('Systems', { name: 'Power' }), await b.vessel.create('Locations', { name: 'Hold' })]
    const engine = await b.vessel.create('Components', { displayName: 'Engine', systemIds: [systemId], locationId })
    const meter = await b.vessel.create('Meters', { componentId: engine, displayName: 'Hours', quantity: runtime, sourceMode: 'manual' })
    await enter(b.vessel, meter, 1000, ago(90))
    const at = ago(60)
    await replaced(b.vessel, meter, at, 1000)
    const w = new Workspace(b.server.token('writer'))
    await w.ok('pull', '--from', b.proxy.origin)
    const sandbox = await sandboxOf(w)
    await w.ok('populate', '--baseline')
    const service: any = { key: 'x', title: 'Filter', target: vessel, serviceDate: at.slice(0, 10), dateQuality: 'actual', reading: { meter: 'm', quality: 'actual', ...hours(3) } }
    const input = {
      format: 1, systems: [{ key: 's', id: systemId, name: 'Power' }], locations: [{ key: 'l', id: locationId, name: 'Hold' }],
      components: [{ key: 'e', id: engine, name: 'Engine', location: 'l', systems: ['s'] }],
      meters: [{ key: 'm', id: meter, name: 'Hours', component: 'e', quantity: runtime, sourceMode: 'manual' }], services: [service]
    }
    w.write('setup.json', input)
    const asked = await w.run('populate')
    expect([asked.code, asked.out.details]).toEqual([1, [expect.stringMatching(/x · reading\.counter: .*Use one of: original, /)]])
    service.reading.counter = asked.out.details[0].split('original, ')[1]
    w.write('setup.json', input)
    expect((await w.ok('populate')).written).toBe(1)
    expect((Object.values(await sandbox.list('Tasks')) as any[])[0].completion.reading.cumulativeReading).toBe(1003 * HOUR)
  })
})

describe('what the other commands say', () => {
  it('shows at plan and apply what never got into the sandbox', async () => {
    const b = await newBoat()
    const w = new Workspace(b.server.token('writer'))
    const unit = { key: 'old', name: 'Old', location: 'bow', systems: ['deck'], model: 'm', retired: {} }
    const input: any = {
      format: 1, systems: [{ key: 'deck', name: 'Deck' }], locations: [{ key: 'bow', name: 'Bow' }], components: [unit],
      models: [{ key: 'm', manufacturer: 'Acme', modelNumber: 'M1' }], recommendations: [{ key: 'advice', model: 'm', title: 'Oil', calendar: monthly }]
    }
    w.write('setup.json', input)
    await sandboxOf(w)
    await w.ok('populate')
    // What validate read counts too, also once the entry is gone.
    const paper = { key: 'paper', title: 'Paper', type: 'invoice', locator: 'Shelf' }
    w.write('setup.json', { ...input, documents: [paper] })
    await w.ok('populate')
    w.write('setup.json', { ...input, documents: [{ ...paper, private: true }] })
    await w.ok('validate')
    w.write('setup.json', input)
    const refusal = await w.run('plan', '--to', b.proxy.origin)
    expect([refusal.code, refusal.out.error]).toEqual([1, expect.stringContaining('a copy of a private document')])
    input.documents = [paper]
    w.write('setup.json', input)
    await w.ok('populate')

    input.schedules = [{ key: 'oil', component: 'old', recommendation: 'advice', category: 'maintenance' }]
    input.services = [{ key: 'did', schedule: 'oil', serviceDate: '2025-05-05', dateQuality: 'actual' }]
    w.write('setup.json', input)
    expect((await w.run('populate')).code).toBe(2)

    const notice = /In setup\.json, but left out of the sandbox, so not sent:\n {2}oil, retired aboard: .*sandbox rebuild.*\n {2}Oil \(Old, 2025-05-05\): held back/
    expect(await w.text('plan', '--to', b.proxy.origin)).toMatch(notice)
    const { code, out } = await w.run('plan', '--to', b.proxy.origin)
    expect([code, out.leftOut.length]).toEqual([0, 2])
    expect(await w.text('apply', '--to', b.proxy.origin, '--plan', out.id, '--confirm', b.installation)).toMatch(notice)
  })
  it('works for a sandbox in the way, a vessel with records, a damaged journal and a lost file', async () => {
    const b = await newBoat()
    const w = new Workspace(b.server.token('writer'), { example: true })
    const tools = toolsFor(w, b)
    const refused = async (...args: string[]) => {
      const { code, out } = await w.run(...args)
      expect(code).toBe(1)
      return [out.error, ...(out.details ?? [])].join(' ')
    }
    const fromVessel = ['--from', b.proxy.origin]
    const copy = async () => {
      await w.ok('pull', ...fromVessel)
      await w.ok('sandbox', 'rebuild')
      await w.ok('populate', '--baseline')
    }
    expect(await refused('populate')).toContain('sandbox start')
    await w.ok('sandbox', 'start')
    await w.ok('populate')
    expect(outcome(await tools.apply((await tools.plan()).out.id))).toEqual(done)
    await w.ok('pull', ...fromVessel)
    expect(await refused('populate', '--baseline')).toContain('Run sandbox rebuild first')
    await w.ok('sandbox', 'rebuild')
    await w.ok('populate')
    expect(await refused('plan', '--to', b.proxy.origin)).toContain('Pull it, rebuild the sandbox')
    await copy()
    await w.ok('pull', ...fromVessel)
    expect(await refused('populate', '--baseline')).toContain('sandbox rebuild')
    await copy()
    expect((await tools.plan()).code).toBe(0)

    const journal = join(w.dir, '.shipkeeper/destinations', b.installation, 'journal.jsonl')
    writeFileSync(journal, '{"damaged":\n{}\n')
    expect(await refused('plan', '--to', b.proxy.origin)).toContain('Rename the file, then pull')
    renameSync(journal, `${journal}.old`)
    await copy()
    expect((await tools.plan()).code).toBe(0)

    const uploads = join(b.server.configDir, 'plugin-config-data/signalk-shipkeeper/uploads')
    for (const f of readdirSync(uploads)) rmSync(join(uploads, f), { recursive: true })
    rmSync(join(w.dir, '.shipkeeper/files'), { recursive: true })
    expect(await refused('pull', ...fromVessel)).toContain('delete these documents there')
    for (const [type, kind] of [['Models', 'model'], ['Templates', 'template'], ['Tasks', 'task'], ['Incidents', 'incident']] as const) {
      for (const ownerId of Object.keys(await b.vessel.list(type))) {
        for (const { documentId, section } of await b.vessel.call('listDocumentLinks', { ownerKind: kind, ownerId })) {
          if ((await b.vessel.get('Documents', documentId)).available === false) await b.vessel.call('unlinkDocument', { ownerKind: kind, ownerId, documentId, section })
        }
      }
    }
    const lost = (Object.values(await b.vessel.list('Documents')) as any[]).filter((d) => d.available === false)
    expect(lost.length).toBeGreaterThan(0)
    for (const d of lost) await remove(b.vessel, 'Documents', 'documents', d.id)
    await w.ok('pull', ...fromVessel)
  })
})
