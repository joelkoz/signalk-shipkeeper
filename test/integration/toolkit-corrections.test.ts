// A setup.json is built up over many runs of populate, and corrected on the way.
// Each of these corrections once left the sandbox, or the vessel after it, with
// something else than the file says, without telling anyone.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Api, HOUR } from './toolkit-helpers.js'
import { type Harness, startHarness } from './toolkit-in-process.js'

let h: Harness
let s: Awaited<ReturnType<Harness['begin']>>
let input: any
beforeAll(async () => {
  h = await startHarness()
})
afterAll(() => h?.close())
beforeEach(async () => {
  s = await h.begin()
  h.boats.vessel.clear()
  input = {
    format: 1,
    systems: [{ key: 'deck', name: 'Deck' }],
    locations: [{ key: 'bow', name: 'Bow' }],
    components: ['port', 'starboard'].map((key) => ({ key: `${key}-engine`, name: `${key} engine`, location: 'bow', systems: ['deck'] })),
    meters: ['port', 'starboard'].map((key) => ({ key, name: key, component: `${key}-engine`, quantity: runtime, sourceMode: 'manual' }))
  }
})

const vessel = { kind: 'vessel' }
/** The entry for a unit. The list starts with the engines that the meters measure. */
const unitIn = (key: string) => input.components.find((c: any) => c.key === key)
const runtime = { kind: 'runtime' }
const hours = (value: number) => ({ value, unit: 'h' })
const monthly = { kind: 'elapsed', interval: 1, unit: 'month' }
const every = (value: number) => ({ quantity: runtime, interval: hours(value) })
const on = (date: string, more = {}) => ({ serviceDate: date, dateQuality: 'actual', ...more })
const read = (meter: string, value: number) => ({ meter, quality: 'actual', ...hours(value) })
const replacement = (date: string, final: number) => ({ kind: 'replacement', effectiveAt: `${date}T12:00:00.000Z`, reason: 'New', finalCumulative: hours(final), initialPhysical: hours(0) })
const add = (list: string, entry: any) => ((input[list] ??= []).push(entry), entry)
const id = (key: string): string => s.workspace.read('keys.json').keys[key].id
const aboard = () => new Api(h.boats.vessel.origin)
const schedule = async (api: Api, title: string): Promise<any> => Object.values(await api.list('Definitions')).find((d) => d.procedure.title === title)
const act = async (operation: string, key: string, type: string, record: string, more = {}) => s.api.call(operation, { [key]: record, expectedRevision: (await s.api.get(type, record)).revision, ...more })

const populate = async () => {
  expect(h.toolkit.validateInput(input, s.workspace)).toEqual([])
  const result = await s.populate(input)
  expect(result.failed.map((f: any) => `${f.step.label}: ${f.error.message}`)).toEqual([])
  return result
}
const fine = async () => {
  const result = await populate()
  expect(result.conflicts.map((c: any) => c.reason)).toEqual([])
  return result
}
/** Expects one question, about this entry, with this advice. */
const told = async (key: string, advice: string) => {
  const result = await populate()
  expect(result.conflicts.map((c: any) => [c.key, c.reason])).toEqual([[key, expect.stringContaining(advice)]])
  return result.conflicts[0]
}
/** Sends everything to the empty vessel, which then has to hold what the plan says. */
const transfer = async () => {
  const client = new h.toolkit.Client(h.boats.vessel.origin)
  const plan = await h.toolkit.plan(s.workspace, client)
  expect(plan.conflicts).toEqual([])
  const result = await h.toolkit.apply(s.workspace, client, { planId: plan.id, confirm: plan.destination.id, report() {} })
  expect(result.failed.map((f: any) => `${f.step.label}: ${f.error.message}`)).toEqual([])
  expect((await h.toolkit.verify(s.workspace, client, {})).problems).toEqual([])
  return plan
}

describe('terms that lose an interval', () => {
  const own = () => add('schedules', { key: 'oil', target: vessel, title: 'Oil', calendar: monthly, usage: every(100), meter: 'port', usageLead: hours(5), baseline: { choice: 'baseline', date: '2025-01-10', usage: hours(50) } })
  const inherited = () => {
    const advice = add('recommendations', { key: 'advice', model: 'm', title: 'Oil', calendar: monthly, usage: every(100) })
    add('models', { key: 'm', manufacturer: 'Acme', modelNumber: 'M1' })
    add('components', { key: 'engine', name: 'Engine', location: 'bow', systems: ['deck'], model: 'm' })
    return [add('schedules', { key: 'oil', component: 'engine', recommendation: 'advice', meter: 'port', baseline: { choice: 'baseline', date: '2025-01-10', usage: hours(50) } }), advice]
  }
  for (const [name, make] of [['its own', () => [own(), input.schedules[0]]], ['a recommendation', inherited]] as const) {
    it(`keep the starting date when ${name} usage interval goes`, async () => {
      const [entry, terms] = make()
      add('services', { key: 'first', schedule: 'oil', ...on('2024-12-01') })
      await fine()
      terms.usage = null
      for (const field of ['meter', 'usageLead']) delete entry[field]
      delete entry.baseline.usage
      expect((await fine()).limits).toEqual([expect.stringMatching(/^Oil .*no use for its .*starting point/)])
      const plan = await transfer()
      expect(plan.limits).toEqual([expect.stringMatching(/^Oil .*a part of its starting point, so that is not sent/)])
      const oil = await schedule(aboard(), 'Oil')
      expect(oil.schedule.initial).toMatchObject({ choice: 'baseline', date: '2025-01-10', cumulativeReading: null })
      expect(Object.values(await aboard().list('Tasks'))).toHaveLength(1)
    })
  }
  it('keep the starting hours when the calendar goes', async () => {
    const entry = own()
    await fine()
    entry.calendar = null
    delete entry.baseline.date
    await fine()
    await transfer()
    expect((await schedule(aboard(), 'Oil')).schedule.initial).toMatchObject({ date: null, cumulativeReading: 50 * HOUR })
  })
  it('take a corrected date in the same edit', async () => {
    const entry = own()
    await fine()
    Object.assign(entry, { usage: null, baseline: { choice: 'baseline', date: '2025-02-20' } })
    delete entry.meter
    delete entry.usageLead
    await fine()
    expect((await schedule(s.api, 'Oil')).schedule.initial.date).toBe('2025-02-20')
    await transfer()
  })
  it('are no obstacle when they change only in the webapp', async () => {
    own()
    await fine()
    const oil = await schedule(s.api, 'Oil')
    await act('changeSchedule', 'definitionId', 'Definitions', oil.id, { procedure: { ...oil.ownProcedure, usage: null } })
    await transfer()
    expect((await schedule(aboard(), 'Oil')).schedule.initial).toMatchObject({ date: '2025-01-10', cumulativeReading: null })
  })
  it('leave a retired unit, its replacement and their history in order', async () => {
    const [, terms] = inherited()
    Object.assign(unitIn('engine'), { retired: { on: '2025-06-01' } })
    add('components', { key: 'engine-2', name: 'Engine 2', location: 'bow', systems: ['deck'], model: 'm', replaces: 'engine' })
    add('schedules', { key: 'oil-2', component: 'engine-2', recommendation: 'advice', meter: 'starboard' })
    for (const key of ['oil', 'oil-2']) add('services', { key: `did-${key}`, schedule: key, ...on('2025-03-03') })
    await fine()
    terms.usage = null
    for (const x of input.schedules) delete x.meter
    delete input.schedules[0].baseline.usage
    await fine()
    const plan = await transfer()
    expect(plan.limits).toContainEqual(expect.stringMatching(/Oil \(Engine\).*its meter/))
    const units: any[] = Object.values(await aboard().list('Components'))
    expect(units.map((u) => [u.displayName, u.status])).toEqual(expect.arrayContaining([['Engine', 'retired'], ['Engine 2', 'installed']]))
    expect(Object.values(await aboard().list('Tasks'))).toHaveLength(2)
  })
  it('keep a scheduled date that only the old terms had, as the one with the same next date', async () => {
    add('schedules', { key: 'haul', target: vessel, title: 'Haul out', calendar: { kind: 'fixedAnnual', firstDate: '2022-04-15' } })
    add('services', { key: 'hauled', schedule: 'haul', ...on('2024-07-13') })
    await fine()
    input.schedules[0].calendar = { kind: 'fixedMonthly', firstDate: '2024-01-05' }
    await fine()
    const due = async (api: Api) => (await api.call('getForecast', { definitionId: (await schedule(api, 'Haul out')).id })).due.date
    expect(await due(s.api)).toBe('2024-08-05')
    expect((await transfer()).limits).toEqual([expect.stringContaining('It is sent as the one for 2024-07-05')])
    expect(await due(aboard())).toBe('2024-08-05')
    // Correcting its date checks that one again.
    input.services[0].serviceDate = '2024-07-20'
    await fine()
    // None is left when the calendar goes.
    input.schedules[0].calendar = monthly
    await fine()
    h.boats.vessel.clear()
    await transfer()
  })
})

describe('starting points', () => {
  it('can be zero hours, also on another meter', async () => {
    const oil = add('schedules', { key: 'oil', target: vessel, title: 'Oil', usage: every(100), meter: 'port', baseline: { choice: 'baseline', usage: hours(0) } })
    const at = async (api: Api) => (await schedule(api, 'Oil')).schedule.initial
    await fine()
    expect(await at(s.api)).toMatchObject({ cumulativeReading: 0, meterId: id('port') })
    oil.meter = 'starboard'
    await fine()
    expect(await at(s.api)).toMatchObject({ cumulativeReading: 0, meterId: id('starboard') })
    add('services', { key: 'did', schedule: 'oil', ...on('2025-03-03'), reading: read('starboard', 10) })
    await fine()
    await transfer()
    expect(await at(aboard())).toMatchObject({ cumulativeReading: 0, meterId: id('starboard') })
  })
  describe('of a schedule that leaves its meter out', () => {
    const start = { choice: 'baseline', usage: hours(100), usageQuality: 'estimated' }
    const recommended = (terms = {}) => {
      add('models', { key: 'm', manufacturer: 'Acme', modelNumber: 'M1' })
      add('recommendations', { key: 'advice', model: 'm', title: 'Belt', usage: every(50), ...terms })
    }
    const initial = async (api: Api) => {
      const { meterId, schedule: { initial } } = await schedule(api, 'Belt')
      return { bound: meterId, date: initial.date, dateQuality: initial.dateQuality, meterId: initial.meterId, usage: initial.cumulativeReading, usageQuality: initial.usageQuality }
    }
    const set = (more = {}) => ({ bound: id('port'), date: null, dateQuality: 'unknown', meterId: id('port'), usage: 100 * HOUR, usageQuality: 'estimated', ...more })
    /** Expects everything from the first run, nothing left for a second, and the same on an empty vessel. */
    const once = async (expected: () => object) => {
      expect((await fine()).limits).toEqual([])
      expect(await initial(s.api)).toEqual(expected())
      // Also remembered as what setup.json said, for later sandboxes.
      expect(s.workspace.read('input.json').agreed[`shipkeeperDefinitions/${id('belt')}`].start).toMatchObject({ usage: 100 * HOUR })
      const again = await fine()
      expect([again.requests, again.limits]).toEqual([0, []])
      expect((await transfer()).limits).toEqual([])
      expect(await initial(aboard())).toEqual(expected())
    }

    it('are set at once, from a recommendation', async () => {
      recommended()
      unitIn('port-engine').model = 'm'
      add('schedules', { key: 'belt', component: 'port-engine', recommendation: 'advice', baseline: start })
      await once(() => set())
    })
    it('are set at once, on the meter of the unit it is part of', async () => {
      recommended()
      add('components', { key: 'pump', name: 'Pump', parent: 'port-engine', location: 'bow', systems: ['deck'], model: 'm' })
      add('schedules', { key: 'belt', component: 'pump', recommendation: 'advice', baseline: start })
      await once(() => set())
    })
    it('are set at once, with a date', async () => {
      recommended({ calendar: monthly })
      unitIn('port-engine').model = 'm'
      add('schedules', { key: 'belt', component: 'port-engine', recommendation: 'advice', baseline: { ...start, date: '2025-01-10', dateQuality: 'actual' } })
      await once(() => set({ date: '2025-01-10', dateQuality: 'actual' }))
    })
    it('are set at once, with terms of its own', async () => {
      add('schedules', { key: 'belt', target: { kind: 'component', key: 'port-engine' }, title: 'Belt', usage: every(50), baseline: start })
      await once(() => set())
    })
    it('are set at once, for a schedule that was there before its meter', async () => {
      recommended()
      const { meters } = input
      unitIn('port-engine').model = 'm'
      const belt = add('schedules', { key: 'belt', component: 'port-engine', recommendation: 'advice', priority: 'high' })
      delete input.meters
      await fine()
      Object.assign(input, { meters })
      belt.baseline = start
      await once(() => set())
    })
    it('are set at once, on a meter that came with a replaced unit', async () => {
      recommended()
      Object.assign(unitIn('port-engine'), { model: 'm', replaces: 'first-engine' })
      add('components', { key: 'first-engine', name: 'First engine', location: 'bow', systems: ['deck'], retired: { on: '2024-05-05' } })
      add('schedules', { key: 'belt', component: 'port-engine', recommendation: 'advice', baseline: start })
      await once(() => set())
    })
    it('are left out, and say so, if the webapp took the unit off the one with the meter', async () => {
      recommended()
      add('components', { key: 'pump', name: 'Pump', parent: 'port-engine', location: 'bow', systems: ['deck'], model: 'm' })
      await fine()
      await s.api.edit('Components', id('pump'), { parentComponentId: null })
      add('schedules', { key: 'belt', component: 'pump', recommendation: 'advice', baseline: start })
      for (const _ of [1, 2]) {
        const result = await populate()
        expect(result.conflicts.map((c: any) => [c.key, c.group])).toEqual([['pump', 'parent']])
        expect(result.limits).toEqual([expect.stringMatching(/^Belt .*no use for its starting point, so that has no effect/)])
      }
      expect(await initial(s.api)).toMatchObject({ bound: null, usage: null })
    })
    describe('go in without the hours, but with their date and service, if the unit gets no meter after all', () => {
      const pumpIn = async (question: () => Promise<unknown>) => {
        recommended({ calendar: monthly })
        add('components', { key: 'gear', name: 'Gear', location: 'bow', systems: ['deck'] })
        const pump = add('components', { key: 'pump', name: 'Pump', parent: 'gear', location: 'bow', systems: ['deck'] })
        await fine()
        await question()
        unitIn('gear').parent = 'port-engine'
        pump.model = 'm'
        add('schedules', { key: 'belt', component: 'pump', recommendation: 'advice', baseline: { ...start, date: '2025-01-10', dateQuality: 'actual' } })
        add('services', { key: 'did', schedule: 'belt', ...on('2025-03-03') })
        for (const _ of [1, 2]) {
          const result = await populate()
          expect(result.skipped).toEqual([])
          expect(result.conflicts.map((c: any) => c.key)).toEqual(['gear'])
          expect(result.limits).toEqual([expect.stringMatching(/^Belt .*no use for a part of its starting point, so that has no effect/)])
        }
        expect(await initial(s.api)).toMatchObject({ bound: null, date: '2025-01-10', usage: null })
        expect(Object.values(await s.api.list('Tasks'))).toHaveLength(1)
      }
      it('because a unit in between waits for an answer', () =>
        pumpIn(async () => {
          await s.api.edit('Components', id('gear'), { displayName: 'Webapp gear' })
          unitIn('gear').name = 'Gearbox'
        }))
      it('because the unit with the meter is retired', () => pumpIn(() => act('retireComponent', 'componentId', 'Components', id('port-engine'), { removedOn: '2025-01-01' })))
    })
    it('are left out, and say so, if the meter counts something else in the webapp', async () => {
      recommended()
      await fine()
      await s.api.edit('Meters', id('port'), { quantity: { kind: 'cycles' } })
      unitIn('port-engine').model = 'm'
      add('schedules', { key: 'belt', component: 'port-engine', recommendation: 'advice', baseline: start })
      const result = await populate()
      expect(result.conflicts.map((c: any) => [c.key, c.group])).toEqual([['port', 'quantity']])
      expect(result.limits).toEqual([expect.stringMatching(/^Belt .*no use for its starting point, so that has no effect/)])
    })
    it('raise no question when the interval they count comes back', async () => {
      recommended({ calendar: monthly })
      unitIn('port-engine').model = 'm'
      const belt = add('schedules', { key: 'belt', component: 'port-engine', recommendation: 'advice', baseline: { ...start, date: '2025-01-10' } })
      await fine()
      const [advice] = input.recommendations
      const { usage } = advice
      advice.usage = null
      belt.baseline = { choice: 'baseline', date: '2025-01-10' }
      await fine()
      await s.api.call('createNextOccurrence', { definitionId: (await schedule(s.api, 'Belt')).id })
      advice.usage = usage
      belt.priority = 'high'
      expect((await populate()).conflicts.map((c: any) => c.key)).toEqual(['advice'])
      expect((await schedule(s.api, 'Belt')).priority).toBe('high')
    })
    it('are left out, and say so, if the sandbox has a closer meter', async () => {
      recommended()
      add('components', { key: 'pump', name: 'Pump', parent: 'port-engine', location: 'bow', systems: ['deck'] })
      await fine()
      await s.api.create('Meters', { componentId: id('pump'), displayName: 'Pump hours', quantity: runtime, sourceMode: 'manual' })
      unitIn('pump').model = 'm'
      add('schedules', { key: 'belt', component: 'pump', recommendation: 'advice', baseline: start })
      const note = [expect.stringMatching(/^Belt .*no use for its starting point, so that has no effect/)]
      expect((await fine()).limits).toEqual(note)
      const again = await fine()
      expect([again.requests, again.limits]).toEqual([0, note])
    })
  })
  it('say so when services settled them, and let the rest through', async () => {
    const oil = add('schedules', { key: 'oil', target: vessel, title: 'Oil', calendar: monthly, usage: every(100), meter: 'port', baseline: { choice: 'baseline', date: '2025-01-10', usage: hours(50) } })
    add('services', { key: 'did', schedule: 'oil', ...on('2025-03-03'), reading: read('port', 60) })
    await fine()
    oil.meter = 'starboard'
    add('services', { key: 'later', schedule: 'oil', ...on('2025-04-04') })
    await told('oil', 'leave baseline out')
    // Not only once.
    await told('oil', 'leave baseline out')
    expect(Object.values(await s.api.list('Tasks'))).toHaveLength(2)
    delete oil.baseline
    await fine()
    const plan = await transfer()
    expect(plan.limits).toEqual([expect.stringContaining('a part of its starting point')])
    expect((await schedule(aboard(), 'Oil')).meterId).toBe(id('starboard'))
    expect(Object.values(await aboard().list('Tasks'))).toHaveLength(2)
  })
})

describe('meter readings', () => {
  const march = '2026-03-01T08:00:00.000Z'
  const april = '2026-04-01T08:00:00.000Z'
  const shown = async (api: Api) => (await api.get('Meters', id('port'))).physicalReading / HOUR
  it('are corrected with a new sandbox, whichever way they were wrong', async () => {
    for (const right of [{ ...hours(1520), observedAt: march }, { ...hours(125), observedAt: march }, { ...hours(1250), observedAt: '2026-02-01T08:00:00.000Z' }]) {
      const meter = input.meters[0]
      meter.currentReading = { ...hours(1250), observedAt: march }
      await fine()
      meter.currentReading = right
      await told('port', 'run sandbox rebuild, then populate')
      await told('port', 'Leave currentReading out')
      // Meanwhile a transfer sends the right one, and says so.
      expect((await h.toolkit.plan(s.workspace, new h.toolkit.Client(h.boats.vessel.origin))).readings).toEqual([expect.stringContaining('setup.json has another reading now')])
      await s.rebuild()
      await fine()
      expect(await shown(s.api)).toBe(right.value)
      const plan = await transfer()
      expect(plan.readings).toEqual([])
      expect(await shown(aboard())).toBe(right.value)
      h.boats.vessel.clear()
      s = await h.begin()
    }
  })
  it('stay real when setup.json leaves them out later, unlike one tried out in the webapp', async () => {
    const meter = input.meters[0]
    meter.currentReading = { ...hours(1000), observedAt: march }
    await fine()
    meter.currentReading = { ...hours(1100), observedAt: april }
    await fine()
    delete meter.currentReading
    await fine()
    expect((await transfer()).readings).toEqual([])
    expect(await shown(aboard())).toBe(1100)

    h.boats.vessel.clear()
    await s.api.call('recordReading', { meterId: id('port'), physicalReading: 1200 * HOUR, observedAt: '2026-05-01T08:00:00.000Z' })
    const plan = await transfer()
    expect(plan.readings).toEqual([expect.stringMatching(/^port: a reading entered only in the sandbox counts as a trial \(1200 h/)])
    expect(await shown(aboard())).toBe(1100)
  })
  it('keep the counter changes that were entered, and ask about the order of new ones', async () => {
    const meter = input.meters[0]
    meter.changes = [replacement('2025-03-01', 500), replacement('2025-06-01', 900)]
    await fine()
    meter.changes.pop()
    await told('port', "A counter change can't be taken back")
    meter.currentReading = { ...hours(40), observedAt: march }
    expect((await populate()).limits).toEqual([expect.stringContaining('40 h at 2026-03-01T08:00:00.000Z is not entered until')])
    delete meter.changes
    expect((await fine()).limits).toEqual([])
    expect((await s.api.get('Meters', id('port'))).cumulativeReading).toBe(940 * HOUR)
    meter.changes = [replacement('2025-03-01', 500), replacement('2025-06-01', 900), replacement('2026-02-01', 950)]
    await told('port', 'run sandbox rebuild, then populate')
    await s.rebuild()
    await fine()
    expect((await s.api.get('Meters', id('port'))).cumulativeReading).toBe(990 * HOUR)
  })
  it('count in full after an adjustment from before them, on both sides', async () => {
    const meter = input.meters[0]
    meter.currentReading = { ...hours(900), observedAt: march }
    await fine()
    meter.changes = [{ kind: 'adjustment', effectiveAt: '2026-02-01T12:00:00Z', reason: 'Off', offset: hours(100) }]
    await fine()
    await transfer()
    for (const api of [s.api, aboard()]) expect((await api.get('Meters', id('port'))).cumulativeReading).toBe(1000 * HOUR)
  })
  it('never stand for another quantity', async () => {
    const meter = input.meters[0]
    Object.assign(meter, { quantity: { kind: 'distance' }, currentReading: { value: 10, unit: 'nmi', observedAt: march } })
    const service = add('services', { key: 'job', target: vessel, title: 'Job', ...on('2025-05-05'), reading: { meter: 'port', quality: 'actual', value: 5, unit: 'nmi' } })
    await fine()
    Object.assign(meter, { quantity: runtime, currentReading: { ...hours(1000), observedAt: april } })
    service.reading = read('port', 500)
    expect((await told('port', 'run sandbox rebuild, then populate')).kind).toBe('quantity')
    const plan = await transfer()
    expect(plan.readings).toEqual([expect.stringContaining('setup.json has this meter measure something else now')])
    expect(plan.leftOut).toEqual(expect.arrayContaining([expect.stringMatching(/^port, what it measures/)]))
    expect((await aboard().get('Meters', id('port'))).physicalReading).toBe(null)
    h.boats.vessel.clear()
    await s.rebuild()
    await fine()
    await transfer()
    expect(await shown(aboard())).toBe(1000)
  })
  it('never count for more than the counter change after them', async () => {
    const meter = input.meters[0]
    meter.currentReading = { ...hours(1000), observedAt: march }
    await fine()
    await act('confirmMeterReset', 'meterId', 'Meters', id('port'), { kind: 'replacement', effectiveAt: '2026-06-01T12:00:00.000Z', reason: 'New', finalCumulative: 1050 * HOUR, initialPhysical: 0 })
    meter.currentReading = { ...hours(1100), observedAt: april }
    await told('port', 'more than the total of the counter change')
    meter.currentReading.value = 1040
    await fine()
    await transfer()
  })
})

describe('jobs that are finished, or not', () => {
  const due = { date: '2027-01-01', meter: 'port', usage: hours(500) }
  const deadline = () => ({ date: '2027-01-01', meterId: id('port'), usage: 500 * HOUR })
  it('keep their deadline', async () => {
    add('tasks', { key: 'webapp', target: vessel, title: 'Paint', due })
    add('tasks', { key: 'moved', target: vessel, title: 'Varnish', due })
    await fine()
    await act('completeTask', 'taskId', 'Tasks', id('webapp'), { completion: { serviceDate: '2026-05-05', dateQuality: 'actual' } })
    const { due: _, ...job } = input.tasks.pop()
    add('services', { ...job, ...on('2026-05-06') })
    await fine()
    expect((await transfer()).limits).toEqual([])
    for (const key of ['webapp', 'moved']) expect(await aboard().get('Tasks', id(key))).toMatchObject({ state: 'completed', due: deadline() })
  })
  it('are undone in the webapp, or entered as another job', async () => {
    // One was work first, and the others were entered as services.
    add('tasks', { key: 'wrong', target: vessel, title: 'wrong' })
    await fine()
    input.tasks = []
    for (const key of ['wrong', 'again', 'never']) add('services', { key, target: vessel, title: key, ...on('2025-05-05', { cost: '10', currency: 'EUR' }) })
    await fine()
    input.services = []
    for (const key of ['wrong', 'again', 'never']) add('tasks', { key, target: vessel, title: key, due: { date: '2027-02-02' } })
    const { conflicts } = await populate()
    expect(conflicts.map((c: any) => [c.key, c.reason])).toEqual([['wrong', 'undo its completion'], ['again', 'delete that service'], ['never', 'delete that service']].map(([key, advice]) => [key, expect.stringMatching(`${advice}.*give this entry a new key`)]))
    await act('undoCompletion', 'taskId', 'Tasks', id('wrong'))
    Object.assign(input.tasks[1], { key: 'again-2', title: 'another' })
    await act('deleteServiceEntry', 'taskId', 'Tasks', id('never'))
    input.tasks[2].key = 'never-2'
    await fine()
    expect(await s.api.get('Tasks', id('wrong'))).toMatchObject({ state: 'pending', due: { date: '2027-02-02' } })
    expect((await s.api.get('Tasks', id('again'))).state).toBe('completed')
    // Finished for real, it counts as that.
    input.tasks.shift()
    add('services', { key: 'wrong', target: vessel, title: 'wrong', ...on('2026-06-06') })
    await fine()
    expect(await s.api.get('Tasks', id('wrong'))).toMatchObject({ state: 'completed', completion: { serviceDate: '2026-06-06' } })
    await transfer()
  })
  it('take no new deadline once they are finished', async () => {
    const paint = add('tasks', { key: 'paint', target: vessel, title: 'Paint' })
    await fine()
    await act('completeTask', 'taskId', 'Tasks', id('paint'), { completion: { serviceDate: '2026-05-05', dateQuality: 'actual' } })
    await fine()
    paint.due = due
    await told('paint', 'Leave due out of setup.json')
    delete paint.due
    await fine()
    paint.due = due
    await act('undoCompletion', 'taskId', 'Tasks', id('paint'))
    await fine()
    expect((await s.api.get('Tasks', id('paint'))).due).toMatchObject(deadline())
  })
  it('say when they stopped counting for a scheduled date, or never did', async () => {
    const haul = add('schedules', { key: 'haul', target: vessel, title: 'Haul out', calendar: monthly })
    const service = add('services', { key: 'hauled', schedule: 'haul', ...on('2025-05-05') })
    await fine()
    haul.calendar = { kind: 'fixedAnnual', firstDate: '2025-02-01' }
    expect((await fine()).limits).toEqual([expect.stringContaining('still due on 2025-02-01')])
    service.fixedDate = '2025-02-01'
    expect((await fine()).limits).toEqual([])
    delete service.fixedDate
    service.serviceDate = '2025-01-01'
    expect((await fine()).limits).toEqual([expect.stringContaining('it still counts for the scheduled date 2025-02-01')])
    service.fixedDate = null
    expect((await fine()).limits).toEqual([])
  })
})

describe('values that ShipKeeper filled in', () => {
  const haul = (more = {}) => add('schedules', { key: 'haul', target: vessel, title: 'Haul out', calendar: { kind: 'fixedAnnual', firstDate: '2024-02-01' }, ...more })
  const due = async (api: Api) => (await api.call('getForecast', { definitionId: (await schedule(api, 'Haul out')).id })).due.date
  it('give way to the first fixedDate in setup.json', async () => {
    haul()
    const service = add('services', { key: 'hauled', schedule: 'haul', ...on('2025-05-05') })
    await fine()
    service.serviceDate = '2024-01-20'
    expect((await fine()).limits).toEqual([expect.stringContaining('or null if not')])
    service.fixedDate = null
    expect((await fine()).limits).toEqual([])
    expect(await due(s.api)).toBe('2024-02-01')
    service.fixedDate = '2025-02-01'
    await fine()
    expect(await due(s.api)).toBe('2026-02-01')
    const other = add('services', { key: 'later', schedule: 'haul', ...on('2027-01-01') })
    other.serviceDate = '2026-03-03'
    await fine()
    other.fixedDate = '2025-02-01'
    await fine()
    await transfer()
    expect(await due(aboard())).toBe(await due(s.api))
  })
  it('give way to what setup.json says later about a service, but edits in the webapp do not', async () => {
    haul({ severity: 'major', category: 'maintenance' })
    const service = add('services', { key: 'hauled', schedule: 'haul', ...on('2025-05-05') })
    await fine()
    service.severity = 'minor'
    await fine()
    expect((await s.api.get('Tasks', id('hauled'))).severity).toBe('minor')
    await s.api.edit('Tasks', id('hauled'), { category: 'repair' })
    service.category = 'inspection'
    await told('hauled', 'Make the two agree')
  })
  it('do not outlive the date of a service', async () => {
    haul()
    const service = add('services', { key: 'hauled', schedule: 'haul', ...on('2025-05-05') })
    const said = add('services', { key: 'said', schedule: 'haul', ...on('2024-01-20'), fixedDate: '2024-02-01' })
    await fine()
    Object.assign(service, { dateQuality: 'unknown' })
    delete service.serviceDate
    await fine()
    expect((await s.api.get('Tasks', id('hauled'))).completion).toMatchObject({ serviceDate: null, fixedDate: null })
    expect(await due(s.api)).toBe('2025-02-01')
    // One that setup.json gave stays, and is named.
    Object.assign(said, { dateQuality: 'unknown' })
    delete said.serviceDate
    delete said.fixedDate
    expect((await fine()).limits).toEqual([expect.stringContaining('although nobody knows when it was done')])
    await transfer()
    expect(await due(aboard())).toBe('2025-02-01')
  })
})

describe('services on a meter with other counters', () => {
  it('ask which one, also if only the webapp knows of a change', async () => {
    input.meters[0].changes = [replacement('2025-03-01', 1000)]
    await fine()
    await act('confirmMeterReset', 'meterId', 'Meters', id('port'), { kind: 'replacement', effectiveAt: '2025-06-01T12:00:00.000Z', reason: 'New', finalCumulative: 1060 * HOUR, initialPhysical: 0 })
    const service = add('services', { key: 'job', target: vessel, title: 'Job', ...on('2025-06-01'), reading: read('port', 5) })
    await expect(s.populate(input)).rejects.toMatchObject({ details: [expect.stringMatching(/^job · reading\.counter: .*2025-03-01T12:00:00\.000Z, 2025-06-01T12:00:00\.000Z/)] })
    service.reading.counter = '2025-06-01T12:00:00.000Z'
    await fine()
    const total = async () => (await s.api.get('Tasks', id('job'))).completion.reading.cumulativeReading / HOUR
    expect(await total()).toBe(1065)
    // A later date needs no answer, and one from before the change moves the total.
    service.serviceDate = '2025-07-07'
    delete service.reading.counter
    await fine()
    expect(await total()).toBe(1065)
    delete service.reading
    service.serviceDate = '2025-04-04'
    await fine()
    expect(await total()).toBe(1005)
  })
  it('move to the counter of a change that is entered later, or plan asks about them', async () => {
    const service = add('services', { key: 'job', target: vessel, title: 'Job', ...on('2025-04-11'), reading: read('port', 1132) })
    await fine()
    delete service.reading
    input.meters[0].changes = [replacement('2025-03-01', 5000)]
    await fine()
    const total = async (api: Api) => (await api.get('Tasks', id('job'))).completion.reading?.cumulativeReading
    expect(await total(s.api)).toBe(6132 * HOUR)

    // This one is only in the webapp, so nothing can say what it should be.
    const { task } = await s.api.call('recordService', { target: vessel, title: 'By hand', completion: { ...on('2025-04-12'), reading: { meterId: id('starboard'), quality: 'actual', physicalReading: 7 * HOUR } } })
    await act('confirmMeterReset', 'meterId', 'Meters', id('starboard'), { kind: 'replacement', effectiveAt: '2025-02-01T12:00:00.000Z', reason: 'New', finalCumulative: 100 * HOUR, initialPhysical: 0 })
    const plan = await h.toolkit.plan(s.workspace, new h.toolkit.Client(h.boats.vessel.origin))
    expect(plan.conflicts).toEqual([expect.objectContaining({ recordId: task.id, reason: expect.stringContaining("Correct this service in the sandbox's webapp") })])
    const [{ id: offsetId }] = await s.api.call('listMeterOffsets', { meterId: id('starboard') })
    await act('correctService', 'taskId', 'Tasks', task.id, { reading: { meterId: id('starboard'), quality: 'actual', physicalReading: 7 * HOUR, offsetId } })
    await transfer()
    expect((await aboard().get('Tasks', task.id)).completion.reading.cumulativeReading).toBe(107 * HOUR)
    expect(await total(aboard())).toBe(6132 * HOUR)
  })
})

describe('what the sandbox can no longer take', () => {
  it('another type for a stored file', async () => {
    const paper = add('documents', { key: 'paper', title: 'Paper', type: 'invoice', file: 'a.txt' })
    await fine()
    paper.mediaType = 'application/pdf'
    await told('paper', 'Leave mediaType out')
    delete paper.mediaType
    await fine()
    paper.mediaType = 'application/pdf'
    await s.rebuild()
    await fine()
    expect((await s.api.get('Documents', id('paper'))).mediaType).toBe('application/pdf')
  })
  it('another model for a retired unit, or new work and schedules', async () => {
    for (const key of ['m1', 'm2']) {
      add('models', { key, manufacturer: 'Acme', modelNumber: key })
      add('recommendations', { key: `${key}-oil`, model: key, title: `Oil ${key}`, calendar: monthly })
    }
    const pump = add('components', { key: 'pump', name: 'Pump', location: 'bow', systems: ['deck'], model: 'm1', retired: {} })
    await fine()
    pump.model = 'm2'
    await told('pump', 'Leave model out of setup.json, or run sandbox rebuild')
    pump.model = 'm1'
    add('recommendations', { key: 'late', model: 'm1', title: 'Late', calendar: monthly })
    add('schedules', { key: 'late-pump', component: 'pump', recommendation: 'late' })
    const service = add('services', { key: 'did', schedule: 'late-pump', ...on('2025-05-05') })
    const { conflicts, held } = await populate()
    expect([conflicts.map((c: any) => [c.key, c.reason]), held.length]).toEqual([[['late-pump', expect.stringContaining('give its services a target and title instead')]], 2])
    input.schedules = []
    delete service.schedule
    Object.assign(service, { target: { kind: 'component', key: 'pump' }, title: 'Late' })
    await fine()
    delete pump.retired
    const job = add('tasks', { key: 'job', target: { kind: 'component', key: 'pump' }, title: 'Job' })
    await told('job', 'Give this task another target')
    job.target = vessel
    await fine()
    await transfer()
  })
  it('amounts without the interval that says what they count', async () => {
    add('schedules', { key: 'oil', target: vessel, title: 'Oil', usage: every(100), meter: 'port' })
    await fine()
    input.schedules = [{ key: 'oil', id: id('oil'), target: vessel, title: 'Oil', calendar: monthly, meter: 'port', usageLead: hours(5) }]
    expect(h.toolkit.validateInput(input, s.workspace)).toEqual([expect.objectContaining({ key: 'oil', field: 'usage' })])
    input.schedules[0].usage = every(100)
    await fine()
  })
  it('a unit whose part has work of its own retires without it', async () => {
    for (const key of ['engine', 'pump']) add('components', { key, name: key, location: 'bow', systems: ['deck'], ...(key === 'pump' ? { parent: 'engine' } : {}) })
    add('tasks', { key: 'hose', target: { kind: 'component', key: 'pump' }, title: 'Hose' })
    add('tasks', { key: 'mount', target: { kind: 'component', key: 'engine' }, title: 'Mount' })
    await fine()
    unitIn('engine').retired = {}
    delete unitIn('pump').parent
    input.tasks.pop()
    await fine()
    const states = async (api: Api) => Promise.all(['hose', 'mount'].map(async (key) => (await api.get('Tasks', id(key))).state))
    expect(await states(s.api)).toEqual(['pending', 'canceled'])
    expect(await s.api.get('Components', id('pump'))).toMatchObject({ status: 'installed', parentComponentId: null })
    await transfer()
    expect(await states(aboard())).toEqual(['pending', 'canceled'])
  })
  it('work that was reopened on a retired unit', async () => {
    add('components', { key: 'pump', name: 'Pump', location: 'bow', systems: ['deck'] })
    add('tasks', { key: 'hose', target: { kind: 'component', key: 'pump' }, title: 'Hose' })
    await fine()
    await act('completeTask', 'taskId', 'Tasks', id('hose'), { completion: { serviceDate: '2026-05-05', dateQuality: 'actual' } })
    input.tasks = []
    unitIn('pump').retired = {}
    await fine()
    await act('undoCompletion', 'taskId', 'Tasks', id('hose'))
    expect((await transfer()).limits).toEqual([expect.stringContaining('an open task on a retired unit')])
    expect(await aboard().list('Tasks')).toEqual({})
  })
  it('a part of a unit that stays retired when setup.json leaves that out', async () => {
    const engine = add('components', { key: 'engine', name: 'Engine', location: 'bow', systems: ['deck'], retired: {} })
    const hose = add('components', { key: 'hose', name: 'Hose', location: 'bow', systems: ['deck'] })
    await fine()
    delete engine.retired
    // A new unit waits, retired or not, and so do its tasks. A unit that is there keeps its parent, and the rest of the edit goes ahead.
    const pump = add('components', { key: 'pump', name: 'Pump', location: 'bow', systems: ['deck'], parent: 'engine' })
    const old = add('components', { key: 'old', name: 'Old', location: 'bow', systems: ['deck'], parent: 'engine', retired: {} })
    add('tasks', { key: 'seal', target: { kind: 'component', key: 'pump' }, title: 'Seal' })
    Object.assign(hose, { parent: 'engine', name: 'Hose 2' })
    const { conflicts, held } = await populate()
    const advice = expect.stringContaining('Its parent is retired in the sandbox')
    expect(conflicts.map((c: any) => [c.key, c.reason]).sort()).toEqual([['hose', advice], ['old', advice], ['pump', advice]])
    expect(conflicts.find((c: any) => c.key === 'hose').reason).toContain('Leave parent out to keep the one it has')
    expect(held.map((x: any) => x.name).sort()).toEqual(['Old', 'Pump', 'Seal (Pump)'])
    expect(await s.api.get('Components', id('hose'))).toMatchObject({ displayName: 'Hose 2', parentComponentId: null })
    for (const unit of [pump, old, hose]) delete unit.parent
    await fine()
    expect(await s.api.get('Components', id('pump'))).toMatchObject({ status: 'installed', parentComponentId: null })
    expect(await s.api.get('Components', id('old'))).toMatchObject({ status: 'retired', parentComponentId: null })
    await transfer()
  })
  it('a job that is a step of the one it follows', async () => {
    const job = (key: string, more = {}) => add('services', { key, target: vessel, title: key, ...on('2025-05-05'), ...more })
    job('refit')
    const own = job('paint', { partOf: 'refit', followUpOf: 'refit' })
    job('mast', { partOf: 'refit' })
    const deep = job('rig', { partOf: 'mast', followUpOf: 'refit' })
    const step = job('wax', { partOf: 'refit', followUpOf: 'mast' })
    expect(h.toolkit.validateInput(input, s.workspace)).toEqual([own, deep, step].map(({ key, followUpOf }) => expect.objectContaining({ key, field: 'followUpOf', message: expect.stringContaining(`${followUpOf} can't be finished before this`) })))
    // The last one only waits for the one before it.
    delete own.followUpOf
    delete deep.followUpOf
    await fine()
    expect((await s.api.get('Tasks', id(step.key))).followUpOfTaskId).toBe(id('mast'))
    await transfer()
  })
  it('a unit inside the one that replaced it', () => {
    add('components', { key: 'old', name: 'Old', location: 'bow', systems: ['deck'], retired: {}, parent: 'new' })
    add('components', { key: 'new', name: 'New', location: 'bow', systems: ['deck'], replaces: 'old' })
    expect(h.toolkit.validateInput(input, s.workspace)).toEqual([expect.objectContaining({ key: 'old', field: 'parent' })])
  })
})

describe('private documents', () => {
  const client = () => new h.toolkit.Client(h.boats.vessel.origin)
  const plan = () => h.toolkit.plan(s.workspace, client())
  /** Neither a new plan nor the one from before takes it along. */
  const refused = async (before: any, title = 'Paper') => {
    for (const attempt of [plan, () => h.toolkit.apply(s.workspace, client(), { planId: before.id, confirm: before.destination.id, report() {} })]) {
      await expect(attempt()).rejects.toMatchObject({ message: expect.stringContaining('private document'), details: [expect.stringMatching(new RegExp(`^${title}: `))] })
    }
    expect(Object.keys(await aboard().list('Documents'))).toEqual([])
  }
  const remove = (record: string) => act('removeRecord', 'id', 'Documents', record, { type: 'documents' })
  const file = () => add('documents', { key: 'paper', title: 'Paper', type: 'invoice', file: 'a.txt' })
  const note = () => add('documents', { key: 'paper', title: 'Paper', type: 'invoice', locator: 'Shelf' })

  for (const [kind, make] of [['a file', file], ['a place', note]] as const) {
    it(`stay private when the entry of ${kind} is taken out`, async () => {
      const paper = make()
      add('tasks', { key: 'job', target: vessel, title: 'Job', documents: ['paper'] })
      await fine()
      const before = await plan()
      paper.private = true
      delete input.tasks[0].documents
      expect((await told('paper', "Delete it in the sandbox's webapp")).reason).toContain('It stays private when its entry is taken out')
      await refused(before)
      input.documents = []
      const { conflicts, notInInput } = await populate()
      expect([conflicts.map((c: any) => c.kind), notInInput]).toEqual([['private'], []])
      await refused(before)

      const was = id('paper')
      await s.api.call('unlinkDocument', { ownerKind: 'task', ownerId: id('job'), documentId: was })
      await remove(was)
      await fine()
      await transfer()
      expect(await aboard().list('Documents')).toEqual({})
    })
  }
  it('are remembered from a populate that refused the file', async () => {
    const paper = file()
    add('tasks', { key: 'job', target: vessel, title: 'Job', documents: ['paper'] })
    await fine()
    const before = await plan()
    paper.private = true
    await expect(s.populate(input)).rejects.toMatchObject({ details: [expect.stringContaining("private, so it can't be linked")] })
    input.documents = []
    delete input.tasks[0].documents
    await populate()
    await refused(before)
  })
  it('are sent again once setup.json lists them without the mark', async () => {
    const paper = file()
    await fine()
    paper.private = true
    await told('paper', 'private')
    input.documents = []
    await populate()
    add('documents', { key: 'paper-2', id: id('paper'), title: 'Paper', type: 'invoice', file: 'a.txt' })
    await fine()
    await transfer()
    expect(Object.keys(await aboard().list('Documents'))).toEqual([id('paper')])
  })
  it('are not sent, nor anything else, while setup.json has a typing mistake', async () => {
    file().private = false
    await fine()
    const before = await plan()
    const text = readFileSync(join(s.home, 'setup.json'), 'utf8')
    for (const broken of [text.replace('"private":false}', '"private":true,}'), '{"documents":{}}', '[]']) {
      writeFileSync(join(s.home, 'setup.json'), broken)
      for (const attempt of [plan, () => h.toolkit.apply(s.workspace, client(), { planId: before.id, confirm: before.destination.id, report() {} })]) await expect(attempt()).rejects.toThrow("setup.json can't be read")
    }
    expect(await aboard().list('Documents')).toEqual({})
    writeFileSync(join(s.home, 'setup.json'), text)
    await transfer()
  })
  it('are known by their file under another key, and without it by their title', async () => {
    for (const [entry, change] of [[file(), { key: 'paper-2', title: 'Other' }], [file(), { key: 'paper-3', file: undefined }], [note(), { key: 'paper-4' }]] as const) {
      input.documents = [entry]
      await fine()
      const before = await plan()
      // One of the same title that setup.json lists is another document.
      input.documents = [{ ...entry, ...change, private: true }, { key: 'public', title: 'Paper', type: 'invoice', locator: 'Desk', edition: '2' }]
      const { conflicts } = await populate()
      expect(conflicts.map((c: any) => [c.kind, c.recordId])).toEqual([['private', id('paper')]])
      await refused(before)
      s = await h.begin()
    }
  })
  it('stay here when the same file is listed twice', async () => {
    file()
    const twin = add('documents', { key: 'twin', title: 'Twin', type: 'invoice', file: 'a.txt', private: true })
    await told('paper', 'same file as twin, which setup.json marked as private')
    await expect(plan()).rejects.toThrow('private document')
    // Nor does the other entry make this one public when it is taken out.
    input.documents.pop()
    await told('paper', 'list twin without private')
    Object.assign(add('documents', twin), { private: undefined, file: 'b.txt' })
    await fine()
    await transfer()
  })
  it('are refused when a copy comes back from the vessel', async () => {
    const paper = file()
    await fine()
    await transfer()
    paper.private = true
    await told('paper', 'private')
    input.documents = []
    await populate()
    for (let round = 0; round < 2; round++) {
      await h.toolkit.pull(s.workspace, client())
      await s.rebuild()
      await h.toolkit.seed(s.workspace, h.toolkit.latestBaseline(s.workspace), () => {})
      await expect(plan()).rejects.toThrow('private document')
      expect((await populate()).conflicts).toEqual([expect.objectContaining({ kind: 'private', reason: expect.stringContaining('The vessel has it already') })])
    }
    await aboard().call('removeRecord', { type: 'documents', id: id('paper'), expectedRevision: (await aboard().get('Documents', id('paper'))).revision })
    await remove(id('paper'))
    await fine()
  })
})

describe('what plan says about setup.json', () => {
  const plan = () => h.toolkit.plan(s.workspace, new h.toolkit.Client(h.boats.vessel.origin))
  it('names what populate refused, held back or left out, and an edit since', async () => {
    add('models', { key: 'm', manufacturer: 'Acme', modelNumber: 'M1' })
    add('recommendations', { key: 'advice', model: 'm', title: 'Oil', calendar: monthly, usage: every(100) })
    add('components', { key: 'old', name: 'Old', location: 'bow', systems: ['deck'], model: 'm', retired: {} })
    await fine()
    expect((await plan()).leftOut).toEqual([])
    add('schedules', { key: 'oil', component: 'old', recommendation: 'advice', meter: 'port', category: 'maintenance' })
    add('services', { key: 'did', schedule: 'oil', ...on('2025-05-05') })
    await told('oil', 'To keep it, run sandbox rebuild, then populate')
    const shown = [expect.stringMatching(/^oil, retired aboard: .*sandbox rebuild/), expect.stringMatching(/^Oil \(Old, 2025-05-05\): held back/)]
    const first = await plan()
    expect(first.leftOut).toEqual(expect.arrayContaining(shown))
    expect(readFileSync(first.path, 'utf8')).toContain('Left out of the sandbox')

    input.systems.push({ key: 'hull', name: 'Hull' })
    writeFileSync(join(s.home, 'setup.json'), JSON.stringify(input, null, 2))
    expect((await plan()).leftOut).toEqual([expect.stringContaining('setup.json changed since the last populate'), ...first.leftOut])
    await s.rebuild()
    expect((await plan()).leftOut).toEqual([expect.stringContaining('populate has not entered setup.json in this sandbox')])
    // Doing what it says puts everything in.
    await fine()
    expect((await transfer()).leftOut).toEqual([])
    expect(Object.values(await aboard().list('Tasks'))).toHaveLength(1)
  })
  it('does not count edits made in the webapp', async () => {
    await fine()
    await s.api.edit('Systems', id('deck'), { name: 'Upper deck' })
    expect((await populate()).conflicts).toHaveLength(1)
    expect((await plan()).leftOut).toEqual([])
  })
})

describe('in a copy of the vessel', () => {
  const april = '2026-04-01T08:00:00.000Z'
  /** A new sandbox with what is aboard, as after `pull` and `populate --baseline`. */
  const pulled = async (deleted = false) => {
    const pull = () => h.toolkit.pull(s.workspace, new h.toolkit.Client(h.boats.vessel.origin))
    if (deleted) {
      await expect(pull()).rejects.toThrow('Did the crew delete them')
      const file = join(s.home, 'decisions.json')
      const answers = JSON.parse(readFileSync(file, 'utf8'))
      answers.decisions['vessel/missing'].choose = 'deleted'
      writeFileSync(file, JSON.stringify(answers))
    }
    await pull()
    await s.rebuild()
    expect((await h.toolkit.seed(s.workspace, h.toolkit.latestBaseline(s.workspace), () => {})).failed).toEqual([])
  }
  const onBoat = async (operation: string, key: string, type: string, record: string, more = {}) => {
    const { revision: expectedRevision } = await aboard().get(type, record)
    return aboard().call(operation, { [key]: record, expectedRevision, ...more })
  }
  it('a wrong reading that the vessel has is put right with the next one', async () => {
    for (const [key, right] of [['port', 1300], ['starboard', 1200]] as const) input.meters.find((m: any) => m.key === key).currentReading = { ...hours(1250), observedAt: '2026-03-01T08:00:00.000Z', right }
    const [port, starboard] = input.meters
    const [high, low] = [port, starboard].map((m) => m.currentReading.right)
    for (const m of input.meters) delete m.currentReading.right
    await fine()
    await transfer()
    await pulled()
    for (const [m, value] of [[port, high], [starboard, low]]) {
      m.currentReading = { ...m.currentReading, value }
      await told(m.key, 'the vessel has it too. Give the next reading with its own later time.')
      Object.assign(m.currentReading, { value: value + 5, observedAt: april })
      if (m === starboard) {
        await told('starboard', 'lower than the current reading')
        m.changes = [
          { kind: 'reset', effectiveAt: '2026-03-10T12:00:00Z', reason: 'Typing mistake', finalCumulative: hours(1250), initialPhysical: hours(1200) },
          { kind: 'adjustment', effectiveAt: '2026-03-11T12:00:00Z', reason: 'Typing mistake', offset: hours(0) }
        ]
      }
      await fine()
    }
    await transfer()
    for (const [key, total] of [['port', 1305], ['starboard', 1205]] as const) expect((await aboard().get('Meters', id(key))).cumulativeReading).toBe(total * HOUR)
  })
  it('what was aboard already says so, and how to go on', async () => {
    const meter = input.meters[0]
    meter.currentReading = { ...hours(1000), observedAt: april }
    const paper = add('documents', { key: 'paper', title: 'Paper', type: 'invoice', file: 'a.txt' })
    const wrong = add('services', { key: 'wrong', target: vessel, title: 'Wrong', ...on('2025-05-05') })
    for (const key of ['m1', 'm2']) add('models', { key, manufacturer: 'Acme', modelNumber: key })
    const pump = add('components', { key: 'pump', name: 'Pump', location: 'bow', systems: ['deck'], model: 'm1', retired: {} })
    await fine()
    await transfer()
    await pulled()
    await fine()

    meter.changes = [replacement('2026-01-01', 900)]
    await told('port', 'The vessel has that reading too, so give the change a later time')
    meter.changes = [replacement('2026-04-02', 1000)]
    await fine()
    pump.model = 'm2'
    expect(await told('pump', 'Leave model out of setup.json to keep it as it is')).not.toMatchObject({ reason: expect.stringContaining('rebuild') })
    delete pump.model
    paper.mediaType = 'application/pdf'
    expect((await told('paper', 'Leave mediaType out')).reason).not.toContain('rebuild')
    delete paper.mediaType
    await fine()

    paper.private = true
    await told('paper', 'The vessel has it already, so delete it there too.')
    const gone = { type: 'documents' }
    await act('removeRecord', 'id', 'Documents', id('paper'), gone)
    await onBoat('removeRecord', 'id', 'Documents', id('paper'), gone)
    await fine()

    input.services = []
    const job = add('tasks', { key: 'wrong', target: vessel, title: 'Wrong' })
    await told('wrong', 'delete it on the vessel, which has it already, give this entry a new key, and start a new round with pull')
    await onBoat('deleteServiceEntry', 'taskId', 'Tasks', id('wrong'))
    job.key = 'right'
    await pulled(true)
    await fine()
    await transfer()
    expect(Object.values(await aboard().list('Tasks')).map((t) => [t.title, t.state])).toEqual([[wrong.title, 'pending']])
  })
})

describe('what finished work was for (D122)', () => {
  const component = (key: string) => ({ kind: 'component', key })
  const unit = (key: string) => ({ kind: 'component', id: id(key) })
  const targetOf = async (api: Api, key: string) => (await api.get('Tasks', id(key))).target
  const onBoat = async (key: string, change: object) => aboard().call('correctService', { taskId: id(key), expectedRevision: (await aboard().get('Tasks', id(key))).revision, ...change })

  it('is corrected in place, in setup.json or in the webapp, also to a unit that is retired', async () => {
    const service = add('services', { key: 'belt', target: component('port-engine'), title: 'Belt', ...on('2025-05-05', { cost: '10', currency: 'EUR' }), reading: read('port', 100) })
    await fine()
    const { completion } = await s.api.get('Tasks', id('belt'))
    // Together with something else, and to a unit that the same run adds.
    add('components', { key: 'pump', name: 'Pump', location: 'bow', systems: ['deck'], retired: { on: '2025-06-01' } })
    Object.assign(service, { target: component('pump'), notes: 'Worn' })
    await fine()
    expect(await targetOf(s.api, 'belt')).toEqual(unit('pump'))
    expect((await s.api.get('Tasks', id('belt'))).completion).toEqual({ ...completion, notes: 'Worn' })
    expect((await fine()).requests).toBe(0)
    await transfer()

    // The boat has it by now. A correction in the webapp of the sandbox reaches it, and is not entered twice.
    await act('correctService', 'taskId', 'Tasks', id('belt'), { target: unit('starboard-engine') })
    await told('belt', 'Changed in the webapp. The sandbox value was kept.')
    service.target = component('starboard-engine')
    await fine()
    await transfer()
    expect(await targetOf(aboard(), 'belt')).toEqual(unit('starboard-engine'))
    expect(Object.keys(await aboard().list('Tasks'))).toHaveLength(1)
  })

  it('is asked about when the boat and the sandbox have changed it differently', async () => {
    add('services', { key: 'belt', target: component('port-engine'), title: 'Belt', ...on('2025-05-05') })
    await fine()
    await transfer()
    await onBoat('belt', { target: unit('starboard-engine') })
    await act('correctService', 'taskId', 'Tasks', id('belt'), { target: vessel })
    const client = new h.toolkit.Client(h.boats.vessel.origin)
    const plan = await h.toolkit.plan(s.workspace, client)
    expect(plan.conflicts).toEqual([expect.objectContaining({ recordId: id('belt'), group: 'target', vessel: unit('starboard-engine'), sandbox: vessel, choices: ['vessel', 'sandbox'] })])
    expect(plan.steps).toEqual([])
    const file = join(s.home, 'decisions.json')
    const answers = JSON.parse(readFileSync(file, 'utf8'))
    answers.decisions[Object.keys(answers.decisions).find((key) => key.endsWith('/target'))!].choose = 'sandbox'
    writeFileSync(file, JSON.stringify(answers))
    const { id: planId, destination } = await h.toolkit.plan(s.workspace, client)
    await h.toolkit.apply(s.workspace, client, { planId, confirm: destination.id, report() {} })
    expect(await targetOf(aboard(), 'belt')).toEqual(vessel)
    expect((await h.toolkit.plan(s.workspace, client)).steps).toEqual([])
  })

  it('stays as it is for canceled work, and work that is still open is edited as before', async () => {
    const [paint, wax] = ['paint', 'wax'].map((key) => add('tasks', { key, target: component('port-engine'), title: key }))
    await fine()
    await act('cancelTask', 'taskId', 'Tasks', id('paint'), { reason: 'Not needed' })
    wax.target = component('starboard-engine')
    paint.target = component('starboard-engine')
    await told('paint', "This job is closed in the sandbox, so this can't change.")
    expect([await targetOf(s.api, 'paint'), await targetOf(s.api, 'wax')]).toEqual([unit('port-engine'), unit('starboard-engine')])
  })
})
