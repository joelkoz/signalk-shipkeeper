import { beforeAll, describe, expect, it } from 'vitest'
import { load } from './toolkit.js'

let compare: any
let buildSteps: any
let fixedDates: any
const TYPES = ['Systems', 'Locations', 'Parties', 'Documents', 'Models', 'Templates', 'Meters', 'Components', 'Definitions', 'Tasks', 'Incidents', 'IncidentNotes'].map((t) => `shipkeeper${t}`)
beforeAll(async () => {
  ;({ compare } = await load('compare'))
  ;({ buildSteps } = await load('steps'))
  ;({ fixedDates } = await load('model'))
})

type Values = Record<string, unknown>
/** A dataset from records written as [type, id, values, info]. */
function data(...records: Array<[string, string, Values, Values?]>) {
  const all: any = { records: Object.fromEntries(TYPES.map((t) => [t, {}])) }
  for (const [type, id, values, info = {}] of records) all.records[`shipkeeper${type}`][id] = { type: `shipkeeper${type}`, id, revision: 1, values, info }
  return all
}
const unit = (id: string, more: Values = {}, info: Values = {}): [string, string, Values, Values] => [
  'Components', id,
  { name: id, model: null, parent: null, location: 'room', systems: ['s1'], serialNumber: null, installedOn: null, lifecycle: { status: 'installed', removedOn: null }, ...more },
  { replacesId: null, ...info }
]
const place = (id: string, parent: string | null = null): [string, string, Values] => ['Locations', id, { name: id, parent }]
const ship = [place('room'), ['Systems', 's1', { name: 's1', parent: null }], ['Systems', 's2', { name: 's2', parent: null }]] as Array<[string, string, Values]>
const schedule = (id: string, more: Values = {}, info: Values = {}): [string, string, Values, Values] => [
  'Definitions', id,
  { title: id, description: null, recurrence: { calendar: { kind: 'elapsed', interval: 1, unit: 'year' }, usage: null }, meter: null, calendarLeadDays: 0, usageLead: 0, category: null, severity: null, priority: 'normal', start: { choice: 'unresolved' }, paused: false, ...more },
  { actualId: id, templateId: null, target: { kind: 'vessel' }, retired: false, title: id, ...info }
]
const service = (id: string, definitionId: string | null, more: Values = {}): [string, string, Values, Values] => [
  'Tasks', id,
  { title: id, target: { kind: 'vessel' }, parent: null, lifecycle: { state: 'completed' }, serviceDate: { date: '2026-01-01', quality: 'actual' }, reading: null, performer: null, serviceNotes: null, cost: null, evidence: [], ...more },
  { definitionId, followUpOf: null, scheduled: false }
]
const open = (id: string, definitionId: string): [string, string, Values, Values] => ['Tasks', id, { title: id, target: { kind: 'vessel' }, lifecycle: { state: 'pending' }, evidence: [] }, { definitionId, scheduled: true, followUpOf: null }]

/** Compares edits made on each side of one common original. */
const three = (original: any, vessel: any, sandbox: any, more: object = {}) => compare({ source: sandbox, sourceBase: original, dest: vessel, destBase: original, ...more })
const changed = (r: any) => Object.fromEntries(r.changes.map((c: any) => [c.id, Object.fromEntries([...Object.entries<any>(c.values).map(([g, v]) => [g, v.to]), ...Object.entries(c.sets)])]))

describe('comparing one value', () => {
  const base = data(...ship, unit('u', { serialNumber: 'A' }))
  const side = (serialNumber: string) => data(...ship, unit('u', { serialNumber }))
  it.each([
    ['only the vessel changed', 'B', 'A', {}, 0],
    ['only the sandbox changed', 'A', 'B', { u: { serialNumber: 'B' } }, 0],
    ['both reached the same result', 'B', 'B', {}, 0],
    ['both changed it differently', 'B', 'C', {}, 1]
  ])('%s', (_, vessel, sandbox, changes, conflicts) => {
    const result = three(base, side(vessel), side(sandbox))
    expect(changed(result)).toEqual(changes)
    expect(result.conflicts).toHaveLength(conflicts)
    if (conflicts) expect(result.conflicts[0]).toMatchObject({ original: 'A', vessel, sandbox })
  })

  it("D125: takes a priority that ShipKeeper raised for nobody's edit, and for high if that is wanted", () => {
    // Read as normal, and marked. See the parser of tasks in the model.
    const job = (priority: string, raised = false) => {
      const [type, id, values, info] = service('t', null, { priority, lifecycle: { state: 'pending' } })
      return data(...ship, [type, id, values, { ...info, raised }])
    }
    const [normal, raised] = [job('normal'), job('normal', true)]
    expect(three(normal, raised, normal)).toMatchObject({ changes: [], conflicts: [], kept: [] })
    expect(three(normal, normal, raised)).toMatchObject({ changes: [], conflicts: [], kept: [] })
    expect(three(normal, raised, job('high'))).toMatchObject({ changes: [], conflicts: [], kept: [] })
    // Any other choice of the owner goes through, and nobody has to be asked.
    expect(changed(three(normal, raised, job('urgent')))).toEqual({ t: { priority: 'urgent' } })
    expect(changed(three(normal, raised, job('low')))).toEqual({ t: { priority: 'low' } })
    // The same in a later round, after both sides agreed on high.
    const agreed = { 'shipkeeperTasks/t': { priority: 'high' } }
    expect(three(normal, raised, job('high'), { agreed })).toMatchObject({ changes: [], conflicts: [], kept: [] })
    const later = three(normal, raised, job('urgent'), { agreed })
    expect([changed(later), later.conflicts]).toEqual([{ t: { priority: 'urgent' } }, []])
    // Set back aboard since, which is somebody's choice.
    expect(three(normal, normal, job('high'), { agreed })).toMatchObject({ changes: [], kept: [{ group: 'priority', vessel: 'normal' }] })
    // What someone aboard chose is still theirs.
    expect(three(normal, job('high'), normal).kept).toMatchObject([{ group: 'priority', vessel: 'high' }])
    expect(three(normal, job('low'), job('high')).conflicts).toHaveLength(1)
  })

  it('merges edits to different values of one record', () => {
    const result = three(base, side('B'), data(...ship, unit('u', { serialNumber: 'A', installedOn: '2020-01-01' })))
    expect(changed(result)).toEqual({ u: { installedOn: '2020-01-01' } })
    expect(result.changes[0].merged).toBe(true)
  })

  it('treats a value left out as no opinion, never as empty', () => {
    const partial = data(...ship, unit('u'))
    delete partial.records.shipkeeperComponents.u.values.serialNumber
    expect(three(base, base, partial).changes).toEqual([])
  })

  it('holds back an unsettled record and everything that refers to it', () => {
    const sandbox = data(...ship, unit('u', { serialNumber: 'C', installedOn: '2020-01-01' }), unit('part', { parent: 'u' }), service('work', null, { target: { kind: 'component', id: 'part' } }), unit('free'))
    const result = three(base, side('B'), sandbox)
    expect(Object.keys(changed(result))).toEqual(['free'])
    expect(result.held.map((h: any) => h.key.split('/')[1]).sort()).toEqual(['part', 'u', 'work'])
  })

  it('accepts an answer only for the values it was given for', () => {
    const { conflicts: [conflict] } = three(base, side('B'), side('C'))
    const answer = (choose: string, value?: unknown) => ({ [conflict.id]: { choose, value, about: conflict.about, sandbox: 'C' } })
    expect(changed(three(base, side('B'), side('C'), { decisions: answer('sandbox') }))).toEqual({ u: { serialNumber: 'C' } })
    expect(changed(three(base, side('B'), side('C'), { decisions: answer('value', 'D') }))).toEqual({ u: { serialNumber: 'D' } })
    expect(three(base, side('B'), side('C'), { decisions: answer('vessel') })).toMatchObject({ changes: [], held: [] })
    expect(three(base, side('X'), side('C'), { decisions: answer('sandbox') }).conflicts[0]).toMatchObject({ decision: null, badAnswer: expect.stringContaining('changed since') })
    // Once carried out, it is settled. A new edit in the sandbox reopens it.
    expect(three(base, side('D'), side('C'), { decisions: answer('value', 'D') })).toMatchObject({ changes: [], conflicts: [] })
    expect(three(base, side('D'), side('E'), { decisions: answer('value', 'D') }).conflicts).toHaveLength(1)
  })
})

describe('answers that can not be used', () => {
  const base = data(...ship, service('s', null, { cost: { amount: '1', currency: 'USD' } }))
  const side = (amount: string) => data(...ship, service('s', null, { cost: { amount, currency: 'USD' } }))
  const compareWith = (answer: object) => {
    const { conflicts: [conflict] } = three(base, side('2'), side('3'))
    return three(base, side('2'), side('3'), { decisions: { [conflict.id]: { about: conflict.about, sandbox: conflict.sandbox, ...answer } } })
  }
  it.each([
    ['a bare amount', '444.00'],
    ['a number', { amount: 444, currency: 'USD' }],
    ['a missing currency', { amount: '444.00' }],
    ['an unknown member', { amount: '444.00', currency: 'USD', note: 'x' }],
    ['nothing', undefined]
  ])('leaves the value aboard alone for %s', (_, value) => {
    const result = compareWith({ choose: 'value', value })
    expect(result.changes).toEqual([])
    expect(result.conflicts[0]).toMatchObject({ decision: null, correctable: true, badAnswer: expect.stringContaining("can't be used") })
  })
  it('accepts a value in the right form, and null where nothing is a real answer', () => {
    expect(changed(compareWith({ choose: 'value', value: { amount: '444.00', currency: 'USD' } }))).toEqual({ s: { cost: { amount: '444.00', currency: 'USD' } } })
    expect(changed(compareWith({ choose: 'value', value: null }))).toEqual({ s: { cost: null } })
  })
  it('names a mistyped choice as such', () => {
    expect(compareWith({ choose: 'vesel' }).conflicts[0].badAnswer).toMatch(/"vesel" is not one of the choices/)
  })
  it('refuses an ID that names nothing', () => {
    const at = (parent: string | null) => data(place('a', parent), place('b'), place('c'))
    const { conflicts: [conflict] } = three(at(null), at('b'), at('c'))
    const answer = (value: string) => ({ decisions: { [conflict.id]: { about: conflict.about, sandbox: 'c', choose: 'value', value } } })
    expect(three(at(null), at('b'), at('c'), answer('nowhere')).changes).toEqual([])
    expect(three(at(null), at('b'), at('c'), answer('c')).changes).toHaveLength(1)
  })
})

describe('the values a question rests on', () => {
  const about = (r: any) => r.conflicts.map((c: any) => [c.group, c.about])
  const questions: Array<[string, (n: number) => any]> = [
    ['a record removed aboard and edited here', (n) => three(data(...ship, unit('u')), data(...ship), data(...ship, unit('u', { serialNumber: `S${n}` })))],
    ['evidence for outstanding work', (n) => {
      const base = data(schedule('d'), open('t', 'd'))
      return three(base, base, data(schedule('d'), open('t', 'd'), service('s', 'd', { serviceDate: { date: `2026-01-0${n}`, quality: 'actual' } })))
    }],
    ['new terms for outstanding work', (n) => {
      const at = (interval: number) => data(schedule('d', { recurrence: { calendar: { kind: 'elapsed', interval, unit: 'year' }, usage: null } }), open('t', 'd'))
      return three(at(9), at(9), at(n))
    }],
    ['a job reopened here and corrected aboard', (n) => {
      const at = (notes: string | null) => data(service('s', null, { serviceNotes: notes }))
      return three(at(null), at(`note ${n}`), data(['Tasks', 's', { title: 's', target: { kind: 'vessel' }, parent: null, lifecycle: { state: 'pending' }, evidence: [] }, { definitionId: null, followUpOf: null, scheduled: false }]))
    }],
    ['a schedule retired aboard and edited here', (n) => three(data(schedule('d')), data(schedule('d', {}, { retired: true })), data(schedule('d', { calendarLeadDays: n })))],
    ['a possible duplicate', (n) => three(data(...ship), data(...ship, unit('a', { name: 'Pump', serialNumber: `S${n}` })), data(...ship, unit('b', { name: 'Pump' })))]
  ]
  it.each(questions)('changes the question when they change: %s', (_, ask) => {
    expect(about(ask(1))).toHaveLength(1)
    expect(about(ask(1))).toEqual(about(ask(1)))
    expect(about(ask(2))).not.toEqual(about(ask(1)))
  })
})

describe('a service reading without a total', () => {
  const counter = ['Meters', 'm', { name: 'Hours', quantity: { kind: 'runtime', unit: 's', name: null } }] as [string, string, Values]
  const at = (reading: Values | null) => data(...ship, counter, service('s', null, { reading }))
  const read = (cumulative: number | null) => ({ meterId: 'm', quality: 'actual', physical: 18000, cumulative })
  const [waiting, total] = [read(null), read(378000)]
  const group = (r: any) => [changed(r).s?.reading, r.conflicts.map((c: any) => c.group), r.limits.length, r.kept.map((k: any) => k.group), r.satisfied]

  it.each([
    ['it waits only in the sandbox', null, null, waiting, [undefined, [], 1, [], 0]],
    ['it waits in the sandbox and has a total aboard', null, total, waiting, [undefined, [], 1, ['reading'], 0]],
    ['it waits aboard and has a total in the sandbox', null, waiting, total, [undefined, ['reading'], 0, [], 0]],
    ['it still waits aboard and got a total in the sandbox', waiting, waiting, total, [undefined, ['reading'], 0, [], 0]],
    ['it got a total aboard', waiting, total, waiting, [undefined, [], 0, ['reading'], 0]],
    ['the sandbox removed it', waiting, waiting, null, [null, [], 0, [], 0]]
  ])('is neither sent nor taken for equal when %s', (_, original, vessel, sandbox, expected) => {
    expect(group(three(at(original), at(vessel), at(sandbox)))).toEqual(expected)
  })
  it('is left out of a new service, and the plan says so', () => {
    const result = three(data(...ship, counter), data(...ship, counter), at(waiting))
    expect(changed(result).s).not.toHaveProperty('reading')
    expect(result.limits).toEqual([expect.stringMatching(/its reading of 5 h has no total .* not sent/)])
  })
  it('can not be typed as an answer, and a total can', () => {
    const base = at(null)
    const { conflicts: [c] } = three(base, at(waiting), at(total))
    const answer = (value: unknown) => three(base, at(waiting), at(total), { decisions: { [c.id]: { choose: 'value', value, about: c.about, sandbox: total } } })
    expect(answer(waiting).conflicts[0]).toMatchObject({ decision: null, badAnswer: expect.stringMatching(/Give the total.*choose vessel/) })
    expect(changed(answer(read(18000))).s.reading).toEqual(read(18000))
  })
})

describe('readings that wait for a counter change', () => {
  const quantity = { kind: 'runtime', unit: 's', name: null }
  const meter = (offsets: unknown[], waiting: unknown[] = [], reading: unknown = null) =>
    data(...ship, ['Meters', 'm', { name: 'Hours', quantity, source: { mode: 'manual', path: null }, maxAge: null, offsets, reading }, { waiting, physical: 3600000, observedAt: '2026-01-01T00:00:00Z' }])
  const held = (id: string, observedAt: string, source = 'manual') => ({ id, physical: 3600, observedAt, source })
  const reset = { kind: 'replacement', effectiveAt: '2026-02-01T00:00:00Z', reason: 'New', finalCumulative: 3600000, initialPhysical: 0 }
  const adjustment = { kind: 'adjustment', effectiveAt: '2026-02-01T00:00:00Z', reason: 'x', offset: 5 }
  const waiting = [held('a', '2026-01-15T00:00:00Z'), held('b', '2026-02-15T00:00:00Z'), held('f', '2026-02-16T00:00:00Z', 'signalk')]

  it('are in the plan with what happens to each, and named in the request', () => {
    const [vessel, sandbox] = [meter([], waiting), meter([reset])]
    const { changes } = three(meter([]), vessel, sandbox)
    expect(changes[0].effects.map((e: any) => [e.action, e.id, e.name])).toEqual([
      ['discardReading', 'a', '1 h at 2026-01-15T00:00:00Z'],
      ['countReading', 'b', '1 h at 2026-02-15T00:00:00Z'],
      ['settleFeed', 'm', '1 h at 2026-02-16T00:00:00Z']
    ])
    expect(buildSteps(changes, { source: sandbox, dest: vessel }).steps[0].intent.reviewed).toEqual(['a', 'b'])
  })
  it('stay as they are when the counter is only adjusted', () => {
    expect(three(meter([]), meter([], waiting), meter([adjustment])).changes[0].effects).toEqual([])
  })
  describe('and a later reading of the new counter', () => {
    const HOUR = 3600
    const at = (month: number, hours: number) => ({ physical: hours * HOUR, observedAt: `2026-0${month}-20T00:00:00Z` })
    const waits = (month: number, hours: number) => ({ ...held(`w${month}`, `2026-0${month}-20T00:00:00Z`), physical: hours * HOUR })
    // The old counter shows 1000 h. The new one starts at 10 h on February 1.
    const change = { ...reset, initialPhysical: 10 * HOUR }
    const old = { physical: 1000 * HOUR, observedAt: '2026-01-01T00:00:00Z' }
    const plan = (reading: unknown, waiting: unknown[] = [], offsets: unknown[] = [change]) => {
      const [vessel, sandbox] = [meter([], waiting, old), meter(offsets, [], reading)]
      const result = three(meter([], [], old), vessel, sandbox)
      const { steps } = buildSteps(result.changes, { source: sandbox, dest: vessel })
      return [result.conflicts.map((c: any) => [c.group, c.vessel.waiting?.length ?? c.vessel.physical / HOUR]), steps.map((s: any) => s.op)]
    }
    it.each([
      ['goes with the change', at(3, 12), [], [[], ['offset', 'reading']]],
      ['may equal the starting value', at(3, 10), [], [[], ['offset', 'reading']]],
      ['goes after a waiting one that fits', at(4, 12), [waits(3, 11)], [[], ['offset', 'reading']]],
      ['is not needed if the waiting one is newer', at(3, 12), [waits(4, 13)], [[], ['offset']]],
      ['goes if the waiting one was from the old counter', at(3, 12), [waits(1, 900)], [[], ['offset', 'reading']]],
      ['is asked about below the starting value', at(3, 9), [], [[['reading', 10]], []]],
      ['is asked about below a waiting one that fits', at(4, 12), [waits(3, 15)], [[['reading', 15]], []]],
      ['is asked about behind one that keeps waiting', at(4, 12), [waits(3, 5)], [[['reading', 1]], []]],
      ['goes before the change if it was taken before', at(1, 1000), [], [[], ['reading', 'offset']]],
      ['is asked about if it is lower and was taken before', at(1, 12), [], [[['reading', 1000]], []]]
    ])('%s', (_, reading, waiting, expected) => {
      expect(plan(reading, waiting)).toEqual(expected)
    })
    it('counts from the latest of two changes', () => {
      const second = { ...reset, effectiveAt: '2026-04-01T00:00:00Z', finalCumulative: 1100 * HOUR, initialPhysical: 0 }
      expect(plan(at(5, 2), [], [change, second])).toEqual([[], ['offset', 'offset', 'reading']])
      expect(plan(at(3, 2), [], [change, second])).toEqual([[['reading', 10]], []])
    })
    it('is still lower when the counter was only adjusted', () => {
      expect(plan(at(3, 12), [], [adjustment])).toEqual([[['reading', 1000]], []])
    })
  })
  it('keep back a new reading that would have to wait with them', () => {
    const newer = { physical: 3700000, observedAt: '2026-03-01T00:00:00Z' }
    const result = three(meter([]), meter([], waiting), meter([], [], newer))
    expect(result.changes).toEqual([])
    expect(result.conflicts).toEqual([expect.objectContaining({ group: 'reading', choices: ['vessel'] })])
    expect(three(meter([]), meter([], [waiting[2]]), meter([], [], newer)).conflicts).toEqual([])
  })
})

describe('what happened to a meter', () => {
  const HOUR = 3600
  const quantity = { kind: 'runtime', unit: 's', name: null }
  const meter = (values: Values, info: Values = {}) =>
    data(...ship, ['Meters', 'm', { name: 'Hours', quantity, source: { mode: 'manual', path: null }, maxAge: null, offsets: [], reading: null, ...values }, { waiting: [], observations: [], physical: null, observedAt: null, ...info }])
  const read = (hours: number, day: number) => ({ physical: hours * HOUR, observedAt: `2026-01-${day}T00:00:00Z` })
  const change = (day: number, hours: number) => ({ kind: 'replacement', effectiveAt: `2026-01-${day}T00:00:00Z`, reason: 'New', finalCumulative: hours * HOUR, initialPhysical: 0 })
  const steps = (from: any, to: any, more = {}) => buildSteps(three(from, from, to).changes, { source: to, dest: from, ...more }).steps.map((s: any) => [s.op, s.intent.physical === undefined ? null : s.intent.physical / HOUR])

  it('puts a reading taken at the moment of a change after it', () => {
    const observations = [read(1000, 10), read(3, 11), read(200, 12), read(2, 13)]
    const aboard = meter({ offsets: [change(11, 1000), change(13, 1200)], reading: observations[3] }, { observations })
    expect(steps(data(...ship), aboard, { copying: true })).toEqual([['create', null], ['reading', 1000], ['offset', null], ['reading', 200], ['offset', null], ['reading', 2]])
  })
  it('keeps a reading of the old counter before its change, even at the same moment', () => {
    const [old, first] = [{ ...read(1000, 11), period: null }, { ...read(3, 11), period: 'p' }]
    const periods = [{ id: 'p', offset: 0, effectiveAt: '2026-01-11T00:00:00Z' }]
    const copy = (...observations: any[]) => steps(data(...ship), meter({ offsets: [change(11, 1000)], reading: observations.at(-1) }, { observations, periods }), { copying: true }).slice(1)
    expect(copy(old)).toEqual([['reading', 1000], ['offset', null]])
    expect(copy(old, first)).toEqual([['reading', 1000], ['offset', null], ['reading', 3]])
  })
  it('sends the last reading before the meter is read from Signal K', () => {
    const live = { source: { mode: 'signalk', path: 'p' } }
    expect(steps(meter({}), meter({ ...live, reading: read(5, 10) }))).toEqual([['reading', 5], ['connect', null]])
    expect(steps(data(...ship), meter({ ...live, reading: read(5, 10) }))).toEqual([['create', null], ['reading', 5], ['connect', null]])
    expect(steps(data(...ship), meter(live))).toEqual([['create', null]])
  })
  it('sends the latest reading after the services that use the meter', () => {
    const from = meter({})
    const to = meter({ reading: read(1005, 12) })
    to.records.shipkeeperTasks = data(service('s', null, { reading: { meterId: 'm', quality: 'actual', physical: 1001 * HOUR, cumulative: 1001 * HOUR } })).records.shipkeeperTasks
    expect(steps(from, to).map(([op]: any) => op)).toEqual(['service', 'reading'])
  })
  it('holds back two counter changes while a reading waits aboard, and not one', () => {
    const waiting = [{ id: 'w', ...read(5, 20), source: 'manual' }]
    const [from, aboard] = [meter({ reading: read(1000, 1) }), meter({ reading: read(1000, 1) }, { waiting, ...read(1000, 1) })]
    const plan = (...offsets: unknown[]) => three(from, aboard, meter({ offsets, reading: read(1000, 1) }))
    const held = plan(change(11, 1000), change(13, 1020))
    expect([held.changes, held.conflicts]).toEqual([[], [expect.objectContaining({ id: 'shipkeeperMeters/m/offsets-waiting', choices: ['vessel'] })]])
    expect(plan(change(11, 1000)).conflicts).toEqual([])
  })
})

describe('notes and links of a unit (D110)', () => {
  const path = (target: string, label: string | null = null) => ({ kind: 'signalkPath', target, label })
  const side = (more: Values = {}) => data(['Components', 'c', { name: 'House bank', model: null, parent: null, location: null, systems: [], serialNumber: null, installedOn: null, lifecycle: { status: 'installed', removedOn: null }, ...more }, { replacesId: null }])
  it('are merged like any other value, the links as one list, and asked about when both sides changed them', () => {
    expect(changed(three(side({ notes: null, links: [] }), side({ notes: null, links: [] }), side({ notes: 'Never equalize', links: [path('a.b')] })))).toEqual({ c: { notes: 'Never equalize', links: [path('a.b')] } })
    expect(changed(three(side({ notes: 'Old', links: [path('a.b')] }), side({ notes: 'Old', links: [path('a.b')] }), side({ notes: null, links: [] })))).toEqual({ c: { notes: null, links: [] } })
    const both = three(side({ notes: 'Old', links: [path('a.b')] }), side({ notes: 'Aboard', links: [path('a.b', 'Volts')] }), side({ notes: 'Here', links: [] }))
    expect(both.conflicts.map((c: any) => c.id).sort()).toEqual(['shipkeeperComponents/c/links', 'shipkeeperComponents/c/notes'])
  })
  it('are checked when someone types them into an answer, as the server will check them', async () => {
    const { shapeProblem } = await load('shapes')
    const say = (value: unknown) => shapeProblem('shipkeeperComponents', 'links', value, () => true)
    expect(say([path('a.b', 'Volts'), { kind: 'signalkResource', target: 'wiring/7', label: null }])).toBeNull()
    expect(say([])).toBeNull()
    for (const wrong of [null, [path('a/b')], [path('a.b'), path('a.b', 'Again')], [path(' a.b')], [path('a.b', ' Volts')], [{ kind: 'url', target: 'x', label: null }], [{ kind: 'signalkPath', target: 'a.b' }]]) expect(say(wrong), JSON.stringify(wrong)).toBeTruthy()
  })
  it('left out say nothing, and copies made before there were such values still compare', () => {
    expect(three(side({ notes: 'Old', links: [path('a.b')] }), side({ notes: 'Old', links: [path('a.b')] }), side())).toMatchObject({ changes: [], conflicts: [] })
    expect(three(side(), side({ notes: null, links: [] }), side({ notes: null, links: [] }))).toMatchObject({ changes: [], conflicts: [] })
    expect(changed(three(side(), side({ notes: null, links: [] }), side({ notes: 'New', links: [] })))).toEqual({ c: { notes: 'New' } })
  })
})

describe('documents of a unit (D128)', () => {
  const papers: Array<[string, string, Values, Values]> = ['a', 'b', 'c'].map((id) => ['Documents', id, { title: id, documentType: 'photo', edition: null, party: null, locator: 'Phone' }, { digest: null, sourceKind: 'external' }])
  const side = (documents?: string[], more: Values = {}) => data(...ship, ...papers, unit('u', { ...(documents === undefined ? {} : { documents }), ...more }))
  const steps = (result: any, source: any, dest: any) => buildSteps(result.changes, { source, dest }).steps.map((s: any) => [s.op, s.id, s.intent.ownerKind, s.intent.documentId])
  it('are merged one by one, so that what the vessel linked stays', () => {
    const [from, aboard, here] = [side(['a']), side(['a', 'b']), side(['c'])]
    const result = three(from, aboard, here)
    expect(result.conflicts).toEqual([])
    expect(changed(result)).toEqual({ u: { documents: { add: ['c'], remove: ['a'] } } })
    expect(steps(result, here, aboard)).toEqual([['unlink', 'u', 'component', 'a'], ['link', 'u', 'component', 'c']])
  })
  it('left out say nothing, and copies made before a unit had any still compare', () => {
    expect(three(side(['a']), side(['a']), side())).toMatchObject({ changes: [], conflicts: [] })
    expect(three(side(), side([]), side([]))).toMatchObject({ changes: [], conflicts: [] })
    expect(changed(three(side(), side([]), side(['a'])))).toEqual({ u: { documents: { add: ['a'], remove: [] } } })
    // Someone linked it aboard after that copy was made.
    expect(changed(three(side(), side(['b']), side([])))).toEqual({})
  })
  it('are linked once the unit and the document are there, and before the unit retires', () => {
    const dest = data(...ship)
    const old = unit('old', { documents: ['a'], lifecycle: { status: 'retired', removedOn: null } })
    const source = data(...ship, ...papers.slice(0, 2), old, unit('new', { documents: ['a', 'b'] }, { replacesId: 'old' }))
    const result = three(data(...ship), dest, source)
    expect(result.conflicts).toEqual([])
    const all = buildSteps(result.changes, { source, dest }).steps
    const at = (op: string, id: string, documentId?: string) => {
      const index = all.findIndex((s: any) => s.op === op && s.id === id && s.intent.documentId === documentId)
      expect(index, `${op} ${id}`).toBeGreaterThanOrEqual(0)
      return index
    }
    expect(all.find((s: any) => s.op === 'create' && s.id === 'old').intent.values).not.toHaveProperty('documents')
    expect(Math.max(at('create', 'a'), at('create', 'old'))).toBeLessThan(at('link', 'old', 'a'))
    expect(at('link', 'old', 'a')).toBeLessThan(at('retire', 'old'))
    // The retirement creates the new one, without the documents of either.
    expect(all[at('retire', 'old')].intent.replacement.values).not.toHaveProperty('documents')
    expect(at('retire', 'old')).toBeLessThan(Math.min(at('link', 'new', 'a'), at('link', 'new', 'b')))
  })
  it('go without one that the vessel removed, and keep everything else about the unit', () => {
    const from = data(...ship, ...papers)
    const aboard = data(...ship, ...papers.slice(1))
    const here = data(...ship, ...papers, unit('u', { documents: ['a', 'b'] }), service('job', null, { target: { kind: 'component', id: 'u' } }))
    const [question, ...others] = three(from, aboard, here).conflicts
    expect(others).toEqual([])
    expect(question).toMatchObject({ id: 'shipkeeperComponents/u/needs-a', kind: 'removed', choices: ['vessel'], reason: expect.stringContaining('send the component without the link to it') })
    const result = three(from, aboard, here, { decisions: { [question.id]: { about: question.about, choose: 'vessel' } } })
    expect(result.changes.map((c: any) => c.id).sort()).toEqual(['job', 'u'])
    expect(steps(result, here, aboard).filter(([op]: any) => op === 'link')).toEqual([['link', 'u', 'component', 'b']])
  })
})

describe('who a document is from (D98)', () => {
  const paper = (party?: string | null): [string, string, Values, Values] => ['Documents', 'd', { title: 'Bill', documentType: 'invoice', edition: null, locator: 'Desk', ...(party === undefined ? {} : { party }) }, { digest: null, sourceKind: 'external' }]
  const people = ['yard', 'diver'].map((id): [string, string, Values] => ['Parties', id, { kind: 'person', name: id }])
  const side = (party?: string | null) => data(...people, paper(party))
  it('is merged like any other value, and asked about when both sides changed it', () => {
    expect(changed(three(side(null), side(null), side('yard')))).toEqual({ d: { party: 'yard' } })
    expect(changed(three(side('yard'), side('yard'), side(null)))).toEqual({ d: { party: null } })
    expect(changed(three(side(null), side('yard'), side(null)))).toEqual({})
    expect(three(side(null), side('yard'), side('diver')).conflicts).toMatchObject([{ id: 'shipkeeperDocuments/d/party', vessel: 'yard', sandbox: 'diver', choices: ['vessel', 'sandbox', 'value'] }])
  })
  it('left out says nothing, and copies made before there was such a value still compare', () => {
    expect(three(side('yard'), side('yard'), side())).toMatchObject({ changes: [], conflicts: [] })
    expect(three(side(), side(null), side(null))).toMatchObject({ changes: [], conflicts: [] })
    expect(changed(three(side(), side(null), side('yard')))).toEqual({ d: { party: 'yard' } })
  })
  it('goes without a person that the vessel removed, and keeps everything else about it', () => {
    const [, diver] = people
    const answered = (original: any, vessel: any, sandbox: any) => {
      const [question, ...others] = three(original, vessel, sandbox).conflicts
      expect(others).toEqual([])
      expect(question).toMatchObject({ id: 'shipkeeperDocuments/d/party-removed', kind: 'removed', sandbox: 'yard', choices: ['vessel'] })
      return { question, result: three(original, vessel, sandbox, { decisions: { [question.id]: { about: question.about, choose: 'vessel' } } }) }
    }
    // A new one still goes, with the service that rests on it.
    const work = service('job', null, { evidence: ['d'] })
    const added = data(...people, paper('yard'), work)
    expect(three(data(...people), data(diver!), added).held.map((h: any) => h.key)).toEqual(['shipkeeperTasks/job'].concat('shipkeeperDocuments/d').sort())
    const fresh = answered(data(...people), data(diver!), added)
    expect(fresh.question.reason).toContain('send the document without naming anyone')
    expect(fresh.result.changes.map((c: any) => c.id).sort()).toEqual(['d', 'job'])
    const { steps } = buildSteps(fresh.result.changes, { source: added, dest: data(diver!) })
    expect(steps.find((s: any) => s.type === 'shipkeeperDocuments').intent.values).toEqual({ title: 'Bill', documentType: 'invoice', edition: null, locator: 'Desk' })
    // One that is there keeps what the vessel says, and gets its other edits.
    const edited = data(...people, paper('yard'))
    edited.records.shipkeeperDocuments.d.values.title = 'Rigging bill'
    const known = answered(side(null), data(diver!, paper(null)), edited)
    expect(known.question.reason).toContain('as it is there')
    expect(changed(known.result)).toEqual({ d: { title: 'Rigging bill' } })
  })
  it('says what to do about a server from before there was such a value', async () => {
    const { parseRecord } = await load('model')
    const stored = { id: 'd', revision: 1, title: 'Bill', type: 'invoice', documentRevision: null, partyId: null, locator: 'Desk', sourceKind: 'external', contentDigest: null, byteLength: null, originalFilename: null, mediaType: null, available: true, memoId: null, readOnly: null }
    const { partyId: _, ...older } = stored
    expect(parseRecord('shipkeeperDocuments', stored).values.party).toBeNull()
    expect(() => parseRecord('shipkeeperDocuments', older)).toThrow(/left partyId out[^]*older ShipKeeper, update it/)
  })
  it('waits for a new person', () => {
    const { steps } = buildSteps(three(data(), data(), side('yard')).changes, { source: side('yard'), dest: data() })
    const keys = steps.map((s: any) => s.key)
    const [bill] = steps.filter((s: any) => s.type === 'shipkeeperDocuments')
    expect(bill.needs).toEqual([steps.find((s: any) => s.id === 'yard').key])
    expect(keys.indexOf(bill.key)).toBeGreaterThan(keys.indexOf(bill.needs[0]))
  })
})

describe('texts that can be edited (D113)', () => {
  const log = (text?: string, readOnly?: boolean, digest = text): [string, string, Values, Values] => ['Documents', 'd', { title: 'Log', documentType: 'notes', edition: null, party: null, locator: null, ...(text === undefined ? {} : { text, readOnly }) }, { digest, sourceKind: text === undefined ? 'upload' : 'memo', length: 1, filename: 'log.md', mediaType: 'text/markdown' }]
  const side = (...args: Parameters<typeof log>) => data(log(...args))
  const steps = (original: any, vessel: any, sandbox: any) => {
    const result = three(original, vessel, sandbox)
    expect(result.conflicts).toEqual([])
    return buildSteps(result.changes, { source: sandbox, dest: vessel }).steps.map((s: any) => [s.op, s.intent.values])
  }
  it('is carried when one side changed it, and asked about when both did', () => {
    expect(steps(side('a', false), side('a', false), side('b', false))).toEqual([['rewrite', { text: 'b' }]])
    expect(steps(side('a', false), side('b', false), side('a', false))).toEqual([])
    expect(three(side('a', false), side('b', false), side('c', false)).conflicts).toMatchObject([{ id: 'shipkeeperDocuments/d/text', vessel: 'b', sandbox: 'c', choices: ['vessel', 'sandbox'] }])
  })
  it('is written while the document is open for changes', () => {
    expect(steps(side('a', true), side('a', true), side('b', false)).map(([op]: any) => op)).toEqual(['edit', 'rewrite'])
    expect(steps(side('a', false), side('a', false), side('b', true)).map(([op]: any) => op)).toEqual(['rewrite', 'edit'])
  })
  it('is never replaced in a document that is read only', () => {
    const { changes, conflicts } = three(side('a', true), side('a', true), side('b', true))
    expect(changes).toEqual([])
    expect(conflicts).toMatchObject([{ kind: 'protected', choices: ['vessel'], reason: expect.stringContaining('readOnly') }])
  })
  it('says nothing about a document that is a text on one side and a file on the other', () => {
    const file = data(['Documents', 'd', { title: 'Log', documentType: 'notes', edition: null, party: null, locator: null, text: null, readOnly: null }, { digest: 'a', sourceKind: 'upload', length: 1, filename: 'log.md', mediaType: 'text/markdown' }])
    for (const [vessel, sandbox] of [[file, side('a', true)], [side('a', false), file]] as const) expect(three(vessel, vessel, sandbox)).toMatchObject({ changes: [], conflicts: [] })
  })
  it('is known from a copy made while it was still a file', () => {
    const old = side(undefined, undefined, 'a')
    expect(three(old, side('a', true), side('a', true))).toMatchObject({ changes: [], conflicts: [] })
    expect(steps(old, side('a', true), side('b', false)).map(([op]: any) => op)).toEqual(['edit', 'rewrite'])
    expect(steps(old, side('b', false), side('a', true))).toEqual([])
  })
})

describe('incidents (D115)', () => {
  const incident = (more: Values = {}): [string, string, Values] => ['Incidents', 'i', { title: 'Flood', status: 'open', start: null, summary: null, cause: { certainty: 'unknown', text: null }, involved: [], tasks: [], documents: [], ...more }]
  const note = (id: string, position: number, more: Values = {}): [string, string, Values, Values] => ['IncidentNotes', id, { incident: 'i', title: id, notedOn: '2026-05-01', text: `text of ${id}`, ...more }, { memoId: `memo-${id}`, position, digest: `text of ${id}`, length: 1 }]
  const planned = (result: any, source: any, dest: any) => buildSteps(result.changes, { source, dest })

  it('merge what each side names, and take the cause with its certainty as one', () => {
    const [u, room] = [{ kind: 'component', id: 'u' }, { kind: 'location', id: 'room' }]
    const side = (more: Values) => data(...ship, unit('u'), incident(more))
    const merged = three(side({}), side({ involved: [room], status: 'watching' }), side({ involved: [u], summary: 'Wet' }))
    expect([merged.conflicts, changed(merged)]).toEqual([[], { i: { summary: 'Wet', involved: { add: [u], remove: [] } } }])
    const [suspected, confirmed] = [{ certainty: 'suspected', text: 'Seal' }, { certainty: 'confirmed', text: 'Hose' }]
    expect(three(side({}), side({ cause: suspected }), side({ cause: confirmed })).conflicts).toMatchObject([{ id: 'shipkeeperIncidents/i/cause', vessel: suspected, sandbox: confirmed, choices: ['vessel', 'sandbox', 'value'] }])
    const answer = (value: unknown) => {
      const [{ id, about }] = three(side({}), side({ cause: suspected }), side({ cause: confirmed })).conflicts
      return three(side({}), side({ cause: suspected }), side({ cause: confirmed }), { decisions: { [id]: { about, choose: 'value', value } } }).conflicts[0].badAnswer
    }
    expect(answer({ certainty: 'confirmed', text: 'Seal and hose' })).toBeNull()
    expect(answer({ certainty: 'confirmed', text: null })).toContain('An unknown cause has no text')
  })

  it('wait for a unit, a task or a document that is not settled, with all their notes', () => {
    const paper = (title: string): [string, string, Values, Values] => ['Documents', 'd', { title, documentType: 'photo', edition: null, party: null, locator: 'Phone', readOnly: null, text: null }, { digest: null, sourceKind: 'external' }]
    const job = (title: string): [string, string, Values, Values] => ['Tasks', 't', { title, target: { kind: 'vessel' }, parent: null, lifecycle: { state: 'pending' }, evidence: [] }, { definitionId: null, followUpOf: null, scheduled: false }]
    const all = (n: string, which: string, ...more: any[]) => data(...ship, unit('u', { serialNumber: which === 'unit' ? n : 'A' }), paper(which === 'document' ? n : 'A'), job(which === 'task' ? n : 'A'), ...more)
    const named = incident({ involved: [{ kind: 'component', id: 'u' }], tasks: ['t'], documents: ['d'] })
    for (const which of ['unit', 'task', 'document']) {
      const result = three(all('A', which), all('B', which), all('C', which, named, note('n', 0)))
      expect([which, result.conflicts.length, result.changes, result.held.map((h: any) => h.key)]).toEqual([which, 1, [], ['shipkeeperIncidents/i', 'shipkeeperIncidentNotes/n']])
    }
  })

  it('come after what they name, and their notes in the order of the list', () => {
    const source = data(...ship, unit('u'), service('t', null), note('late', 3, { notedOn: '2026-05-09' }), note('b', 1), note('a', 0), note('c', 2), incident({ involved: [{ kind: 'component', id: 'u' }], tasks: ['t'] }))
    const { steps } = planned(three(data(), data(), source), source, data())
    const order = steps.map((s: any) => s.key.split('/').pop())
    expect(order.slice(-5)).toEqual(['i', 'a', 'b', 'c', 'late'])
    expect(steps.find((s: any) => s.id === 'i').needs.sort()).toEqual(['create:shipkeeperComponents/u', 'service:shipkeeperTasks/t'])
    // A note that fails takes only those of the same day with it, which would come before it otherwise.
    expect(steps.find((s: any) => s.id === 'c').needs).toEqual(expect.arrayContaining(['a', 'b'].map((n) => `addNote:shipkeeperIncidentNotes/${n}`)))
    expect(steps.find((s: any) => s.id === 'late').needs).toEqual(['create:shipkeeperIncidents/i'])
  })

  it('go back aboard with all their notes if the owner wants that', () => {
    const base = data(incident(), note('a', 0), note('b', 1))
    const edited = data(incident({ status: 'closed' }), note('a', 0), note('b', 1))
    const [question, ...others] = three(base, data(), edited).conflicts
    expect([question.id, others]).toEqual(['shipkeeperIncidents/i/removed', []])
    const back = three(base, data(), edited, { decisions: { [question.id]: { about: question.about, choose: 'sandbox' } } })
    expect(back.changes.map((c: any) => [c.id, c.add])).toEqual([['i', true], ['a', true], ['b', true]])
    // Nobody touched it: it stays away, and is named once.
    expect(three(base, data(), base)).toMatchObject({ changes: [], conflicts: [], kept: [{ id: 'i', label: 'removed' }] })
  })
})

describe('links that can not be changed', () => {
  const model = (id: string): [string, string, Values, Values] => ['Models', id, { manufacturer: 'Acme', modelNumber: id, variant: null, manuals: [] }, { templateIds: [] }]
  const template = (modelId: string): [string, string, Values, Values] => ['Templates', 't', { title: 'Oil', description: null, recurrence: { calendar: null, usage: null }, sources: [] }, { modelId }]
  const follow = (followUpOf: string | null): [string, string, Values, Values] => [...service('s', null).slice(0, 3), { definitionId: null, followUpOf, scheduled: false }] as any
  const pairs: Array<[string, string, any, any]> = [
    ['the schedule of a service', 'definitionId', [schedule('a'), schedule('b'), service('s', 'a')], [schedule('a'), schedule('b'), service('s', 'b')]],
    ['the service it follows', 'followUpOf', [service('x', null), follow(null)], [service('x', null), follow('x')]],
    ['the unit it replaced', 'replacesId', [unit('o'), unit('u')], [unit('o'), unit('u', {}, { replacesId: 'o' })]],
    ['the model of a recommendation', 'modelId', [model('a'), model('b'), template('a')], [model('a'), model('b'), template('b')]],
    ['the target of a schedule', 'target', [unit('u'), schedule('a')], [unit('u'), schedule('a', {}, { target: { kind: 'component', id: 'u' } })]]
  ]
  it.each(pairs)('are reported, without holding anything back: %s', (_, field, aboard, proposed) => {
    const [vessel, sandbox] = [data(...ship, ...aboard), data(...ship, ...proposed, ['Parties', 'p', { kind: 'person', name: 'Pat' }, {}])]
    const { conflicts, changes, held } = three(vessel, vessel, sandbox)
    expect(conflicts).toEqual([expect.objectContaining({ id: expect.stringMatching(new RegExp(`/link-${field}$`)), choices: [field === 'replacesId' ? 'withoutLink' : 'vessel'] })])
    expect([changes.map((c: any) => c.id), held]).toEqual([['p'], []])
    expect(three(vessel, vessel, vessel).conflicts).toEqual([])
  })
  it('but not for open work that moved to a replacement', () => {
    const vessel = data(...ship, schedule('a'), open('t', 'a'))
    const moved = data(...ship, schedule('a'), ['Tasks', 't', { title: 't', target: { kind: 'vessel' }, lifecycle: { state: 'pending' }, evidence: [] }, { definitionId: null, scheduled: false, followUpOf: null }])
    expect(three(vessel, vessel, moved).conflicts).toEqual([])
  })
})

describe('every question in a plan', () => {
  const HOUR = 3600
  const quantity = { kind: 'runtime', unit: 's', name: null }
  const meter = (id: string, more: Values = {}, info: Values = {}): [string, string, Values, Values] => ['Meters', id, { name: id, quantity, source: { mode: 'manual', path: null }, maxAge: null, offsets: [], reading: null, ...more }, { waiting: [], observations: [], periods: [], physical: null, observedAt: null, ...info }]
  const read = (hours: number, day: number) => ({ physical: hours * HOUR, observedAt: `2026-01-${day}T00:00:00Z` })
  const reset = (day: number) => ({ kind: 'replacement', effectiveAt: `2026-01-${day}T00:00:00Z`, reason: 'New', finalCumulative: 1000 * HOUR, initialPhysical: 0 })
  const model = (id: string): [string, string, Values, Values] => ['Models', id, { manufacturer: 'Acme', modelNumber: id, variant: null, manuals: [] }, { templateIds: [] }]
  const template = (id: string, modelId: string): [string, string, Values, Values] => ['Templates', id, { title: `Oil ${id}`, description: null, recurrence: { calendar: null, usage: null }, sources: [] }, { modelId }]
  const inherited = (t: string, retired = false): [string, string, Values, Values] => {
    const [type, , { title, description, recurrence, ...values }, info] = schedule('x', {}, { templateId: t, target: { kind: 'component', id: 'u' }, retired })
    return [type, `inherited:u:${t}`, values, info]
  }
  const task = (id: string, definitionId: string | null, target: Values = { kind: 'vessel' }): [string, string, Values, Values] => ['Tasks', id, { title: id, target, lifecycle: { state: 'pending' }, evidence: [] }, { definitionId, scheduled: definitionId !== null, followUpOf: null }]
  const onUnit = { kind: 'component', id: 'u' }
  const onMeter = (meterId: string | null, more: Values = {}) => schedule('d', { recurrence: { calendar: null, usage: { quantity, interval: 100 * HOUR } }, meter: meterId, ...more })
  const total = (meterId: string, cumulative: number | null) => ({ meterId, quality: 'actual', physical: 5 * HOUR, cumulative })
  const base = data(...ship, unit('u'))
  const withMeter = (more: Values = {}, info: Values = {}) => data(...ship, meter('m', { reading: read(1000, 1), ...more }, { ...read(1000, 1), ...info }))
  const gone = { status: 'retired', removedOn: null }
  const cases: Array<[string, any, any, any]> = [
    ['values', base, data(...ship, unit('u', { serialNumber: 'A' })), data(...ship, unit('u', { serialNumber: 'B' }))],
    ['removed', base, data(...ship), data(...ship, unit('u', { serialNumber: 'B' }))],
    ['unknown history', data(...ship), base, data(...ship, unit('u', { serialNumber: 'B' }))],
    ['duplicate', data(...ship), data(...ship, unit('a', { name: 'Pump' })), data(...ship, unit('b', { name: 'Pump' }))],
    ['file', ...(['x', 'x', 'y'].map((digest) => data(['Documents', 'd', { title: 'd', documentType: 'manual', edition: null, locator: null }, { digest, sourceKind: 'upload' }])) as [any, any, any])],
    ['a fixed link', data(schedule('a'), schedule('b'), service('s', 'a')), data(schedule('a'), schedule('b'), service('s', 'a')), data(schedule('a'), schedule('b'), service('s', 'b'))],
    ['a replacement recorded too late', data(...ship, unit('o')), data(...ship, unit('o', { lifecycle: gone })), data(...ship, unit('o', { lifecycle: gone }), unit('n', {}, { replacesId: 'o' }))],
    ['a job reopened aboard', data(service('s', null)), data(task('s', null)), data(service('s', null, { serviceNotes: 'x' }))],
    ['a reading without a total', data(meter('m'), service('s', null)), data(meter('m'), service('s', null, { reading: total('m', null) })), data(meter('m'), service('s', null, { reading: total('m', 5 * HOUR) }))],
    ['a reading of another counter', withMeter(), withMeter({ offsets: [reset(5)] }), withMeter({ reading: read(1005, 9) }, read(1005, 9))],
    ['a reading behind a waiting one', withMeter(), withMeter({}, { waiting: [{ id: 'w', ...read(3, 5), source: 'manual' }] }), withMeter({ reading: read(1005, 9) }, read(1005, 9))],
    ['a lower reading', withMeter(), withMeter(), withMeter({ reading: read(5, 9) }, read(5, 9))],
    ['other counter changes', withMeter(), withMeter({ offsets: [reset(9)] }), withMeter({ offsets: [reset(5)] })],
    ['two counter changes and a waiting reading', withMeter(), withMeter({}, { waiting: [{ id: 'w', ...read(3, 9), source: 'manual' }] }), withMeter({ offsets: [reset(5), reset(8)] })],
    ['a schedule retired aboard', data(schedule('d')), data(schedule('d', {}, { retired: true })), data(schedule('d', { priority: 'high' }))],
    ['a reading for the old meter', data(meter('m'), meter('n'), onMeter('m')), data(meter('m'), meter('n'), onMeter('n')), data(meter('m'), meter('n'), onMeter('m'), service('s', 'd', { reading: total('m', 5 * HOUR) }))],
    ['a starting point on the old meter', data(meter('m'), meter('n'), onMeter('m')), data(meter('m'), meter('n'), onMeter('n')), data(meter('m'), meter('n'), onMeter('m', { start: { choice: 'baseline', date: null, dateQuality: null, meterId: 'm', usage: 5, usageQuality: 'actual' } }))],
    ['new readings on the old meter', data(meter('m'), meter('n'), onMeter('m')), data(meter('m'), meter('n'), onMeter('m'), service('s', 'd', { reading: total('m', 5 * HOUR) })), data(meter('m'), meter('n'), onMeter('n'))],
    ['evidence under review', data(schedule('d')), data(schedule('d', {}, { underReview: true, review: { cause: 'correction', due: null } })), data(schedule('d'), service('s', 'd'))],
    ['evidence for open work', data(schedule('d')), data(schedule('d'), task('t', 'd')), data(schedule('d'), service('s', 'd'))],
    ['a meter while work is open', data(meter('m'), meter('n'), onMeter('m')), data(meter('m'), meter('n'), onMeter('m'), task('t', 'd')), data(meter('m'), meter('n'), onMeter('n'))],
    ['pausing open work', data(schedule('d')), data(schedule('d'), task('t', 'd')), data(schedule('d', { paused: true }))],
    ['new terms for open work', data(schedule('d')), data(schedule('d'), task('t', 'd')), data(schedule('d', { recurrence: { calendar: { kind: 'elapsed', interval: 2, unit: 'year' }, usage: null } }))],
    ['retiring a unit with new work', base, data(...ship, unit('u'), task('t', null, onUnit)), data(...ship, unit('u', { lifecycle: gone }))],
    ['changing a model with open work', ...((['a', 'a', 'b'] as const).map((m, i) => data(...ship, model('a'), model('b'), template('t', 'a'), unit('u', { model: m }), inherited('t', i === 2), ...(i === 1 ? [task('w', 'inherited:u:t', onUnit)] : []))) as [any, any, any])],
    ['a unit without a system', data(...ship, unit('u', { systems: ['s1', 's2'] })), data(...ship, unit('u', { systems: ['s1'] })), data(...ship, unit('u', { systems: ['s2'] }))],
    ['a reference to a record removed aboard', data(...ship, place('p')), data(...ship), data(...ship, place('p'), unit('n', { location: 'p' }))],
    ['moves that close a circle', data(...ship, place('p'), place('q')), data(...ship, place('p', 'q'), place('q')), data(...ship, place('p'), place('q', 'p'))],
    ['services of a model the vessel never had', ...([0, 0, 1].map((i) => data(...ship, model('a'), model('b'), template('t', 'b'), unit('u', { model: 'a' }), ...(i ? [inherited('t', true), service('s', 'inherited:u:t', { target: onUnit })] : []))) as [any, any, any])]
  ]
  it.each(cases)('can be answered for good, whatever is chosen: %s', (_, original, vessel, sandbox) => {
    const ask = (decisions: any) => three(original, vessel, sandbox, { decisions }).conflicts.filter((c: any) => !c.decision)
    const [first] = ask({})
    expect(first).toBeDefined()
    for (const choose of first.choices) {
      const decisions: any = { [first.id]: { choose, about: first.about, vessel: first.vessel, sandbox: first.sandbox, value: first.group === 'parent' ? null : (first.sandbox ?? undefined) } }
      // A match moves the sandbox record to the other ID, which is the caller's work.
      if (choose === 'match') continue
      const seen = new Set([first.id])
      for (let open = ask(decisions); open.length; open = ask(decisions)) {
        for (const c of open) {
          expect([choose, c.id, seen.has(c.id), c.badAnswer]).toEqual([choose, c.id, false, null])
          seen.add(c.id)
          decisions[c.id] = { choose: c.choices[0], about: c.about, vessel: c.vessel, sandbox: c.sandbox }
        }
      }
    }
  })
  it('leaves out a schedule that the unit had only for a while, if nothing was done on it', () => {
    const at = (...more: any[]) => data(...ship, model('a'), model('b'), template('t', 'b'), unit('u', { model: 'a' }), ...more)
    const result = three(at(), at(), at(inherited('t', true)))
    expect([result.changes, result.conflicts, result.limits]).toEqual([[], [], [expect.stringContaining('is left out')]])
  })
})

describe('a unit that had other models', () => {
  const model = (id: string): [string, string, Values, Values] => ['Models', id, { manufacturer: 'Acme', modelNumber: id, variant: null, manuals: [] }, { templateIds: [] }]
  const template = (m: string): [string, string, Values, Values] => ['Templates', `t-${m}`, { title: `Oil ${m}`, description: null, recurrence: { calendar: null, usage: null }, sources: [] }, { modelId: m }]
  const catalog = ['a', 'b', 'c'].flatMap((m) => [model(m), template(m)])
  const inherited = (m: string, retired: boolean, more: Values = {}): [string, string, Values, Values] => {
    const [type, , values, info] = schedule('x', more, { templateId: `t-${m}`, target: { kind: 'component', id: 'u' }, retired })
    const { title, description, recurrence, ...rest } = values
    return [type, `inherited:u:t-${m}`, rest, info]
  }
  const sandbox = data(...ship, ...catalog, unit('u', { model: 'c' }), inherited('a', true, { severity: 'major' }), inherited('b', true, { severity: 'minor' }), inherited('c', false))
  const steps = (aboard: any, created: string[] = []) => {
    const none = data()
    const { changes } = compare({ source: sandbox, sourceBase: none, dest: aboard, destBase: none, created: new Set(created.map((id) => `shipkeeper${id}`)), passing: { 'shipkeeperComponents/u/model': ['a', 'b'] } })
    return buildSteps(changes, { source: sandbox, dest: aboard }).steps.filter((s: any) => ['model', 'configure'].includes(s.op)).map((s: any) => `${s.op} ${s.intent.values.model ?? s.id.split('-')[1]}`)
  }
  it('goes through each of them, also when it was created by an interrupted run', () => {
    const all = ['configure a', 'model b', 'configure b', 'model c']
    expect(steps(data(...ship, ...catalog))).toEqual(all)
    const created = ['Components/u', ...['a', 'b', 'c'].map((m) => `Definitions/inherited:u:t-${m}`)]
    expect(steps(data(...ship, ...catalog, unit('u', { model: 'a' }), inherited('a', false)), created)).toEqual(all)
    expect(steps(data(...ship, ...catalog, unit('u', { model: 'b' }), inherited('a', true, { severity: 'major' }), inherited('b', false)), created)).toEqual(all.slice(2))
  })
})

describe('questions about one value', () => {
  it('each have an ID of their own, so that answering one does not undo another', () => {
    const at = (model: string) => {
      const all = data(
        ...ship, unit('u', { model }),
        ...['a', 'b', 'c'].map((m): [string, string, Values, Values] => ['Models', m, { manufacturer: 'Acme', modelNumber: m, variant: null, manuals: [] }, { templateIds: [] }]),
        ['Templates', 't', { title: 'Oil', description: null, recurrence: { calendar: null, usage: null }, sources: [] }, { modelId: 'a' }],
        schedule('inherited:u:t', {}, { templateId: 't', target: { kind: 'component', id: 'u' } }),
        ['Tasks', 'w', { title: 'Oil', target: { kind: 'component', id: 'u' }, lifecycle: { state: 'pending' }, evidence: [] }, { definitionId: 'inherited:u:t', scheduled: true, followUpOf: null }]
      )
      return all
    }
    const decisions: any = {}
    const asked: number[] = []
    for (let round = 0; round < 4; round++) {
      const { conflicts } = compare({ source: at('b'), sourceBase: at('a'), dest: at('c'), destBase: at('a'), decisions })
      const open = conflicts.filter((c: any) => !c.decision)
      asked.push(open.length)
      for (const c of open) decisions[c.id] = { choose: c.choices[c.choices.includes('sandbox') ? 1 : 0], about: c.about, sandbox: c.sandbox }
    }
    expect(asked).toEqual([1, 1, 0, 0])
  })
  it('keep a reading that is confirmed apart from one that is too low', () => {
    const quantity = { kind: 'runtime', unit: 's', name: null }
    const at = (hours: number, day: number) => {
      const reading = { physical: hours * 3600, observedAt: `2026-01-${day}T00:00:00Z` }
      return data(['Meters', 'm', { name: 'Hours', quantity, source: { mode: 'manual', path: null }, maxAge: null, offsets: [], reading }, { waiting: [], ...reading }])
    }
    const decisions: any = {}
    const compareNow = () => compare({ source: at(5, 20), sourceBase: at(10, 10), dest: at(10, 10), destBase: at(10, 10), decisions, realReading: () => null })
    const [trial] = compareNow().notes
    decisions[trial.decisionId] = { choose: 'sandbox', about: trial.about }
    const [low] = compareNow().conflicts
    expect(low.id).not.toBe(trial.decisionId)
    decisions[low.id] = { choose: 'vessel', about: low.about }
    const last = compareNow()
    expect([last.notes, last.changes, last.conflicts.map((c: any) => c.decision?.choose)]).toEqual([[], [], ['vessel']])
  })
  it('show when work is due in the units of its meter', async () => {
    const { describeValue, namesIn } = await load('report')
    const records = data(['Meters', 'm', { name: 'Hours', quantity: { kind: 'runtime', unit: 's', name: null } }])
    const shown = describeValue('shipkeeperDefinitions', 'outstanding', { task: 't', name: 'Oil', due: { date: '2026-07-01', meterId: 'm', usage: 720000, dueNow: false }, content: 'x' }, namesIn(records), 'd')
    expect(shown).toBe('Oil, due 2026-07-01 or 200 h on Hours')
  })
})

describe('what this transfer does to a task itself', () => {
  const T = (evidence: string[], more: Values = {}): [string, string, Values, Values] => {
    const [type, id, values, info] = open('t', 'd')
    return [type, id, { ...values, notes: null, evidence, ...more }, info!]
  }
  const base = data(schedule('d'), T(['old']))
  const sandbox = data(schedule('d'), T(['new', 'new2'], { notes: 'From the sandbox' }), service('s', 'd'))
  const about = (task: ReturnType<typeof T>, revision = 1) => {
    const vessel = data(schedule('d'), task)
    vessel.records.shipkeeperTasks.t.revision = revision
    return three(base, vessel, sandbox).conflicts.find((c: any) => c.group === 'outstanding').about
  }
  it.each([
    ['a link', T(['old', 'new'])],
    ['two links and an unlink', T(['new', 'new2'])],
    ['an edit', T(['old'], { notes: 'From the sandbox' })]
  ])('does not reopen a question about that task: %s', (_, task) => {
    expect(about(task, 2)).toBe(about(T(['old'])))
  })
  it.each([
    ['another document', T(['old', 'theirs'])],
    ['other notes', T(['old'], { notes: 'Parts ordered' })]
  ])('while a change by the crew does: %s', (_, task) => {
    expect(about(task, 2)).not.toBe(about(T(['old'])))
  })
})

describe('a review of service evidence', () => {
  it('belongs to a service only if that service caused it', async () => {
    const { serviceUnderReview } = await load('model')
    const proposedService = { input: { id: 'new' } }
    expect([
      serviceUnderReview({ cause: 'backfill', proposedService, serviceTaskId: null }),
      serviceUnderReview({ cause: 'correction', proposedService: null, serviceTaskId: 's' }),
      serviceUnderReview({ cause: 'undo', proposedService: null, serviceTaskId: 's' }),
      serviceUnderReview({ cause: 'deletion', proposedService: null, serviceTaskId: null }),
      serviceUnderReview(null)
    ]).toEqual(['new', 's', null, null, null])
  })
})

describe('a value nobody knows the history of', () => {
  const none = data(...ship)
  const at = (serialNumber: string | null, systems = ['s1']) => data(...ship, unit('u', { serialNumber, systems }))
  it('is asked about, even where the vessel has none', () => {
    const result = three(none, at(null), at('S'))
    expect(result.changes).toEqual([])
    expect(result.conflicts).toEqual([expect.objectContaining({ group: 'serialNumber', original: null, vessel: null, sandbox: 'S' })])
    expect(three(none, at('S', ['s1']), at('S', ['s1', 's2'])).conflicts).toEqual([expect.objectContaining({ group: 'systems', choices: ['vessel', 'sandbox'] })])
  })
  it('is simply sent for a record this transfer created itself', () => {
    expect(changed(three(none, at(null), at('S'), { created: new Set(['shipkeeperComponents/u']) }))).toEqual({ u: { serialNumber: 'S' } })
  })
})

describe('reopening a job', () => {
  const done = (notes: string | null) => data(...ship, service('s', null, { serviceNotes: notes }))
  const reopened = data(...ship, ['Tasks', 's', { title: 's', target: { kind: 'vessel' }, parent: null, lifecycle: { state: 'pending' }, evidence: [] }, { definitionId: null, followUpOf: null, scheduled: false }])
  it('never loses service details corrected on the other side', () => {
    for (const [vessel, sandbox] of [[done('corrected'), reopened], [reopened, done('corrected')]]) {
      const result = three(done(null), vessel, sandbox)
      expect(result.changes).toEqual([])
      expect(result.conflicts).toEqual([expect.objectContaining({ group: 'lifecycle', choices: ['vessel', 'sandbox'] })])
    }
    expect(three(done(null), done(null), reopened).changes).toHaveLength(1)
    expect(three(done(null), reopened, done(null))).toMatchObject({ changes: [], conflicts: [] })
  })
})

describe('values that belong together', () => {
  it('never mixes an amount with the other side\'s currency', () => {
    const cost = (amount: string, currency: string) => data(service('s', null, { cost: { amount, currency } }))
    const result = three(cost('10', 'USD'), cost('12', 'USD'), cost('10', 'EUR'))
    expect(result.changes).toEqual([])
    expect(result.conflicts[0]).toMatchObject({ group: 'cost', vessel: { amount: '12', currency: 'USD' }, sandbox: { amount: '10', currency: 'EUR' } })
  })

  it('never joins a new meter binding with a reading for the old meter, either way round', () => {
    const meters = ['m1', 'm2'].map((id): [string, string, Values] => ['Meters', id, { name: id }])
    const recurrence = { calendar: null, usage: { quantity: { kind: 'runtime', unit: 's', name: null }, interval: 360 } }
    const at = (meter: string, physical: number) => data(...meters, schedule('d', { meter, recurrence }), service('s', 'd', { reading: { meterId: 'm1', quality: 'actual', physical, cumulative: physical } }))
    const one = three(at('m1', 5), at('m2', 5), at('m1', 6))
    expect([one.changes, one.conflicts[0].kind]).toEqual([[], 'meterBinding'])
    const other = three(at('m1', 5), at('m1', 6), at('m2', 5))
    expect([other.changes, other.conflicts[0].kind, other.conflicts[0].group]).toEqual([[], 'meterBinding', 'meter'])

    // An answer of one's own is settled once it was carried out, also when it is a copy of the values shown.
    const [question] = one.conflicts
    const value = { meterId: 'm2', quality: 'actual', physical: 7, cumulative: 7 }
    for (const given of [value, { ...question.vessel, reading: value }]) {
      const decisions = { [question.id]: { choose: 'value', value: given, about: question.about, vessel: question.vessel, sandbox: question.sandbox } }
      expect(changed(three(at('m1', 5), at('m2', 5), at('m1', 6), { decisions })).s.reading).toEqual(value)
      const aboard = data(...meters, schedule('d', { meter: 'm2', recurrence }), service('s', 'd', { reading: value }))
      expect(three(at('m1', 5), aboard, at('m1', 6), { decisions })).toMatchObject({ changes: [], conflicts: [] })
    }
  })

  it('compares systems one by one, but never leaves a unit without any', () => {
    const at = (...systems: string[]) => data(...ship, unit('u', { systems }))
    expect(changed(three(at('s1'), at('s1'), at('s1', 's2')))).toEqual({ u: { systems: { add: ['s2'], remove: [] } } })
    const result = three(at('s1', 's2'), at('s1'), at('s2'))
    expect(result.changes).toEqual([])
    expect(result.conflicts[0]).toMatchObject({ group: 'systems' })
  })
})

describe('rules across records', () => {
  it('rejects a circle made of two moves that are each fine alone', () => {
    const at = (a: string | null, b: string | null) => data(place('a', a), place('b', b))
    const result = three(at(null, null), at('b', null), at(null, 'a'))
    expect(result.changes).toEqual([])
    expect(result.conflicts[0]).toMatchObject({ kind: 'cycle', recordId: 'b', sandbox: 'a' })
  })

  it('never reads absence as a deletion', () => {
    const base = data(...ship, unit('u'))
    const result = three(base, base, data(...ship))
    expect(result.changes).toEqual([])
    expect(result.notes).toEqual([expect.objectContaining({ kind: 'missingFromSource', id: 'u' })])
  })

  it('keeps a deletion aboard, unless the sandbox changed the record', () => {
    const base = data(...ship, unit('u'))
    expect(three(base, data(...ship), base)).toMatchObject({ changes: [], conflicts: [], kept: [{ id: 'u', label: 'removed' }] })
    expect(three(base, data(...ship), data(...ship, unit('u', { name: 'new' }))).conflicts[0].kind).toBe('removed')
  })

  it('asks whether records added on both sides are the same thing', () => {
    const base = data(...ship)
    const result = three(base, data(...ship, ['Parties', 'p1', { kind: 'organization', name: 'Harbor  Yard' }]), data(...ship, ['Parties', 'p2', { kind: 'organization', name: 'harbor yard' }], service('s', null, { performer: 'p2' })))
    expect(result.changes).toEqual([])
    expect(result.conflicts).toEqual([expect.objectContaining({ kind: 'duplicate', choices: ['match', 'add'] })])
    expect(result.held.map((h: any) => h.key)).toEqual(['shipkeeperTasks/s'])
  })

  it('asks before retiring a unit that gained work aboard', () => {
    const base = data(...ship, unit('u'))
    const work: [string, string, Values, Values] = ['Tasks', 't', { title: 't', target: { kind: 'component', id: 'u' }, lifecycle: { state: 'pending' }, evidence: [] }, { definitionId: null, scheduled: false }]
    const result = three(base, data(...ship, unit('u'), work), data(...ship, unit('u', { lifecycle: { status: 'retired', removedOn: null } })))
    expect(result.changes).toEqual([])
    expect(result.conflicts[0]).toMatchObject({ group: 'lifecycle', kind: 'retiring' })
  })

  it('asks what new evidence does to outstanding work', () => {
    const base = data(schedule('d'), open('t', 'd'))
    const result = three(base, base, data(schedule('d'), open('t', 'd'), service('s', 'd')))
    expect(result.changes).toEqual([])
    expect(result.conflicts[0]).toMatchObject({ group: 'outstanding', choices: ['reschedule', 'cancelObsolete', 'completeExisting', 'vessel'] })
  })
})

describe('stopgap values', () => {
  it('are replaced by the real one even if nobody changed anything since', () => {
    const base = data(schedule('d'))
    const aboard = data(schedule('d', { paused: true }))
    expect(three(base, aboard, base).changes).toEqual([])
    expect(changed(three(base, aboard, base, { passing: { 'shipkeeperDefinitions/d/paused': [true] } }))).toEqual({ d: { paused: false } })
  })
})

describe('matching duplicates', () => {
  it('tells meters apart by the unit they measure (D84)', () => {
    const hours = (id: string, unit: string): [string, string, Values, Values] => ['Meters', id, { name: 'Hours', component: unit, quantity: { kind: 'runtime', unit: 'h', name: null }, source: { mode: 'manual', path: null }, offsets: [], reading: null }, { waiting: [], observations: [], periods: [], physical: null, observedAt: null }]
    const base = data(...ship, unit('port'), unit('starboard'))
    const other = three(base, data(...ship, unit('port'), unit('starboard'), hours('v', 'port')), data(...ship, unit('port'), unit('starboard'), hours('s', 'starboard')))
    expect(other.conflicts).toEqual([])
    const same = three(base, data(...ship, unit('port'), unit('starboard'), hours('v', 'port')), data(...ship, unit('port'), unit('starboard'), hours('s', 'port')))
    expect(same.conflicts).toEqual([expect.objectContaining({ kind: 'duplicate' })])
  })

  it('keeps a second record from taking the place of the first', async () => {
    const { work } = await load('engine')
    const yard = (id: string): [string, string, Values, Values] => ['Parties', id, { kind: 'organization', name: 'Harbor Yard' }, {}]
    const journal = { agreed: {}, passing: {}, links: {}, created: new Set() }
    const run = (decisions: object) => work({ source: data(yard('s1'), yard('s2')), sourceBase: data(), dest: data(yard('v')), destBase: data(), links: {}, decisions, journal })
    const asked = run({}).conflicts
    expect(asked).toHaveLength(2)
    const result = run(Object.fromEntries(asked.map((c: any) => [c.id, { choose: 'match', about: c.about, vessel: c.vessel }])))
    expect(result.links.shipkeeperParties).toEqual({ s1: 'v' })
    expect(result.changes).toEqual([])
    expect(result.conflicts).toEqual([expect.objectContaining({ recordId: 's2', choices: ['add'], decision: null })])
  })
})

describe('what an owner approved', () => {
  it('covers the work and parts that retiring a unit affects', async () => {
    const { approvals, unseen } = await load('engine')
    const base = data(...ship, unit('u'), unit('part', { parent: 'u' }))
    const gone = { lifecycle: { status: 'retired', removedOn: null } }
    const sandbox = data(...ship, unit('u', gone), unit('part'))
    const result = three(base, base, sandbox)
    const retirement = result.changes.find((c: any) => c.id === 'u')
    expect(retirement.effects).toEqual([expect.objectContaining({ id: 'part', action: 'detach' })])
    const approved = approvals(result.changes)
    expect(unseen(result.changes, approved)).toEqual([])
    const more = three(base, data(...ship, unit('u'), unit('part', { parent: 'u' }), ['Tasks', 't', { title: 't', target: { kind: 'component', id: 'u' }, lifecycle: { state: 'pending' }, evidence: [] }, { definitionId: null, scheduled: false }]), sandbox)
    expect([...more.conflicts, ...unseen(more.changes, approved)].length).toBeGreaterThan(0)
  })
})

describe('readings', () => {
  const meter = (reading: unknown, mode = 'manual', info = {}): [string, string, Values, Values] => ['Meters', 'm', { name: 'm', quantity: { kind: 'runtime' }, source: { mode, path: null }, offsets: [], reading }, { observedAt: (reading as any)?.observedAt ?? null, physical: (reading as any)?.physical ?? null, observations: [], ...info }]
  const at = (physical: number, day: string) => ({ physical, observedAt: `2026-01-${day}T00:00:00.000Z` })
  const none = data(meter(null))
  it('sends only readings known to be real', () => {
    const trial = data(meter(at(9, '05')))
    const result = three(none, none, trial, { realReading: () => null })
    expect([result.changes, result.notes[0].kind]).toEqual([[], 'trialReading'])
    const { decisionId, about } = result.notes[0]
    expect(changed(three(none, none, trial, { realReading: () => null, decisions: { [decisionId]: { choose: 'sandbox', about } } }))).toEqual({ m: { reading: at(9, '05') } })
    expect(three(none, none, trial, { realReading: () => null, decisions: { [decisionId]: { choose: 'vessel', about } } })).toMatchObject({ changes: [], notes: [{ declined: true }] })
    expect(changed(three(none, none, trial, { realReading: () => at(4, '03') }))).toEqual({ m: { reading: at(4, '03') } })
  })
  it('asks about a counter change from before Signal K last showed the old counter (D20, D21)', () => {
    const change = { kind: 'reset', effectiveAt: '2026-01-05T00:00:00.000Z', reason: 'r', finalCumulative: 900, initialPhysical: 0 }
    const aboard = (more: object) => data(meter(null, 'signalk', { observations: [{ ...at(900, '01'), source: 'signalk', total: 900, ...more }] }))
    const sandbox = data(['Meters', 'm', { ...(meter(null, 'signalk')[2] as object), offsets: [change] }, meter(null)[3]])
    expect(three(none, aboard({ confirmedAt: '2026-01-04T00:00:00.000Z' }), sandbox).conflicts).toEqual([])
    expect(three(none, aboard({ confirmedAt: '2026-01-10T00:00:00.000Z' }), sandbox).conflicts).toMatchObject([{ kind: 'late' }])
  })
  it('never sends one to a read-only meter, over a newer one, or below the current one', () => {
    const sandbox = data(meter(at(9, '05')))
    expect(three(none, data(meter(null, 'signalk')), data(meter(at(9, '05'), 'signalk'))).changes).toEqual([])
    expect(three(none, data(meter(at(20, '06'))), sandbox)).toMatchObject({ changes: [], conflicts: [] })
    expect(three(none, data(meter(at(20, '04'))), sandbox).conflicts).toHaveLength(1)
  })
})

describe('ordering the writes', () => {
  const plan = (source: any, dest: any) => {
    const result = compare({ source, sourceBase: data(), dest, destBase: data() })
    return buildSteps(result.changes, { source, dest }).steps.map((s: any) => s.key)
  }
  it('creates what a record refers to first, and the newest service first', () => {
    const source = data(
      service('old', 'd', { serviceDate: { date: '2024-01-01', quality: 'actual' }, performer: 'p' }),
      service('new', 'd', { serviceDate: { date: '2026-01-01', quality: 'actual' } }),
      schedule('d', {}, { target: { kind: 'component', id: 'part' } }),
      unit('part', { parent: 'whole' }), unit('whole'), place('room', 'hull'), place('hull'), ...ship.slice(1), ['Parties', 'p', { kind: 'person', name: 'p' }]
    )
    const order = plan(source, data())
    const before = (a: string, b: string) => expect(order.findIndex((k: string) => k.endsWith(`/${a}`)), `${a} before ${b}`).toBeLessThan(order.findIndex((k: string) => k.endsWith(`/${b}`)))
    for (const [a, b] of [['hull', 'room'], ['room', 'whole'], ['whole', 'part'], ['part', 'd'], ['d', 'new'], ['new', 'old'], ['p', 'old']]) before(a!, b!)
  })
  it('swaps a parent and child without a circle on the way', () => {
    const order = compare({ source: data(place('a', 'b'), place('b', null)), sourceBase: data(place('a', null), place('b', 'a')), dest: data(place('a', null), place('b', 'a')), destBase: data(place('a', null), place('b', 'a')) })
    const { steps } = buildSteps(order.changes, { source: data(place('a', 'b'), place('b', null)), dest: data(place('a', null), place('b', 'a')) })
    expect(steps.map((s: any) => [s.id, s.intent.values.parent])).toEqual([['b', null], ['a', 'b']])
  })
  it('keeps fixed dates on the last day of short months', () => {
    expect(fixedDates({ kind: 'fixedMonthly', firstDate: '2026-01-31' }, '2026-03-31')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
    expect(fixedDates({ kind: 'fixedAnnual', firstDate: '2024-02-29' }, '2025-02-28')).toEqual(['2024-02-29', '2025-02-28', '2026-02-28'])
  })
})
