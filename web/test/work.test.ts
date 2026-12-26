import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { TaskItem } from '../src/api/types'
import { displayUnit } from '../src/lib/units'

// The router reads the address when it loads.
vi.hoisted(() => {
  Object.assign(globalThis, { window: { location: { hash: '' } }, sessionStorage: { getItem: () => null, setItem: () => {} }, document: { cookie: '' } })
})
const { link, match } = await import('../src/app/router')
const criteria = await import('../src/views/work/criteria')
const { checkTask, showsTask, toRecord, toValues } = await import('../src/views/work/task-values')
const { savePreference, parsePreferences, DEFAULTS } = await import('../src/views/work/preferences')
const { closedIn, foldsOf, groupsOf, hiddenIn, setOpen, toNodes, visible } = await import('../src/lib/hierarchy')
const { byOrigin, placed, readTo } = await import('../src/views/work/roots')
const completion = await import('../src/views/work/completion')
const { toSession } = await import('../src/session/session')

const ID = '11111111-1111-4111-8111-111111111111'
const HOUR = 3600

describe('addresses', () => {
  it('round trips filters and IDs', () => {
    const to = link('task', { id: ID, status: 'overdue', severity: 'none', exact: true })
    expect(to).toBe(`#/tasks/${ID}?status=overdue&severity=none&exact=true`)
    expect(match(to)).toEqual({ name: 'task', params: { id: ID }, search: { status: 'overdue', severity: 'none', exact: true } })
  })
  it('drops filters it does not understand', () => {
    expect(match('#/tasks?status=late&page=2&size=10&other=1')).toEqual({ name: 'work', params: {}, search: {} })
  })
  it('prefers fixed paths and refuses unknown ones', () => {
    expect(match('#/tasks/new')?.name).toBe('newTask')
    expect(match('')?.name).toBe('dashboard')
    expect(match('#/nowhere')).toBeNull()
  })
})

describe('saved filters (D60)', () => {
  it('stores null for records without a value, and restores the same address', () => {
    const filters = { category: 'repair', severity: 'none', assignee: 'none', target: `component:${ID}`, exact: true } as const
    const stored = criteria.toCriteria(filters)
    expect(stored).toEqual({ category: 'repair', severity: null, assigneeId: null, target: { kind: 'component', id: ID }, includeSubcomponents: false })
    expect(criteria.fromCriteria(JSON.parse(JSON.stringify(stored)))).toEqual(filters)
  })
  it('keeps the view out of the criteria', () => {
    expect(criteria.filtersOf({ status: 'due', view: 'flat', saved: 'x' })).toEqual({ status: 'due' })
  })

  describe('with search text', () => {
    const { applied, comparable, fromCriteria, hasFilters, narrowingOf, sameFilters, toCriteria } = criteria
    const same = (current: object, saved: object) => sameFilters(comparable(current, saved), saved)
    it('counts text as something that narrows the list, but not spaces', () => {
      expect([hasFilters({ search: 'oil' }), hasFilters({ search: '  ' }), hasFilters({ view: 'flat', saved: 'x', all: true })]).toEqual([true, false, false])
      expect(narrowingOf({ search: ' oil filter ', status: 'due', saved: 'x' })).toEqual({ status: 'due', search: 'oil filter' })
    })
    it('stores the text only when it is given, and reads what was stored before', () => {
      expect(toCriteria({ status: 'due', search: 'oil' })).toEqual({ status: 'due', search: 'oil' })
      expect(toCriteria({ status: 'due' })).toEqual({ status: 'due' })
      expect(fromCriteria({ status: 'due', search: 'oil' })).toEqual({ status: 'due', search: 'oil' })
      expect(fromCriteria({ status: 'due' })).toEqual({ status: 'due' })
    })
    it('ignores stored text that is unusable, and keeps the rest of the filter', () => {
      for (const search of [null, 3, '', ' ', {}]) {
        const [filter] = parsePreferences({ savedFilters: [{ id: 'a', name: 'Due', criteria: { status: 'due', search } }] }).savedFilters
        expect(fromCriteria(filter!.criteria)).toEqual({ status: 'due' })
      }
    })
    it('compares the text only with a filter that has one, and never adds it to another', () => {
      expect(same({ status: 'due', search: 'oil' }, { status: 'due' })).toBe(true)
      expect(same({ status: 'due', search: 'oil' }, { status: 'due', search: 'oil' })).toBe(true)
      expect(same({ status: 'due', search: 'belt' }, { status: 'due', search: 'oil' })).toBe(false)
      expect(same({ status: 'due' }, { status: 'due', search: 'oil' })).toBe(false)
      expect(comparable({ status: 'overdue', search: 'oil' }, { status: 'due' })).toEqual({ status: 'overdue' })
    })
    it('keeps text that was typed when a filter without any is applied, but not text of the filter before', () => {
      expect(applied({ status: 'due' }, { search: 'oil' }, {})).toEqual({ status: 'due', search: 'oil' })
      expect(applied({ status: 'due' }, { search: 'belt' }, { search: 'oil' })).toEqual({ status: 'due', search: 'belt' })
      expect(applied({ status: 'due' }, { search: 'oil' }, { search: 'oil' }).search).toBeUndefined()
      expect(applied({ status: 'due', search: 'zinc' }, { search: 'oil' }, {})).toEqual({ status: 'due', search: 'zinc' })
    })
  })
})

describe('preferences (D61)', () => {
  it('drops a default that no longer exists and anything malformed', () => {
    const filter = { id: 'a', name: 'Critical', criteria: {} }
    expect(parsePreferences({ sort: 'due', savedFilters: [filter, { id: 3 }, null], defaultFilterId: 'gone' })).toEqual({ sort: 'due', savedFilters: [filter], defaultFilterId: null })
    for (const bad of [null, 'x', [], { sort: 'other', savedFilters: {} }]) expect(parsePreferences(bad)).toEqual(DEFAULTS)
  })
})

describe('jobs with steps (D62, D63)', () => {
  const item = (id: string, parentTaskId: string | null) => ({ task: { id, parentTaskId }, matches: true }) as TaskItem
  const nodes = toNodes([item('job', null), item('part', 'job'), item('bolt', 'part'), item('seal', 'job'), item('other', null)])
  it('works out depth from the order given', () => expect(nodes.map((n) => [n.item.task.id, n.depth, n.children])).toEqual([['job', 0, 2], ['part', 1, 1], ['bolt', 2, 0], ['seal', 1, 0], ['other', 0, 0]]))
  it('hides only what is under a closed job', () => {
    expect(visible(nodes, new Set(['part'])).map((n) => n.item.task.id)).toEqual(['job', 'part', 'seal', 'other'])
    expect(visible(nodes, new Set(['job', 'part'])).map((n) => n.item.task.id)).toEqual(['job', 'other'])
  })
  it('counts what a closed job hides, for the closed job in sight (D97)', () => {
    const all = () => true
    expect([...hiddenIn(nodes, new Set(['job', 'part']), all)]).toEqual([['job', 3]])
    expect([...hiddenIn(nodes, new Set(['part']), all)]).toEqual([['part', 1]])
    expect([...hiddenIn(nodes, new Set(['job']), (id) => id === 'bolt' || id === 'other')]).toEqual([['job', 1]])
    expect(hiddenIn(nodes, new Set(), all).size).toBe(0)
  })
  it('puts a job without a service where its first step is, dated or not (D42, D97)', () => {
    const service = (id: string, parentTaskId: string | null, date?: string | null) => ({ task: { id, parentTaskId, completion: date === undefined ? null : { serviceDate: date } } })
    const list = toNodes([
      service('dated', null, '2027-01-02'), service('its undated step', 'dated', null),
      service('open', null), service('open section', 'open'), service('dated step', 'open section', '2027-01-01'), service('late step', 'open', null),
      service('canceled', null), service('undated step', 'canceled', null),
      service('undated', null, null), service('its dated step', 'undated', '2027-01-03')
    ])
    const groups = (byEntry: boolean) => groupsOf(list, byEntry).map((g) => [g.undated, [...g.ids]])
    expect(groups(false)).toEqual([
      [false, ['dated', 'its undated step', 'open', 'open section', 'dated step', 'late step']],
      [true, ['canceled', 'undated step', 'undated', 'its dated step']]
    ])
    expect(groups(true)).toEqual([[false, list.map((n) => n.item.task.id)]])
  })
  it('starts jobs open or closed at every level, until the person chooses (D62, D97)', () => {
    const folds = foldsOf('tasks')
    const closed = (start: boolean, filters = '') => [...closedIn(nodes, folds.get(), filters, start)]
    expect([closed(false), closed(true)]).toEqual([[], ['job', 'part']])
    setOpen(folds, '', 'job', true)
    expect(closed(true)).toEqual(['part'])
    setOpen(folds, '', 'part', true)
    setOpen(folds, '', 'job', false)
    expect(closed(true)).toEqual(['job'])
    // Steps that come later do not change what was chosen, and a job among them starts as the others do.
    const more = toNodes([...nodes.map((n) => n.item), item('late', null), item('its step', 'late')])
    expect([...closedIn(more, folds.get(), '', true)]).toEqual(['job', 'late'])
    // Each set of filters has its own, and brings it back.
    expect([closed(true, 'b'), closed(false, 'b')]).toEqual([['job', 'part'], []])
    setOpen(folds, 'b', 'part', false)
    expect([closed(false, 'b'), closed(true)]).toEqual([['part'], ['job']])
  })
  it('keeps what was opened and closed over a reload, apart for each list (D94, D97)', () => {
    const kept = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) })
    const closed = (list: string, start: boolean) => [...closedIn(nodes, foldsOf(list).get(), 'a', start)]
    // From before jobs started closed, when only the closed ones were kept.
    kept.set('shipkeeper:closed:history', '{"filters":"a","jobs":["job"]}')
    expect(closed('history', false)).toEqual([])
    setOpen(foldsOf('history'), 'a', 'job', true)
    setOpen(foldsOf('history'), 'a', 'part', false)
    expect([closed('history', true), closed('history', false)]).toEqual([['part'], ['part']])
    expect([closed('tasks', true), closed('tasks', false)]).toEqual([['job', 'part'], []])
    for (const bad of ['[["a"', '[["a",3]]', '{"filters":"a","jobs":[]}', 'null']) {
      kept.set('shipkeeper:folds:history', bad)
      expect(foldsOf('history').get().size).toBe(0)
    }
    vi.unstubAllGlobals()
  })
})

describe('the roots of the hierarchy (D123)', () => {
  const none = new Set<'scheduled' | 'oneOff'>()
  const scheduled = new Set(['scheduled'] as const)
  const oneOff = new Set(['oneOff'] as const)
  const both = new Set(['scheduled', 'oneOff'] as const)

  it('puts each job with all its steps under the root of its top task', () => {
    const item = (id: string, parentTaskId: string | null, definitionId: string | null) => ({ task: { id, parentTaskId, definitionId } })
    const nodes = toNodes([item('yearly', null, 'd1'), item('belt', 'yearly', null), item('refit', null, null), item('oil', 'refit', 'd2'), item('late', null, null)])
    const found = byOrigin(nodes)
    expect(found.scheduled.map((n) => n.item.task.id)).toEqual(['yearly', 'belt'])
    expect(found.oneOff.map((n) => n.item.task.id)).toEqual(['refit', 'oil', 'late'])
  })
  it('reads only what can be seen, or what is before it', () => {
    const counts = { scheduled: 120, oneOff: 60 }
    // Open: a block at a time.
    expect([50, 120, 150].map((n) => readTo(counts, n, none))).toEqual([undefined, undefined, undefined])
    // Past everything in the closed one at once, and then as usual.
    expect([50, 100, 150].map((n) => readTo(counts, n, scheduled))).toEqual([170, 170, undefined])
    expect([50, 100, 150].map((n) => readTo(counts, n, oneOff))).toEqual([undefined, undefined, null])
    expect([50, 150].map((n) => readTo(counts, n, both))).toEqual([null, null])
    // An empty root has nothing to read on for.
    expect(readTo({ scheduled: 120, oneOff: 0 }, 50, scheduled)).toBeNull()
    expect(readTo({ scheduled: 120, oneOff: 0 }, 50, none)).toBeUndefined()
    expect(readTo({ scheduled: 0, oneOff: 120 }, 50, none)).toBeUndefined()
    expect(readTo({ scheduled: 0, oneOff: 120 }, 50, oneOff)).toBeNull()
  })
  it('shows the second root where it stays: after all of the first, or right after it when that is closed', () => {
    const counts = { scheduled: 120, oneOff: 60 }
    expect([50, 120].map((n) => placed('oneOff', counts, n, none))).toEqual([false, true])
    expect(placed('oneOff', counts, 50, scheduled)).toBe(true)
    expect(placed('scheduled', counts, 0, none)).toBe(true)
    expect(placed('oneOff', { scheduled: 0, oneOff: 60 }, 50, none)).toBe(true)
  })
  it('asks the provider for the roots only in the hierarchy', () => {
    expect(criteria.toArguments({}, 'due')).toEqual({ sort: 'due', view: 'hierarchy', origins: true })
    expect(criteria.toArguments({ view: 'flat' }, 'due')).toEqual({ sort: 'due', view: 'flat' })
    expect(criteria.toCanceledArguments({ search: 'oil' })).toEqual({ search: 'oil' })
  })
})

describe('completion (D64 to D66)', () => {
  const TODAY = '2027-01-10'
  const now = new Date('2027-01-10T12:00:00Z')
  const OPENED = new Date('2027-01-10T11:00:00Z')
  const UNIT = displayUnit({ kind: 'runtime', unit: 's' })
  const info = (over: object = {}) => ({
    unit: displayUnit({ kind: 'runtime', unit: 's' }),
    meter: {
      id: ID, sourceMode: 'manual', freshness: 'current', reviewPending: false, physicalReading: 920 * HOUR, currentObservationId: 'obs', currentOffset: 0, ...over
    }
  }) as never
  const setup = (over?: object) => {
    const i = info(over)
    const prefill = completion.prefillFrom(i, [], OPENED)
    return { i, prefill, values: completion.startingValues(TODAY, prefill, 'USD') }
  }
  const date = (d: string, quality: 'actual' | 'estimated' | 'unknown' = 'actual') => ({ date: d, quality })

  it('refers to the existing reading when the suggestion is accepted', () => {
    const { i, prefill, values } = setup()
    expect(values.reading).toBe('920')
    const sent = completion.toCompletion(values, i, prefill, TODAY)
    expect(sent.observationId).toBe('obs')
    expect(sent).not.toHaveProperty('updateCurrentMeter')
    expect(sent).not.toHaveProperty('reading')
  })
  const shown = (over: object = {}) => ({
    meterId: ID, source: 'history', physicalReading: 921.5 * HOUR, cumulativeReading: 921.5 * HOUR, observedAt: '2027-01-10T10:58:00.000Z', observationId: 'new', needsReview: false, ...over
  }) as never
  it('starts with what Signal K shows now, even when the last reading is too old to use (D88)', () => {
    for (const over of [{}, { freshness: 'stale' }, { sourceMode: 'signalk', freshness: 'missing', physicalReading: null, currentObservationId: null }]) {
      const i = info({ path: 'a.b', currentOffset: 10 * HOUR, ...over })
      const prefill = completion.prefillAsked(i, [], OPENED, { today: TODAY, timeZone: 'UTC' }, shown())
      const values = completion.startingValues(TODAY, prefill, 'USD')
      expect(values.reading).toBe('921.5')
      expect(completion.toCompletion(values, i, prefill, TODAY)).toMatchObject({ observationId: 'new', observationTotal: 931.5 * HOUR })
    }
  })
  it('falls back to the stored reading when Signal K does not answer, and to nothing when its number needs review (D88)', () => {
    const i = info({ path: 'a.b' })
    expect(completion.prefillFrom(i, [], OPENED, shown({ source: 'stored' }))).toMatchObject({ text: '920', observationId: 'obs', live: false })
    expect(completion.prefillFrom(i, [], OPENED, undefined)).toMatchObject({ text: '920' })
    expect(completion.prefillFrom(info({ path: 'a.b', freshness: 'stale' }), [], OPENED, undefined)).toBeNull()
    expect(completion.prefillFrom(i, [], OPENED, shown({ needsReview: true, physicalReading: 3 * HOUR }))).toBeNull()
    // The screen shows both as 920.
    expect(completion.prefillFrom(i, [], OPENED, shown({ needsReview: true, physicalReading: 919.99 * HOUR }))).toMatchObject({ text: '920', observationId: 'obs' })
  })
  it('treats the original value typed back in as unchanged', () => {
    const { i, prefill, values } = setup()
    const edited = completion.changeReading(values, '935', TODAY, prefill, UNIT, now, [])
    expect(completion.mayUpdateMeter(edited, i, prefill, TODAY)).toBe(true)
    const back = completion.changeReading(edited, '920', TODAY, prefill, UNIT, now, [])
    expect(completion.mayUpdateMeter(back, i, prefill, TODAY)).toBe(false)
    expect(completion.toCompletion(back, i, prefill, TODAY).observationId).toBe('obs')
  })
  it('updates the meter for a new actual reading today, unless turned off', () => {
    const { i, prefill, values } = setup()
    const edited = completion.changeReading(values, '935', TODAY, prefill, UNIT, now, [])
    expect(completion.toCompletion(edited, i, prefill, TODAY)).toMatchObject({
      updateCurrentMeter: true, reading: { quality: 'actual', physicalReading: 935 * HOUR, observedAt: now.toISOString() }
    })
    expect(completion.toCompletion({ ...edited, keepMeter: true }, i, prefill, TODAY)).not.toHaveProperty('updateCurrentMeter')
  })
  it.each([['an earlier date', date('2027-01-03'), 'actual'], ['an estimated date', date(TODAY, 'estimated'), 'actual'], ['an unknown date', date(TODAY, 'unknown'), 'actual'], ['an estimated reading', date(TODAY), 'estimated']] as const)(
    'never updates the meter for %s',
    (_, service, readingQuality) => {
      const { i, prefill, values } = setup()
      const edited = { ...completion.changeService(completion.changeReading(values, '935', TODAY, prefill, UNIT, now, []), service, TODAY, prefill), readingQuality }
      expect(edited.reading).toBe('935')
      expect(completion.mayUpdateMeter(edited, i, prefill, TODAY)).toBe(false)
      expect(completion.toCompletion(edited, i, prefill, TODAY)).not.toHaveProperty('updateCurrentMeter')
    }
  )
  it("clears today's suggestion when the date changes, and brings it back", () => {
    const { prefill, values } = setup()
    const earlier = completion.changeService(values, date('2027-01-03'), TODAY, prefill)
    expect(earlier.reading).toBe('')
    expect(completion.changeService(earlier, date(TODAY), TODAY, prefill).reading).toBe('920')
  })
  it.each([{ freshness: 'stale' }, { reviewPending: true }, { physicalReading: null }])('suggests nothing for %o', (over) => {
    expect(setup(over).prefill).toBeNull()
  })
  it('never updates a read-only feed', () => {
    const { i, prefill, values } = setup({ sourceMode: 'signalk' })
    expect(completion.mayUpdateMeter(completion.changeReading(values, '935', TODAY, prefill, UNIT, now, []), i, prefill, TODAY)).toBe(false)
  })
  it.each(['920.0', '920,0', ' 920 '])('treats %j as the suggested reading', (text) => {
    const { i, prefill, values } = setup()
    const same = completion.changeReading(values, text, TODAY, prefill, UNIT, now, [])
    expect(completion.toCompletion(same, i, prefill, TODAY).observationId).toBe('obs')
    expect(completion.mayUpdateMeter(same, i, prefill, TODAY)).toBe(false)
  })
  it.each(['actual', 'estimated', 'unknown'] as const)('sends what it shows for a read-only feed, whatever was entered for another day (%s)', (readingQuality) => {
    const { i, prefill, values } = setup({ sourceMode: 'signalk' })
    const yesterday = completion.changeService(values, date('2027-01-09'), TODAY, prefill)
    const typed = { ...completion.changeReading(yesterday, '850', TODAY, prefill, UNIT, now, []), readingQuality }
    const back = completion.changeService(typed, date(TODAY), TODAY, prefill)
    expect(completion.readingOf(back, i, prefill, TODAY)).toEqual({ kind: 'feed', prefill })
    expect(completion.toCompletion(back, i, prefill, TODAY)).toMatchObject({ observationId: 'obs' })
    expect(completion.toCompletion(back, i, prefill, TODAY)).not.toHaveProperty('reading')
  })
  it('notices that the date moved on while the dialog was open', () => {
    const { i, prefill, values } = setup()
    const edited = completion.changeReading(values, '935', TODAY, prefill, UNIT, now, [])
    expect(completion.mayUpdateMeter(edited, i, prefill, '2027-01-11')).toBe(false)
  })
  it('D66: asks which counter it was only when the date cannot say, and totals the one chosen', () => {
    const vessel = { today: TODAY, timeZone: 'UTC' }
    const { i, prefill, values } = setup({ currentOffset: 2450 * HOUR })
    const offsets = [{ id: 'new', effectiveAt: `${TODAY}T08:00:00Z`, offset: 2450 * HOUR, kind: 'replacement' as const }]
    const counters = (v: typeof values) => completion.countersFor(v, offsets, vessel)
    const on = (service: ReturnType<typeof date>) => completion.changeReading({ ...values, service }, '150', TODAY, prefill, UNIT, now, offsets)
    // Read just now, it can only be the counter in use.
    expect(completion.counterOf(on(date(TODAY)), counters(on(date(TODAY))))?.offset).toBe(2450 * HOUR)
    const guess = on(date(TODAY, 'estimated'))
    expect(completion.counterOf(guess, counters(guess))).toBeUndefined()
    expect(completion.checkCompletion(guess, i, prefill, TODAY, counters(guess))).toHaveProperty('offsetId')
    const original = { ...guess, offsetId: 'original' }
    expect(completion.counterOf(original, counters(original))?.offset).toBe(0)
    expect(completion.toCompletion(original, i, prefill, TODAY, counters(original)).reading).toMatchObject({ offsetId: null })
    const replaced = { ...guess, offsetId: 'new' }
    expect(completion.toCompletion(replaced, i, prefill, TODAY, counters(replaced)).reading).toMatchObject({ offsetId: 'new' })
    // An answer no longer needed is not sent.
    const before = { ...replaced, service: date('2026-12-01') }
    expect(completion.counterOf(before, counters(before))?.offset).toBe(0)
    expect(completion.toCompletion(before, i, prefill, TODAY, counters(before)).reading).toMatchObject({ offsetId: null })
  })
  it('D66: sends when and on which counter an estimate was read, even if the suggested number was right', () => {
    const { i, prefill, values } = setup({ currentOffset: 100 * HOUR })
    // The meter was adjusted today, so the date alone does not say which offset applies.
    const offsets = [{ id: 'adjusted', effectiveAt: `${TODAY}T08:00:00Z`, offset: 100 * HOUR, kind: 'adjustment' as const }]
    const estimate = { ...values, readingQuality: 'estimated' as const }
    const counters = completion.countersFor(estimate, offsets, { today: TODAY, timeZone: 'UTC' })
    expect(completion.checkCompletion(estimate, i, prefill, TODAY, counters)).toEqual({})
    expect(completion.toCompletion(estimate, i, prefill, TODAY, counters).reading).toEqual({
      meterId: ID, quality: 'estimated', physicalReading: 920 * HOUR, observedAt: OPENED.toISOString(), offsetId: 'adjusted'
    })
  })
  it('D66: ties a typed reading to the counter whose total is on screen, also if the offset changes later', () => {
    const { i, prefill, values } = setup({ currentOffset: 0 })
    const typed = completion.changeReading(values, '935', TODAY, prefill, UNIT, now, [])
    const vessel = { today: TODAY, timeZone: 'UTC' }
    const before = completion.countersFor(typed, [], vessel)
    expect(completion.counterOf(typed, before)?.offset).toBe(0)
    expect(completion.toCompletion(typed, i, prefill, TODAY, before)).toMatchObject({ updateCurrentMeter: true, reading: { observedAt: now.toISOString(), offsetId: null } })
    // The person went on with the new offset. The number was typed before it, and gets its total all the same.
    const adjusted = info({ currentOffset: 100 * HOUR })
    const after = completion.countersFor(typed, [{ id: 'adjusted', effectiveAt: `${TODAY}T13:00:00Z`, offset: 100 * HOUR, kind: 'adjustment' }], vessel)
    expect(completion.counterOf(typed, after)?.offset).toBe(100 * HOUR)
    expect(completion.toCompletion(typed, adjusted, prefill, TODAY, after)).toMatchObject({ updateCurrentMeter: true, reading: { observedAt: now.toISOString(), offsetId: 'adjusted' } })
  })
  it('D66: leaves a typed number on the counter that showed it, through adjustments but not onto a newer counter', () => {
    const vessel = { today: TODAY, timeZone: 'UTC' }
    const change = (id: string, kind: 'adjustment' | 'reset' | 'replacement', hours: number, time: string) => ({ id, kind, offset: hours * HOUR, effectiveAt: `${TODAY}T${time}:00Z` })
    const { i, prefill, values } = setup()
    const typed = completion.changeReading(values, '935', TODAY, prefill, UNIT, now, [])
    const sent = (offsets: ReturnType<typeof change>[], v = typed) => {
      const counters = completion.countersFor(v, offsets, vessel)
      return { total: completion.totalOf(v, i, prefill, TODAY, counters)! / HOUR, ...completion.toCompletion(v, i, prefill, TODAY, counters) }
    }
    // Confirmed afterwards, though it took effect before the number was typed.
    const replaced = [change('adjusted', 'adjustment', 10, '09:00'), change('new', 'replacement', 945, '11:30')]
    const old = sent(replaced)
    expect(old).toMatchObject({ total: 945, reading: { physicalReading: 935 * HOUR, offsetId: 'adjusted' } })
    // A clock a little behind must not date a number before the counter that showed it.
    const behind = completion.changeReading(typed, '2', TODAY, prefill, UNIT, OPENED, replaced)
    expect(sent(replaced, behind).reading).toMatchObject({ offsetId: 'new', observedAt: `${TODAY}T11:30:00Z` })
    // A number from a counter that is gone says nothing about the one in use.
    expect(old).not.toHaveProperty('updateCurrentMeter')
    expect(old.reading).not.toHaveProperty('observedAt')
    // Typed after that, it belongs to the new counter, which can be adjusted too.
    const again = completion.changeReading(typed, '2', TODAY, prefill, UNIT, now, replaced)
    expect(sent([...replaced, change('later', 'adjustment', 950, '12:30')], again)).toMatchObject({ total: 952, updateCurrentMeter: true, reading: { offsetId: 'later', observedAt: now.toISOString() } })
  })
  it('D64: sends a suggested reading with the total on screen, and a counter just fitted without a reading', () => {
    const { i, prefill, values } = setup({ cumulativeReading: 930 * HOUR, observedAt: '2027-01-10T08:00:00Z' })
    expect(completion.toCompletion(values, i, prefill, TODAY)).toMatchObject({ observationId: 'obs', observationTotal: 930 * HOUR })
    const offsets = [{ id: 'new', kind: 'replacement' as const, offset: 940 * HOUR, effectiveAt: '2027-01-10T09:00:00Z' }]
    const fitted = info({ physicalReading: 0, cumulativeReading: 940 * HOUR, currentOffset: 940 * HOUR, observedAt: '2027-01-10T08:00:00Z' })
    const first = completion.prefillFrom(fitted, offsets, OPENED)
    const start = completion.startingValues(TODAY, first, 'USD')
    const sent = completion.toCompletion(start, fitted, first, TODAY, completion.countersFor(start, offsets, { today: TODAY, timeZone: 'UTC' }))
    // The meter's last observation is from the old counter, so it is not what is on screen.
    expect(sent).not.toHaveProperty('observationId')
    expect(sent).not.toHaveProperty('updateCurrentMeter')
    expect(sent.reading).toEqual({ meterId: ID, quality: 'actual', physicalReading: 0, observedAt: OPENED.toISOString(), offsetId: 'new' })
  })
  it('asks for what is missing', () => {
    const { i, values } = setup()
    expect(Object.keys(completion.checkCompletion({ ...values, service: date(''), reading: '9x', amount: '1.2.3', currency: null }, i, null, TODAY)).sort()).toEqual(['amount', 'currency', 'reading', 'service'])
    expect(completion.checkCompletion({ ...values, reading: '' }, i, null, TODAY)).toEqual({})
  })
})

describe('a reading that the task asks for (D86)', () => {
  const vessel = { today: '2027-01-10', timeZone: 'America/New_York' }
  const now = new Date('2027-01-10T17:00:00Z')
  const meter = (over: object = {}) => ({
    unit: displayUnit({ kind: 'runtime', unit: 's' }),
    meter: { id: ID, displayName: 'Hours', sourceMode: 'manual', path: null, freshness: 'current', reviewPending: false, physicalReading: 920 * HOUR, currentObservationId: 'obs', observedAt: '2027-01-10T06:00:00Z', ...over }
  }) as never
  const fed = { sourceMode: 'signalkWithManualFallback', path: 'propulsion.port.runTime' }
  const first = { first: true, second: null }
  const values = (over: object) => ({ ...completion.startingValues(vessel.today, null, null), ...over })
  const date = (d: string, quality: 'actual' | 'estimated' | 'unknown' = 'actual') => ({ date: d, quality })

  it('starts with what Signal K reported today, and with nothing for a meter read by hand', () => {
    expect(completion.prefillAsked(meter(), [], now, vessel)).toBeNull()
    expect(completion.prefillAsked(meter(fed), [], now, vessel)).toMatchObject({ text: '920', observationId: 'obs' })
    // 11 PM the day before, aboard.
    expect(completion.prefillAsked(meter({ ...fed, observedAt: '2027-01-10T04:00:00Z' }), [], now, vessel)).toBeNull()
  })
  it('is needed, on an exact date, whatever was chosen before the task asked for it', () => {
    const check = (v: object) => completion.checkCompletion(completion.askedValues(values(v), first), meter(), null, vessel.today, [], first)
    expect(check({})).toEqual({ reading: 'Enter the reading' })
    expect(check({ reading: '5', typed: true, readingQuality: 'unknown' })).toEqual({})
    expect(Object.keys(check({ reading: '5', typed: true, service: date(vessel.today, 'estimated') }))).toEqual(['service'])
  })
  it('goes to the meter with the time it was read', () => {
    const send = (v: object) => completion.toCompletion(values(v), meter(), null, vessel.today, [], first, vessel.timeZone, now)
    expect(send({ reading: '921', typed: true, typedAt: now.toISOString() }).reading).toMatchObject({ quality: 'actual', physicalReading: 921 * HOUR, observedAt: now.toISOString() })
    const earlier = { reading: '921', typed: true, service: date('2027-01-08') }
    expect(completion.checkCompletion(values(earlier), meter(), null, vessel.today, [], first)).toEqual({ readAt: 'Enter the time' })
    expect(send({ ...earlier, readAt: '09:30' }).reading).toMatchObject({ observedAt: '2027-01-08T14:30:00.000Z' })
  })
  it('refers to the reading of a second meter as it stands, or sends the number typed', () => {
    const info = meter(fed)
    const asked = { first: false, second: { info, prefill: completion.prefillAsked(info, [], now, vessel) } }
    const send = (second: string) => completion.toCompletion(values({ second }), null, null, vessel.today, [], asked, vessel.timeZone, now).secondReading
    expect(send('920')).toEqual({ observationId: 'obs' })
    expect(send('925')).toEqual({ physicalReading: 925 * HOUR, observedAt: now.toISOString() })
    expect(completion.checkCompletion(values({ second: '' }), null, null, vessel.today, [], asked)).toEqual({ second: 'Enter the reading' })
  })
})

describe('a deadline by reading', () => {
  const unit = displayUnit({ kind: 'runtime', unit: 's' })
  const meters = new Map([['m', { unit, meter: { id: 'm', currentOffset: 2450 * HOUR } }]]) as never
  const sent = { title: 'Oil', due: { meterId: 'm', physicalUsage: 250 * HOUR } }
  const stored = (usage: number, title = 'Oil') => ({ title, due: { date: null, meterId: 'm', usage } }) as never
  it('recognizes the threshold the server worked out', () => {
    expect(showsTask(sent, meters)(stored(2700 * HOUR))).toBe(true)
    expect(showsTask(sent, meters)(stored(2701 * HOUR))).toBe(false)
    expect(showsTask(sent, meters)(stored(2700 * HOUR, 'Belts'))).toBe(false)
  })
  it('still compares plain deadlines, and none', () => {
    expect(showsTask({ due: { date: '2027-01-01' } }, meters)({ due: { date: '2027-01-01', usage: null } } as never)).toBe(true)
    expect(showsTask({ due: null }, meters)(stored(1))).toBe(false)
  })
})

describe('saving preferences (D61)', () => {
  it('applies quick changes in order, however slow the first one is', async () => {
    let stored: object = {}
    let slow = true
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (url.includes('loginStatus')) return new Response(JSON.stringify({ status: 'loggedIn', username: 'ann', userLevel: 'admin' }))
      if (init.method !== 'POST') return new Response(JSON.stringify(stored))
      const body = JSON.parse(init.body as string)
      if (slow) {
        slow = false
        await new Promise((done) => setTimeout(done, 30))
      }
      stored = body
      return new Response('{}')
    })
    const client = new QueryClient()
    const shown = () => client.getQueryData<{ sort: string; defaultFilterId: string | null }>(['preferences', 'user:ann'])!
    const filter = { id: 'f', name: 'Mine', criteria: {} }
    const changes = [
      savePreference(client, 'user:ann', (p) => ({ ...p, sort: 'due' })),
      savePreference(client, 'user:ann', (p) => ({ ...p, savedFilters: [filter], defaultFilterId: 'f' })),
      savePreference(client, 'user:ann', (p) => ({ ...p, sort: 'severity' }))
    ]
    expect(shown()).toMatchObject({ sort: 'severity', defaultFilterId: 'f' })
    await changes[0]
    expect(shown()).toMatchObject({ sort: 'severity', defaultFilterId: 'f' })
    await Promise.all(changes)
    expect(stored).toEqual({ sort: 'severity', savedFilters: [filter], defaultFilterId: 'f' })
  })
})

describe('session', () => {
  it.each([
    [{ status: 'notLoggedIn', authenticationRequired: false }, { identity: 'open', canRead: true, canWrite: true }],
    [{ status: 'notLoggedIn', authenticationRequired: true, readOnlyAccess: true }, { identity: 'guest', canRead: true, canWrite: false }],
    [{ status: 'notLoggedIn', authenticationRequired: true }, { identity: 'guest', canRead: false, canWrite: false }],
    [{ status: 'loggedIn', authenticationRequired: true, username: 'ann', userLevel: 'readonly' }, { identity: 'user:ann', canRead: true, canWrite: false }],
    [{ status: 'loggedIn', authenticationRequired: true, username: 'ann', userLevel: 'admin' }, { identity: 'user:ann', canRead: true, canWrite: true }]
  ])('reads %o', (status, expected) => expect(toSession(status)).toMatchObject(expected))
})

it('D89: does not take a task stored with a photo for one sent without it', () => {
  const none = new Map()
  const sent = toRecord({ ...toValues({ target: { kind: 'vessel' } }, none), title: 'Seal the hatch' }, none, null)
  const stored = { ...sent, target: { kind: 'vessel' }, due: null, documentIds: [] } as never as TaskItem['task']
  expect(showsTask(sent, none)(stored)).toBe(true)
  expect(showsTask(sent, none)({ ...stored, documentIds: ['5b0c7c1e-53a1-4a53-8f0f-0f6f0c0a7a11'] })).toBe(false)
})

it('D122: sends only what can change once a task is closed', () => {
  const none = new Map()
  const stored = { title: 'Seal the hatch', target: { kind: 'vessel' }, definitionId: null, parentTaskId: 'job', readingMeterId: 'm', due: { date: '2027-01-01', usage: 50, meterId: 'gone' }, priority: 'normal' } as never as TaskItem['task']
  const values = { ...toValues(stored, none), title: 'Seal the deck hatch', notes: 'Port side' }
  expect(Object.keys(toRecord(values, none, stored, true)).sort()).toEqual(['assigneeId', 'category', 'description', 'notes', 'priority', 'severity', 'title'])
  expect(toRecord(values, none, stored, true)).toMatchObject({ title: 'Seal the deck hatch', notes: 'Port side' })
  // The title of scheduled work comes from its schedule.
  expect(toRecord(values, none, { ...stored, definitionId: 's' }, true)).not.toHaveProperty('title')
  // A field that is not shown can't keep the rest from being saved.
  const hidden = { ...values, target: null, dueReading: 'unclear' }
  expect(checkTask(hidden, none, true)).toEqual({})
  expect(checkTask({ ...hidden, title: ' ' }, none, true)).toEqual({ title: 'Enter a title' })
})
